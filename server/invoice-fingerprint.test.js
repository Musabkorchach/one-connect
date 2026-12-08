import assert from "node:assert/strict";
import test from "node:test";
import { invoiceFingerprint } from "./account-invoices.js";

const syntheticInvoice = {
  number: "INV-00000000000000000001",
  issuedAt: "2026-01-01T10:00:00.000Z",
  status: "issued",
  asset: { kind: "fiat", code: "EUR", decimals: 2 },
  seller: { legalName: "Example Seller" },
  buyer: { legalName: "Example Buyer" },
  subtotalAtomic: "2800",
};

test("a synthetic invoice produces a stable 32-byte fingerprint", () => {
  const digest = invoiceFingerprint(syntheticInvoice);
  assert.equal(digest, "a7a3db0f7aaa469b0c2270f2fa9e25e811e0407732af180188dc14c42c038c00");
  assert.equal(Buffer.from(digest, "hex").length, 32);
  assert.equal(invoiceFingerprint(Object.fromEntries(Object.entries(syntheticInvoice).reverse())), digest);
  assert.notEqual(invoiceFingerprint({ ...syntheticInvoice, subtotalAtomic: "2801" }), digest);
});
