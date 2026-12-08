import { atomicToDecimal, decimalToAtomic } from "./amounts";
import type { InvoiceAsset, InvoiceLine } from "./types";

export type DraftLineForm = { id: string; description: string; quantity: string; price: string };

export function draftLineToForm(line: InvoiceLine): DraftLineForm {
  return {
    id: line.id,
    description: line.description,
    quantity: line.quantity,
    price: atomicToDecimal(line.unitPrice.atomicAmount, line.unitPrice.asset.decimals),
  };
}

export function draftLineFromForm(form: DraftLineForm, asset: InvoiceAsset, previous?: InvoiceLine): InvoiceLine {
  if (previous) {
    const original = draftLineToForm(previous);
    if (form.description === original.description && form.quantity === original.quantity && form.price === original.price) {
      return previous;
    }
  }

  const description = form.description.trim();
  const quantity = form.quantity.trim().replace(",", ".");
  const price = form.price.trim().replace(",", ".");
  if (!description || quantity.length > 50 || !/^(0|[1-9]\d*)(\.\d+)?$/.test(quantity)) {
    throw new Error("Invalid invoice line");
  }
  const [whole, fraction = ""] = quantity.split(".");
  const units = BigInt(whole + fraction);
  if (units === BigInt(0)) throw new Error("Quantity must be positive");

  const lineAsset = previous?.unitPrice.asset ?? asset;
  const unitAmount = decimalToAtomic(price, lineAsset.decimals);
  const divisor = BigInt("1" + "0".repeat(fraction.length));
  const product = units * BigInt(unitAmount);
  const net = ((product + divisor / BigInt(2)) / divisor).toString();
  if (unitAmount.length > 100 || net.length > 100) throw new Error("Invoice line amount is too large");

  return {
    id: form.id,
    description,
    quantity,
    unitCode: previous?.unitCode ?? "C62",
    unitPrice: { asset: lineAsset, atomicAmount: unitAmount },
    netAmount: { asset: lineAsset, atomicAmount: net },
    taxes: previous?.taxes ?? [],
  };
}
