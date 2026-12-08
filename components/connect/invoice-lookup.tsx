"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePiAuth } from "@/contexts/pi-auth-context";
import { API_URL } from "@/lib/api-client";
import { isProductionFrontendOrigin, productionHostingOrigin } from "@/lib/production-origins.mjs";
import { atomicToDecimal } from "@/lib/connect/invoicing/amounts";
import type { InvoiceAsset } from "@/lib/connect/invoicing/types";
import { InvoiceDocument, invoiceDocumentCopy, type FinalInvoice } from "./invoice-document";

type InvoiceSummary = {
  number: string;
  issuedAt: string;
  asset: InvoiceAsset;
  subtotalAtomic: string;
  seller: string;
  buyer: string;
  direction: "sent" | "received";
  paid: boolean;
};

const en = {
  search: "Find an issued invoice", number: "Invoice number", find: "Search",
  issue: "Issue invoice", confirm: "Issue this saved invoice? The issued copy cannot be edited.",
  notFound: "No issued invoice with this number was found in your account.",
  invalid: "Enter a valid invoice number.", incomplete: "Complete the seller, buyer and lines before issuing. This version supports fiat drafts without configured tax lines.",
  conflict: "The draft changed. Reload invoices and try again.", error: "Could not load or issue the invoice. Try again.",
  issued: "Issued", total: "Subtotal before tax", seller: "Seller", buyer: "Buyer", copy: "Copy number", copied: "Number copied",
  history: "Issued and received invoices", sent: "Issued", received: "Received", more: "Load more",
  empty: "No issued or received invoices yet.", refresh: "Refresh invoices", buyerPi: "Buyer’s Pi username",
  deliver: "Send to Pi account", buyerUnavailable: "This Pi account cannot receive the invoice.",
  markPaid: "Mark paid", markUnpaid: "Mark unpaid", link: "Create private link", revoke: "Revoke link",
  rotate: "Replace private link", linkHelp: "Anyone with this private link can open the invoice. Keep it with the intended recipient.",
  verified: "Invoice found. Full details require access.", copyLink: "Copy link",
};

function labels(language: string): typeof en {
  if (language === "ar") return {
    search: "البحث عن فاتورة صادرة", number: "رقم الفاتورة", find: "بحث",
    issue: "إصدار الفاتورة", confirm: "هل تريد إصدار هذه المسودة المحفوظة؟ النسخة الصادرة ثابتة.",
    notFound: "لم نجد فاتورة صادرة بهذا الرقم في حسابك.",
    invalid: "أدخل رقم فاتورة صالحًا.", incomplete: "أكمل بيانات البائع والمشتري والبنود قبل الإصدار. تدعم هذه النسخة المسودات بالعملة التقليدية دون بنود ضرائب مهيأة.",
    conflict: "تغيّرت المسودة. حدّث الفواتير وحاول مجددًا.", error: "تعذّر تحميل الفاتورة أو إصدارها. حاول مجددًا.",
    issued: "تاريخ الإصدار", total: "المجموع قبل الضريبة", seller: "البائع", buyer: "المشتري", copy: "نسخ الرقم", copied: "تم نسخ الرقم",
    history: "الفواتير الصادرة والواردة", sent: "صادرة", received: "واردة", more: "عرض المزيد",
    empty: "لا توجد فواتير صادرة أو واردة بعد.", refresh: "تحديث الفواتير", buyerPi: "اسم Pi للمشتري",
    deliver: "إرسال إلى حساب Pi", buyerUnavailable: "لا يمكن لهذا الحساب استلام الفاتورة.",
    markPaid: "تسجيل السداد", markUnpaid: "تسجيلها كغير مدفوعة", link: "إنشاء رابط خاص", revoke: "إلغاء الرابط",
    rotate: "استبدال الرابط الخاص", linkHelp: "يمكن لكل من يملك الرابط الخاص فتح الفاتورة. شاركه مع المستلم المقصود فقط.",
    verified: "الفاتورة موجودة. يلزم إذن لعرض التفاصيل.", copyLink: "نسخ الرابط",
  };
  if (language === "fr") return {
    search: "Rechercher une facture émise", number: "Numéro de facture", find: "Rechercher",
    issue: "Émettre la facture", confirm: "Émettre ce brouillon enregistré ? La facture émise sera figée.",
    notFound: "Aucune facture émise avec ce numéro dans votre compte.",
    invalid: "Saisissez un numéro de facture valide.", incomplete: "Complétez le vendeur, l’acheteur et les lignes. Cette version accepte les brouillons en monnaie fiduciaire sans lignes de taxes configurées.",
    conflict: "Le brouillon a changé. Rechargez les factures et réessayez.", error: "Impossible de charger ou d’émettre la facture. Réessayez.",
    issued: "Date d’émission", total: "Sous-total HT", seller: "Vendeur", buyer: "Acheteur", copy: "Copier le numéro", copied: "Numéro copié",
    history: "Factures émises et reçues", sent: "Émise", received: "Reçue", more: "Afficher plus",
    empty: "Aucune facture émise ou reçue.", refresh: "Actualiser les factures", buyerPi: "Nom Pi de l’acheteur",
    deliver: "Envoyer au compte Pi", buyerUnavailable: "Ce compte Pi ne peut pas recevoir la facture.",
    markPaid: "Marquer comme payée", markUnpaid: "Marquer comme non payée", link: "Créer un lien privé", revoke: "Révoquer le lien",
    rotate: "Remplacer le lien privé", linkHelp: "Toute personne qui possède ce lien peut ouvrir la facture. Partagez-le uniquement avec le destinataire prévu.",
    verified: "Facture trouvée. Une autorisation est nécessaire pour voir les détails.", copyLink: "Copier le lien",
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
  const documentCopy = invoiceDocumentCopy(language);
  const [buyerUsername, setBuyerUsername] = useState("");
  const [deliveryUsername, setDeliveryUsername] = useState("");
  const [link, setLink] = useState("");
  const [verified, setVerified] = useState<{ fingerprint: string } | null>(null);
  const [archive, setArchive] = useState<InvoiceSummary[]>([]);
  const [before, setBefore] = useState<string | null>(null);
  const [archiveStatus, setArchiveStatus] = useState<"loading" | "ready" | "error">("loading");
  const archiveRequest = useRef<AbortController | null>(null);
  const [number, setNumber] = useState("");
  const [draftId, setDraftId] = useState("");
  const [invoice, setInvoice] = useState<FinalInvoice | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const loadArchive = useCallback(async (cursor?: string) => {
    if (!sessionToken) return;
    archiveRequest.current?.abort();
    const controller = new AbortController();
    archiveRequest.current = controller;
    setArchiveStatus("loading");
    try {
      const response = await fetch(`${API_URL}/api/invoices${cursor ? `?before=${encodeURIComponent(cursor)}` : ""}`, {
        headers: { Authorization: `Bearer ${sessionToken}` }, signal: controller.signal, cache: "no-store",
      });
      if (!response.ok) throw new Error("Invoice archive unavailable");
      const data: { items: InvoiceSummary[]; before: string | null } = await response.json();
      if (controller.signal.aborted || !isCurrentSession(sessionToken)) return;
      setArchive((current) => cursor ? [...current, ...data.items] : data.items);
      setBefore(data.before);
      setArchiveStatus("ready");
    } catch {
      if (!controller.signal.aborted && isCurrentSession(sessionToken)) setArchiveStatus("error");
    }
  }, [sessionToken, isCurrentSession]);

  useEffect(() => {
    void loadArchive();
    return () => archiveRequest.current?.abort();
  }, [loadArchive]);

  async function request(issue: boolean, requestedNumber = number) {
    if (!sessionToken || running.current) return;
    const token = sessionToken;
    const normalized = requestedNumber.trim().toUpperCase();
    const buyer = buyerUsername.trim();
    if (issue) {
      if (!canIssue || !draftId || revision === null || !window.confirm(copy.confirm)) return;
    } else if (!/^INV-[0-9A-F]{20}$/.test(normalized)) {
      setInvoice(null);
      setVerified(null);
      setError(copy.invalid);
      return;
    }

    running.current = true;
    setBusy(true);
    setError("");
    setCopied(false);
    setLink("");
    setVerified(null);
    setInvoice(null);
    setDeliveryUsername("");
    try {
      const response = await fetch(`${API_URL}/api/invoices/${issue ? "issue" : normalized}`, {
        method: issue ? "POST" : "GET",
        cache: "no-store",
        headers: { Authorization: `Bearer ${token}`, ...(issue && { "Content-Type": "application/json" }) },
        ...(issue && { body: JSON.stringify({ draftId, expectedRevision: revision, ...(buyer && { buyerUsername: buyer }) }) }),
      });
      if (!isCurrentSession(token)) return;
      if (response.status === 404 && !issue) {
        const result = await fetch(`${API_URL}/api/invoices/verify/${normalized}`, { cache: "no-store" });
        if (!isCurrentSession(token)) return;
        if (!result.ok) {
          setError(result.status === 404 ? copy.notFound : copy.error);
          return;
        }
        const data = await result.json();
        if (isCurrentSession(token)) setVerified(data);
        return;
      }
      if (!response.ok) {
        const detail = await response.json().catch(() => null);
        if (!isCurrentSession(token)) return;
        setError(detail?.code === "BUYER_UNAVAILABLE" ? copy.buyerUnavailable : response.status === 422 ? copy.incomplete
          : response.status === 409 ? copy.conflict : copy.error);
        return;
      }
      const result: FinalInvoice = await response.json();
      if (!isCurrentSession(token)) return;
      setInvoice(result);
      setNumber(result.number);
      if (issue) {
        setDraftId("");
        setBuyerUsername("");
        onIssued();
        void loadArchive();
      }
    } catch {
      if (isCurrentSession(token)) setError(copy.error);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function manage(action: "paid" | "unpaid" | "link" | "revoke" | "deliver") {
    if (!sessionToken || running.current || !invoice?.canManage) return;
    const token = sessionToken;
    running.current = true;
    setBusy(true);
    setError("");
    setCopied(false);
    try {
      const response = await fetch(`${API_URL}/api/invoices/${invoice.number}`, {
        method: "PATCH", cache: "no-store",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...(action === "deliver" && { buyerUsername: deliveryUsername.trim() }) }),
      });
      const result = await response.json();
      if (!isCurrentSession(token)) return;
      if (!response.ok) {
        setError(result?.code === "BUYER_UNAVAILABLE" ? copy.buyerUnavailable : copy.error);
        return;
      }
      setInvoice(result.invoice);
      if (action === "link") {
        const origin = isProductionFrontendOrigin(location.origin) ? productionHostingOrigin : location.origin;
        setLink(`${origin}/invoice-share#${result.token}`);
      }
      if (action === "revoke") setLink("");
      if (action === "deliver") setDeliveryUsername("");
      if (action === "paid" || action === "unpaid") void loadArchive();
    } catch {
      if (isCurrentSession(token)) setError(copy.error);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function copyValue(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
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
          <label className="block text-sm">
            {copy.buyerPi}
            <input value={buyerUsername} onChange={(event) => setBuyerUsername(event.target.value)} dir="ltr"
              maxLength={33} placeholder="@username" className="block w-full rounded-lg border border-border bg-card p-2" />
          </label>
          <button type="submit" className="rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50"
            disabled={busy || !canIssue || !draftId}>{copy.issue}</button>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {verified && (
        <p role="status" className="text-sm">{copy.verified} <bdi className="break-all font-mono">{verified.fingerprint}</bdi></p>
      )}
      {invoice && (
        <>
          <InvoiceDocument invoice={invoice} language={language} />
          <p role="status" className="text-sm">{invoice.paid ? documentCopy.paid : documentCopy.unpaid}</p>
          <div className="flex flex-wrap gap-2 text-sm">
            <button type="button" className="rounded-lg border border-border px-3 py-2" onClick={() => void copyValue(invoice.number)}>
              {copied && !link ? copy.copied : copy.copy}
            </button>
            <button type="button" className="rounded-lg border border-border px-3 py-2" onClick={() => window.print()}>
              {documentCopy.print}
            </button>
            {invoice.canManage && <>
              <button type="button" disabled={busy} className="rounded-lg border border-border px-3 py-2"
                onClick={() => void manage(invoice.paid ? "unpaid" : "paid")}>{invoice.paid ? copy.markUnpaid : copy.markPaid}</button>
              <button type="button" disabled={busy} className="rounded-lg border border-border px-3 py-2"
                onClick={() => void manage("link")}>{invoice.shared ? copy.rotate : copy.link}</button>
              {invoice.shared && <button type="button" disabled={busy} className="rounded-lg border border-border px-3 py-2"
                onClick={() => void manage("revoke")}>{copy.revoke}</button>}
            </>}
          </div>
          {invoice.canManage && !invoice.buyerUsername && (
            <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void manage("deliver"); }}>
              <label className="block text-sm">{copy.buyerPi}
                <input value={deliveryUsername} onChange={(event) => setDeliveryUsername(event.target.value)} dir="ltr"
                  maxLength={33} placeholder="@username" className="block w-full rounded-lg border border-border bg-card p-2" />
              </label>
              <button type="submit" disabled={busy || !deliveryUsername.trim()} className="rounded-lg border border-border px-3 py-2 text-sm">
                {copy.deliver}
              </button>
            </form>
          )}
          {link && <div className="space-y-2 text-sm">
            <p>{copy.linkHelp}</p>
            <input readOnly value={link} aria-label={copy.copyLink} dir="ltr" className="block w-full rounded-lg border border-border bg-card p-2" />
            <button type="button" className="underline" onClick={() => void copyValue(link)}>{copied ? copy.copied : copy.copyLink}</button>
          </div>}
        </>
      )}
      <div className="space-y-2 border-t border-border pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{copy.history}</h2>
          <button type="button" className="text-sm underline" disabled={archiveStatus === "loading"}
            onClick={() => void loadArchive()}>{copy.refresh}</button>
        </div>
        {archiveStatus === "error" && <p role="alert" className="text-sm text-destructive">{copy.error}</p>}
        {archiveStatus === "ready" && archive.length === 0 && <p className="text-sm text-muted-foreground">{copy.empty}</p>}
        <ul className="space-y-2">
          {archive.map((item) => (
            <li key={item.number}>
              <button type="button" disabled={busy} className="block w-full rounded-lg border border-border p-3 text-start text-sm"
                onClick={() => void request(false, item.number)}>
                <bdi className="font-semibold">{item.number}</bdi>
                <span className="block">{copy[item.direction]} · {item.direction === "sent" ? item.buyer : item.seller}</span>
                <span className="block">
                  {new Date(item.issuedAt).toLocaleDateString(language)} · <bdi>{atomicToDecimal(item.subtotalAtomic, item.asset.decimals)} {item.asset.code}</bdi>
                  {" · "}{item.paid ? documentCopy.paid : documentCopy.unpaid}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {before && <button type="button" className="text-sm underline" disabled={archiveStatus === "loading"}
          onClick={() => void loadArchive(before)}>{copy.more}</button>}
      </div>
    </section>
  );
}
