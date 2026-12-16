import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createA2uConsentApp } from "./pi-testnet-a2u-app.js";
import { consentDatabase } from "./pi-testnet-a2u-consent.js";
import { consentAppId, consentEndpoint, consentTestnetOrigin } from "../lib/pi-testnet-a2u-consent.mjs";

test("isolated consent allows only the registered origin and consumes its own session", async (t) => {
  const rows = new Map();
  const app = createA2uConsentApp({
    settings: { origin: consentTestnetOrigin, campaign: "fixture" },
    db: {
      databaseName: consentDatabase,
      collection(name) {
        assert.equal(name, "a2u_testnet_consents");
        return { async findOne({ _id }) { return rows.get(JSON.stringify(_id)); }, async updateOne({ _id }, { $setOnInsert }, { upsert }) {
          assert.deepEqual(_id, { campaign: "fixture", uid: "verified-uid" });
          assert.equal(upsert, true);
          const key = JSON.stringify(_id);
          if (!rows.has(key)) rows.set(key, $setOnInsert);
        } };
      },
    },
    async verifyFetch(url, options) {
      assert.equal(url, "https://api.minepi.com/v2/me");
      if (options.headers.Authorization !== "Bearer fixture-pi") return new Response(null, { status: 401 });
      return Response.json({ uid: "verified-uid" });
    },
  });
  const server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port;
  const post = (path, body, origin = consentTestnetOrigin, token) => fetch(base + path, {
    method: "POST",
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      ...(token && { Authorization: "Bearer " + token }),
    },
    body: JSON.stringify(body),
  });

  for (const path of ["/api/auth/verify", consentEndpoint]) {
    const response = await fetch(base + path, { method: "OPTIONS", headers: {
      Origin: consentTestnetOrigin,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization,content-type",
    } });
    assert.equal(response.status, 204);
    assert.equal(response.headers.get("access-control-allow-origin"), consentTestnetOrigin);
    assert.equal((await post(path, {}, "https://unregistered.example")).status, 403);
  }
  assert.equal((await fetch(base + "/health")).status, 200);
  assert.equal((await post("/api/auth/verify", { accessToken: "invalid" })).status, 401);
  assert.equal((await post(consentEndpoint, { accept: true }, consentTestnetOrigin, "regular-session")).status, 401);

  const getSession = async () => {
    const response = await post("/api/auth/verify", { accessToken: "fixture-pi" });
    assert.equal(response.status, 200);
    return (await response.json()).sessionToken;
  };
  const submit = (body, token) => post(consentEndpoint, body, consentTestnetOrigin, token);
  assert.equal((await submit({ accept: false }, await getSession())).status, 400);
  assert.equal(rows.size, 0);
  const token = await getSession();
  const saved = await submit({ accept: true, uid: "ignored" }, token);
  assert.deepEqual(await saved.json(), { consented: true });
  assert.equal((await submit({ accept: true }, token)).status, 401);
  assert.equal((await submit({ accept: true }, await getSession())).status, 200);
  assert.equal(rows.size, 1);
  assert.equal([...rows.values()][0].appId, consentAppId);
});

for (const mode of ["development", "production"]) {
  test(`JSON errors return fixed responses without logging the request in ${mode}`, async (t) => {
    const marker = "F4K3";
    const logs = [];
    t.mock.method(process.stderr, "write", (chunk) => {
      logs.push(String(chunk));
      return true;
    });
    const app = createA2uConsentApp({
      settings: { origin: consentTestnetOrigin, campaign: "fixture" },
      db: { databaseName: consentDatabase, collection: () => ({}) },
      async verifyFetch(_url, { headers }) {
        assert.equal(headers.Authorization, "Bearer fixture-pi");
        return Response.json({ uid: "fixture-uid" });
      },
    });
    app.set("env", mode);
    const server = app.listen(0, "127.0.0.1");
    t.after(() => new Promise(resolve => server.close(resolve)));
    await once(server, "listening");

    const base = "http://127.0.0.1:" + server.address().port;
    const headers = { Origin: consentTestnetOrigin, "Content-Type": "application/json" };
    for (const path of ["/api/auth/verify", consentEndpoint]) {
      const post = async (body) => {
        let token = marker;
        if (path === consentEndpoint) {
          const login = await fetch(base + "/api/auth/verify", {
            method: "POST", headers, body: JSON.stringify({ accessToken: "fixture-pi" }),
          });
          assert.equal(login.status, 200);
          ({ sessionToken: token } = await login.json());
        }
        return fetch(base + path, {
          method: "POST", headers: { ...headers, Authorization: "Bearer " + token }, body,
        });
      };
      const invalid = await post(`{"accessToken":"${marker}","broken":Z}`);
      assert.equal(invalid.status, 400);
      assert.deepEqual(await invalid.json(), { error: "Invalid JSON request body." });
      const large = await post(JSON.stringify({ accessToken: marker.repeat(1500) }));
      assert.equal(large.status, 413);
      assert.deepEqual(await large.json(), { error: "Request body is too large." });
    }

    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(logs, []);
  });
}

test("MongoDB startup failure exits with a fixed message and no connection details", async (t) => {
  const unavailableMongo = createServer(socket => socket.destroy());
  unavailableMongo.listen(0, "127.0.0.1");
  t.after(() => new Promise(resolve => unavailableMongo.close(resolve)));
  await once(unavailableMongo, "listening");
  const host = "127.0.0.1:" + unavailableMongo.address().port;
  const uri = `mongodb://fixture-user:fixture-password@${host}/${consentDatabase}?directConnection=true&serverSelectionTimeoutMS=500`;
  const entryPoint = fileURLToPath(new URL("./pi-testnet-a2u-server.js", import.meta.url));

  await assert.rejects(promisify(execFile)(process.execPath, [entryPoint], {
    cwd: tmpdir(),
    env: {
      SystemRoot: process.env.SystemRoot,
      NODE_ENV: "production",
      DOTENV_CONFIG_PATH: entryPoint + ".fixture-no-env",
      ONECONNECT_DEPLOYMENT: "a2u-consent-testnet",
      ONECONNECT_A2U_CONSENT_APP_ID: consentAppId,
      ONECONNECT_A2U_CONSENT_CAMPAIGN: "fixture",
      ONECONNECT_A2U_CONSENT_MONGODB_URI: uri,
    },
    timeout: 120000,
    windowsHide: true,
  }), (error) => {
    assert.equal(error.code, 1);
    assert.equal(error.stdout, "");
    assert.equal(error.stderr.trim(), "A2U consent Testnet API failed to start.");
    return true;
  });
});
