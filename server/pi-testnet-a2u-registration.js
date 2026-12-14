import { StrKey } from "@stellar/stellar-sdk";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { consentAppId, registrationCampaign, registrationEndpoint } from "../lib/pi-testnet-a2u-consent.mjs";
import { consentDatabase } from "./pi-testnet-a2u-consent.js";

const walletField = "testnetWalletAddress";
const isWallet = (address) => typeof address === "string" && StrKey.isValidEd25519PublicKey(address);
const requestOptions = () => ({ redirect: "error", signal: AbortSignal.timeout(8000) });
const diagnosticFields = ["uid", "credentials", "credentials.scopes", "wallet_address", "walletAddress",
  "user.wallet_address", "user.walletAddress", "wallet.address"];

function grantedScopes(response) {
  const scopes = response?.credentials?.scopes;
  return Array.isArray(scopes) && scopes.every(scope => typeof scope === "string") ? scopes : null;
}

function scopeStatus(scopes, scope) {
  return !scopes ? "unreadable" : scopes.includes(scope) ? "granted" : "missing";
}

function logWalletResponse(status, response, sdkWalletPresence, providerCode) {
  const fields = diagnosticFields.filter(path => {
    let node = response;
    for (const key of path.split(".")) {
      if (!node || typeof node !== "object" || !Object.hasOwn(node, key)) return false;
      node = node[key];
    }
    return true;
  });
  const scopes = grantedScopes(response);
  console.info("A2U registration Pi wallet response", JSON.stringify({
    status, fields, walletScope: scopeStatus(scopes, "wallet_address"), paymentsScope: scopeStatus(scopes, "payments"),
    usernameScope: scopeStatus(scopes, "username"), ...(providerCode && { providerCode }),
    ...(sdkWalletPresence && {
      sdkWalletPresence,
      serverWalletStatus: !response ? "unreadable" : isWallet(response.wallet_address) ? "valid_address_present" :
        Object.hasOwn(response, "wallet_address") ? "invalid" : "missing",
    }),
  }));
}

const handoffDurationMs = 5 * 60 * 1000;
const hashCode = (code) => createHash("sha256").update(code).digest("hex");

export function registerA2uRegistration({ app, settings, db, parseBody, authenticateSession, verifyFetch, horizonFetch }) {
  if (settings.campaign !== registrationCampaign || db.databaseName !== consentDatabase) {
    throw new Error("Invalid database or campaign for Testnet registration.");
  }
  const consents = db.collection("a2u_testnet_consents");
  let walletIndex;

  function consentFilter(uid) {
    return { "_id.campaign": registrationCampaign, "_id.uid": uid, appId: consentAppId,
      consentedAt: { $type: "date" } };
  }

  async function readConsent(filter) {
    return consents.findOne(filter, {
      projection: { [walletField]: 1, piScopeEvidence: 1 }, readConcern: { level: "majority" }, maxTimeMS: 5000,
    });
  }

  app.get(registrationEndpoint + "/diagnostics", authenticateSession, async (req, res) => {
    if (Object.keys(req.query).length) return res.sendStatus(400);
    try {
      const row = await readConsent(consentFilter(req.user.verifiedPiUid));
      const evidence = row?.piScopeEvidence;
      const validEvidence = evidence?.source === "pi_platform_me" && evidence.observedAt instanceof Date;
      const paymentsGranted = validEvidence && evidence.payments === "granted";
      const walletScopeGranted = validEvidence && evidence.walletAddress === "granted";
      const walletLinked = isWallet(row?.[walletField]);
      return res.json({
        consent: row ? "CONSENT_SAVED" : "NOT_REGISTERED",
        payments: paymentsGranted ? "PAYMENTS_GRANTED" : "PAYMENTS_NOT_VERIFIED",
        walletAddressPermission: walletScopeGranted ? "GRANTED" : "NOT_VERIFIED",
        wallet: walletLinked ? "WALLET_ADDRESS_VERIFIED" : "WALLET_ADDRESS_UNAVAILABLE",
        registration: row && paymentsGranted && walletLinked ? "REGISTRATION_COMPLETE" :
          row ? "REGISTRATION_INCOMPLETE" : "NOT_REGISTERED",
        handoffAvailable: Boolean(row && settings.handoffKey),
      });
    } catch {
      return res.status(503).json({ registration: "VERIFICATION_ERROR" });
    }
  });

  app.post(registrationEndpoint + "/status", authenticateSession, async (req, res) => {
    try {
      const row = await readConsent(consentFilter(req.user.verifiedPiUid));
      if (!row) return res.status(403).json({ state: "consent_missing" });
      const evidence = row.piScopeEvidence;
      const permissionsSaved = evidence?.source === "pi_platform_me" &&
        evidence.payments === "granted" && evidence.walletAddress === "granted";
      return res.json({ state: isWallet(row[walletField]) ? "registered" :
        permissionsSaved ? "permissions_saved" : "wallet_required",
        ...(settings.handoffKey && { handoffAvailable: true }) });
    } catch {
      return res.status(503).json({ state: "unavailable" });
    }
  });

  if (settings.handoffKey) {
    const handoffs = db.collection("a2u_testnet_uid_handoffs");
    let expiryIndex;
    const operatorKey = Buffer.from(settings.handoffKey, "hex");
    function authenticateOperator(req, res, next) {
      const key = /^Bearer ([a-f0-9]{64})$/.exec(req.get("Authorization") ?? "")?.[1];
      if (req.get("Origin") || !key || !timingSafeEqual(Buffer.from(key, "hex"), operatorKey)) {
        return res.sendStatus(401);
      }
      next();
    }

    app.post(registrationEndpoint + "/handoff", authenticateSession, async (req, res) => {
      try {
        const uid = req.user.verifiedPiUid;
        if (!await readConsent(consentFilter(uid))) return res.status(403).json({ state: "consent_missing" });
        expiryIndex ??= handoffs.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
          .catch((error) => { expiryIndex = undefined; throw error; });
        await expiryIndex;
        const code = randomBytes(32).toString("base64url");
        await handoffs.insertOne({
          _id: hashCode(code), uid, appId: consentAppId, campaign: registrationCampaign,
          expiresAt: new Date(Date.now() + handoffDurationMs),
        }, { writeConcern: { w: "majority" } });
        return res.json({ code });
      } catch {
        return res.sendStatus(503);
      }
    });

    app.post(registrationEndpoint + "/handoff/redeem", authenticateOperator, parseBody, async (req, res) => {
      const code = req.body?.code;
      if (typeof code !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(code)) return res.sendStatus(400);
      try {
        const now = new Date();
        const proof = randomBytes(32).toString("base64url");
        const handoff = await handoffs.findOneAndUpdate({
          _id: hashCode(code), appId: consentAppId, campaign: registrationCampaign,
          expiresAt: { $gt: now }, redeemedAt: { $exists: false },
        }, { $set: { redeemedAt: now, proofHash: hashCode(proof), expiresAt: new Date(+now + handoffDurationMs) } },
        { returnDocument: "after", projection: { _id: 0, uid: 1 }, writeConcern: { w: "majority" } });
        if (!handoff || !await readConsent(consentFilter(handoff.uid))) return res.sendStatus(404);
        return res.json({ uid: handoff.uid, proof });
      } catch {
        return res.sendStatus(503);
      }
    });
  }

  app.post(registrationEndpoint + "/complete", authenticateSession, parseBody, async (req, res) => {
    const uid = req.user.verifiedPiUid;
    const token = req.body?.accessToken;
    const sdkWalletPresence = ["present", "missing"].includes(req.body?.sdkWalletPresence)
      ? req.body.sdkWalletPresence : undefined;
    if (typeof token !== "string" || !/^[!-~]{1,3900}$/.test(token)) return res.sendStatus(400);

    try {
      const filter = consentFilter(uid);
      const row = await readConsent(filter);
      if (!row) return res.status(403).json({ state: "consent_missing" });

      const identity = await verifyFetch("https://api.minepi.com/v2/me", {
        ...requestOptions(), headers: { Authorization: "Bearer " + token },
      });
      if (!identity.ok) {
        const reply = typeof identity.json === "function" ? await identity.json().catch(() => null) : null;
        const missingScope = [reply?.error, reply?.error?.code, reply?.code, reply?.error_code].includes("missing_scope");
        logWalletResponse(identity.status, null, sdkWalletPresence, missingScope ? "missing_scope" : undefined);
        if (missingScope) return res.status(403).json({ state: "missing_scope" });
        if (identity.status === 401 || identity.status === 403) {
          return res.status(403).json({ state: "identity_mismatch" });
        }
        return res.status(503).json({ state: "unavailable" });
      }
      let me;
      try {
        me = await identity.json();
      } catch {
        logWalletResponse(identity.status, null, sdkWalletPresence);
        return res.status(503).json({ state: "unavailable" });
      }
      if (me?.uid !== uid) {
        logWalletResponse(identity.status, me, sdkWalletPresence);
        return res.status(403).json({ state: "identity_mismatch" });
      }
      const wallet = me.wallet_address;
      const scopes = grantedScopes(me);
      const observedAt = new Date();
      const recorded = await consents.updateOne({ ...filter, $or: [
        { "piScopeEvidence.observedAt": { $lte: observedAt } },
        { "piScopeEvidence.observedAt": { $exists: false } },
      ] }, { $set: { piScopeEvidence: {
        source: "pi_platform_me",
        observedAt,
        payments: scopeStatus(scopes, "payments"),
        walletAddress: scopeStatus(scopes, "wallet_address"),
      } } }, { writeConcern: { w: "majority" } });
      if (!recorded.matchedCount) {
        if (!await readConsent(filter)) return res.status(403).json({ state: "consent_missing" });
        return res.status(409).json({ state: "unavailable" });
      }
      if (isWallet(row[walletField])) return res.json({ state: "registered" });
      const rejectedScope = !scopes ? "scopes_unverified" : !scopes.includes("payments") ? "payments_scope_missing" :
        !scopes.includes("wallet_address") ? "wallet_scope_missing" : null;
      if (rejectedScope) {
        logWalletResponse(identity.status, me, sdkWalletPresence);
        return res.status(422).json({ state: rejectedScope });
      }
      if (!isWallet(wallet)) {
        logWalletResponse(identity.status, me, sdkWalletPresence);
        if (wallet == null || wallet === "") return res.json({ state: "permissions_saved" });
        return res.status(422).json({ state: "wallet_unverified" });
      }
      if (sdkWalletPresence) logWalletResponse(identity.status, me, sdkWalletPresence);
      const account = await horizonFetch("https://api.testnet.minepi.com/accounts/" + wallet, requestOptions());
      if (account.status === 404) return res.status(422).json({ state: "wallet_not_on_testnet" });
      if (!account.ok || (await account.json())?.account_id !== wallet) {
        return res.status(503).json({ state: "unavailable" });
      }

      walletIndex ??= consents.createIndex({ appId: 1, "_id.campaign": 1, [walletField]: 1 }, {
        name: "unique_a2u_testnet_campaign_wallet", unique: true,
        partialFilterExpression: { [walletField]: { $type: "string" } },
      }).catch((error) => { walletIndex = undefined; throw error; });
      await walletIndex;
      try {
        const result = await consents.updateOne({ ...filter, [walletField]: { $exists: false } }, {
          $set: { [walletField]: wallet, testnetWalletRegisteredAt: new Date() },
        }, { writeConcern: { w: "majority" } });
        if (result.matchedCount || isWallet((await readConsent(filter))?.[walletField])) {
          return res.json({ state: "registered" });
        }
        return res.status(409).json({ state: "unavailable" });
      } catch (error) {
        if (error?.code !== 11000) throw error;
        if (isWallet((await readConsent(filter))?.[walletField])) return res.json({ state: "registered" });
        return res.status(409).json({ state: "wallet_in_use" });
      }
    } catch {
      return res.status(503).json({ state: "unavailable" });
    }
  });
}
