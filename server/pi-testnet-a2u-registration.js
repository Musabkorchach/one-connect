import { isDeepStrictEqual } from "node:util";
import { StrKey } from "@stellar/stellar-sdk";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { consentTestnetOrigin, consentAppId, registrationCampaign, registrationEndpoint } from "../lib/pi-testnet-a2u-consent.mjs";
import { consentDatabase } from "./pi-testnet-a2u-consent.js";

const walletField = "testnetWalletAddress";
const isWallet = (address) => typeof address === "string" && StrKey.isValidEd25519PublicKey(address);
const requestOptions = () => ({ redirect: "error", signal: AbortSignal.timeout(8000) });
function presence(value) {
  if (value === undefined) return "missing";
  if (value === null) return "null";
  if (value === "") return "empty";
  return isWallet(value) ? "present" : "invalid";
}

function grantedScopes(response) {
  const scopes = response?.credentials?.scopes;
  return Array.isArray(scopes) && scopes.every(scope => typeof scope === "string") ? scopes : null;
}

function scopeStatus(scopes, scope) {
  return !scopes ? "unreadable" : scopes.includes(scope) ? "granted" : "missing";
}

const handoffDurationMs = 5 * 60 * 1000;
const hashCode = (code) => createHash("sha256").update(code).digest("hex");

export function registerA2uRegistration({ app, settings, db, parseBody, authenticateSession, verifyFetch, horizonFetch, now = Date.now }) {
  if (settings.campaign !== registrationCampaign || db.databaseName !== consentDatabase) {
    throw new Error("Invalid database or campaign for Testnet registration.");
  }
  const consents = db.collection("a2u_testnet_consents");


  const { pilot } = settings;
  const exact = Boolean(settings.ownerPilot || pilot);
  function consentFilter(uid, grant) {
    if (pilot && !pilot.permits(uid) && !(grant && pilot.newcomer(uid))) throw new Error("Recipient denied.");
    if (settings.ownerPilot && uid !== settings.ownerUid) throw new Error("Owner required.");
    // Match the exact consent key created by registerA2uConsent, including field order.
    if (exact) return {
      _id: { campaign: registrationCampaign, uid },
      ...(pilot && { $expr: { $eq: ["$appId", consentAppId] } }),
      appId: consentAppId, consentedAt: { $type: "date" }, ...grant?.filter,
    };
    return { "_id.campaign": registrationCampaign, "_id.uid": uid, appId: consentAppId,
      consentedAt: { $type: "date" } };
  }

  async function readConsent(filter) {
    return consents.findOne(filter, {
      ...(exact && { collation: { locale: "simple" } }),
      projection: { identityRegistrationV1: 1, consentedAt: 1, [walletField]: 1, piScopeEvidence: 1, testnetWalletRegisteredAt: 1,
        walletVerificationStatus: 1, walletVerificationSource: 1, registrationCompletedAt: 1,
        registrationReason: 1, registrationAttempt: 1 }, readConcern: { level: "majority" }, maxTimeMS: 5000,
    });
  }

  // Deliberately return before registering any consent, handoff, index or write paths.
  if (settings.ownerMode) {
    app.post(registrationEndpoint + "/owner-check", authenticateSession, parseBody, async (req, res) => {
      const session = req.user;
      const token = req.body?.accessToken;
      if (!session.ownerCheck || session.verifiedPiUid !== settings.ownerUid || typeof token !== "string" ||
          hashCode(token) !== session.tokenDigest) return res.sendStatus(403);
      let me;
      try {
        const response = await verifyFetch("https://api.minepi.com/v2/me", {
          ...requestOptions(), headers: { Authorization: "Bearer " + token },
        });
        if (!response.ok) return res.sendStatus(403);
        me = await response.json();
      } catch { return res.sendStatus(503); }
      if (me?.uid !== settings.ownerUid || (me.app_id !== undefined && me.app_id !== settings.appId) ||
          (me.network !== undefined && me.network !== settings.network)) return res.sendStatus(403);
      const scopes = grantedScopes(me);
      const wallet = me.wallet_address;
      const sdk = ["missing","null","empty","invalid","present"].includes(req.body.sdkWalletPresence)
        ? req.body.sdkWalletPresence : "unknown";
      const comparable = sdk === "present" && isWallet(wallet) && session.walletDigest &&
        session.walletDigest === hashCode(session.sessionNonce + wallet) && typeof req.body.walletMismatch === "boolean";
      const match = comparable ? !req.body.walletMismatch : null;
      let exists = null;
      let reason = !scopes ? "SCOPES_UNREADABLE" :
        !["username","payments","wallet_address"].every(scope => scopes.includes(scope)) ? "PERMISSION_MISSING" :
        sdk === "invalid" || presence(wallet) === "invalid" ? "INVALID_ADDRESS" :
        !isWallet(wallet) ? "ADDRESS_UNAVAILABLE" :
        sdk === "present" && match !== true ? "ADDRESS_CONFLICT" : "WALLET_NETWORK_UNVERIFIED";
      if (reason === "WALLET_NETWORK_UNVERIFIED") {
        try {
          const account = await horizonFetch("https://api.testnet.minepi.com/accounts/" + wallet, requestOptions());
          if (account.status === 404) exists = false;
          else if (account.ok && (await account.json())?.account_id === wallet) exists = true;
        } catch { /* Unknown is distinct from a missing account. */ }
        if (exists !== true) reason = exists === false ? "ACCOUNT_ABSENT" : "TESTNET_UNAVAILABLE";
      }
      let row, read = false;
      try {
        row = await consents.findOne(consentFilter(me.uid), {
          projection: { _id: 0, piScopeEvidence: 1, registrationCompletedAt: 1 },
          readConcern: { level: "majority" }, maxTimeMS: 5000,
        });
        read = true;
      } catch { /* Keep live Pi observations separate from an unavailable database. */ }
      const history = row?.piScopeEvidence;
      const historical = key => !read || history?.source !== "pi_platform_me" ? null :
        history[key] === "granted" ? true : history[key] === "missing" ? false : null;
      const granted = key => scopes ? scopes.includes(key) : null;
      return res.json({
        USERNAME_GRANTED: granted("username"), PAYMENTS_GRANTED: granted("payments"),
        WALLET_PERMISSION_GRANTED: granted("wallet_address"), SDK_WALLET_PRESENT: sdk,
        PLATFORM_ME_WALLET_PRESENT: presence(wallet), SDK_ME_ADDRESS_MATCH: match,
        TESTNET_ACCOUNT_EXISTS: exists, WALLET_NETWORK_VERIFIED: false, WALLET_BINDING_VERIFIED: false,
        REGISTRATION_STATUS: "READ_ONLY", INCOMPLETE_REASON: reason, DATABASE_READBACK: read,
        EXISTING_CONSENT_FOUND: read ? Boolean(row) : null,
        HISTORICAL_PAYMENTS: historical("payments"), HISTORICAL_WALLET_PERMISSION: historical("walletAddress"),
        HISTORICAL_COMPLETION: read && row ? row.registrationCompletedAt instanceof Date : null,
      });
    });
    return;
  }

  // This namespace must never populate the scope/address fields consumed by payment runners.
  // Only legacy regression fixtures supply this option. Deployed settings always have a URI.
  const legacyFixture = !settings.ownerPilot && settings.legacyFixture === true && !settings.uri;
  const confirmations = new Map();
  // One fixed-roster instance. Reject overlapping submissions for the same UID.
  const submitting = new Set();
  const identityState = "RECIPIENT_IDENTITY_AND_CONSENT_VERIFIED";
  function savedIdentity(row) {
    const e = row?.identityRegistrationV1;
    const f = e?.flags;
    if (!e || e.source !== "pi_platform_me" || e.expectedAppId !== consentAppId ||
        e.expectedNetwork !== "Pi Testnet" ||
        (e.appClaimPresent ? e.appId !== consentAppId : e.appId !== undefined) ||
        (e.networkClaimPresent ? e.network !== "Pi Testnet" : e.network !== undefined) ||
        !(e.observedAt instanceof Date) || !(row.consentedAt instanceof Date) ||
        e.consentedAt?.valueOf() !== row.consentedAt.valueOf() || !/^[a-f0-9]{32}$/.test(e.attempt) ||
        f?.CONSENT_VERIFIED !== true || f.RECIPIENT_UID_VERIFIED !== true ||
        f.WALLET_NETWORK_VERIFIED !== false || f.WALLET_BINDING_VERIFIED !== false ||
        f.PAYMENT_DESTINATION_VERIFIED !== false || f.EXECUTION_AUTHORIZED !== false) return null;
    return e;
  }

  function identityComplete(e) {
    return e?.state === identityState && e.flags.IDENTITY_REGISTRATION_VERIFIED === true && e.flags.USERNAME_PERMISSION_GRANTED === true &&
      e.flags.PAYMENTS_PERMISSION_GRANTED === true && e.flags.WALLET_PERMISSION_GRANTED === true;
  }

  app.post(registrationEndpoint + "/identity", authenticateSession, parseBody, async (req, res) => {
    const fail = (code, state = "unavailable") => res.status(code).json({ state });
    const { verifiedPiUid: uid, tokenDigest, compareWallet, sessionNonce, walletDigest } = req.user;
    if (settings.ownerPilot && uid !== settings.ownerUid) return fail(403, "identity_mismatch");
    if (pilot && submitting.has(uid)) return fail(409);
    confirmations.delete(uid);
    if (pilot && ((!pilot.permits(uid) && !req.user.grant) || Object.hasOwn(req.body ?? {}, "uid") || Object.keys(req.query).length))
      return fail(403, "identity_mismatch");
    const token = req.body?.accessToken;
    if (!req.user.accountChecked || !compareWallet || typeof token !== "string" || !/^[!-~]{1,3900}$/.test(token) ||
        hashCode(token) !== tokenDigest) return fail(403, "identity_mismatch");
    if (settings.origin !== consentTestnetOrigin) return fail(403, "identity_mismatch");
    if (pilot) submitting.add(uid);
    try {
      const filter = consentFilter(uid, req.user.grant);
      const row = await readConsent(filter);
      if (!(row?.consentedAt instanceof Date) || !(row.consentedAt.valueOf() <= now()))
        return fail(403, "consent_missing");
      const response = await verifyFetch("https://api.minepi.com/v2/me", {
        ...requestOptions(), headers: { Authorization: "Bearer " + token },
      });
      if (!response.ok) return [401,403].includes(response.status)
        ? fail(403, "identity_mismatch") : fail(503);
      const me = await response.json();
      if (me?.uid !== uid || ((pilot || me.app_id !== undefined) && me.app_id !== consentAppId) ||
          (me.network !== undefined && me.network !== "Pi Testnet")) return fail(403, "identity_mismatch");
      const scopes = grantedScopes(me);
      if (!scopes) return fail(422, "scopes_unverified");
      const wallet = me.wallet_address;
      const sdk = req.body.sdkWalletPresence;
      if (!["missing", "empty", "null", "present", "invalid"].includes(sdk)) return fail(400);
      const conflict = sdk === "invalid" || presence(wallet) === "invalid" ||
        req.body.walletMismatch === true ||
        (walletDigest && hashCode(sessionNonce + wallet) !== walletDigest) ||
        (sdk === "present" && isWallet(wallet) && (!walletDigest || req.body.walletMismatch !== false)) ||
        (isWallet(wallet) && row[walletField] && row[walletField] !== wallet);
      const granted = scope => req.user.scopes.includes(scope) && scopes.includes(scope);
      const flags = {
        CONSENT_VERIFIED: true, RECIPIENT_UID_VERIFIED: true,
        USERNAME_PERMISSION_GRANTED: granted("username"),
        PAYMENTS_PERMISSION_GRANTED: granted("payments"),
        WALLET_PERMISSION_GRANTED: granted("wallet_address"),
        WALLET_ADDRESS_AVAILABLE: isWallet(wallet),
        WALLET_NETWORK_VERIFIED: false, WALLET_BINDING_VERIFIED: false,
        PAYMENT_DESTINATION_VERIFIED: false, EXECUTION_AUTHORIZED: false,
      };
      const state = !flags.USERNAME_PERMISSION_GRANTED ? "username_scope_missing" :
        !flags.PAYMENTS_PERMISSION_GRANTED ? "payments_scope_missing" :
        !flags.WALLET_PERMISSION_GRANTED ? "wallet_scope_missing" :
        conflict ? "wallet_unverified" : identityState;
      flags.IDENTITY_REGISTRATION_VERIFIED = state === identityState;
      const evidence = {
        attempt: randomBytes(16).toString("hex"), source: "pi_platform_me", observedAt: new Date(now()),
        consentedAt: row.consentedAt, expectedAppId: consentAppId, expectedNetwork: "Pi Testnet",
        ...(me.app_id !== undefined && { appId: me.app_id }),
        ...(me.network !== undefined && { network: me.network }),
        appClaimPresent: me.app_id !== undefined, networkClaimPresent: me.network !== undefined,
        walletPresence: presence(wallet), sdkPresence: sdk, state, flags,
      };
      if (pilot && state !== identityState) return fail(422, state);
      const previous = row.identityRegistrationV1;
      // Collapse consecutive equivalent observations. Preserve the first and most recent
      // attempt, count, and every transition. Never evict a prior entry at capacity.
      const comparable = item => {
        const copy = { ...item };
        for (const key of ["attempt", "observedAt", "firstObservedAt", "firstAttempt", "observations"])
          delete copy[key];
        return copy;
      };
      const repeat = previous !== undefined && isDeepStrictEqual(comparable(previous), comparable(evidence));
      if (repeat) {
        evidence.firstObservedAt = previous.firstObservedAt ?? previous.observedAt;
        evidence.firstAttempt = previous.firstAttempt ?? previous.attempt;
        evidence.observations = (previous.observations ?? 1) + 1;
      }
      const archive = previous !== undefined && !repeat;
      const match = { ...filter, consentedAt: row.consentedAt,
        ...(archive && { "identityRegistrationHistoryV1.63": { $exists: false } }),
        identityRegistrationV1: previous === undefined ? { $exists: false } : previous,
        [walletField]: row[walletField] === undefined ? { $exists: false } : row[walletField] };
      // Fixed field allowlist, no request-supplied update operators or insert fallback.
      if (pilot && req.user.expiresAt <= now()) return fail(401);
      const write = await consents.updateOne(match, {
        $set: { identityRegistrationV1: evidence },
        ...(archive && { $push: { identityRegistrationHistoryV1: previous } }),
      }, {
        ...(exact && { collation: { locale: "simple" } }),
        upsert: false, writeConcern: { w: "majority" },
      });
      if (!write.acknowledged || write.matchedCount !== 1) return fail(409);
      const saved = savedIdentity(await readConsent(filter));
      if (!isDeepStrictEqual(saved, evidence)) return fail(409);
      if (!identityComplete(saved)) return res.status(422).json({ state, flags });
      // One use, bound to this token and verified attempt. Never restore success from disk alone.
      const receipt = randomBytes(24).toString("hex");
      const entry = { receipt, tokenDigest, evidence, expires: now() + 60000 };
      confirmations.set(uid, entry);
      setTimeout(() => {
        if (confirmations.get(uid) === entry) confirmations.delete(uid);
      }, 60000).unref();
      return res.json({ state, flags, receipt });
    } catch { return fail(503); }
    finally { if (pilot) submitting.delete(uid); }
  });

  app.get(registrationEndpoint + "/diagnostics", authenticateSession, async (req, res) => {
    if (Object.keys(req.query).length) return res.sendStatus(400);
    try {
      const row = await readConsent(consentFilter(req.user.verifiedPiUid, req.user.grant));
      const identity = savedIdentity(row);
      const entry = confirmations.get(req.user.verifiedPiUid);
      const current = Boolean(identityComplete(identity) && entry && req.user.accountChecked &&
        entry.receipt === req.user.receipt && entry.expires > now() &&
        entry.tokenDigest === req.user.tokenDigest && isDeepStrictEqual(entry.evidence, identity) &&
        ["username", "payments", "wallet_address"].every(scope => req.user.scopes.includes(scope)));
      if (entry && entry.receipt === req.user.receipt) confirmations.delete(req.user.verifiedPiUid);
      const evidence = row?.piScopeEvidence;
      const validEvidence = evidence?.source === "pi_platform_me" && evidence.observedAt instanceof Date;
      const paymentsGranted = validEvidence && evidence.payments === "granted";
      const walletScopeGranted = validEvidence && evidence.walletAddress === "granted";
      return res.json({
        consent: row ? "CONSENT_SAVED" : "NOT_REGISTERED",
        ...(identity && { identityVerified: current }),
        payments: (legacyFixture ? paymentsGranted : Boolean(row && req.user.scopes.includes("payments"))) ? "PAYMENTS_GRANTED" : "PAYMENTS_NOT_VERIFIED",
        walletAddressPermission: (legacyFixture ? walletScopeGranted : Boolean(row && req.user.scopes.includes("wallet_address"))) ? "GRANTED" : "NOT_VERIFIED",
        wallet:
          row?.walletVerificationStatus === "UNVERIFIED" || row?.[walletField] ? "WALLET_VERIFICATION_PENDING" : "WALLET_ADDRESS_UNAVAILABLE",
        registration:
          row ? "REGISTRATION_INCOMPLETE" : "NOT_REGISTERED",
        handoffAvailable: Boolean(legacyFixture && row && settings.handoffKey),
      });
    } catch {
      return res.status(503).json({ registration: "VERIFICATION_ERROR" });
    }
  });

  if (!legacyFixture) return;

  app.post(registrationEndpoint + "/status", authenticateSession, async (req, res) => {
    try {
      const row = await readConsent(consentFilter(req.user.verifiedPiUid));
      if (!row) return res.status(403).json({ state: "consent_missing" });
      const evidence = row.piScopeEvidence;
      const permissionsSaved = evidence?.source === "pi_platform_me" &&
        evidence.payments === "granted" && evidence.walletAddress === "granted";
      return res.json({ state:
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
    const sdk = ["present", "missing", "empty", "null", "invalid"].includes(req.body?.sdkWalletPresence)
      ? req.body.sdkWalletPresence : "unknown";
    const trace = { sdk, me: "unread", binding: "UNVERIFIED", testnet: "not_checked",
      saved: false, readBack: false, reason: "unavailable" };
    const reply = (code, state) => {
      trace.reason = state;
      return res.status(code).json({ state });
    };
    try {
      if (typeof token !== "string" || !/^[!-~]{1,3900}$/.test(token)) return reply(400, "identity_mismatch");
      if (hashCode(token) !== req.user.tokenDigest) return reply(403, "identity_mismatch");
      const filter = consentFilter(uid);
      const row = await readConsent(filter);
      if (!row) return reply(403, "consent_missing");
      const observedAt = new Date();
      const identity = await verifyFetch("https://api.minepi.com/v2/me", {
        ...requestOptions(), headers: { Authorization: "Bearer " + token },
      });
      if (!identity.ok) {
        const body = await identity.json().catch(() => null);
        if ([body?.error, body?.error?.code, body?.code, body?.error_code].includes("missing_scope"))
          return reply(403, "missing_scope");
        return [401,403].includes(identity.status) ? reply(403, "identity_mismatch") : reply(503, "unavailable");
      }
      const me = await identity.json();
      if (me?.uid !== uid) return reply(403, "identity_mismatch");
      const scopes = grantedScopes(me);
      const wallet = me.wallet_address;
      trace.me = presence(wallet);
      trace.grants = {
        username: scopeStatus(scopes, "username"), payments: scopeStatus(scopes, "payments"),
        walletAddress: scopeStatus(scopes, "wallet_address"),
      };
      const attempt = randomBytes(16).toString("hex");
      const update = {
        piScopeEvidence: { source: "pi_platform_me", observedAt, ...trace.grants },
        registrationAttempt: attempt,
      };
      // Only a direct, same-UID Platform API response can supply an address.
      // SDK comparison is a veto, never evidence of ownership.
      let reason = !scopes ? "scopes_unverified" : !scopes.includes("username") ? "username_scope_missing" :
        !scopes.includes("payments") ? "payments_scope_missing" :
        !scopes.includes("wallet_address") ? "wallet_scope_missing" : null;
      if (!reason && (req.body.walletMismatch === true || sdk === "invalid" ||
          (req.user.walletDigest && hashCode(req.user.sessionNonce + wallet) !== req.user.walletDigest) ||
          (sdk === "present" && isWallet(wallet) && (!req.user.walletDigest || req.body.walletMismatch !== false))))
        reason = "wallet_unverified";
      if (!reason && !isWallet(wallet)) reason = trace.me === "invalid" ? "wallet_unverified" : "permissions_saved";
      if (!reason && row[walletField] && row[walletField] !== wallet) reason = "wallet_unverified";
      if (!reason) {
        // A public account on Testnet does not bind this UID to that network.
        trace.testnet = "failed";
        try {
          const account = await horizonFetch("https://api.testnet.minepi.com/accounts/" + wallet, requestOptions());
          if (account.status === 404) reason = "wallet_not_on_testnet";
          else if (!account.ok || (await account.json())?.account_id !== wallet) reason = "unavailable";
          else {
            trace.testnet = "passed";
            reason = "WALLET_NETWORK_UNVERIFIED";
          }
        } catch { reason = "unavailable"; }
      }
      // Compare and set both the observed version and the legacy wallet field.
      const match = { ...filter, registrationAttempt: row.registrationAttempt === undefined ? { $exists: false } : row.registrationAttempt,
        [walletField]: row[walletField] === undefined ? { $exists: false } : row[walletField] };
      // Never replace a historical address, verification record or completion timestamp.
      if (!row[walletField] && row.walletVerificationStatus !== "VERIFIED") {
        update.walletVerificationStatus = sdk === "present" || sdk === "invalid" || row[walletField] ||
          ["present", "invalid"].includes(trace.me) ? "UNVERIFIED" : "UNAVAILABLE";
      }
      update.registrationReason = reason ?? "WALLET_NETWORK_UNVERIFIED";
      update.registrationObservation = { sdk, me: trace.me, testnet: trace.testnet };
      const result = await consents.updateOne(match, { $set: update }, { writeConcern: { w: "majority" } });
      trace.saved = result.matchedCount === 1;
      const saved = await readConsent(filter);
      trace.readBack = saved?.registrationAttempt === attempt;
      if (!trace.saved || !trace.readBack) return reply(409, "unavailable");
      const state = update.registrationReason;
      return reply(["permissions_saved", "WALLET_NETWORK_UNVERIFIED"].includes(state) ? 200 :
        state === "unavailable" ? 503 : 422, state);
    } catch (error) {
      trace.failure = error?.name === "MongoServerError" ? "storage" : "verification_or_storage";
      if (Number.isSafeInteger(error?.code)) trace.code = error.code;
      return error?.code === 11000 ? reply(409, "wallet_in_use") : reply(503, "unavailable");
    } finally {
      console.info("A2U registration", JSON.stringify(trace));
    }
  });
}
