import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { createA2uConsentApp } from "./pi-testnet-a2u-app.js";
import { consentDatabase } from "./pi-testnet-a2u-consent.js";
import { consentAppId, consentTestnetOrigin, registrationCampaign, registrationEndpoint } from "../lib/pi-testnet-a2u-consent.mjs";

test("a consented Pi session can issue a code only an authenticated operator can redeem once", async (t) => {
  const handoffKey = "a".repeat(64);
  const handoffs = new Map();
  const app = createA2uConsentApp({
    settings: { legacyFixture: true, registrationEnabled: true, campaign: registrationCampaign, origin: consentTestnetOrigin, handoffKey },
    db: { databaseName: consentDatabase, collection(name) {
      if (name === "a2u_testnet_consents") {
        return { async findOne(filter) {
          assert.equal(filter.appId, consentAppId);
          assert.equal(filter["_id.campaign"], registrationCampaign);
          return filter["_id.uid"] === "consented-user" ? {} : null;
        } };
      }
      assert.equal(name, "a2u_testnet_uid_handoffs");
      return {
        async createIndex(fields, options) {
          assert.deepEqual(fields, { expiresAt: 1 });
          assert.equal(options.expireAfterSeconds, 0);
        },
        async insertOne(row) {
          assert.match(row._id, /^[a-f0-9]{64}$/);
          handoffs.set(row._id, row);
        },
        async findOneAndUpdate(filter, update, options) {
          const row = handoffs.get(filter._id);
          if (!row || row.campaign !== filter.campaign || row.appId !== filter.appId ||
              row.expiresAt <= filter.expiresAt.$gt || row.redeemedAt) return null;
          assert.deepEqual(filter.redeemedAt, { $exists: false });
          assert.equal(options.returnDocument, "after");
          Object.assign(row, update.$set);
          return { uid: row.uid };
        },
      };
    } },
    async verifyFetch(url, options) {
      assert.equal(url, "https://api.minepi.com/v2/me");
      return Response.json({ uid: options.headers.Authorization.slice(7) });
    },
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const post = (path, body, token, origin) => fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }),
      ...(origin && { Origin: origin }) },
    body: JSON.stringify(body),
  });
  const session = async uid => {
    const response = await post("/api/auth/verify", { accessToken: uid }, null, consentTestnetOrigin);
    assert.equal(response.status, 200);
    return (await response.json()).sessionToken;
  };
  const issue = async uid => post(registrationEndpoint + "/handoff", {}, await session(uid), consentTestnetOrigin);
  const redeem = (code, key, origin) => post(registrationEndpoint + "/handoff/redeem", { code }, key, origin);

  assert.equal((await issue("other-user")).status, 403);
  const status = await post(registrationEndpoint + "/status", {}, await session("consented-user"), consentTestnetOrigin);
  assert.deepEqual(await status.json(), { state: "wallet_required", handoffAvailable: true });

  const issued = await issue("consented-user");
  assert.equal(issued.status, 200);
  const result = await issued.json();
  assert.deepEqual(Object.keys(result), ["code"]);
  assert.match(result.code, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(handoffs.has(result.code), false);
  assert.equal((await redeem(result.code, "b".repeat(64))).status, 401);
  assert.equal((await redeem(result.code, handoffKey, consentTestnetOrigin)).status, 401);
  const responses = await Promise.all([redeem(result.code, handoffKey), redeem(result.code, handoffKey)]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 404]);
  const redeemed = responses.find(response => response.ok);
  assert.equal(redeemed.headers.get("cache-control"), "no-store");
  const { uid, proof } = await redeemed.json();
  assert.equal(uid, "consented-user");
  assert.match(proof, /^[A-Za-z0-9_-]{43}$/);
  const redeemedRow = [...handoffs.values()].find(row => row.redeemedAt);
  assert.equal(redeemedRow.proofHash, createHash("sha256").update(proof).digest("hex"));
  assert.equal(redeemedRow.proof, undefined);

  const { code: expired } = await (await issue("consented-user")).json();
  for (const row of handoffs.values()) row.expiresAt = new Date(0);
  assert.equal((await redeem(expired, handoffKey)).status, 404);
});
