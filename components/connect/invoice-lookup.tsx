"use client";

import { useRef, useState } from "react";
import { usePiAuth } from "@/contexts/pi-auth-context";
import { API_URL } from "@/lib/api-client";
import { atomicToDecimal } from "@/lib/connect/invoicing/amounts";
import type { InvoiceAsset, InvoiceLine, InvoicePartySnapshot } from "@/lib/connect/invoicing/types";

type FinalInvoice = {
  number: string;
  issuedAt: string;
  seller: InvoicePartySnapshot;
  buyer: InvoicePartySnapshot;
  asset: InvoiceAsset;
  lines: InvoiceLine[];
  notes?: string;
  subtotalAtomic: string;
};

const en = {
  search: "Find an issued invoice", number: "Invoice number", find: "Search",
  issue: "Issue invoice", confirm: "Issue this saved invoice? The issued copy cannot be edited.",
  notFound: "No issued invoice with this number was found in your account.",
  invalid: "Enter a valid invoice number.", incomplete: "Complete the seller, buyer and lines before issuing. This version supports fiat drafts without configured tax lines.",
  conflict: "The draft changed. Reload invoices and try again.", error: "Could not load or issue the invoice. Try again.",
  issued: "Issued", total: "Subtotal before tax", seller: "Seller", buyer: "Buyer", copy: "Copy number", copied: "Number copied",
};

function labels(language: string): typeof en {
  if (language === "ar") return {
    search: "البحث عن فاتورة صادرة", number: "رقم الفاتورة", find: "بحث",
    issue: "إصدار الفاتورة", confirm: "هل تريد إصدار هذه المسودة المحفوظة؟ النسخة الصادرة ثابتة.",
    notFound: "لم نجد فاتورة صادرة بهذا الرقم في حسابك.",
    invalid: "أدخل رقم فاتورة صالحًا.", incomplete: "أكمل بيانات البائع والمشتري والبنود قبل الإصدار. تدعم هذه النسخة المسودات بالعملة التقليدية دون بنود ضرائب مهيأة.",
    conflict: "تغيّرت المسودة. حدّث الفواتير وحاول مجددًا.", error: "تعذّر تحميل الفاتورة أو إصدارها. حاول مجددًا.",
    issued: "تاريخ الإصدار", total: "المجموع قبل الضريبة", seller: "البائع", buyer: "المشتري", copy: "نسخ الرقم", copied: "تم نسخ الرقم",
  };
  if (language === "fr") return {
    search: "Rechercher une facture émise", number: "Numéro de facture", find: "Rechercher",
    issue: "Émettre la facture", confirm: "Émettre ce brouillon enregistré ? La facture émise sera figée.",
    notFound: "Aucune facture émise avec ce numéro dans votre compte.",
    invalid: "Saisissez un numéro de facture valide.", incomplete: "Complétez le vendeur, l’acheteur et les lignes. Cette version accepte les brouillons en monnaie fiduciaire sans lignes de taxes configurées.",
    conflict: "Le brouillon a changé. Rechargez les factures et réessayez.", error: "Impossible de charger ou d’émettre la facture. Réessayez.",
    issued: "Date d’émission", total: "Sous-total HT", seller: "Vendeur", buyer: "Acheteur", copy: "Copier le numéro", copied: "Numéro copié",
  };
  return en;
}

export function InvoiceLookup({ language, revision, drafts, canIssue, onIssued }: {
  language: string;
  revision: number | null;
  drafts: { id: string; label: string }[];
  canIssue: boolean;
  onIssued: () => void;
}) {
  const { sessionToken, isCurrentSession } = usePiAuth();
  const copy = labels(language);
  const [number, setNumber] = useState("");
  const [draftId, setDraftId] = useState("");
  const [invoice, setInvoice] = useState<FinalInvoice | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  async function request(issue: boolean) {
    if (!sessionToken || running.current) return;
    const token = sessionToken;
    const normalized = number.trim().toUpperCase();
    if (issue) {
      if (!canIssue || !draftId || revision === null || !window.confirm(copy.confirm)) return;
    } else if (!/^INV-[0-9A-F]{20}$/.test(normalized)) {
      setInvoice(null);
      setError(copy.invalid);
      return;
    }

    running.current = true;
    setBusy(true);
    setError("");
    setCopied(false);
    setInvoice(null);
    try {
      const response = await fetch(`${API_URL}/api/invoices/${issue ? "issue" : normalized}`, {
        method: issue ? "POST" : "GET",
        cache: "no-store",
        headers: { Authorization: `Bearer ${token}`, ...(issue && { "Content-Type": "application/json" }) },
        ...(issue && { body: JSON.stringify({ draftId, expectedRevision: revision }) }),
      });
      if (!isCurrentSession(token)) return;
      if (!response.ok) {
        setError(response.status === 404 && !issue ? copy.notFound : response.status === 422 ? copy.incomplete
          : response.status === 409 ? copy.conflict : copy.error);
        return;
      }
      const result: FinalInvoice = await response.json();
      if (!isCurrentSession(token)) return;
      setInvoice(result);
      setNumber(result.number);
      if (issue) {
        setDraftId("");
        onIssued();
      }
    } catch {
      if (isCurrentSession(token)) setError(copy.error);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="mb-6 space-y-3 rounded-2xl border border-border p-4" aria-busy={busy}>
      <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void request(false); }}>
        <label className="block text-sm font-semibold">
          {copy.search}
          <input value={number} onChange={(event) => setNumber(event.target.value)} dir="ltr"
            aria-label={copy.number} placeholder="INV-…" maxLength={24}
            className="mt-1 block w-full rounded-lg border border-border bg-card p-2" />
        </label>
        <button type="submit" className="rounded-lg border border-border px-3 py-2 text-sm" disabled={busy || !number.trim()}>
          {copy.find}
        </button>
      </form>
      {drafts.length > 0 && (
        <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void request(true); }}>
          <select value={draftId} onChange={(event) => setDraftId(event.target.value)}
            aria-label={copy.issue} className="block w-full rounded-lg border border-border bg-card p-2">
            <option value="">{copy.issue}</option>
            {drafts.map((draft) => <option key={draft.id} value={draft.id}>{draft.label}</option>)}
          </select>
          <button type="submit" className="rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50"
            disabled={busy || !canIssue || !draftId}>{copy.issue}</button>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {invoice && (
        <article className="space-y-3 rounded-xl bg-card p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold" dir="ltr">{invoice.number}</h2>
            <button type="button" className="underline" onClick={async () => {
              try {
                await navigator.clipboard.writeText(invoice.number);
                setCopied(true);
              } catch {
                setCopied(false);
              }
            }}>{copied ? copy.copied : copy.copy}</button>
          </div>
          <p>{copy.issued} <time dateTime={invoice.issuedAt}>{new Intl.DateTimeFormat(language, {
            dateStyle: "long", timeStyle: "short",
          }).format(new Date(invoice.issuedAt))}</time></p>
          {(["seller", "buyer"] as const).map((party) => (
            <div key={party}>
              <p>{copy[party]} · {invoice[party].legalName}</p>
              <p className="text-muted-foreground">{["line1", "line2", "postalCode", "city", "countryCode"]
                .map((field) => invoice[party].address?.[field as keyof InvoicePartySnapshot["address"]])
                .filter((value) => typeof value === "string" && value).join(", ")}</p>
            </div>
          ))}
          <ul className="space-y-2">
            {invoice.lines.map((line, index) => (
              <li key={index} className="flex justify-between gap-2 border-b border-border py-2">
                <span>{line.description} · {line.quantity}</span>
                <span dir="ltr">{atomicToDecimal(line.netAmount.atomicAmount, invoice.asset.decimals)} {invoice.asset.code}</span>
              </li>
            ))}
          </ul>
          <p className="font-semibold">{copy.total} <b dir="ltr">
            {atomicToDecimal(invoice.subtotalAtomic, invoice.asset.decimals)} {invoice.asset.code}
          </b></p>
          {invoice.notes && <p className="whitespace-pre-wrap">{invoice.notes}</p>}
        </article>
      )}
    </section>
  );
}
