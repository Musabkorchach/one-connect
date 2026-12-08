import { createHash } from "node:crypto";
import { respondToBlockedWrite } from "./account-write-fence.js";

const draftKey = "connect.invoice-drafts";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const numberPattern = /^INV-[0-9A-F]{20}$/;
const amountPattern = /^(0|[1-9]\d{0,99})$/;
const validName = (value) => typeof value === "string" && value.trim().length > 0 && value.length <= 500;

function issueContent(draft) {
  const { content } = draft;
  const { asset, lines, seller, buyer } = content ?? {};
  if (content?.documentType !== "invoice" || !validName(seller?.legalName) || !validName(buyer?.legalName) ||
      !Array.isArray(lines) || !lines.length || lines.length > 100 ||
      asset?.kind !== "fiat" || !/^[A-Z]{3}$/.test(asset.code) ||
      !Number.isInteger(asset.decimals) || asset.decimals < 0 || asset.decimals > 18) return null;

  let subtotal = 0n;
  for (const line of lines) {
    if (!line || typeof line.description !== "string" || !line.description.trim() || line.description.length > 2000 ||
        typeof line.quantity !== "string" || line.quantity.length > 50 ||
        !/^(0|[1-9]\d*)(\.\d+)?$/.test(line.quantity) ||
        !Array.isArray(line.taxes) || line.taxes.length !== 0 ||
        ![line.unitPrice, line.netAmount].every((money) => money?.asset?.kind === "fiat" &&
          money.asset.code === asset.code && money.asset.decimals === asset.decimals &&
          typeof money.atomicAmount === "string" && amountPattern.test(money.atomicAmount))) return null;
    const [whole, fraction = ""] = line.quantity.split(".");
    const units = BigInt(whole + fraction);
    const scale = 10n ** BigInt(fraction.length);
    const net = (units * BigInt(line.unitPrice.atomicAmount) + scale / 2n) / scale;
    if (units === 0n || net.toString() !== line.netAmount.atomicAmount) return null;
    subtotal += net;
  }

  return {
    asset,
    seller,
    buyer,
    lines,
    ...(typeof content.notes === "string" && { notes: content.notes }),
    ...(content.paymentTerms && { paymentTerms: content.paymentTerms }),
    subtotalAtomic: subtotal.toString(),
  };
}

export function registerAccountInvoices({ app, privateData, writeAccount }) {
  const { state, owner, requirePrivateSession, checkActive } = privateData;

  app.get("/api/invoices/:number", requirePrivateSession, async (req, res, next) => {
    try {
      const number = req.params.number.toUpperCase();
      if (!numberPattern.test(number)) return res.status(400).json({ error: "Invalid invoice number" });
      const invoice = await state.findOne({ ...owner(req), key: `connect.issued-invoice.${number}` },
        { projection: { _id: 0, invoice: 1 } });
      if (!(await checkActive(req, res))) return;
      if (!invoice) return res.status(404).json({ error: "Invoice not found" });
      res.json(invoice.invoice);
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/invoices/issue", requirePrivateSession, async (req, res, next) => {
    const { draftId, expectedRevision } = req.body ?? {};
    if (typeof draftId !== "string" || !uuid.test(draftId) ||
        !Number.isSafeInteger(expectedRevision) || expectedRevision < 1 || expectedRevision >= Number.MAX_SAFE_INTEGER) {
      return res.status(400).json({ error: "Invalid draft reference" });
    }
    const account = owner(req);
    const hash = createHash("sha256").update(account.ownerAccountId).update(":").update(draftId).digest("hex");
    const number = `INV-${hash.slice(0, 20).toUpperCase()}`;
    const issuedKey = `connect.issued-invoice.${number}`;
    try {
      const result = await writeAccount(req.user.accountId, async (session) => {
        const previous = await state.findOne({ ...account, key: issuedKey }, { session });
        if (previous) return previous.draftId === draftId ? { invoice: previous.invoice } : { conflict: true };
        const record = await state.findOne({ ...account, key: draftKey }, { session });
        if (!record || record.revision !== expectedRevision) return { conflict: true };
        const draft = record.blob?.items?.find((item) => item?.id === draftId && item.status === "draft");
        const content = draft && issueContent(draft);
        if (!content) return { invalid: true };

        const now = new Date();
        const invoice = { number, issuedAt: now.toISOString(), status: "issued", ...content };
        await state.insertOne({ ...account, key: issuedKey, draftId, invoice }, { session });
        await state.updateOne({ ...account, key: draftKey, revision: expectedRevision }, {
          $pull: { "blob.items": { id: draftId } },
          $inc: { revision: 1 },
          $set: { updatedAt: now },
        }, { session });
        return { invoice };
      });
      if (result.conflict) return res.status(409).json({ error: "Draft changed. Reload before issuing." });
      if (result.invalid) return res.status(422).json({ error: "Draft is incomplete or unsupported." });
      res.json(result.invoice);
    } catch (error) {
      if (!respondToBlockedWrite(error, res)) next(error);
    }
  });
}
