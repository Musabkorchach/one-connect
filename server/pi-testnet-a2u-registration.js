import { StrKey } from "@stellar/stellar-sdk";
import { consentAppId, registrationCampaign, registrationEndpoint } from "../lib/pi-testnet-a2u-consent.mjs";
import { consentDatabase } from "./pi-testnet-a2u-consent.js";

const walletField = "testnetWalletAddress";
const isWallet = (address) => typeof address === "string" && StrKey.isValidEd25519PublicKey(address);
const requestOptions = () => ({ redirect: "error", signal: AbortSignal.timeout(8000) });
const diagnosticFields = ["uid", "credentials", "credentials.scopes", "wallet_address", "walletAddress",
  "user.wallet_address", "user.walletAddress", "wallet.address"];

function logWalletResponse(status, response) {
  const fields = diagnosticFields.filter(path => {
    let node = response;
    for (const key of path.split(".")) {
      if (!node || typeof node !== "object" || !Object.hasOwn(node, key)) return false;
      node = node[key];
    }
    return true;
  });
  const scopes = response?.credentials?.scopes;
  const walletScope = Array.isArray(scopes) && scopes.every(scope => typeof scope === "string")
    ? (scopes.includes("wallet_address") ? "granted" : "missing")
    : "unreadable";
  console.info("A2U registration Pi wallet response", JSON.stringify({ status, fields, walletScope }));
}

export function registerA2uRegistration({ app, settings, db, parseBody, authenticateSession, verifyFetch, horizonFetch }) {
  if (settings.campaign !== registrationCampaign || db.databaseName !== consentDatabase) {
    throw new Error("Invalid database or campaign for Testnet registration.");
  }
  const consents = db.collection("a2u_testnet_consents");
  let walletIndex;

  function consentFilter(uid) {
    return { "_id.campaign": registrationCampaign, "_id.uid": uid, appId: consentAppId,
      consentedAt: { $type: "date" } };
  }

  async function readConsent(filter) {
    return consents.findOne(filter, {
      projection: { [walletField]: 1 }, readConcern: { level: "majority" }, maxTimeMS: 5000,
    });
  }

  app.post(registrationEndpoint + "/status", authenticateSession, async (req, res) => {
    try {
      const row = await readConsent(consentFilter(req.user.verifiedPiUid));
      if (!row) return res.status(403).json({ state: "consent_missing" });
      return res.json({ state: isWallet(row[walletField]) ? "registered" : "wallet_required" });
    } catch {
      return res.status(503).json({ state: "unavailable" });
    }
  });

  app.post(registrationEndpoint + "/complete", authenticateSession, parseBody, async (req, res) => {
    const uid = req.user.verifiedPiUid;
    const token = req.body?.accessToken;
    if (typeof token !== "string" || !/^[!-~]{1,3900}$/.test(token)) return res.sendStatus(400);

    try {
      const filter = consentFilter(uid);
      const row = await readConsent(filter);
      if (!row) return res.status(403).json({ state: "consent_missing" });

      const identity = await verifyFetch("https://api.minepi.com/v2/me", {
        ...requestOptions(), headers: { Authorization: "Bearer " + token },
      });
      if (!identity.ok) {
        logWalletResponse(identity.status, null);
        if (identity.status === 401 || identity.status === 403) {
          return res.status(403).json({ state: "identity_mismatch" });
        }
        return res.status(503).json({ state: "unavailable" });
      }
      let me;
      try {
        me = await identity.json();
      } catch {
        logWalletResponse(identity.status, null);
        return res.status(503).json({ state: "unavailable" });
      }
      if (me?.uid !== uid) {
        logWalletResponse(identity.status, me);
        return res.status(403).json({ state: "identity_mismatch" });
      }
      if (isWallet(row[walletField])) return res.json({ state: "registered" });

      const wallet = me.wallet_address;
      if (!isWallet(wallet)) {
        logWalletResponse(identity.status, me);
        return res.status(422).json({ state: "wallet_unverified" });
      }
      const account = await horizonFetch("https://api.testnet.minepi.com/accounts/" + wallet, requestOptions());
      if (account.status === 404) return res.status(422).json({ state: "wallet_not_on_testnet" });
      if (!account.ok || (await account.json())?.account_id !== wallet) {
        return res.status(503).json({ state: "unavailable" });
      }

      walletIndex ??= consents.createIndex({ appId: 1, "_id.campaign": 1, [walletField]: 1 }, {
        name: "unique_a2u_testnet_campaign_wallet", unique: true,
        partialFilterExpression: { [walletField]: { $type: "string" } },
      }).catch((error) => { walletIndex = undefined; throw error; });
      await walletIndex;
      try {
        const result = await consents.updateOne({ ...filter, [walletField]: { $exists: false } }, {
          $set: { [walletField]: wallet, testnetWalletRegisteredAt: new Date() },
        }, { writeConcern: { w: "majority" } });
        if (result.matchedCount || isWallet((await readConsent(filter))?.[walletField])) {
          return res.json({ state: "registered" });
        }
        return res.status(409).json({ state: "unavailable" });
      } catch (error) {
        if (error?.code !== 11000) throw error;
        if (isWallet((await readConsent(filter))?.[walletField])) return res.json({ state: "registered" });
        return res.status(409).json({ state: "wallet_in_use" });
      }
    } catch {
      return res.status(503).json({ state: "unavailable" });
    }
  });
}
