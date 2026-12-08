"use client";

import { useEffect, useState } from "react";
import { API_URL } from "@/lib/api-client";
import { InvoiceDocument, invoiceDocumentCopy, type FinalInvoice } from "@/components/connect/invoice-document";

export default function SharedInvoicePage() {
  const [invoice, setInvoice] = useState<FinalInvoice | null>(null);
  const [failed, setFailed] = useState(false);
  const [language, setLanguage] = useState("en");
  useEffect(() => {
    setLanguage(navigator.language.split("-")[0]);
    const token = window.location.hash.slice(1);
    if (!/^[a-f0-9]{64}$/.test(token)) {
      setFailed(true);
      return;
    }
    const controller = new AbortController();
    void fetch(`${API_URL}/api/invoices/shared`, {
      method: "POST", cache: "no-store", signal: controller.signal, referrerPolicy: "no-referrer",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }),
    }).then(async (response) => {
      if (!response.ok) throw new Error("Invoice unavailable");
      const data: FinalInvoice = await response.json();
      if (!controller.signal.aborted) setInvoice(data);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, []);
  return (
    <main className="mx-auto max-w-2xl space-y-4 p-4" dir={language === "ar" ? "rtl" : "ltr"}>
      {failed && <p role="alert">{language === "ar" ? "رابط الفاتورة غير متاح." : language === "fr" ? "Lien de facture indisponible." : "This invoice link is unavailable."}</p>}
      {!invoice && !failed && <p role="status">{language === "ar" ? "جارٍ تحميل الفاتورة…" : language === "fr" ? "Chargement de la facture…" : "Loading invoice…"}</p>}
      {invoice && <>
        <InvoiceDocument invoice={invoice} language={language} />
        <p>{invoice.paid ? invoiceDocumentCopy(language).paid : invoiceDocumentCopy(language).unpaid}</p>
        <button type="button" className="rounded-lg border border-border px-3 py-2" onClick={() => window.print()}>
          {invoiceDocumentCopy(language).print}
        </button>
      </>}
    </main>
  );
}
