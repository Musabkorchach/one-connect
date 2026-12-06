import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import { createA2uConsentApp } from "./pi-testnet-a2u-app.js";
import { consentDatabase } from "./pi-testnet-a2u-consent.js";
import {
  consentAppId, consentEndpoint, consentTestnetOrigin, registrationCampaign, registrationEndpoint,
} from "../lib/pi-testnet-a2u-consent.mjs";

test("completion reuses consent, verifies the same Pi identity and persists one unique wallet", async (t) => {
  const diagnostic = t.mock.method(console, "info", () => {});
  const address = Keypair.random().publicKey();
  const missingAccount = Keypair.random().publicKey();
  const consent = (uid) => ({ _id: { campaign: registrationCampaign, uid }, appId: consentAppId });
  const rows = new Map(["first", "second", "third", "fourth", "fifth", "sixth"].map(uid => [uid, consent(uid)]));
  const identities = {
    first: { uid: "first", credentials: { scopes: ["wallet_address"], token: "never-log" },
      user: { wallet_address: "fixture-value" } },
    second: { uid: "second" }, outsider: { uid: "outsider", wallet_address: address },
    "first-wallet": { uid: "first", wallet_address: address },
    "without-wallet-scope": { uid: "first", credentials: { scopes: ["username"] } },
    "invalid-scope-list": { uid: "first", credentials: { scopes: null } },
    "second-wallet": { uid: "second", wallet_address: address },
    "missing-wallet": { uid: "first", wallet_address: missingAccount },
  };
  let writes = 0;
  let indexCreated = false;
  const app = createA2uConsentApp({
    settings: { registrationEnabled: true, campaign: registrationCampaign, origin: consentTestnetOrigin },
    db: { databaseName: consentDatabase, collection(name) {
      assert.equal(name, "a2u_testnet_consents");
      function record(filter) {
        assert.equal(filter["_id.campaign"], registrationCampaign);
        assert.equal(filter.appId, consentAppId);
        return rows.get(filter["_id.uid"]);
      }
      return {
        async findOne(filter) { return record(filter); },
        async createIndex(fields, options) {
          assert.deepEqual(fields, { appId: 1, "_id.campaign": 1, testnetWalletAddress: 1 });
          assert.equal(options.unique, true);
          indexCreated = true;
        },
        async updateOne(filter, update, options) {
          assert.ok(indexCreated);
          assert.equal(options.upsert, undefined);
          assert.deepEqual(filter.testnetWalletAddress, { $exists: false });
          const row = record(filter);
          if (!row || row.testnetWalletAddress) return { matchedCount: 0 };
          if ([...rows.values()].some(entry => entry.testnetWalletAddress === update.$set.testnetWalletAddress)) {
            throw Object.assign(new Error(), { code: 11000 });
          }
          Object.assign(row, update.$set);
          writes++;
          return { matchedCount: 1 };
        },
      };
    } },
    async verifyFetch(url, options) {
      assert.equal(url, "https://api.minepi.com/v2/me");
      const identity = identities[options.headers.Authorization.slice(7)];
      return identity ? Response.json(identity) : new Response(null, { status: 401 });
    },
    async horizonFetch(url) {
      if (url.endsWith("/" + missingAccount)) return new Response(null, { status: 404 });
      assert.equal(url, "https://api.testnet.minepi.com/accounts/" + address);
      return Response.json({ account_id: address });
    },
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const post = (path, body, sessionToken, origin = consentTestnetOrigin) => fetch(base + path, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json",
      ...(sessionToken && { Authorization: "Bearer " + sessionToken }) },
    body: JSON.stringify(body),
  });
  const session = async uid => {
    const response = await post("/api/auth/verify", { accessToken: uid });
    assert.equal(response.status, 200);
    return (await response.json()).sessionToken;
  };
  const status = async uid => post(registrationEndpoint + "/status", {}, await session(uid));
  const complete = async (uid, accessToken) => post(registrationEndpoint + "/complete",
    { accessToken, wallet_address: missingAccount }, await session(uid));
  const expected = async (response, code, state) => {
    assert.equal(response.status, code);
    assert.deepEqual(await response.json(), { state });
  };

  assert.equal((await post(consentEndpoint, { accept: true }, await session("outsider"))).status, 404);
  assert.equal((await post(registrationEndpoint + "/status", {}, await session("first"), "https://other.example")).status, 403);
  await expected(await status("outsider"), 403, "consent_missing");
  await expected(await complete("outsider", "outsider"), 403, "consent_missing");
  await expected(await status("first"), 200, "wallet_required");
  await expected(await complete("first", "rejected"), 403, "identity_mismatch");
  await expected(await complete("first", "second-wallet"), 403, "identity_mismatch");
  await expected(await complete("first", "first"), 422, "wallet_unverified");
  await expected(await complete("first", "without-wallet-scope"), 422, "wallet_unverified");
  await expected(await complete("first", "invalid-scope-list"), 422, "wallet_unverified");
  assert.deepEqual(diagnostic.mock.calls.map(call => call.arguments), [
    ["A2U registration Pi wallet response", JSON.stringify({ status: 401, fields: [], walletScope: "unreadable" })],
    ["A2U registration Pi wallet response",
      JSON.stringify({ status: 200, fields: ["uid", "wallet_address"], walletScope: "unreadable" })],
    ["A2U registration Pi wallet response",
      JSON.stringify({ status: 200, fields: ["uid", "credentials", "credentials.scopes", "user.wallet_address"],
        walletScope: "granted" })],
    ["A2U registration Pi wallet response",
      JSON.stringify({ status: 200, fields: ["uid", "credentials", "credentials.scopes"], walletScope: "missing" })],
    ["A2U registration Pi wallet response",
      JSON.stringify({ status: 200, fields: ["uid", "credentials", "credentials.scopes"], walletScope: "unreadable" })],
  ]);
  await expected(await complete("first", "missing-wallet"), 422, "wallet_not_on_testnet");
  assert.equal(writes, 0);

  for (const response of await Promise.all([complete("first", "first-wallet"), complete("first", "first-wallet")])) {
    await expected(response, 200, "registered");
  }
  await expected(await status("first"), 200, "registered");
  await expected(await complete("second", "second-wallet"), 409, "wallet_in_use");
  assert.equal(rows.size, 6);
  assert.equal(writes, 1);
  assert.equal(rows.get("first").testnetWalletAddress, address);
});
