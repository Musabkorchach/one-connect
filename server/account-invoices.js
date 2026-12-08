import { createHash, randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import { identityBindingsCollection } from "./account-identity.js";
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

const keyForNumber = (number) => `connect.issued-invoice.${number}`;
const hashText = (value) => createHash("sha256").update(value).digest("hex");
const usernamePattern = /^[a-z0-9._-]{1,32}$/;
const shareTokenPattern = /^[a-f0-9]{64}$/;
const normalizeUsername = (value) => typeof value === "string" ? value.trim().replace(/^@/, "").toLowerCase() : "";
const issuedFilter = { "invoice.status": "issued" };
const isObjectId = (value) => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);

function canonicalInvoice(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalInvoice).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalInvoice(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function invoiceFingerprint(invoice) {
  return hashText(canonicalInvoice(invoice));
}

function forParticipant(record, accountId) {
  return {
    ...record.invoice,
    fingerprint: invoiceFingerprint(record.invoice),
    paid: Boolean(record.paidAt),
    canManage: record.ownerAccountId === accountId,
    buyerUsername: record.buyerUsername,
    sellerUsername: record.sellerUsername,
    shared: record.ownerAccountId === accountId && Boolean(record.shareHash),
  };
}

export async function registerAccountInvoices({ app, db, privateData, writeAccount, lookupTestnetProof }) {
  const { state, owner, requirePrivateSession, checkActive } = privateData;
  const bindings = db.collection(identityBindingsCollection);
  await Promise.all([
    state.createIndex({ ownerAccountId: 1, _id: -1 }, { name: "issued_invoice_owner", partialFilterExpression: issuedFilter }),
    state.createIndex({ buyerAccountId: 1, _id: -1 }, { name: "issued_invoice_buyer", partialFilterExpression: issuedFilter }),
    state.createIndex({ key: 1 }, { name: "issued_invoice_number", unique: true, partialFilterExpression: issuedFilter }),
    state.createIndex({ shareHash: 1 }, { name: "issued_invoice_share", unique: true,
      partialFilterExpression: { ...issuedFilter, shareHash: { $type: "string" } } }),
  ]);

  const buyerStillMatches = (buyer, username, session) =>
    bindings.findOne({ accountId: buyer.accountId, username, state: "active" }, { session, projection: { _id: 1 } });

  const participants = (req) => ({ $or: [owner(req), { buyerAccountId: req.user.accountId }] });
  const activeOwner = (record) => bindings.findOne({ accountId: record.ownerAccountId, state: "active" }, { projection: { _id: 1 } });
  const endpoint = (handler) => async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    res.set("Referrer-Policy", "no-referrer");
    try {
      await handler(req, res);
    } catch (error) {
      if (!respondToBlockedWrite(error, res)) next(error);
    }
  };

  app.get("/api/invoices", requirePrivateSession, endpoint(async (req, res) => {
    if (req.query.before !== undefined && !isObjectId(req.query.before)) {
      return res.status(400).json({ error: "Invalid page" });
    }
    const records = await state.find({
      ...issuedFilter, ...participants(req),
      ...(req.query.before && { _id: { $lt: new ObjectId(req.query.before) } }),
    }, { projection: {
      ownerAccountId: 1, "invoice.number": 1, "invoice.issuedAt": 1, "invoice.asset": 1,
      "invoice.subtotalAtomic": 1, "invoice.buyer.legalName": 1, "invoice.seller.legalName": 1, paidAt: 1,
    } }).sort({ _id: -1 }).limit(31).toArray();
    const page = records.slice(0, 30);
    const allowed = await Promise.all(page.map((record) =>
      record.ownerAccountId === req.user.accountId ? true : activeOwner(record)));
    if (!(await checkActive(req, res))) return;
    res.json({
      items: page.filter((_, index) => allowed[index]).map(({ invoice, ownerAccountId, paidAt }) => ({
        number: invoice.number, issuedAt: invoice.issuedAt, asset: invoice.asset,
        subtotalAtomic: invoice.subtotalAtomic, buyer: invoice.buyer.legalName, seller: invoice.seller.legalName,
        direction: ownerAccountId === req.user.accountId ? "sent" : "received", paid: Boolean(paidAt),
      })),
      before: records.length > 30 ? page.at(-1)._id.toHexString() : null,
    });
  }));

  app.get("/api/invoices/verify/:number", endpoint(async (req, res) => {
    const number = req.params.number.toUpperCase();
    if (!numberPattern.test(number)) return res.status(400).json({ error: "Invalid invoice number" });
    const record = await state.findOne({ ...issuedFilter, key: keyForNumber(number) });
    if (!record || !(await activeOwner(record))) return res.status(404).json({ error: "Invoice not found" });
    res.json({ number, fingerprint: invoiceFingerprint(record.invoice), fingerprintVersion: "sha256-json-v1" });
  }));

  app.post("/api/invoices/shared", endpoint(async (req, res) => {
    const { token } = req.body ?? {};
    if (typeof token !== "string" || !shareTokenPattern.test(token)) {
      return res.status(404).json({ error: "Invoice not found" });
    }
    const record = await state.findOne({ ...issuedFilter, shareHash: hashText(token) });
    if (!record || !(await activeOwner(record))) return res.status(404).json({ error: "Invoice not found" });
    res.json({ ...record.invoice, fingerprint: invoiceFingerprint(record.invoice), paid: Boolean(record.paidAt),
      buyerUsername: record.buyerUsername, sellerUsername: record.sellerUsername });
  }));

  app.get("/api/invoices/:number", requirePrivateSession, endpoint(async (req, res) => {
    const number = req.params.number.toUpperCase();
    if (!numberPattern.test(number)) return res.status(400).json({ error: "Invalid invoice number" });
    const record = await state.findOne({ ...issuedFilter, ...participants(req), key: keyForNumber(number) });
    if (!(await checkActive(req, res))) return;
    if (!record || (record.ownerAccountId !== req.user.accountId && !(await activeOwner(record)))) {
      return res.status(404).json({ error: "Invoice not found" });
    }
    const invoice = forParticipant(record, req.user.accountId);
    if (lookupTestnetProof) {
      invoice.testnetProof = await lookupTestnetProof(invoice.fingerprint);
      if (!(await checkActive(req, res))) return;
      if (record.ownerAccountId !== req.user.accountId && !(await activeOwner(record))) {
        return res.status(404).json({ error: "Invoice not found" });
      }
    }
    res.json(invoice);
  }));

  app.patch("/api/invoices/:number", requirePrivateSession, endpoint(async (req, res) => {
    const number = req.params.number.toUpperCase();
    const { action } = req.body ?? {};
    if (!numberPattern.test(number) || !["paid", "unpaid", "link", "revoke", "deliver"].includes(action)) {
      return res.status(400).json({ error: "Invalid action" });
    }

    const buyerUsername = action === "deliver" ? normalizeUsername(req.body.buyerUsername) : "";
    if (action === "deliver" && !usernamePattern.test(buyerUsername)) {
      return res.status(400).json({ error: "Invalid buyer username" });
    }
    const accountId = req.user.accountId;
    const buyer = buyerUsername
      ? await bindings.findOne({ username: buyerUsername, state: "active" }, { projection: { accountId: 1 } })
      : null;
    if (buyerUsername && (!buyer || buyer.accountId === accountId)) {
      return res.status(422).json({ code: "BUYER_UNAVAILABLE", error: "Buyer is unavailable" });
    }

    const token = action === "link" ? randomBytes(32).toString("hex") : null;
    const result = await writeAccount([accountId, buyer?.accountId], async (session) => {
      if (buyer && !(await buyerStillMatches(buyer, buyerUsername, session))) return { status: 422 };
      const match = { ...owner(req), key: keyForNumber(number), ...issuedFilter };
      const record = await state.findOne(match, { session });
      if (!record) return { status: 404 };
      if (action === "deliver" && record.buyerAccountId && record.buyerAccountId !== buyer.accountId) return { status: 409 };

      let update;
      switch (action) {
        case "paid": update = { $set: { paidAt: record.paidAt ?? new Date() } }; break;
        case "unpaid": update = { $unset: { paidAt: "" } }; break;
        case "link": update = { $set: { shareHash: hashText(token) } }; break;
        case "revoke": update = { $unset: { shareHash: "" } }; break;
        case "deliver": update = { $set: {
          buyerAccountId: buyer.accountId, buyerUsername, sellerUsername: record.sellerUsername || normalizeUsername(req.user.piUsername),
        } }; break;
      }
      const updated = await state.findOneAndUpdate(match, update, { session, returnDocument: "after" });
      return { invoice: forParticipant(updated, accountId) };
    });
    if (result.status === 422) return res.status(422).json({ code: "BUYER_UNAVAILABLE", error: "Buyer is unavailable" });
    if (result.status) return res.status(result.status).json({ error: "Invoice unavailable for this action" });
    res.json({ invoice: result.invoice, ...(token && { token }) });
  }));

  app.post("/api/invoices/issue", requirePrivateSession, async (req, res, next) => {
    const { draftId, expectedRevision, buyerUsername: requestedBuyer } = req.body ?? {};
    const buyerUsername = normalizeUsername(requestedBuyer);
    if (typeof draftId !== "string" || !uuid.test(draftId) ||
        !Number.isSafeInteger(expectedRevision) || expectedRevision < 1 || expectedRevision >= Number.MAX_SAFE_INTEGER) {
      return res.status(400).json({ error: "Invalid draft reference" });
    }
    if (requestedBuyer !== undefined && !usernamePattern.test(buyerUsername)) {
      return res.status(400).json({ error: "Invalid buyer username" });
    }
    const account = owner(req);
    const buyer = buyerUsername
      ? await bindings.findOne({ username: buyerUsername, state: "active" }, { projection: { accountId: 1 } })
      : null;
    if (buyerUsername && (!buyer || buyer.accountId === req.user.accountId)) {
      return res.status(422).json({ code: "BUYER_UNAVAILABLE", error: "Buyer is unavailable" });
    }
    const hash = createHash("sha256").update(account.ownerAccountId).update(":").update(draftId).digest("hex");
    const number = `INV-${hash.slice(0, 20).toUpperCase()}`;
    const issuedKey = keyForNumber(number);
    try {
      const result = await writeAccount([req.user.accountId, buyer?.accountId], async (session) => {
        const previous = await state.findOne({ ...account, key: issuedKey }, { session });
        if (previous) return previous.draftId === draftId ? { invoice: forParticipant(previous, req.user.accountId) } : { conflict: true };
        if (buyer && !(await buyerStillMatches(buyer, buyerUsername, session))) return { unavailable: true };
        const record = await state.findOne({ ...account, key: draftKey }, { session });
        if (!record || record.revision !== expectedRevision) return { conflict: true };
        const draft = Array.isArray(record.blob?.items) &&
          record.blob.items.find((item) => item?.id === draftId && item.status === "draft");
        const content = draft && issueContent(draft);
        if (!content) return { invalid: true };

        const now = new Date();
        const invoice = { number, issuedAt: now.toISOString(), status: "issued", ...content };
        const issued = { ...account, key: issuedKey, draftId, invoice,
          sellerUsername: normalizeUsername(req.user.piUsername),
          ...(buyer && { buyerAccountId: buyer.accountId, buyerUsername }),
        };
        await state.insertOne(issued, { session });
        await state.updateOne({ ...account, key: draftKey, revision: expectedRevision }, {
          $pull: { "blob.items": { id: draftId } },
          $inc: { revision: 1 },
          $set: { updatedAt: now },
        }, { session });
        return { invoice: forParticipant(issued, req.user.accountId) };
      });
      if (result.unavailable) return res.status(422).json({ code: "BUYER_UNAVAILABLE", error: "Buyer is unavailable" });
      if (result.conflict) return res.status(409).json({ error: "Draft changed. Reload before issuing." });
      if (result.invalid) return res.status(422).json({ error: "Draft is incomplete or unsupported." });
      res.json(result.invoice);
    } catch (error) {
      if (!respondToBlockedWrite(error, res)) next(error);
    }
  });
}
