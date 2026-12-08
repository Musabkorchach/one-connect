"use client";

import { atomicToDecimal } from "@/lib/connect/invoicing/amounts";
import type { InvoiceAsset, InvoiceLine, InvoicePartySnapshot } from "@/lib/connect/invoicing/types";

export type FinalInvoice = {
  number: string;
  issuedAt: string;
  seller: InvoicePartySnapshot;
  buyer: InvoicePartySnapshot;
  asset: InvoiceAsset;
  lines: InvoiceLine[];
  notes?: string;
  subtotalAtomic: string;
  fingerprint?: string;
  testnetProof?: { network: "pi-testnet" } & (
    { status: "confirmed"; ledger: number } | { status: "unconfirmed" | "unavailable" }
  );
  paid?: boolean;
  canManage?: boolean;
  shared?: boolean;
  buyerUsername?: string;
  sellerUsername?: string;
};

const en = {
  issued: "Issued", total: "Subtotal before tax", seller: "Seller", buyer: "Buyer",
  proofConfirmed: "Confirmed on Pi Testnet", proofUnconfirmed: "Unconfirmed on Pi Testnet",
  proofUnavailable: "Pi Testnet verification unavailable", ledger: "Ledger",
  paid: "Paid", unpaid: "Unpaid", fingerprint: "Digital fingerprint", print: "Print / Save as PDF",
};
export function invoiceDocumentCopy(language: string): typeof en {
  if (language === "ar") return {
    issued: "تاريخ الإصدار", total: "المجموع قبل الضريبة", seller: "البائع", buyer: "المشتري",
    proofConfirmed: "موثّقة على Pi Testnet", proofUnconfirmed: "التوثيق غير مؤكّد على Pi Testnet",
    proofUnavailable: "التحقق على Pi Testnet غير متاح", ledger: "رقم السجل",
    paid: "مدفوعة", unpaid: "غير مدفوعة", fingerprint: "البصمة الرقمية", print: "طباعة أو حفظ PDF",
  };
  if (language === "fr") return {
    issued: "Date d’émission", total: "Sous-total HT", seller: "Vendeur", buyer: "Acheteur",
    proofConfirmed: "Confirmée sur Pi Testnet", proofUnconfirmed: "Non confirmée sur Pi Testnet",
    proofUnavailable: "Vérification Pi Testnet indisponible", ledger: "Registre",
    paid: "Payée", unpaid: "Non payée", fingerprint: "Empreinte numérique", print: "Imprimer / Enregistrer en PDF",
  };
  return en;
}

export function InvoiceDocument({ invoice, language }: { invoice: FinalInvoice; language: string }) {
  const copy = invoiceDocumentCopy(language);
  return (
    <article className="invoice-print-target space-y-3 rounded-xl bg-card p-3 text-sm" dir={language === "ar" ? "rtl" : "ltr"}>
      <style>{`
        @media print {
          body * { visibility: hidden; }
          .invoice-print-target, .invoice-print-target * { visibility: visible; }
          .invoice-print-target {
            position: absolute; inset: 0 auto auto 0; width: 100%; color: #000 !important;
            background: #fff !important; border: 0; padding: 1rem; overflow: visible;
          }
          .invoice-print-target * { color: #000 !important; }
        }
      `}</style>
      <h2 className="font-bold" dir="ltr">{invoice.number}</h2>
      <p>{copy.issued} <time dateTime={invoice.issuedAt}>{new Intl.DateTimeFormat(language, {
        dateStyle: "long", timeStyle: "short",
      }).format(new Date(invoice.issuedAt))}</time></p>
      {(["seller", "buyer"] as const).map((party) => {
        const handle = party === "seller" ? invoice.sellerUsername : invoice.buyerUsername;
        return (
          <div key={party}>
            <p>{copy[party]} · {invoice[party].legalName}{handle && <> · <bdi>@{handle}</bdi></>}</p>
            <p className="text-muted-foreground">{["line1", "line2", "postalCode", "city", "countryCode"]
              .map((field) => invoice[party].address?.[field as keyof InvoicePartySnapshot["address"]])
              .filter((value) => typeof value === "string" && value).join(", ")}</p>
          </div>
        );
      })}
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
      {invoice.fingerprint && <p className="text-xs">{copy.fingerprint} <bdi className="break-all font-mono">{invoice.fingerprint}</bdi></p>}
      {invoice.testnetProof && <p className="text-sm">
        {invoice.testnetProof.status === "confirmed"
          ? <>{copy.proofConfirmed} · {copy.ledger} <bdi>{invoice.testnetProof.ledger}</bdi></>
          : invoice.testnetProof.status === "unconfirmed" ? copy.proofUnconfirmed : copy.proofUnavailable}
      </p>}
    </article>
  );
}
