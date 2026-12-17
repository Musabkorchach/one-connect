import { consentAppId, registrationCampaign } from "../lib/pi-testnet-a2u-consent.mjs";

// Inject a read-only database handle. No client creation, credentials or automatic connections.
const scope = value => ["granted", "missing", "unreadable"].includes(value) ? value : "unknown";
const flag = value => typeof value === "boolean" ? value : null;

export async function auditIdentityRegistrations(db, ids) {
  if (db.databaseName !== "oneconnect_a2u_consent_testnet" || !Array.isArray(ids) ||
      ids.length !== 5 || new Set(ids).size !== 5 ||
      !ids.every(id => typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id)))
    throw Error("INVALID_AUDIT_SCOPE");
  const collection = db.collection("a2u_testnet_consents");
  const results = [];
  for (const [index, uid] of ids.entries()) {
    const row = await collection.findOne({
      "_id.uid": uid, "_id.campaign": registrationCampaign, appId: consentAppId,
    }, {
      projection: { _id: 0, consentedAt: 1, identityRegistrationV1: 1,
        piScopeEvidence: 1, walletVerificationStatus: 1 },
      readConcern: { level: "majority" }, maxTimeMS: 5000,
    });
    const old = row?.piScopeEvidence;
    const legacy = old?.source === "pi_platform_me" ? old : {};
    const e = row?.identityRegistrationV1;
    const f = e?.flags ?? {};
    const linked = row?.consentedAt instanceof Date && e?.consentedAt instanceof Date &&
      +row.consentedAt === +e.consentedAt && e.source === "pi_platform_me" &&
      e.expectedNetwork === "Pi Testnet" && e.expectedAppId === consentAppId;
    results.push({
      recipient: index + 1, found: Boolean(row),
      legacy: { username: scope(legacy.username), payments: scope(legacy.payments),
        walletPermission: scope(legacy.walletAddress), walletMarkedVerified: row?.walletVerificationStatus === "VERIFIED" },
      recordedIdentity: e ? {
        consentLinked: linked, identityMarkedVerified: flag(f.IDENTITY_REGISTRATION_VERIFIED),
        username: flag(f.USERNAME_PERMISSION_GRANTED), payments: flag(f.PAYMENTS_PERMISSION_GRANTED),
        walletPermission: flag(f.WALLET_PERMISSION_GRANTED), walletAvailable: flag(f.WALLET_ADDRESS_AVAILABLE),
        walletBinding: flag(f.WALLET_BINDING_VERIFIED), paymentDestination: flag(f.PAYMENT_DESTINATION_VERIFIED),
        execution: flag(f.EXECUTION_AUTHORIZED),
        appClaimMatches: e.appClaimPresent === true ? e.appId === consentAppId : null,
        networkClaimMatches: e.networkClaimPresent === true ? e.network === "Pi Testnet" : null,
      } : null,
    });
  }
  return results;
}
