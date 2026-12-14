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
  const credentials = { scopes: ["username", "payments", "wallet_address"] };
  const identities = {
    first: { uid: "first", credentials: { ...credentials, token: "never-log" },
      user: { wallet_address: "fixture-value" } },
    second: { uid: "second" }, outsider: { uid: "outsider", wallet_address: address },
    "first-wallet": { uid: "first", wallet_address: address, credentials },
    "without-payments-scope": { uid: "first", wallet_address: address, credentials: { scopes: ["username", "wallet_address"] } },
    "without-wallet-scope": { uid: "first", credentials: { scopes: ["username", "payments"] } },
    "invalid-scope-list": { uid: "first", credentials: { scopes: null } },
    "second-wallet": { uid: "second", wallet_address: address, credentials },
    "missing-wallet": { uid: "first", wallet_address: missingAccount, credentials },
  };
  let writes = 0;
  let time = Date.now();
  let atlasUnavailable = false;
  let indexCreated = false;
  const app = createA2uConsentApp({
    settings: { registrationEnabled: true, campaign: registrationCampaign, origin: consentTestnetOrigin },
    now: () => time,
    db: { databaseName: consentDatabase, collection(name) {
      assert.equal(name, "a2u_testnet_consents");
      function record(filter) {
        assert.equal(filter["_id.campaign"], registrationCampaign);
        assert.equal(filter.appId, consentAppId);
        return rows.get(filter["_id.uid"]);
      }
      return {
        async findOne(filter) {
          if (atlasUnavailable) throw new Error("fixture Atlas error");
          return record(filter);
        },
        async createIndex(fields, options) {
          assert.deepEqual(fields, { appId: 1, "_id.campaign": 1, testnetWalletAddress: 1 });
          assert.equal(options.unique, true);
          indexCreated = true;
        },
        async updateOne(filter, update, options) {
          if (update.$set.piScopeEvidence) {
            const row = record(filter);
            assert.equal(options.upsert, undefined);
            if (!row) return { matchedCount: 0 };
            Object.assign(row, update.$set);
            return { matchedCount: 1 };
          }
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
      if (options.headers.Authorization === "Bearer scope-rejected") {
        return Response.json({ error: "missing_scope", error_message: "never-log" }, { status: 401 });
      }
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
  const complete = async (uid, accessToken, sdkWalletPresence) => post(registrationEndpoint + "/complete",
    { accessToken, wallet_address: missingAccount, sdkWalletPresence }, await session(uid));
  const diagnostics = (token, query = "", origin = consentTestnetOrigin) =>
    fetch(base + registrationEndpoint + "/diagnostics" + query, {
      headers: { Origin: origin, ...(token && { Authorization: "Bearer " + token }) },
    });
  const expected = async (response, code, state) => {
    assert.equal(response.status, code);
    assert.deepEqual(await response.json(), { state });
  };

  assert.equal((await post(consentEndpoint, { accept: true }, await session("outsider"))).status, 404);
  assert.equal((await post(registrationEndpoint + "/status", {}, await session("first"), "https://other.example")).status, 403);
  await expected(await status("outsider"), 403, "consent_missing");
  await expected(await complete("outsider", "outsider"), 403, "consent_missing");
  await expected(await status("first"), 200, "wallet_required");
  assert.equal((await diagnostics()).status, 401);
  assert.equal((await diagnostics(await session("first"), "?uid=second")).status, 400);
  assert.equal((await diagnostics(await session("first"), "", "https://other.example")).status, 403);
  const outsiderDiagnostic = await diagnostics(await session("outsider"));
  assert.equal(outsiderDiagnostic.status, 200);
  assert.deepEqual(await outsiderDiagnostic.json(), {
    consent: "NOT_REGISTERED", payments: "PAYMENTS_NOT_VERIFIED", walletAddressPermission: "NOT_VERIFIED",
    wallet: "WALLET_ADDRESS_UNAVAILABLE", registration: "NOT_REGISTERED", handoffAvailable: false,
  });
  const diagnosticSession = await session("first");
  const initial = await diagnostics(diagnosticSession);
  assert.equal(initial.headers.get("cache-control"), "no-store");
  assert.deepEqual(await initial.json(), {
    consent: "CONSENT_SAVED", payments: "PAYMENTS_NOT_VERIFIED", walletAddressPermission: "NOT_VERIFIED",
    wallet: "WALLET_ADDRESS_UNAVAILABLE", registration: "REGISTRATION_INCOMPLETE", handoffAvailable: false,
  });
  assert.equal((await diagnostics(diagnosticSession)).status, 401);
  const expired = await session("first");
  time += 60000;
  assert.equal((await diagnostics(expired)).status, 401);
  const unavailableSession = await session("first");
  atlasUnavailable = true;
  const unavailable = await diagnostics(unavailableSession);
  assert.equal(unavailable.status, 503);
  assert.deepEqual(await unavailable.json(), { registration: "VERIFICATION_ERROR" });
  atlasUnavailable = false;
  const consumedSession = await session("first");
  await expected(await post(registrationEndpoint + "/status", {}, consumedSession), 200, "wallet_required");
  assert.equal((await post(registrationEndpoint + "/complete",
    { accessToken: "first-wallet" }, consumedSession)).status, 401);
  await expected(await complete("first", "rejected"), 403, "identity_mismatch");
  await expected(await complete("first", "second-wallet"), 403, "identity_mismatch");
  await expected(await complete("first", "first"), 200, "permissions_saved");
  await expected(await status("first"), 200, "permissions_saved");
  const granted = await (await diagnostics(await session("first"))).json();
  assert.deepEqual(granted, {
    consent: "CONSENT_SAVED", payments: "PAYMENTS_GRANTED", walletAddressPermission: "GRANTED",
    wallet: "WALLET_ADDRESS_UNAVAILABLE", registration: "REGISTRATION_INCOMPLETE", handoffAvailable: false,
  });
  const other = await (await diagnostics(await session("second"))).json();
  assert.equal(other.payments, "PAYMENTS_NOT_VERIFIED");
  await expected(await complete("first", "without-payments-scope"), 422, "payments_scope_missing");
  assert.equal(rows.get("first").piScopeEvidence.payments, "missing");
  assert.equal(rows.get("first").piScopeEvidence.walletAddress, "granted");
  await expected(await complete("first", "without-wallet-scope"), 422, "wallet_scope_missing");
  await expected(await complete("first", "invalid-scope-list"), 422, "scopes_unverified");
  await expected(await complete("first", "scope-rejected"), 403, "missing_scope");
  const reports = diagnostic.mock.calls.map(call => JSON.parse(call.arguments[1]));
  assert.deepEqual(reports.map(({ status, walletScope, paymentsScope, usernameScope }) =>
    [status, walletScope, paymentsScope, usernameScope]), [
    [401, "unreadable", "unreadable", "unreadable"],
    [200, "granted", "granted", "granted"],
    [200, "granted", "granted", "granted"],
    [200, "granted", "missing", "granted"],
    [200, "missing", "granted", "granted"],
    [200, "unreadable", "unreadable", "unreadable"],
    [401, "unreadable", "unreadable", "unreadable"],
  ]);
  assert.equal(reports.at(-1).providerCode, "missing_scope");
  assert.ok(!JSON.stringify(reports).includes("never-log"));
  await expected(await complete("first", "missing-wallet"), 422, "wallet_not_on_testnet");
  for (const sdk of ["present", "missing", address]) {
    await expected(await complete("first", "first", sdk), 200, "permissions_saved");
    const logged = diagnostic.mock.calls.at(-1).arguments[1];
    const parsed = JSON.parse(logged);
    assert.equal(parsed.sdkWalletPresence, sdk === address ? undefined : sdk);
    assert.equal(parsed.serverWalletStatus, sdk === address ? undefined : "missing");
    assert.ok(!logged.includes(address) && !logged.includes("never-log"));
  }
  assert.equal(rows.get("first").piScopeEvidence.payments, "granted");
  assert.equal(rows.get("first").testnetWalletAddress, undefined);
  assert.equal(writes, 0);

  for (const response of await Promise.all([complete("first", "first-wallet", "missing"), complete("first", "first-wallet", "missing")])) {
    await expected(response, 200, "registered");
  }
  const successDiagnostic = JSON.parse(diagnostic.mock.calls.at(-1).arguments[1]);
  assert.equal(successDiagnostic.sdkWalletPresence, "missing");
  assert.equal(successDiagnostic.serverWalletStatus, "valid_address_present");
  await expected(await status("first"), 200, "registered");
  const completeState = await (await diagnostics(await session("first"))).json();
  assert.equal(completeState.registration, "REGISTRATION_COMPLETE");
  assert.equal(completeState.wallet, "WALLET_ADDRESS_VERIFIED");
  assert.ok(!JSON.stringify(completeState).includes(address));
  await expected(await complete("second", "second-wallet"), 409, "wallet_in_use");
  assert.equal(rows.size, 6);
  assert.equal(writes, 1);
  assert.equal(rows.get("first").testnetWalletAddress, address);
});
