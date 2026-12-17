import { createHash, randomBytes } from "node:crypto";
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

  app.post("/api/auth/verify", parseBody, async (req, res) => {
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
      if ((identity.app_id !== undefined && identity.app_id !== consentAppId) ||
           (identity.network !== undefined && identity.network !== "Pi Testnet")) return res.sendStatus(403);
      if (ownerOnly && uid !== settings.ownerUid) return res.sendStatus(403);
      if (typeof uid !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) return res.sendStatus(401);
      const sessionToken = randomBytes(32).toString("hex");
      const digest = value => createHash("sha256").update(value).digest("hex");
      const walletDigest = settings.registrationEnabled && req.body.compareWallet === true &&
        typeof wallet_address === "string" && wallet_address ? digest(sessionToken + wallet_address) : undefined;
      const accountChecked = req.body.accountProof !== undefined;
      if (accountChecked && req.body.accountProof !== digest(accessToken + ":" + uid))
        return res.sendStatus(403);
      sessions.set(sessionToken, {
        uid, accountChecked,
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

  function authenticateSession(req, res, next) {
    const authorization = req.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) return res.sendStatus(401);
    const token = authorization.slice(7);
    const session = sessions.get(token);
    if (!session) return res.sendStatus(401);
    sessions.delete(token);
    if (ownerOnly && session.uid !== settings.ownerUid) return res.sendStatus(403);
    if (session.expiresAt <= now()) return res.sendStatus(401);
    req.user = {
      accountChecked: session.accountChecked, compareWallet: session.compareWallet,
      verifiedPiUid: session.uid, ownerCheck: session.ownerCheck, scopes: session.scopes,
      receipt: session.receipt, tokenDigest: session.tokenDigest,
      walletDigest: session.walletDigest, sessionNonce: token,
    };
    next();
  }

  const routes = { app, settings, db, parseBody, authenticateSession };
  if (settings.registrationEnabled) {
    registerA2uRegistration({ ...routes, verifyFetch, horizonFetch });
  } else {
    registerA2uConsent(routes);
  }
  return app;
}
