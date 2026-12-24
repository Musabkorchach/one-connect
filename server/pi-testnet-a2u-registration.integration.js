import { auditIdentityRegistrations } from "./a2u-identity-audit.mjs";
import { createHash } from "node:crypto";
import { inspect } from "./a2u-registration-atlas.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { MongoClient } from "mongodb";
import { StrKey } from "@stellar/stellar-sdk";
import { freshRegistration, onceAtATime } from "../lib/pi-registration.mjs";
import { createA2uConsentApp } from "./pi-testnet-a2u-app.js";
import { a2uConsentSettings, consentDatabase } from "./pi-testnet-a2u-consent.js";
import { consentAppId, consentEndpoint, consentTestnetOrigin, registrationCampaign, registrationEndpoint } from "../lib/pi-testnet-a2u-consent.mjs";

test("single flight, fresh scopes and account switch", async () => {
  const lock = { current:false };
  let calls = 0;
  const pi = { async authenticate(scopes) {
    calls++;
    assert.deepEqual(scopes, ["username","payments","wallet_address"]);
    return { user:{uid:"switched"}, accessToken:"new" };
  }};
  const task = async () => assert.equal((await freshRegistration(pi, "initial", assert.fail, assert.fail)).state,"identity_mismatch");
  await Promise.all([onceAtATime(lock,task),onceAtATime(lock,task)]);
  assert.equal(calls,1);
  await onceAtATime(lock,task);
  assert.equal(calls,2);
});

test("registration through HTTP, simulated Pi and a dedicated loopback MongoDB", async t => {
  const dir = mkdtempSync(join(tmpdir(),"registration-1066-"));
  const port = 64000 + Math.floor(Math.random()*1000);
  const marker = "fixture_" + port;
  const mongo = spawn(resolve(import.meta.dirname,"../../pi-subscription-test-runtime/mongod.exe"),
    ["--bind_ip","127.0.0.1","--port",String(port),"--dbpath",dir,"--logpath",join(dir,"mongod.log"),
      "--wiredTigerCacheSizeGB","0.25","--setParameter","diagnosticDataCollectionEnabled=false","--setParameter","indexBuildMinAvailableDiskSpaceMB=32"],
    {windowsHide:true,stdio:"ignore"});
  const client = new MongoClient("mongodb://127.0.0.1:"+port+"/?directConnection=true",{serverSelectionTimeoutMS:60000});
  t.after(async()=>{ await client.close(); if (mongo.exitCode===null) mongo.kill(); });
  await client.connect();
  const options = await client.db("admin").command({getCmdLineOpts:1});
  assert.equal(options.parsed.storage.dbPath,dir);
  assert.equal(mongo.exitCode,null);
  const db = client.db(consentDatabase);
  const rows = db.collection("a2u_testnet_consents");
  const uid=marker+"user";
  const token="fresh-"+marker;
  const wallet = StrKey.encodeEd25519PublicKey(Buffer.alloc(32,7));
  const other = StrKey.encodeEd25519PublicKey(Buffer.alloc(32,8));
  const all=["username","payments","wallet_address"];
  const me={uid,credentials:{scopes:all}};
  let externalFailure=false, failRead=false, reads=0, reject=false, changeUid=false;
  const logs=t.mock.method(console,"info",()=>{});
  let failWrite = false;
  let pauseWrites;
  const contact=[];
  const proxy = { databaseName:consentDatabase, collection:name=>({
    collectionName:name,
    async updateOne(...args) {
      assert.equal(name,"a2u_testnet_consents");
      if (failWrite) throw Error("simulated write failure");
      if (pauseWrites) await pauseWrites();
      return rows.updateOne(...args);
    },
    createIndex:rows.createIndex.bind(rows),
    findOne(...args){ if(failRead && ++reads===2) throw Error("simulated outage"); return rows.findOne(...args); }
  }) };
  async function serve(registrationEnabled, legacyFixture=false,settings={}) {
    const app = createA2uConsentApp({db:proxy,settings:{registrationEnabled,legacyFixture,campaign:registrationCampaign,origin:consentTestnetOrigin,...settings},
      verifyFetch:async(url,opts)=>{
        contact.push(url);
        assert.equal(url,"https://api.minepi.com/v2/me");
        assert.equal(opts.headers.Authorization,"Bearer "+token);
        if(reject) return Response.json({error:"missing_scope"},{status:403});
        return Response.json(changeUid ? {...me,uid:"different"} : me);
      },
      horizonFetch:async url=>{
        contact.push(url);
        if(externalFailure) throw Error("offline");
        assert.equal(url,"https://api.testnet.minepi.com/accounts/"+wallet);
        return Response.json({account_id:wallet});
      }});
    const listener=app.listen(0,"127.0.0.1");
    await once(listener,"listening");
    t.after(()=>listener.close());
    return async (path,body,session,raw=false)=>{
      const response=await fetch("http://127.0.0.1:"+listener.address().port+path,{
        method:body ? "POST":"GET",headers:{Origin:consentTestnetOrigin,"Content-Type":"application/json",
          ...(session && {Authorization:"Bearer "+session})},body:JSON.stringify(body)});
      return raw ? response : response.json();
    };
  }
  const first=await serve(false), post=await serve(true,true);
  const verify=accessToken=>post("/api/auth/verify",{accessToken,compareWallet:true});
  const submit=async(session,body)=>(await post(registrationEndpoint+"/complete",body,session)).state;
  const run=async(address)=> (await freshRegistration({authenticate:async()=>({
    user:{uid,wallet_address:address},accessToken:token})},uid,verify,submit)).state;
  const row=()=>rows.findOne({"_id.uid":uid});
  assert.equal(await run(),"consent_missing");
  for(let i=0;i<2;i++){
    const auth=await first("/api/auth/verify",{accessToken:token});
    assert.ok((await first(consentEndpoint,{accept:true},auth.sessionToken)).consented);
  }
  assert.equal(await rows.countDocuments(),1);
  assert.equal((await row()).appId,consentAppId);
  for(const scope of all){
    me.credentials.scopes=all.filter(x=>x!==scope);
    assert.equal(await run(),(scope==="wallet_address"?"wallet":scope)+"_scope_missing");
  }
  me.credentials.scopes=all;
  for(const flag of ["reject","change"]){
    const auth=await verify(token);
    reject=flag==="reject"; changeUid=!reject;
    assert.equal(await submit(auth.sessionToken,{accessToken:token}),reject?"missing_scope":"identity_mismatch");
    reject=changeUid=false;
  }
  assert.equal(await run(wallet),"permissions_saved");
  assert.equal((await row()).walletVerificationStatus,"UNVERIFIED");
  assert.equal((await row()).testnetWalletAddress,undefined);
  for (const [value,status] of [[undefined,"missing"],[null,"null"],["","empty"]]) {
    me.wallet_address=value;
    assert.equal(await run(value),"permissions_saved");
    assert.equal((await row()).registrationObservation.me,status);
  }
  me.wallet_address="invalid";
  assert.equal(await run(),"wallet_unverified");
  me.wallet_address=wallet;
  assert.equal(await run(other),"wallet_unverified");
  externalFailure=true;
  assert.equal(await run(wallet),"unavailable");
  externalFailure=false;
  await rows.updateOne({"_id.uid":uid},{$set:{testnetWalletAddress:null}});
  const before = await row();
  failWrite=true;
  assert.equal(await run(wallet),"unavailable");
  failWrite=false;
  assert.deepEqual(await row(),before);
  failRead=true;
  assert.equal(await run(),"unavailable");
  failRead=false;
  const date=new Date(1700000000000);
  assert.equal((await row()).registrationCompletedAt,undefined);
  assert.equal((await row()).testnetWalletAddress,null);
  // Seed an existing historical record, not a new verification.
  await rows.updateOne({"_id.uid":uid},{$set:{testnetWalletAddress:wallet,registrationCompletedAt:date,
    testnetWalletRegisteredAt:date,walletVerificationSource:"pi_platform_me_testnet",walletVerificationStatus:"VERIFIED"}});
  assert.equal(await run(),"WALLET_NETWORK_UNVERIFIED");
  assert.equal(await run(wallet),"WALLET_NETWORK_UNVERIFIED");
  assert.deepEqual((await row()).registrationCompletedAt,date);
  const saved=await row();
  assert.equal(saved.testnetWalletAddress,wallet);
  assert.ok(!JSON.stringify(saved).includes(token));
  const auth=await verify(token);
  const result=await post(registrationEndpoint+"/diagnostics",undefined,auth.sessionToken);
  assert.equal(result.registration,"REGISTRATION_INCOMPLETE");
  // Both independent requests have already read the same version before either writes.
  let release;
  const barrier = new Promise(resolve => { release = resolve; });
  let waiting = 0;
  pauseWrites = async () => {
    if (++waiting === 2) release();
    await barrier;
  };
  const timer = setTimeout(() => release(), 5000);
  const responses = await Promise.all([run(wallet),run(wallet)]);
  clearTimeout(timer);
  pauseWrites = undefined;
  assert.equal(waiting,2);
  assert.deepEqual(responses.sort(),["WALLET_NETWORK_UNVERIFIED","unavailable"]);
  assert.equal(await run(wallet),"WALLET_NETWORK_UNVERIFIED");
  assert.deepEqual((await row()).registrationCompletedAt,date);
  delete me.wallet_address;
  assert.equal(await run(),"permissions_saved");
  assert.equal((await row()).testnetWalletAddress,wallet);
  assert.equal((await row()).walletVerificationStatus,"VERIFIED");
  assert.equal(await rows.countDocuments(),1);
  // A second consent with an empty legacy address cannot claim this user's wallet.
  me.uid=marker+"another";
  me.wallet_address=wallet;
  await rows.insertOne({_id:{campaign:registrationCampaign,uid:me.uid},appId:consentAppId,
    consentedAt:new Date(),testnetWalletAddress:""});
  const second=await verify(token);
  assert.equal(await submit(second.sessionToken,{accessToken:token,sdkWalletPresence:"missing"}),"WALLET_NETWORK_UNVERIFIED");
  assert.equal(await rows.countDocuments({testnetWalletAddress:wallet}),1);
  const summary=await inspect(db,[uid,me.uid,"fixture3","fixture4","fixture5"],uid);
  assert.equal(summary.OWNER_CONSENT,true);
  assert.equal(summary.RECIPIENTS[0].payments,"granted");
  assert.equal(summary.RECIPIENTS[4].consents,0);
  assert.equal(summary.WALLET_TYPES.empty,1);
  assert.equal(summary.DUPLICATE_STRING_GROUPS_INCLUDING_EMPTY,0);
  assert.equal(summary.WALLET_INDEX_MATCH,false);
  assert.equal(summary.a2u_testnet_uid_handoffs,"COLLECTION_MISSING");
  for (const secret of [uid,wallet,token]) assert.ok(!JSON.stringify(summary).includes(secret));
  // The identity path uses the same HTTP stack, a real isolated collection and a mock /me.
  me.uid=uid;
  delete me.wallet_address;
  const success="RECIPIENT_IDENTITY_AND_CONSENT_VERIFIED";
  const normal=await serve(true);
  const checked=async (expected=me.uid,raw=false,receipt)=>normal("/api/auth/verify",{
    receipt,
    accessToken:token,compareWallet:true,
    accountProof:createHash("sha256").update(token+":"+expected).digest("hex"),
  },undefined,raw);
  const identity=async (options={})=>normal(registrationEndpoint+"/identity",
    {accessToken:token,sdkWalletPresence:"missing",...options},(await checked()).sessionToken);
  const diagnostics=async receipt=>normal(registrationEndpoint+"/diagnostics",undefined,
    (await checked(me.uid,false,receipt)).sessionToken);
  contact.length=0;
  const original=await row();
  const ledger=db.collection("fixture_historical_holds");
  const holds=Array.from({length:4},(_,i)=>({_id:i+1,held:true,outcome:i===2?"UNKNOWN":"reserved"}));
  await ledger.insertMany(holds);
  await t.test("no implicit upgrade, fresh UID registration without either address",async()=>{
    assert.equal((await diagnostics()).identityVerified,undefined);
    me.uid=marker+"no_address";
    assert.equal((await identity()).state,"consent_missing");
    await rows.insertOne({_id:{campaign:registrationCampaign,uid:me.uid},appId:consentAppId,consentedAt:new Date()});
    const result=await identity();
    assert.equal(result.state,success);
    assert.deepEqual(result.flags,{
      IDENTITY_REGISTRATION_VERIFIED:true,CONSENT_VERIFIED:true,RECIPIENT_UID_VERIFIED:true,USERNAME_PERMISSION_GRANTED:true,
      PAYMENTS_PERMISSION_GRANTED:true,WALLET_PERMISSION_GRANTED:true,WALLET_ADDRESS_AVAILABLE:false,
      WALLET_NETWORK_VERIFIED:false,WALLET_BINDING_VERIFIED:false,
      PAYMENT_DESTINATION_VERIFIED:false,EXECUTION_AUTHORIZED:false,
    });
    const check=await diagnostics(result.receipt);
    assert.equal((await diagnostics(result.receipt)).identityVerified,false);
    assert.equal(check.identityVerified,true);
    assert.equal(check.registration,"REGISTRATION_INCOMPLETE");
    const secondRow=await rows.findOne({"_id.uid":me.uid});
    assert.equal(secondRow.identityRegistrationV1.appId,undefined);
    assert.equal(secondRow.identityRegistrationV1.network,undefined);
    assert.equal(secondRow.piScopeEvidence,undefined);
    assert.equal(secondRow.testnetWalletAddress,undefined);
    assert.equal(JSON.stringify(secondRow).includes(token),false);
    me.uid=uid;
  });
  await t.test("owner mode never mounts the identity writer",async()=>{
    const app=createA2uConsentApp({db:proxy,settings:{registrationEnabled:true,ownerMode:true,
      ownerUid:uid,appId:consentAppId,network:"Pi Testnet",origin:consentTestnetOrigin,campaign:registrationCampaign},
      verifyFetch:async()=>{throw Error("unexpected");}});
    const listener=app.listen(0,"127.0.0.1");
    await once(listener,"listening");
    try {
      const r=await fetch("http://127.0.0.1:"+listener.address().port+registrationEndpoint+"/identity",
        {method:"POST",headers:{Origin:consentTestnetOrigin}});
      assert.equal(r.status,404);
    } finally {listener.close();}
  });
  await t.test("each denied permission prevents identity success",async()=>{
    for(const scope of all){
      me.credentials.scopes=all.filter(x=>x!==scope);
      const result=await identity();
      assert.equal(result.state,(scope==="wallet_address"?"wallet":scope)+"_scope_missing");
      assert.equal(result.flags.EXECUTION_AUTHORIZED,false);
      assert.equal((await diagnostics()).identityVerified,false);
    }
    me.credentials.scopes=all;
  });
  await t.test("UID switch, substituted token, replay, and contradictory Pi claims",async()=>{
    const before=await row();
    assert.equal((await checked("unexpected",true)).status,403);
    const session=(await checked()).sessionToken;
    const endpoint=registrationEndpoint+"/identity";
    assert.equal((await normal(endpoint,{accessToken:token},(await normal("/api/auth/verify",{accessToken:token,compareWallet:true})).sessionToken)).state,"identity_mismatch");
    assert.equal((await normal(endpoint,{accessToken:"other"},session)).state,"identity_mismatch");
    const replay=await normal(endpoint,{accessToken:token},session,true);
    assert.equal(replay.status,401);
    for(const [key,value] of [["uid","changed"],["network","other"],["app_id","other"]]){
      const auth=await checked();
      me[key]=value;
      assert.equal((await normal(endpoint,{accessToken:token},auth.sessionToken)).state,"identity_mismatch");
      delete me[key];me.uid=uid;
    }
    assert.deepEqual(await row(),before);
  });
  await t.test("wallet disagreement never changes an earlier verified binding",async()=>{
    me.wallet_address=other;
    assert.equal((await identity()).state,"wallet_unverified");
    me.wallet_address=wallet;
    assert.equal((await identity({sdkWalletPresence:"present",walletMismatch:true})).state,"wallet_unverified");
    delete me.wallet_address;
    assert.equal((await row()).testnetWalletAddress,wallet);
  });
  await t.test("storage failure, failed readback and retry",async()=>{
    failWrite=true;
    assert.equal((await identity()).state,"unavailable");
    failWrite=false;failRead=true;reads=0;
    assert.equal((await identity()).state,"unavailable");
    failRead=false;
    assert.equal((await identity()).state,success);
    assert.equal((await identity()).state,success);
    assert.equal(await rows.countDocuments({"_id.uid":uid}),1);
  });
  await t.test("concurrent CAS keeps all prior evidence and never touches holds or payments",async()=>{
    let count=0,unblock;
    const gate=new Promise(resolve=>{unblock=resolve;});
    pauseWrites=async()=>{if(++count===2)unblock();await gate;};
    const timeout=setTimeout(()=>unblock(),4000);
    const results=await Promise.all([identity(),identity()]);
    clearTimeout(timeout);pauseWrites=undefined;
    assert.equal(count,2);
    assert.deepEqual(results.map(x=>x.state).sort(),[success,"unavailable"]);
    const {identityRegistrationV1:latest,identityRegistrationHistoryV1:history,...preserved}=await row();
    assert.deepEqual(preserved,original);
    assert.equal(latest.state,success);
    assert.equal(latest.flags.EXECUTION_AUTHORIZED,false);
    assert.equal(history.length,5);
    assert.equal(latest.observations,4);
    assert.equal(history.reduce((n,e)=>n+(e.observations??1),0)+latest.observations,9);
    assert.ok(contact.length>0);
    assert.ok(contact.every(url=>url==="https://api.minepi.com/v2/me"));
    assert.deepEqual(await ledger.find().sort({_id:1}).toArray(),holds);
  });
  await t.test("ordinary registration rejects legacy write, handoff and owner URLs",async()=>{
    for(const suffix of ["/status","/complete","/handoff","/handoff/redeem","/owner-check"]){
      const response=await normal(registrationEndpoint+suffix,{accessToken:token},
        (await checked()).sessionToken,true);
      assert.equal(response.status,404);
    }
    const response=await normal(registrationEndpoint+"/identity",{accessToken:token},undefined,true);
    assert.equal(response.status,401);
    assert.equal((await diagnostics()).handoffAvailable,false);
  });
  await t.test("no stale confirmation across failure, missing scopes or consent replacement",async()=>{
    const firstSuccess=await identity();
    assert.equal((await diagnostics()).identityVerified,false);
    failWrite=true;
    assert.equal((await identity()).state,"unavailable");
    failWrite=false;
    assert.equal((await diagnostics(firstSuccess.receipt)).identityVerified,false);
    const secondSuccess=await identity();
    me.credentials.scopes=["username"];
    assert.equal((await diagnostics(secondSuccess.receipt)).identityVerified,false);
    me.credentials.scopes=all;
    const thirdSuccess=await identity();
    await rows.updateOne({"_id.uid":uid},{$set:{consentedAt:new Date(1600000000000)}});
    assert.notEqual((await diagnostics(thirdSuccess.receipt)).identityVerified,true);
    await rows.updateOne({"_id.uid":uid},{$set:{consentedAt:original.consentedAt}});
    assert.equal((await diagnostics()).identityVerified,false);
  });
  await t.test("explicit claims are preserved and contradictions rejected before session creation",async()=>{
    me.network="other";
    assert.equal((await checked(uid,true)).status,403);
    me.network="Pi Testnet";
    me.app_id="other";
    assert.equal((await checked(uid,true)).status,403);
    me.app_id=consentAppId;
    assert.equal((await identity()).state,success);
    const e=(await row()).identityRegistrationV1;
    assert.equal(e.appId,consentAppId);
    assert.equal(e.network,"Pi Testnet");
    delete me.network;
    delete me.app_id;
  });
  await t.test("five-only audit reads both formats without identifiers or updates",async()=>{
    const ids=[uid,marker+"no_address","missing3","missing4","missing5"];
    const before=await row();
    const results=await auditIdentityRegistrations(db,ids);
    assert.equal(results.length,5);
    assert.equal(results[0].legacy.payments,"granted");
    assert.equal(results[0].recordedIdentity.identityMarkedVerified,true);
    assert.equal(results[0].recordedIdentity.appClaimMatches,true);
    assert.equal(results[1].recordedIdentity.appClaimMatches,null);
    assert.equal(results[1].legacy.payments,"unknown");
    assert.equal(results[2].found,false);
    for(const value of [...ids,wallet,token])assert.ok(!JSON.stringify(results).includes(value));
    await assert.rejects(auditIdentityRegistrations(db,ids.slice(0,4)),/INVALID_AUDIT_SCOPE/);
    assert.deepEqual(await row(),before);
  });
  await t.test("full history refuses new transitions without removing evidence",async()=>{
    const history=Array.from({length:64},(_,i)=>({sequence:i}));
    await rows.updateOne({"_id.uid":uid},{$set:{identityRegistrationHistoryV1:history}});
    const full=await row();
    assert.equal((await identity()).state,"unavailable");
    assert.deepEqual(await row(),full);
    assert.equal((await diagnostics()).identityVerified,false);
  });
  {
    const owner=marker+"pilot";
    const config={
      ONECONNECT_DEPLOYMENT:"a2u-consent-testnet", ONECONNECT_A2U_CONSENT_APP_ID:consentAppId,
      ONECONNECT_A2U_CONSENT_CAMPAIGN:registrationCampaign, ONECONNECT_A2U_CONSENT_MONGODB_URI:"fixture",
      ONECONNECT_A2U_REGISTRATION_COMPLETION:"1", OWNER_DIAGNOSTIC_MODE:"0",
      OWNER_IDENTITY_PILOT_MODE:"1", OWNER_DIAGNOSTIC_UID:owner, OWNER_DIAGNOSTIC_NETWORK:"Pi Testnet",
    };
    await t.test("pilot refuses incomplete, ambiguous or legacy configuration",()=>{
      for(const override of [
        {OWNER_DIAGNOSTIC_MODE:"1"},{OWNER_IDENTITY_PILOT_MODE:"yes"},
        {OWNER_DIAGNOSTIC_MODE:undefined},{OWNER_IDENTITY_PILOT_MODE:undefined},
        {OWNER_DIAGNOSTIC_UID:undefined},{OWNER_DIAGNOSTIC_NETWORK:"Pi Network"},
        {ONECONNECT_A2U_CONSENT_APP_ID:"wrong"},{ONECONNECT_A2U_REGISTRATION_COMPLETION:"0"},
        {ONECONNECT_A2U_UID_HANDOFF_KEY:"a".repeat(64)},{ONECONNECT_A2U_CONSENT_CAMPAIGN:"other"},
      ]) assert.throws(()=>a2uConsentSettings({...config,...override}));
      assert.throws(()=>createA2uConsentApp({db:proxy,settings:{...a2uConsentSettings(config),legacyFixture:true}}));
    });
    const pilot=await serve(true,false,a2uConsentSettings(config));
    me.uid=owner;
    me.credentials={scopes:all};
    delete me.wallet_address;
    delete me.app_id;
    delete me.network;
    contact.length=0;
    const auth=(id=owner,receipt)=>pilot("/api/auth/verify",{
      accessToken:token,compareWallet:true,receipt,
      accountProof:createHash("sha256").update(token+":"+id).digest("hex"),
    },undefined,true);
    const session=async receipt=>(await (await auth(owner,receipt)).json()).sessionToken;
    const submitPilot=async (key,extra={})=>pilot(registrationEndpoint+"/identity",
      {accessToken:token,sdkWalletPresence:"missing",...extra},key,true);
    const attempt=async()=>submitPilot(await session());
    const ownerRow=()=>rows.findOne({"_id.uid":owner});
    const inventory=async()=>({
      indexes:await rows.indexes(),
      collections:(await db.listCollections({},{nameOnly:true}).toArray()).map(c=>c.name).sort(),
      others:await rows.find({"_id.uid":{$ne:owner}}).sort({_id:1}).toArray(),
    });
    const beforePilot=await inventory();
    await t.test("pilot cannot create missing consent or mount old routes",async()=>{
      assert.equal((await attempt()).status,403);
      for(const path of [consentEndpoint,...["/complete","/handoff","/handoff/redeem","/owner-check","/status"]
        .map(suffix=>registrationEndpoint+suffix)]){
        assert.equal((await pilot(path,{accessToken:token},await session(),true)).status,404);
      }
      assert.equal(await ownerRow(),null);
      assert.deepEqual(await inventory(),beforePilot);
    });
    const baseline={_id:{campaign:registrationCampaign,uid:owner},appId:consentAppId,
      consentedAt:new Date(),piScopeEvidence:{payments:"granted",observedAt:new Date()},
      registrationCompletedAt:new Date(),historicalHold:true};
    await rows.insertOne(structuredClone(baseline));
    await t.test("pilot denies four other identities, forged account, session substitution and replay",async()=>{
      for(let i=2;i<=5;i++){
        me.uid=marker+"recipient"+i;
        assert.equal((await auth(me.uid)).status,403);
        assert.equal((await auth()).status,403);
        assert.equal((await submitPilot("invalid")).status,401);
      }
      me.uid=owner;
      const key=await session();
      me.uid=uid;
      assert.equal((await submitPilot(key)).status,403);
      me.uid=owner;
      assert.equal((await submitPilot(key)).status,401);
      assert.equal((await submitPilot((await checked()).sessionToken)).status,401);
      assert.equal((await submitPilot(await session(),{accessToken:"other"})).status,403);
      assert.deepEqual(await ownerRow(),baseline);
    });
    await t.test("pilot rejects contradictory claims on either Pi read",async()=>{
      for(const field of ["app_id","network"]){
        const key=await session();
        me[field]="wrong";
        assert.equal((await auth()).status,403);
        assert.equal((await submitPilot(key)).status,403);
        delete me[field];
      }
      assert.deepEqual(await ownerRow(),baseline);
    });
    await t.test("pilot verifies owner without wallet and reads back with no financial authority",async()=>{
      const result=await (await submitPilot(await session(),{uid:"other",historicalHold:false,
        EXECUTION_AUTHORIZED:true})).json();
      assert.equal(result.state,success);
      assert.equal(result.flags.IDENTITY_REGISTRATION_VERIFIED,true);
      for(const key of ["WALLET_ADDRESS_AVAILABLE","WALLET_BINDING_VERIFIED","WALLET_NETWORK_VERIFIED",
        "PAYMENT_DESTINATION_VERIFIED","EXECUTION_AUTHORIZED"]) assert.equal(result.flags[key],false);
      const diag=await pilot(registrationEndpoint+"/diagnostics",undefined,await session(result.receipt));
      assert.equal(diag.identityVerified,true);
      assert.equal(diag.handoffAvailable,false);
    });
    await t.test("pilot withholds success for each missing grant and storage faults",async()=>{
      for(const missing of all){
        me.credentials.scopes=all.filter(scope=>scope!==missing);
        assert.equal((await attempt()).status,422);
        assert.equal((await ownerRow()).identityRegistrationV1.flags.IDENTITY_REGISTRATION_VERIFIED,false);
      }
      me.credentials.scopes=all;
      failWrite=true;
      try { assert.equal((await attempt()).status,503); } finally { failWrite=false; }
      failRead=true;reads=0;
      try { assert.equal((await attempt()).status,503); } finally { failRead=false; }
      assert.equal((await pilot(registrationEndpoint+"/diagnostics",undefined,await session())).identityVerified,false);
      assert.equal((await attempt()).status,200);
    });
    await t.test("pilot changes only two owner fields, never indexes, other records, holds or financial APIs",async()=>{
      const {identityRegistrationV1,identityRegistrationHistoryV1,...preserved}=await ownerRow();
      assert.equal(identityRegistrationV1.state,success);
      assert.equal(identityRegistrationHistoryV1.length,4);
      assert.deepEqual(preserved,baseline);
      assert.deepEqual(await inventory(),beforePilot);
      assert.deepEqual(await ledger.find().sort({_id:1}).toArray(),holds);
      assert.ok(contact.length && contact.every(url=>url==="https://api.minepi.com/v2/me"));
    });
    const original = [owner, ...[2,3,4,5].map(i => marker+"member"+i)];
    const [, excluded, a, b, c] = original;
    const replacement = marker+"replacement";
    const identify = {mode:"IDENTIFY", original, owner};
    const roster = {...identify, mode:"REGISTER", excluded, approved:[a,b,c,replacement], replacement};
    const restricted = (policy, extra={}) => a2uConsentSettings({
      ...config, OWNER_IDENTITY_PILOT_MODE:"0", OWNER_DIAGNOSTIC_UID:undefined,
      A2U_RESTRICTED_PILOT:JSON.stringify(policy), ...extra,
    });
    const savedOwner = await ownerRow();
    const key = id => ({campaign:registrationCampaign, uid:id});
    const lookup = id => rows.findOne({_id:key(id)});
    const existing = id => ({...structuredClone(baseline), _id:key(id)});
    await rows.insertMany([excluded,a,b,c].map(existing));
    const savedExcluded = await lookup(excluded);
    const snapshot = () => rows.find().sort({_id:1}).toArray();
    const verify = "/api/auth/verify";
    const identifyPath = registrationEndpoint+"/identify";
    const identityPath = registrationEndpoint+"/identity";
    const login = (api, id=me.uid, receipt) => api(verify, {
      accessToken:token, compareWallet:true, receipt,
      accountProof:createHash("sha256").update(token+":"+id).digest("hex"),
    },undefined,true);
    await t.test("restricted configuration fails closed for missing, mixed and ambiguous rosters",()=>{
      for (const change of [{mode:"other"},{original:[owner,a,b,c]},{original:[owner,a,b,c,c]},
        {excluded:undefined},{excluded:owner},{excluded:"stranger"},{owner:a},{approved:[]},
        {approved:[excluded]},{approved:[owner]},{approved:[a,a]},{approved:["other"]},
        {approved:[replacement],replacement:undefined},{replacement:excluded},{approved:[{}]}])
        assert.throws(()=>restricted({...roster,...change}));
      for (const extra of [{OWNER_DIAGNOSTIC_MODE:"1"},{OWNER_IDENTITY_PILOT_MODE:"1"},
        {OWNER_DIAGNOSTIC_UID:owner},{ONECONNECT_A2U_UID_HANDOFF_KEY:"bad"},
        {A2U_RESTRICTED_PILOT:"{"},{ONECONNECT_A2U_REGISTRATION_COMPLETION:"0"}])
        assert.throws(()=>restricted(roster,extra));
      assert.throws(()=>createA2uConsentApp({db:proxy,settings:restricted(undefined)}));
    });
    me.app_id=consentAppId;
    await t.test("identify returns only the original reference number, no registration or session",async()=>{
      const before=await snapshot();
      const api=await serve(true,false,restricted(identify));
      for(const id of [b,owner,c,excluded,a]){
        me.uid=id;
        assert.deepEqual(await api(identifyPath,{accessToken:token}),{recipient:original.indexOf(id)+1});
      }
      assert.equal((await api(identifyPath,{accessToken:token,uid:a},undefined,true)).status,400);
      for(const path of [verify,identityPath,consentEndpoint])
        assert.equal((await api(path,{accessToken:token},undefined,true)).status,404);
      me.uid=replacement;
      assert.equal((await api(identifyPath,{accessToken:token},undefined,true)).status,403);
      me.uid=a;
      delete me.app_id;
      assert.equal((await api(identifyPath,{accessToken:token},undefined,true)).status,403);
      me.app_id=consentAppId;
      assert.deepEqual(await snapshot(),before);
    });
    const api=await serve(true,false,restricted(roster));
    const ticket=async receipt=>{
      const response=await login(api,me.uid,receipt);
      assert.equal(response.status,200);
      return (await response.json()).sessionToken;
    };
    const write=(session,extra={})=>api(identityPath,{accessToken:token,sdkWalletPresence:"missing",...extra},session,true);
    await t.test("owner, excluded, outsider and non-enabled member cannot register",async()=>{
      for(const id of [owner,excluded,"outside",a.toUpperCase()]){
        me.uid=id;
        assert.equal((await login(api)).status,403);
      }
      me.uid=a;
      const subset=await serve(true,false,restricted({...roster,approved:[b]}));
      assert.equal((await login(subset)).status,403);
      assert.equal((await write(await ticket(),{uid:b})).status,403);
      for(const path of [identifyPath,consentEndpoint,...["/complete","/handoff","/handoff/redeem","/status","/owner-check"].map(x=>registrationEndpoint+x)])
        assert.equal((await api(path,{accessToken:token},await ticket(),true)).status,404);
    });
    await t.test("an approved replacement without existing consent cannot create one",async()=>{
      me.uid=replacement;
      assert.equal((await write(await ticket())).status,403);
      assert.equal(await lookup(replacement),null);
      for(const override of [{appId:"foreign"},{appId:[consentAppId]},{consentedAt:null},{consentedAt:new Date(Date.now()+600000)}]){
        await rows.insertOne({...existing(replacement),...override});
        assert.equal((await write(await ticket())).status,403);
        assert.equal((await lookup(replacement)).identityRegistrationV1,undefined);
        await rows.deleteOne({_id:key(replacement)});
      }
      await rows.insertOne(existing(replacement)); // independent fixture, never via registration
    });
    await t.test("session substitution, replay, account switch and conflicting claims",async()=>{
      const before=await snapshot();
      me.uid=a;
      assert.equal((await login(api,b)).status,403);
      const old=await ticket();
      me.uid=b;
      assert.equal((await write(old)).status,403);
      me.uid=a;
      assert.equal((await write(old)).status,401);
      assert.equal((await write(await ticket(),{accessToken:"other"})).status,403);
      for(const change of [{app_id:undefined},{app_id:"wrong"},{network:"not-testnet"}]){
        const session=await ticket();
        Object.assign(me,change);
        assert.equal((await login(api)).status,403);
        assert.equal((await write(session)).status,403);
        me.app_id=consentAppId;
        delete me.network;
      }
      assert.deepEqual(await snapshot(),before);
    });
    await t.test("each recipient updates only their own record and confirms without a wallet",async()=>{
      for(const id of roster.approved){
        me.uid=id;
        const before=(await snapshot()).filter(x=>x._id.uid!==id);
        const response=await write(await ticket());
        assert.equal(response.status,200);
        const result=await response.json();
        assert.equal(result.state,success);
        assert.equal(result.flags.EXECUTION_AUTHORIZED,false);
        assert.equal(result.flags.PAYMENT_DESTINATION_VERIFIED,false);
        const diag=await api(registrationEndpoint+"/diagnostics",undefined,await ticket(result.receipt));
        assert.equal(diag.identityVerified,true);
        const {identityRegistrationV1,...preserved}=await lookup(id);
        assert.equal(identityRegistrationV1.appId,consentAppId);
        assert.deepEqual(preserved,existing(id));
        assert.deepEqual((await snapshot()).filter(x=>x._id.uid!==id),before);
      }
    });
    await t.test("missing grants on either check cannot overwrite success or reuse confirmation",async()=>{
      me.uid=a;
      const receipt=(await (await write(await ticket())).json()).receipt;
      const before=await lookup(a);
      for(const scope of all){
        const full=await ticket();
        me.credentials.scopes=all.filter(x=>x!==scope);
        assert.equal((await write(full)).status,422);
        const limited=await ticket();
        me.credentials.scopes=all;
        assert.equal((await write(limited)).status,422);
      }
      assert.equal((await api(registrationEndpoint+"/diagnostics",undefined,await ticket(receipt))).identityVerified,false);
      assert.deepEqual(await lookup(a),before);
    });
    await t.test("a forged UID on a later authenticated attempt invalidates the previous receipt", async()=>{
      me.uid=b;
      const receipt=(await (await write(await ticket())).json()).receipt;
      assert.match(receipt,/^[a-f0-9]{48}$/);
      const before=await lookup(b);
      assert.equal((await write(await ticket(),{uid:owner})).status,403);
      assert.equal((await api(registrationEndpoint+"/diagnostics",undefined,await ticket(receipt))).identityVerified,false);
      assert.deepEqual(await lookup(b),before);
    });
    await t.test("concurrent repeats use conditional update, preserve owner, exclusion and holds",async()=>{
      me.uid=a;
      const before=await lookup(a);
      const s1=await ticket(), s2=await ticket();
      let release, started;
      const barrier=new Promise(resolve=>{release=resolve;});
      const entering=new Promise(resolve=>{started=resolve;});
      pauseWrites=async()=>{started();await barrier;};
      const timeout=setTimeout(release,3000);
      const first=write(s1);
      try {
        await Promise.race([entering,first]);
        assert.equal((await write(s2)).status,409);
      }finally{clearTimeout(timeout);release();pauseWrites=undefined;}
      assert.equal((await first).status,200);
      const after=await lookup(a);
      assert.equal(after.identityRegistrationV1.observations,before.identityRegistrationV1.observations+1);
      assert.equal(after.identityRegistrationHistoryV1,undefined);
      assert.deepEqual(await ownerRow(),savedOwner);
      assert.deepEqual(await lookup(excluded),savedExcluded);
      assert.deepEqual(await ledger.find().sort({_id:1}).toArray(),holds);
      assert.ok(contact.every(url=>url==="https://api.minepi.com/v2/me"));
    });

  }
  const output=JSON.stringify(logs.mock.calls.map(c=>c.arguments));
  for(const secret of [wallet,other,uid,token]) assert.ok(!output.includes(secret));
});
