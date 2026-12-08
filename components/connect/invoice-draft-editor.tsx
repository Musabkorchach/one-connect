"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { LangId } from "@/lib/connect/data";
import type { getDict } from "@/lib/connect/i18n";
import { InvoiceDraftTimestamp } from "./invoice-draft-timestamp";
import { InvoiceDraftLines, invoiceLineCopy } from "./invoice-draft-lines";
import { draftLineFromForm, draftLineToForm } from "@/lib/connect/invoicing/draft-lines";
import { InvoicePartyFields } from "./invoice-party-fields";
import {
  invoicePartyToForm,
  invoicePartyFromForm,
} from "@/lib/connect/invoicing/draft-party";
import type {
  InvoiceAsset,
  InvoiceContent,
  InvoiceDraft,
} from "@/lib/connect/invoicing/types";

interface InvoiceDraftEditorProps {
  draft: InvoiceDraft;
  language: LangId;
  t: ReturnType<typeof getDict>;
  saving: boolean;
  blocked: boolean;
  saveError: "conflict" | "save" | null;
  onSave: (patch: Partial<InvoiceContent>) => Promise<boolean>;
  onBack: () => void;
  onReload: () => void;
}

export function InvoiceDraftEditor({
  draft,
  language,
  t,
  saving,
  blocked,
  saveError,
  onSave,
  onBack,
  onReload,
}: InvoiceDraftEditorProps) {
  const existingLines = draft.content.lines ?? [];
  const asset: InvoiceAsset = draft.content.asset ?? existingLines[0]?.unitPrice.asset ??
    { kind: "fiat", code: "EUR", decimals: 2 };
  const initialLines = existingLines.map(draftLineToForm);
  const [lines, setLines] = useState(initialLines);
  const [invalidLines, setInvalidLines] = useState(false);
  const linesDirty = JSON.stringify(lines) !== JSON.stringify(initialLines);
  const notesId = useId();
  const initialNotes = draft.content.notes ?? "";
  const [notes, setNotes] = useState(initialNotes);
  const [invalid, setInvalid] = useState(false);
  const [unexpectedFailure, setUnexpectedFailure] = useState(false);
  const submitting = useRef(false);
  const [seller, setSeller] = useState(() =>
    invoicePartyToForm(draft.content.seller),
  );

  const [buyer, setBuyer] = useState(() =>
    invoicePartyToForm(draft.content.buyer),
  );

  const sellerDirty =
    JSON.stringify(seller) !==
    JSON.stringify(invoicePartyToForm(draft.content.seller));

  const buyerDirty =
    JSON.stringify(buyer) !==
    JSON.stringify(invoicePartyToForm(draft.content.buyer));

  const notesDirty = notes !== initialNotes;
  const dirty = notesDirty || sellerDirty || buyerDirty || linesDirty;

  useEffect(() => {
    if (!dirty) return;

    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [dirty]);

  const confirmLeaving = () =>
    !dirty || window.confirm(t.invoicesDiscardChanges);

  const submit = async () => {
    if (saving || blocked || submitting.current || !dirty) return;

    if (notes.length > 4000) {
      setInvalid(true);
      return;
    }

    const patch: Partial<InvoiceContent> = {};
    if (linesDirty) {
      try {
        patch.lines = lines.map((line) =>
          draftLineFromForm(line, asset, existingLines.find((item) => item.id === line.id)));
        if (!draft.content.asset && lines.length) patch.asset = asset;
      } catch {
        setInvalidLines(true);
        return;
      }
    }

    try {
      if (notesDirty) {
        patch.notes = notes;
      }

      if (sellerDirty) {
        patch.seller = invoicePartyFromForm(
          seller,
          draft.content.seller,
        );
      }

      if (buyerDirty) {
        patch.buyer = invoicePartyFromForm(
          buyer,
          draft.content.buyer,
        );
      }
    } catch {
      setInvalid(true);
      return;
    }
    submitting.current = true;
    setInvalid(false);
    setUnexpectedFailure(false);

    try {
      const saved = await onSave(patch);
      if (saved) onBack();
    } catch {
      setUnexpectedFailure(true);
    } finally {
      submitting.current = false;
    }
  };

  return (
    <section
      dir={language === "ar" ? "rtl" : "ltr"}
      aria-labelledby="draft-editor-title"
      className="min-h-[100dvh] px-4 pb-28 pt-6"
    >
      <button
        type="button"
        disabled={saving}
        onClick={() => {
          if (!submitting.current && confirmLeaving()) onBack();
        }}
        className="mb-5 rounded-xl border border-border px-4 py-2 text-sm disabled:opacity-50"
      >
        {t.back}
      </button>

      <h1
        id="draft-editor-title"
        className="text-2xl font-bold text-foreground"
      >
        {t.invoicesEditDraft}
      </h1>

      <p className="mt-2 text-sm text-muted-foreground">
        <InvoiceDraftTimestamp value={draft.createdAt} language={language} kind="created" />
      </p>
      <p className="mb-6 mt-2 text-sm text-muted-foreground">
        {t.invoicesDraftHint}
      </p>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        aria-busy={saving}
        className="space-y-5"
      >
        <InvoicePartyFields
          t={t}
          title={t.invoiceSeller}
          value={seller}
          disabled={saving}
          showIssuerCapacity
          onChange={(value) => {
            setSeller(value);
            setInvalid(false);
          }}
        />

        <InvoicePartyFields
          t={t}
          title={t.invoiceBuyer}
          value={buyer}
          disabled={saving}
          onChange={(value) => {
            setBuyer(value);
            setInvalid(false);
          }}
        />
        <InvoiceDraftLines language={language} asset={asset} previousLines={existingLines}
          lines={lines} disabled={saving} onChange={(value) => {
            setLines(value);
            setInvalidLines(false);
          }} />
        {invalidLines && (
          <p role="alert" className="text-sm text-destructive">{invoiceLineCopy(language).invalid}</p>
        )}
        <div>
          <label
            htmlFor={notesId}
            className="mb-2 block text-sm font-semibold"
          >
            {t.invoicesNotes}
          </label>
          <textarea
            id={notesId}
            value={notes}
            maxLength={4000}
            rows={7}
            disabled={saving}
            aria-invalid={invalid}
            onChange={(event) => {
              setNotes(event.target.value);
              setInvalid(false);
            }}
            className="w-full resize-y rounded-xl border border-border bg-card p-3 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
          />
        </div>

        {invalid && (
          <p role="alert" className="text-sm text-destructive">
            {t.invoicesInvalidDraft}
          </p>
        )}

        {(saveError || unexpectedFailure) && (
          <div
            role="alert"
            className="rounded-xl border border-destructive/40 p-4"
          >
            <p className="text-sm text-destructive">
              {saveError === "conflict"
                ? t.invoicesConflict
                : t.invoicesSaveError}
            </p>
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                if (!submitting.current && confirmLeaving()) onReload();
              }}
              className="mt-3 rounded-lg border border-border px-3 py-2 text-sm"
            >
              {t.invoicesRetry}
            </button>
          </div>
        )}

        <button
          type="submit"
          disabled={saving || blocked || !dirty || unexpectedFailure}
          className="w-full rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span aria-live="polite">
            {saving ? t.invoicesSaving : t.saveDraft}
          </span>
        </button>
      </form>
    </section>
  );
}