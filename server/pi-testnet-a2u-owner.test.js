import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { StrKey } from "@stellar/stellar-sdk";
import { createA2uConsentApp } from "./pi-testnet-a2u-app.js";
import { a2uConsentSettings, consentDatabase } from "./pi-testnet-a2u-consent.js";
import { consentAppId, consentEndpoint, consentTestnetOrigin, registrationCampaign, registrationEndpoint } from "../lib/pi-testnet-a2u-consent.mjs";
import { freshRegistration } from "../lib/pi-registration.mjs";

const owner = "synthetic-owner-1066";
const config = {
  ONECONNECT_DEPLOYMENT:"a2u-consent-testnet", ONECONNECT_A2U_CONSENT_APP_ID:consentAppId,
  ONECONNECT_A2U_CONSENT_CAMPAIGN:registrationCampaign, ONECONNECT_A2U_CONSENT_MONGODB_URI:"fixture",
  ONECONNECT_A2U_REGISTRATION_COMPLETION:"1", OWNER_DIAGNOSTIC_MODE:"1",
  OWNER_DIAGNOSTIC_UID:owner, OWNER_DIAGNOSTIC_NETWORK:"Pi Testnet",
  ONECONNECT_A2U_UID_HANDOFF_KEY:"a".repeat(64),
};

test("owner mode is opt-in and fails closed on invalid configuration", () => {
  for (const change of [{OWNER_DIAGNOSTIC_UID:undefined},{OWNER_DIAGNOSTIC_UID:""},
    {OWNER_DIAGNOSTIC_NETWORK:"Pi Network"},{ONECONNECT_A2U_CONSENT_APP_ID:"wrong"},
    {OWNER_DIAGNOSTIC_MODE:"invalid"},{ONECONNECT_A2U_REGISTRATION_COMPLETION:"0"}]) {
    assert.throws(()=>a2uConsentSettings({...config,...change}));
  }
  assert.ok(!a2uConsentSettings({...config,OWNER_DIAGNOSTIC_MODE:undefined}).ownerMode);
});

test("owner-only HTTP checks are non-mutating and never confer Testnet binding", async t => {
  const logs=t.mock.method(console,"info",()=>{});
  const wallet=StrKey.encodeEd25519PublicKey(Buffer.alloc(32,9));
  const other=StrKey.encodeEd25519PublicKey(Buffer.alloc(32,7));
  const token="test-only-secret";
  const me={uid:owner,credentials:{scopes:["username","payments","wallet_address"]}};
  let writes=0, unavailable=false, changed=false;
  const collection = new Proxy({
    async findOne(filter) {
      assert.equal(filter["_id.uid"],owner);
      assert.equal(filter.appId,consentAppId);
      if(unavailable) throw Error("offline");
      return { piScopeEvidence:{source:"pi_platform_me",payments:"missing",walletAddress:"granted"} };
    },
  },{get(target,key){return target[key] ?? (()=>{writes++;throw Error("write forbidden");});}});
  const app=createA2uConsentApp({
    settings:a2uConsentSettings(config),db:{databaseName:consentDatabase,collection:()=>collection},
    verifyFetch:async(_,opts)=>Response.json(opts.headers.Authorization==="Bearer "+token && !changed ? me : {uid:"someone-else"}),
    horizonFetch:async()=>Response.json({account_id:wallet}),
  });
  const listener=app.listen(0,"127.0.0.1");
  await once(listener,"listening");
  t.after(()=>listener.close());
  const post=(path,body,session)=>fetch("http://127.0.0.1:"+listener.address().port+path,{
    method:"POST",headers:{Origin:consentTestnetOrigin,"Content-Type":"application/json",
      ...(session && {Authorization:"Bearer "+session})},body:JSON.stringify(body),
  });
  const auth="/api/auth/verify", endpoint=registrationEndpoint+"/owner-check";
  const verify=async accessToken=>(await post(auth,{accessToken,compareWallet:true})).json();
  assert.equal((await post(auth,{uid:owner,username:owner,accessToken:"other"})).status,403);
  assert.equal((await post(endpoint,{uid:owner})).status,401);
  me.network="Pi Network";
  assert.equal((await post(auth,{accessToken:token})).status,403);
  delete me.network;
  const initial=await (await post(auth,{accessToken:token})).json();
  assert.equal((await post(endpoint,{accessToken:token},initial.sessionToken)).status,403);
  const valid=await verify(token);
  assert.equal(valid.ownerReadOnly,true);
  for(const path of [consentEndpoint,...["/complete","/handoff","/handoff/redeem"].map(x=>registrationEndpoint+x)]) {
    assert.equal((await post(path,{accept:true,accessToken:token},valid.sessionToken)).status,404);
  }
  changed=true;
  assert.equal((await post(endpoint,{accessToken:token},valid.sessionToken)).status,403);
  changed=false;
  assert.equal((await post(endpoint,{accessToken:token},valid.sessionToken)).status,401);
  assert.equal((await post(endpoint,{accessToken:"different"},(await verify(token)).sessionToken)).status,403);
  async function check(address) {
    const {state}=await freshRegistration({authenticate:async()=>({user:{uid:owner,wallet_address:address},accessToken:token})},
      owner,verify,async(session,body)=>(await post(endpoint,body,session)).json());
    for(const secret of [wallet,other,owner,token]) assert.ok(!JSON.stringify(state).includes(secret));
    assert.equal(state.WALLET_NETWORK_VERIFIED,false);
    assert.equal(state.WALLET_BINDING_VERIFIED,false);
    assert.equal(state.REGISTRATION_STATUS,"READ_ONLY");
    return state;
  }
  const sdk=await check(wallet);
  assert.equal(sdk.SDK_WALLET_PRESENT,"present");
  assert.equal(sdk.PLATFORM_ME_WALLET_PRESENT,"missing");
  assert.equal(sdk.HISTORICAL_PAYMENTS,false);
  assert.equal(sdk.PAYMENTS_GRANTED,true);
  for(const [value,kind] of [[null,"null"],["","empty"],["G".repeat(56),"invalid"]]){
    me.wallet_address=value;
    const r=await check(value);
    assert.equal(r.SDK_WALLET_PRESENT,kind);
    assert.equal(r.PLATFORM_ME_WALLET_PRESENT,kind);
  }
  me.wallet_address=wallet;
  assert.equal((await check()).INCOMPLETE_REASON,"WALLET_NETWORK_UNVERIFIED");
  assert.equal((await check(other)).SDK_ME_ADDRESS_MATCH,false);
  const result=await check(wallet);
  assert.equal(result.SDK_ME_ADDRESS_MATCH,true);
  assert.equal(result.TESTNET_ACCOUNT_EXISTS,true);
  assert.equal(result.EXISTING_CONSENT_FOUND,true);
  unavailable=true;
  const failure=await check(wallet);
  assert.equal(failure.DATABASE_READBACK,false);
  assert.equal(failure.EXISTING_CONSENT_FOUND,null);
  assert.equal(failure.PAYMENTS_GRANTED,true);
  assert.equal(writes,0);
  for(const secret of [wallet,other,owner,token]) assert.ok(!JSON.stringify(logs.mock.calls.map(x=>x.arguments)).includes(secret));
});
