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
import { consentDatabase } from "./pi-testnet-a2u-consent.js";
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
  const proxy = { databaseName:consentDatabase, collection:()=>({
    async updateOne(...args) {
      if (failWrite) throw Error("simulated write failure");
      if (pauseWrites) await pauseWrites();
      return rows.updateOne(...args);
    },
    createIndex:rows.createIndex.bind(rows),
    findOne(...args){ if(failRead && ++reads===2) throw Error("simulated outage"); return rows.findOne(...args); }
  }) };
  async function serve(registrationEnabled) {
    const app = createA2uConsentApp({db:proxy,settings:{registrationEnabled,campaign:registrationCampaign,origin:consentTestnetOrigin},
      verifyFetch:async(url,opts)=>{
        assert.equal(url,"https://api.minepi.com/v2/me");
        assert.equal(opts.headers.Authorization,"Bearer "+token);
        if(reject) return Response.json({error:"missing_scope"},{status:403});
        return Response.json(changeUid ? {...me,uid:"different"} : me);
      },
      horizonFetch:async url=>{
        if(externalFailure) throw Error("offline");
        assert.equal(url,"https://api.testnet.minepi.com/accounts/"+wallet);
        return Response.json({account_id:wallet});
      }});
    const listener=app.listen(0,"127.0.0.1");
    await once(listener,"listening");
    t.after(()=>listener.close());
    return async (path,body,session)=>{
      const response=await fetch("http://127.0.0.1:"+listener.address().port+path,{
        method:body ? "POST":"GET",headers:{Origin:consentTestnetOrigin,"Content-Type":"application/json",
          ...(session && {Authorization:"Bearer "+session})},body:JSON.stringify(body)});
      return response.json();
    };
  }
  const first=await serve(false), post=await serve(true);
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
  const output=JSON.stringify(logs.mock.calls.map(c=>c.arguments));
  for(const secret of [wallet,other,uid,token]) assert.ok(!output.includes(secret));
});
