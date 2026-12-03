import { randomBytes } from "node:crypto";
import express from "express";
import cors from "cors";
import { registerA2uConsent } from "./pi-testnet-a2u-consent.js";

export function createA2uConsentApp({ settings, db, verifyFetch = fetch }) {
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
    if (req.get("Origin") !== settings.origin) return res.sendStatus(403);
    next();
  });
  app.use(cors({
    origin: settings.origin,
    methods: ["POST"],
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
      const { uid } = await response.json();
      if (typeof uid !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) return res.sendStatus(401);
      const sessionToken = randomBytes(32).toString("hex");
      sessions.set(sessionToken, uid);
      setTimeout(() => sessions.delete(sessionToken), 60000).unref();
      res.json({ sessionToken });
    } catch {
      res.sendStatus(503);
    }
  });

  registerA2uConsent({
    app, settings, db, parseBody,
    authenticateSession(req, res, next) {
      const authorization = req.get("Authorization");
      if (!authorization?.startsWith("Bearer ")) return res.sendStatus(401);
      const token = authorization.slice(7);
      const verifiedPiUid = sessions.get(token);
      if (!verifiedPiUid) return res.sendStatus(401);
      sessions.delete(token);
      req.user = { verifiedPiUid };
      next();
    },
  });
  return app;
}
