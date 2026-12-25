import { hash, invitationKeys } from "./a2u-replacement.js";
import { consentAppId, consentEndpoint, consentTestnetOrigin, registrationCampaign } from "../lib/pi-testnet-a2u-consent.mjs";

export const consentDatabase = "oneconnect_a2u_consent_testnet";

// Original positions come from the trusted five-person reference, never MongoDB order.
// A roster is immutable for the lifetime of the process. Drain before changing it.
function restrictedPolicy(env) {
  const invalid = () => { throw new Error("Invalid restricted pilot configuration."); };
  if (env.OWNER_DIAGNOSTIC_MODE !== "0" || env.OWNER_IDENTITY_PILOT_MODE !== "0" ||
      env.OWNER_DIAGNOSTIC_UID !== undefined || env.OWNER_DIAGNOSTIC_NETWORK !== "Pi Testnet" ||
      env.ONECONNECT_A2U_REGISTRATION_COMPLETION !== "1" || env.ONECONNECT_A2U_UID_HANDOFF_KEY !== undefined)
    invalid();
  let config;
  try { config = JSON.parse(env.A2U_RESTRICTED_PILOT); } catch { invalid(); }
  if (!config || typeof config !== "object") invalid();
  const { mode, original, owner, excluded, approved, replacement } = config;
  const valid = id => typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
  if (!Array.isArray(original) || original.length !== 5 || !original.every(valid) ||
      new Set(original).size !== 5 || original[0] !== owner) invalid();
  if (mode === "IDENTIFY" && Object.keys(config).length === 3)
    return Object.freeze({ mode, number: uid => original.indexOf(uid) + 1 });
  if (mode !== "REGISTER" || !original.includes(excluded) || excluded === owner ||
      !Array.isArray(approved) || !approved.length || approved.length > 4 ||
      new Set(approved).size !== approved.length ||
      (replacement !== undefined && (!valid(replacement) || original.includes(replacement))) ||
      !approved.every(id => valid(id) && id !== owner && id !== excluded &&
        (original.includes(id) || id === replacement))) invalid();
  return Object.freeze({
    mode, permits: uid => approved.includes(uid),
    canInvite: excluded === original[1] && replacement === undefined && approved.length === 3,
    roster: hash(JSON.stringify([original, owner, excluded, approved])),
    newcomer: uid => valid(uid) && !original.includes(uid),
  });
}

export function a2uConsentSettings(env) {
  if (env.ONECONNECT_DEPLOYMENT !== "a2u-consent-testnet") return null;
  const pilot = env.A2U_RESTRICTED_PILOT === undefined ? undefined : restrictedPolicy(env);
  const uri = env.ONECONNECT_A2U_CONSENT_MONGODB_URI;
  const campaign = env.ONECONNECT_A2U_CONSENT_CAMPAIGN;
  const registrationEnabled = env.ONECONNECT_A2U_REGISTRATION_COMPLETION === "1";
  const ownerMode = env.OWNER_DIAGNOSTIC_MODE === "1";
  // Both restricted modes pin the same server-side owner. Only the pilot can write.
  const ownerPilot = env.OWNER_IDENTITY_PILOT_MODE === "1";
  if (!["0", "1", undefined].includes(env.OWNER_IDENTITY_PILOT_MODE) ||
      !["0", "1", undefined].includes(env.OWNER_DIAGNOSTIC_MODE) ||
      (ownerPilot && (env.OWNER_DIAGNOSTIC_MODE !== "0" || env.ONECONNECT_A2U_UID_HANDOFF_KEY !== undefined)) ||
      (!ownerPilot && env.OWNER_DIAGNOSTIC_MODE === "0" && env.OWNER_DIAGNOSTIC_UID !== undefined) ||
      ((ownerMode || ownerPilot) && (!registrationEnabled || env.OWNER_DIAGNOSTIC_NETWORK !== "Pi Testnet" ||
        typeof env.OWNER_DIAGNOSTIC_UID !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(env.OWNER_DIAGNOSTIC_UID)))) {
    throw new Error("Invalid owner diagnostic settings.");
  }
  const handoffKey = env.ONECONNECT_A2U_UID_HANDOFF_KEY;
  if (env.ONECONNECT_A2U_CONSENT_APP_ID !== consentAppId ||
      !uri || env.MONGODB_URI || env.ONECONNECT_PRODUCTION_MONGODB_URI ||
      env.ONECONNECT_A2U_MONGODB_URI || env.ONECONNECT_A2U_ALLOW_CREATE ||
      typeof campaign !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(campaign) ||
      (registrationEnabled && campaign !== registrationCampaign) ||
      (handoffKey !== undefined && (!registrationEnabled || !/^[a-f0-9]{64}$/.test(handoffKey)))) {
    throw new Error("A2U consent requires a dedicated Testnet campaign and database.");
  }
  return { ...(pilot && { pilot }), inviteKeys: invitationKeys(env, pilot), uri, campaign, database: consentDatabase, origin: consentTestnetOrigin, registrationEnabled, handoffKey,
    ...((ownerMode || ownerPilot) && { ownerMode, ownerPilot, ownerUid: env.OWNER_DIAGNOSTIC_UID, network: env.OWNER_DIAGNOSTIC_NETWORK,
      appId: env.ONECONNECT_A2U_CONSENT_APP_ID }) };
}

export function registerA2uConsent({ app, settings, db, authenticateSession, parseBody }) {
  if (!settings) return;
  if (db.databaseName !== consentDatabase) throw new Error("Invalid database for Testnet consent.");
  const consents = db.collection("a2u_testnet_consents");
  app.post(consentEndpoint, (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (req.get("origin") !== settings.origin) return res.sendStatus(403);
    next();
  }, authenticateSession, parseBody, async (req, res) => {
    const uid = req.user?.verifiedPiUid;
    if (typeof uid !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) return res.sendStatus(403);
    if (req.body?.accept !== true) return res.sendStatus(400);

    const id = { campaign: settings.campaign, uid };
    try {
      try {
        await consents.updateOne({ _id: id }, {
          $setOnInsert: { consentedAt: new Date(), appId: consentAppId },
        }, { upsert: true, writeConcern: { w: "majority" } });
      } catch (error) {
        if (error.code !== 11000 || !await consents.findOne({ _id: id }, {
          projection: { _id: 1 }, readConcern: { level: "majority" },
        })) throw error;
      }
      const saved = await consents.findOne({ _id: id, appId: consentAppId, consentedAt: { $type: "date" } },
        { projection: { _id: 1 }, readConcern: { level: "majority" }, maxTimeMS: 5000 });
      if (!saved) return res.sendStatus(503);
      return res.json({ consented: true });
    } catch {
      return res.sendStatus(503);
    }
  });
}
