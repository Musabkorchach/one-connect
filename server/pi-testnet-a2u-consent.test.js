import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { consentAppId, consentEndpoint, consentTestnetOrigin } from "../lib/pi-testnet-a2u-consent.mjs";
import { a2uConsentSettings, consentDatabase, registerA2uConsent } from "./pi-testnet-a2u-consent.js";
import { createVerifyPiLogin } from "./pi-login.js";

const env = {
  ONECONNECT_DEPLOYMENT: "a2u-consent-testnet",
  ONECONNECT_A2U_CONSENT_APP_ID: consentAppId,
  ONECONNECT_A2U_CONSENT_CAMPAIGN: "fixture-first",
  ONECONNECT_A2U_CONSENT_MONGODB_URI: "mongodb://127.0.0.1:1/" + consentDatabase,
};

async function fixture(t, configuration = env) {
  const app = express();
  const rows = new Map();
  const sessions = new Map();
  const count = { inserts: 0 };
  const db = { databaseName: consentDatabase, collection(name) {
    assert.equal(name, "a2u_testnet_consents");
    return {
      async updateOne({ _id }, { $setOnInsert }, options) {
        assert.deepEqual(options, { upsert: true, writeConcern: { w: "majority" } });
        const key = JSON.stringify(_id);
        if (!rows.has(key)) {
          count.inserts++;
          rows.set(key, { _id, ...$setOnInsert });
        }
      },
    };
  } };
  app.post("/api/auth/verify", express.json(), createVerifyPiLogin({
    db, emailUsersCollection: { updateOne: async () => {} }, users: new Map(), userSessions: sessions,
    normalizeMessagingUsername: (name) => name.toLowerCase(), bindAccounts: false,
    async verifyFetch(url, { headers }) {
      assert.equal(url, "https://api.minepi.com/v2/me");
      return new Response(JSON.stringify(headers.Authorization === "Bearer fixture-verified"
        ? { username: "fixture", uid: "pi-verified-fixture" }
        : { username: "fixture-without-uid" }));
    },
  }));
  registerA2uConsent({
    app, db, settings: a2uConsentSettings(configuration), parseBody: express.json(),
    authenticateSession(req, res, next) {
      const session = sessions.get(req.get("authorization")?.slice(7));
      if (!session || session.expiresAt <= Date.now()) return res.sendStatus(401);
      req.user = { verifiedPiUid: session.verifiedPiUid };
      next();
    },
  });
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = "http://127.0.0.1:" + server.address().port;
  async function login(accessToken) {
    const response = await fetch(url + "/api/auth/verify", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accessToken }),
    });
    assert.equal(response.status, 200);
    return (await response.json()).sessionToken;
  }
  function consent(session, body = { accept: true }, origin = consentTestnetOrigin) {
    return fetch(url + consentEndpoint, {
      method: "POST", headers: { "Content-Type": "application/json", origin, Authorization: "Bearer " + session },
      body: JSON.stringify(body),
    });
  }
  return { rows, count, consent, login, sessions };
}

test("records explicit consent using Pi's verified UID and only returns consent status", async (t) => {
  const fx = await fixture(t);
  const session = await fx.login("fixture-verified");
  assert.equal((await fx.consent(session, { accept: false })).status, 400);
  assert.equal(fx.rows.size, 0);
  const response = await fx.consent(session, { accept: true, uid: "forged" });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { consented: true });
  const [row] = fx.rows.values();
  assert.deepEqual(row._id, { campaign: "fixture-first", uid: "pi-verified-fixture" });
  assert.equal(row.appId, consentAppId);
  assert.ok(row.consentedAt instanceof Date);
});

test("rejects invalid and missing-UID sessions even with a UID in the body", async (t) => {
  const fx = await fixture(t);
  assert.equal((await fx.consent("invalid")).status, 401);
  const session = await fx.login("fixture-missing");
  assert.equal((await fx.consent(session, { accept: true, uid: "forged" })).status, 403);
  const expired = await fx.login("fixture-verified");
  fx.sessions.get(expired).expiresAt = 0;
  assert.equal((await fx.consent(expired)).status, 401);
  assert.equal(fx.rows.size, 0);
});

test("concurrent confirmations preserve the same consent and timestamp", async (t) => {
  const fx = await fixture(t);
  const session = await fx.login("fixture-verified");
  const results = await Promise.all([fx.consent(session), fx.consent(session)]);
  for (const result of results) assert.deepEqual(await result.json(), { consented: true });
  const [row] = fx.rows.values();
  assert.deepEqual(await (await fx.consent(session)).json(), { consented: true });
  assert.equal(fx.count.inserts, 1);
  assert.equal([...fx.rows.values()][0].consentedAt, row.consentedAt);
});

test("consent is disabled in Production by default and rejects a different origin or shared database configuration", async (t) => {
  const production = await fixture(t, { ...env, ONECONNECT_DEPLOYMENT: "production" });
  assert.equal((await production.consent(await production.login("fixture-verified"))).status, 404);
  assert.equal(production.rows.size, 0);
  assert.equal(a2uConsentSettings({}), null);
  assert.throws(() => a2uConsentSettings({ ...env, MONGODB_URI: "configured" }), /dedicated/);
  assert.throws(() => a2uConsentSettings({ ...env, ONECONNECT_A2U_CONSENT_APP_ID: "wrong" }), /dedicated/);
  assert.throws(() => registerA2uConsent({ settings: a2uConsentSettings(env), db: { databaseName: "oneconnect_production" } }), /Invalid database/);
  const testnet = await fixture(t);
  assert.equal((await testnet.consent(await testnet.login("fixture-verified"), { accept: true }, "https://oneconnect5891.pinet.com")).status, 403);
});
