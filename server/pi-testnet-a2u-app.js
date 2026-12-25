import { createHash, randomBytes } from "node:crypto";
import { registerReplacement } from "./a2u-replacement.js";
import express from "express";
import cors from "cors";
import { registerA2uConsent } from "./pi-testnet-a2u-consent.js";
import { registerA2uRegistration } from "./pi-testnet-a2u-registration.js";
import { registrationEndpoint, consentAppId, consentTestnetOrigin } from "../lib/pi-testnet-a2u-consent.mjs";

export function createA2uConsentApp({ settings, db, verifyFetch = fetch, horizonFetch = fetch, now = Date.now }) {
  settings = Object.freeze({ ...settings });
  if (settings.ownerPilot !== undefined && typeof settings.ownerPilot !== "boolean")
    throw new Error("Invalid pilot mode.");
  if (settings.ownerPilot && (settings.ownerMode || settings.legacyFixture || settings.handoffKey !== undefined))
    throw new Error("Conflicting pilot settings.");
  const { pilot } = settings;
  // Never mount public consent/registration if a deployed pilot loses its configuration.
  if (settings.uri && !pilot && !settings.ownerMode && !settings.ownerPilot)
    throw new Error("Restricted registration mode required.");
  if (pilot && (settings.ownerMode || settings.ownerPilot || settings.legacyFixture ||
      settings.handoffKey !== undefined || !settings.registrationEnabled || settings.origin !== consentTestnetOrigin ||
      !["REGISTER", "IDENTIFY"].includes(pilot.mode))) throw new Error("Invalid restricted mode.");
  const ownerOnly = settings.ownerMode || settings.ownerPilot;
  if (ownerOnly && (!settings.registrationEnabled || settings.appId !== consentAppId ||
      settings.network !== "Pi Testnet" || settings.origin !== consentTestnetOrigin ||
      typeof settings.ownerUid !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(settings.ownerUid))) {
    throw new Error("Owner diagnostics unavailable.");
  }
  const app = express();
  const sessions = new Map();
  const parseJson = express.json({ limit: "4kb" });
  function parseBody(req, res, next) {
    parseJson(req, res, (error) => {
      if (!error) return next();
      if (error.type === "entity.too.large") {
        return res.status(413).json({ error: "Request body is too large." });
      }
      return res.status(400).json({ error: "Invalid JSON request body." });
    });
  }

  app.get("/health", (_req, res) => res.sendStatus(200));
  app.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (settings.legacyFixture === true && !settings.uri && !settings.ownerMode && settings.registrationEnabled && settings.handoffKey && req.method === "POST" &&
        req.path === registrationEndpoint + "/handoff/redeem" && !req.get("Origin")) return next();
    if (req.get("Origin") !== settings.origin) return res.sendStatus(403);
    next();
  });
  app.use(cors({
    origin: settings.origin,
    methods: settings.registrationEnabled ? ["GET", "POST"] : ["POST"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }));

  const identify = pilot?.mode === "IDENTIFY";
  const replacement = settings.inviteKeys && registerReplacement({app,db,settings,verifyFetch,parseBody,now});
  app.post(identify ? registrationEndpoint + "/identify" : "/api/auth/verify", parseBody, async (req, res) => {
    if (pilot && (Object.keys(req.query).length || Object.hasOwn(req.body ?? {}, "uid") ||
        (identify && Object.keys(req.body ?? {}).length !== 1))) return res.sendStatus(400);
    const accessToken = req.body?.accessToken;
    if (typeof accessToken !== "string" || !accessToken) return res.sendStatus(400);
    try {
      const response = await verifyFetch("https://api.minepi.com/v2/me", {
        headers: { Authorization: "Bearer " + accessToken },
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      if (response.status === 401 || response.status === 403) return res.sendStatus(401);
      if (!response.ok) return res.sendStatus(503);
      const identity = await response.json();
      const { uid, wallet_address } = identity;
      if (((pilot || identity.app_id !== undefined) && identity.app_id !== consentAppId) ||
           (identity.network !== undefined && identity.network !== "Pi Testnet")) return res.sendStatus(403);
      if (ownerOnly && uid !== settings.ownerUid) return res.sendStatus(403);
      if (typeof uid !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) return res.sendStatus(401);
      if (identify) {
        const recipient = pilot.number(uid);
        return recipient ? res.json({ recipient }) : res.sendStatus(403);
      }
      const grant = pilot && !pilot.permits(uid) ? await replacement?.(uid) : undefined;
      if (pilot && !pilot.permits(uid) && !grant) return res.sendStatus(403);
      const sessionToken = randomBytes(32).toString("hex");
      const digest = value => createHash("sha256").update(value).digest("hex");
      const walletDigest = settings.registrationEnabled && req.body.compareWallet === true &&
        typeof wallet_address === "string" && wallet_address ? digest(sessionToken + wallet_address) : undefined;
      const accountChecked = req.body.accountProof !== undefined;
      if (accountChecked && req.body.accountProof !== digest(accessToken + ":" + uid))
        return res.sendStatus(403);
      sessions.set(sessionToken, {
        uid, accountChecked, grant,
        scopes: Array.isArray(identity.credentials?.scopes) &&
          identity.credentials.scopes.every(scope => typeof scope === "string") ? identity.credentials.scopes : [],
        receipt: typeof req.body.receipt === "string" ? req.body.receipt : undefined,
        compareWallet: req.body.compareWallet === true,
        ownerCheck: settings.ownerMode && req.body.compareWallet === true,
        tokenDigest: digest(accessToken), walletDigest, expiresAt: now() + 60000,
      });
      setTimeout(() => sessions.delete(sessionToken), 60000).unref();
      res.json({ sessionToken, walletDigest, ...(settings.ownerMode && { ownerReadOnly: true }) });
    } catch {
      res.sendStatus(503);
    }
  });

  async function authenticateSession(req, res, next) {
    const authorization = req.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) return res.sendStatus(401);
    const token = authorization.slice(7);
    const session = sessions.get(token);
    if (!session) return res.sendStatus(401);
    sessions.delete(token);
    if (pilot && !pilot.permits(session.uid)) {
      try {
        const grant = session.grant && await replacement?.(session.uid);
        if (!grant || grant.invitationConsentV1.approval !== session.grant.invitationConsentV1.approval)
          return res.sendStatus(403);
      } catch { return res.sendStatus(503); }
    }
    if (ownerOnly && session.uid !== settings.ownerUid) return res.sendStatus(403);
    if (session.expiresAt <= now()) return res.sendStatus(401);
    req.user = {
      grant: session.grant, expiresAt: session.expiresAt, accountChecked: session.accountChecked, compareWallet: session.compareWallet,
      verifiedPiUid: session.uid, ownerCheck: session.ownerCheck, scopes: session.scopes,
      receipt: session.receipt, tokenDigest: session.tokenDigest,
      walletDigest: session.walletDigest, sessionNonce: token,
    };
    next();
  }

  if (identify) return app;
  const routes = { now, app, settings, db, parseBody, authenticateSession };
  if (settings.registrationEnabled) {
    registerA2uRegistration({ ...routes, verifyFetch, horizonFetch });
  } else {
    registerA2uConsent(routes);
  }
  return app;
}
