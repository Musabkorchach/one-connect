"use client";

import { atomicToDecimal } from "@/lib/connect/invoicing/amounts";
import { draftLineFromForm, type DraftLineForm } from "@/lib/connect/invoicing/draft-lines";
import type { InvoiceAsset, InvoiceLine } from "@/lib/connect/invoicing/types";

const en = {
  title: "Invoice lines", description: "Description", quantity: "Quantity",
  price: "Unit price before tax", amount: "Line amount before tax",
  add: "Add a line", remove: "Remove line", subtotal: "Subtotal before tax",
  invalid: "Check the description, quantity and unit price on each line.",
};
export function invoiceLineCopy(language: string): typeof en {
  if (language === "ar") return {
    title: "بنود الفاتورة", description: "الوصف", quantity: "الكمية",
    price: "سعر الوحدة قبل الضريبة", amount: "مبلغ البند قبل الضريبة",
    add: "إضافة بند", remove: "حذف البند", subtotal: "المجموع قبل الضريبة",
    invalid: "تحقق من الوصف والكمية وسعر الوحدة لكل بند.",
  };
  if (language === "fr") return {
    title: "Lignes de facture", description: "Description", quantity: "Quantité",
    price: "Prix unitaire HT", amount: "Montant de la ligne HT",
    add: "Ajouter une ligne", remove: "Supprimer la ligne", subtotal: "Sous-total HT",
    invalid: "Vérifiez la description, la quantité et le prix unitaire de chaque ligne.",
  };
  return en;
}

export function InvoiceDraftLines({ language, asset, lines, previousLines, disabled, onChange }: {
  language: string;
  asset: InvoiceAsset;
  lines: DraftLineForm[];
  previousLines: InvoiceLine[];
  disabled: boolean;
  onChange: (lines: DraftLineForm[]) => void;
}) {
  const copy = invoiceLineCopy(language);
  const calculated = lines.map((line) => {
    try {
      return draftLineFromForm(line, asset, previousLines.find((item) => item.id === line.id));
    } catch {
      return null;
    }
  });
  const comparable = calculated.every((item) => item && item.netAmount.asset.code === asset.code &&
    item.netAmount.asset.decimals === asset.decimals &&
    (item.netAmount.asset.kind === "fiat" ? asset.kind === "fiat" :
      asset.kind === "native" && item.netAmount.asset.network === asset.network));
  const subtotal = comparable && lines.length > 0
    ? calculated.reduce((total, item) => total + BigInt(item?.netAmount.atomicAmount ?? "0"), BigInt(0))
    : null;
  const input = "block w-full rounded-xl border border-border bg-card p-3";

  return (
    <fieldset disabled={disabled} className="space-y-4 rounded-2xl border border-border p-4">
      <legend className="px-2 text-lg font-semibold">{copy.title}</legend>
      {lines.map((line, index) => {
        const amount = calculated[index]?.netAmount;
        const lineAsset = previousLines.find((item) => item.id === line.id)?.unitPrice.asset ?? asset;
        return (
          <fieldset key={line.id} className="space-y-3 rounded-xl border border-border p-3">
            <legend className="px-1 text-sm">{copy.title} {index + 1}</legend>
            {(["description", "quantity", "price"] as const).map((field) => (
              <label key={field} className="block space-y-1 text-sm">
                <span>{copy[field]}{field === "price" ? ` (${lineAsset.code})` : ""}</span>
                <input className={input} value={line[field]}
                  inputMode={field === "description" ? "text" : "decimal"}
                  maxLength={field === "description" ? 2000 : field === "quantity" ? 50 : 100}
                  onChange={(event) => onChange(lines.map((item) =>
                    item.id === line.id ? { ...item, [field]: event.target.value } : item))} />
              </label>
            ))}
            {amount && <p className="text-sm">{copy.amount} <b dir="ltr">
              {atomicToDecimal(amount.atomicAmount, amount.asset.decimals)} {amount.asset.code}
            </b></p>}
            <button type="button" className="text-sm text-destructive"
              onClick={() => onChange(lines.filter((item) => item.id !== line.id))}>{copy.remove}</button>
          </fieldset>
        );
      })}
      <button type="button" disabled={lines.length >= 100} className="rounded-xl border border-border px-3 py-2 text-sm disabled:opacity-50"
        onClick={() => onChange([...lines, { id: crypto.randomUUID(), description: "", quantity: "1", price: "" }])}>
        {copy.add}
      </button>
      {subtotal !== null && <p className="text-sm">{copy.subtotal} <b dir="ltr">
        {atomicToDecimal(subtotal.toString(), asset.decimals)} {asset.code}
      </b></p>}
    </fieldset>
  );
}
