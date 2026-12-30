import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join,resolve } from "node:path";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { MongoClient } from "mongodb";
import { createA2uConsentApp } from "./pi-testnet-a2u-app.js";
import { a2uConsentSettings, consentDatabase } from "./pi-testnet-a2u-consent.js";
import { consentAppId, registrationCampaign, registrationEndpoint, consentTestnetOrigin } from "../lib/pi-testnet-a2u-consent.mjs";
import { consentVersion } from "../lib/pi-testnet-a2u-invitation.mjs";
import { replacementAdmin } from "./a2u-replacement-admin.mjs";
import { collection, day, hash, secondSlot, slot } from "./a2u-replacement.js";

for(const reuse of [false,true])test("isolated replacement and three returning accounts, prior="+reuse, {timeout:120000}, async t=>{
  const dir=mkdtempSync(join(tmpdir(),"limited-pilot-"));
  const probe=createServer();
  probe.listen(0,"127.0.0.1");
  await once(probe,"listening");
  const port=probe.address().port;
  await new Promise(done=>probe.close(done));
  const host="127.0.0.1:"+port;
  const set="replacementTest";
  const child=spawn(resolve(import.meta.dirname,"../../pi-subscription-test-runtime/mongod.exe"),
    ["--bind_ip","127.0.0.1","--port",String(port),"--dbpath",dir,"--logpath",join(dir,"mongo.log"),
      "--replSet",set,"--wiredTigerCacheSizeGB","0.25","--setParameter","diagnosticDataCollectionEnabled=false",
      "--setParameter","indexBuildMinAvailableDiskSpaceMB=32"],{windowsHide:true,stdio:"ignore"});
  const client=new MongoClient("mongodb://"+host+"/?directConnection=true",{serverSelectionTimeoutMS:30000});
  t.after(async()=>{
    await client.close();
    if(child.exitCode===null && !child.signalCode){const stop=once(child,"exit");child.kill();await stop;}
  });
  const control=client.db("admin");
  assert.equal((await control.command({getCmdLineOpts:1})).parsed.storage.dbPath,dir);
  assert.equal((await control.command({serverStatus:1})).pid,child.pid);
  await control.command({replSetInitiate:{_id:set,members:[{_id:0,host}]}});
  while(!(await control.command({hello:1})).isWritablePrimary)await new Promise(r=>setTimeout(r,150));
  const db=client.db(consentDatabase);
  const original=["fixture-owner","fixture-out","fixture-three","fixture-four","fixture-five"];
  const [owner,excluded,...approved]=original;
  const {publicKey,privateKey}=generateKeyPairSync("ed25519");
  const env={ONECONNECT_DEPLOYMENT:"a2u-consent-testnet",ONECONNECT_A2U_CONSENT_APP_ID:consentAppId,
    ONECONNECT_A2U_CONSENT_CAMPAIGN:registrationCampaign,ONECONNECT_A2U_CONSENT_MONGODB_URI:"fixture",
    ONECONNECT_A2U_REGISTRATION_COMPLETION:"1",OWNER_DIAGNOSTIC_MODE:"0",OWNER_IDENTITY_PILOT_MODE:"0",
    OWNER_DIAGNOSTIC_NETWORK:"Pi Testnet",A2U_INVITE_SECRET:randomBytes(32).toString("hex"),
    A2U_INVITE_PUBLIC_KEY:publicKey.export({format:"der",type:"spki"}).toString("base64"),
    A2U_RESTRICTED_PILOT:JSON.stringify({mode:"REGISTER",original,owner,excluded,approved})};
  const settings=a2uConsentSettings(env);
  assert.throws(()=>a2uConsentSettings({...env,A2U_INVITE_SECRET:undefined}));
  assert.throws(()=>a2uConsentSettings({...env,A2U_RESTRICTED_PILOT:JSON.stringify({mode:"IDENTIFY",original,owner})}));
  const key=uid=>({_id:{campaign:registrationCampaign,uid}});
  const consents=db.collection("a2u_testnet_consents");
  const invites=db.collection(collection);
  await consents.insertMany(original.map(uid=>({...key(uid),appId:consentAppId,consentedAt:new Date(),old:true,
    ...(uid===owner?{identityRegistrationV1:{verified:true}}:{})})));
  const old=await consents.find().toArray();
  const start=Date.now();
  let time=start;
  const now=()=>time;
  const admin=replacementAdmin(db,settings.pilot,{...settings.inviteKeys,privateKey},now);
  const second=replacementAdmin(db,settings.pilot,{...settings.inviteKeys,privateKey},now,secondSlot);
  await assert.rejects(second.issue());
  let code=await admin.issue();
  await assert.rejects(admin.issue());
  const newcomer="fixture-new";
  let claims={};
  const calls=[];
  const app=createA2uConsentApp({db,settings,now,horizonFetch:assert.fail,verifyFetch:async(url,options)=>{
    calls.push(url);
    const uid=options.headers.Authorization.slice(7);
    return Response.json({uid,app_id:consentAppId,credentials:{scopes:["username","payments","wallet_address"]},...claims});
  }});
  const server=app.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>server.close());
  const request=(path,body,session)=>fetch("http://127.0.0.1:"+server.address().port+path,{
    method:body?"POST":"GET",headers:{Origin:consentTestnetOrigin,"Content-Type":"application/json",
      ...(session && {Authorization:"Bearer "+session})},body:JSON.stringify(body)});
  const auth=(id,receipt)=>request("/api/auth/verify",{accessToken:id,accountProof:hash(id+":"+id),compareWallet:true,receipt});
  const submit=(id,extra={})=>request(registrationEndpoint+"/replacement",{
    accessToken:id,accountProof:hash(id+":"+id),language:"ar",version:consentVersion,accept:true,code,...extra});
  await t.test("explicit consent, code, account and application required",async()=>{
    for(const id of original)assert.equal((await submit(id)).status,403);
    assert.equal((await submit(newcomer,{accept:false})).status,400);
    assert.equal((await submit(newcomer,{uid:owner})).status,400);
    assert.equal((await submit(newcomer,{accountProof:"wrong"})).status,403);
    assert.equal((await submit(newcomer,{code:"bad"})).status,403);
    for(claims of [{network:"other"},{app_id:undefined},{app_id:"foreign"}])
      assert.equal((await submit(newcomer)).status,403);
    claims={};
    time=start+day;
    assert.equal((await submit(newcomer)).status,403);
    assert.equal((await invites.findOne({_id:slot})).state,"ISSUED");
  });
  let priorFriend;
  await t.test("friend registers before replacement",async()=>{
    const id=approved[0];
    const {sessionToken}=await (await auth(id)).json();
    assert.equal((await request(registrationEndpoint+"/identity",{accessToken:id,sdkWalletPresence:"missing"},sessionToken)).status,200);
    priorFriend=await consents.findOne(key(id));
  });
  await t.test("expired reissue is atomic, stale code rejected",async()=>{
    const stale=code;
    const results=await Promise.allSettled([admin.issue(),admin.issue()]);
    const wins=results.filter(r=>r.status==="fulfilled");
    assert.equal(wins.length,1);
    code=wins[0].value;
    assert.equal((await submit(newcomer,{code:stale})).status,403);
    time+=day-1000;
    const first=await (await submit(newcomer)).json();
    time+=2000;
    await assert.rejects(admin.issue());
    time=first.until;
    code=await admin.issue();
    assert.equal(await invites.countDocuments(),3);
    time+=day-1000;
  });
  const receipt=await (await submit(newcomer)).json();
  assert.match(receipt.match,/^[0-9]{6}$/);
  assert.equal(receipt.until,time+day);
  await t.test("retry does not renew, no consent or registration until approval",async()=>{
    time+=3000;
    assert.deepEqual(await (await submit(newcomer)).json(),receipt);
    assert.equal((await submit("outsider")).status,403);
    assert.equal((await auth(newcomer)).status,403);
    assert.equal(await consents.countDocuments(),5);
    assert.ok(!JSON.stringify(await invites.findOne({_id:slot})).includes(code));
  });
  const review=await admin.review();
  await t.test("wrong review, tampering and expired approval fail",async()=>{
    await assert.rejects(admin.approve(review,receipt.match,false));
    await assert.rejects(admin.approve(review,receipt.match==="123456"?"654321":"123456",true));
    await assert.rejects(admin.approve({...review,proof:"wrong"},receipt.match,true));
    await invites.updateOne({_id:slot},{$set:{"claim.uid":"other"}});
    await assert.rejects(admin.approve(review,receipt.match,true));
    await invites.updateOne({_id:slot},{$set:{"claim.uid":newcomer}});
    time=receipt.until;
    await assert.rejects(admin.approve(review,receipt.match,true));
    time=receipt.until-1000;
    assert.equal(await consents.countDocuments(),5);
  });
  const historic={...key(newcomer),appId:consentAppId,consentedAt:new Date(start-5000)};
  if(reuse)await t.test("legacy consent must be unique, valid and in scope",async()=>{
    await consents.insertOne({...historic});
    for(const delta of [{appId:"foreign"},{network:"Mainnet"},{consentedAt:new Date(time+1)},
      {revokedAt:new Date()},{consent:false},{invitationConsentV1:{}}]){
      await consents.replaceOne(key(newcomer),{...historic,...delta});
      await assert.rejects(admin.approve(review,receipt.match,true),/PRIOR_/);
      assert.equal((await invites.findOne({_id:slot})).state,"CONSENT_SUBMITTED");
    }
    await consents.replaceOne(key(newcomer),historic);
    const duplicate={uid:newcomer,campaign:registrationCampaign};
    await consents.insertOne({...historic,_id:duplicate});
    await assert.rejects(admin.approve(review,receipt.match,true),/AMBIGUOUS_CONSENT/);
    await consents.deleteOne({_id:duplicate});
    await assert.rejects(admin.approve(review,receipt.match==="000001"?"000002":"000001",true),/MATCH_FAILED/);
    const before=time;
    time=receipt.until;
    await assert.rejects(admin.approve(review,receipt.match,true),/EXPIRED/);
    time=before;
  });
  await t.test("single atomic approval, no duplicate",async()=>{
    const result=await Promise.allSettled([admin.approve(review,receipt.match,true),admin.approve(review,receipt.match,true)]);
    assert.equal(result.filter(x=>x.status==="fulfilled").length,1);
    assert.equal(await consents.countDocuments(),6);
    assert.equal((await submit(newcomer)).status,403);
    const row=await invites.findOne({_id:slot});
    await invites.updateOne({_id:slot},{$set:{approval:"fake"}});
    assert.notEqual((await auth(newcomer)).status,200);
    await invites.updateOne({_id:slot},{$set:{approval:row.approval}});
  });
  if(reuse)await t.test("prior receipt immutable, signed and rechecked during registration",async()=>{
    assert.deepEqual(await consents.findOne(key(newcomer)),historic);
    const signed=await invites.findOne({_id:slot});
    assert.deepEqual(signed.priorConsent,{campaign:registrationCampaign,appId:consentAppId,consentedAt:historic.consentedAt});
    await assert.rejects(admin.approve(review,receipt.match,true),/NOT_PENDING/);
    await invites.updateOne({_id:slot},{$unset:{priorConsent:1}});
    assert.notEqual((await auth(newcomer)).status,200);
    await invites.replaceOne({_id:slot},signed);
    const session=await (await auth(newcomer)).json();
    assert.ok(session.sessionToken);
    await consents.updateOne(key(newcomer),{$set:{revoked:true}});
    assert.notEqual((await request(registrationEndpoint+"/identity",{accessToken:newcomer,sdkWalletPresence:"missing"},session.sessionToken)).status,200);
    assert.deepEqual(await consents.findOne(key(newcomer)),{...historic,revoked:true});
    await consents.replaceOne(key(newcomer),{...historic,consentedAt:new Date(start-3000)});
    assert.notEqual((await auth(newcomer)).status,200);
    await consents.replaceOne(key(newcomer),historic);
  });
  await t.test("only three originals and approved replacement complete and read back",async()=>{
    for(const id of [owner,excluded,"outsider"])assert.equal((await auth(id)).status,403);
    await assert.rejects(admin.issue());
    assert.equal((await auth(approved[0])).status,200);
    assert.deepEqual(await consents.findOne(key(approved[0])),priorFriend);
    for(const id of [...approved.slice(1),newcomer]){
      const {sessionToken}=await (await auth(id)).json();
      const response=await request(registrationEndpoint+"/identity",{accessToken:id,sdkWalletPresence:"missing"},sessionToken);
      assert.equal(response.status,200);
      const result=await response.json();
      assert.equal(result.flags.EXECUTION_AUTHORIZED,false);
      assert.equal(result.flags.PAYMENT_DESTINATION_VERIFIED,false);
      const next=await (await auth(id,result.receipt)).json();
      const diag=await request(registrationEndpoint+"/diagnostics",undefined,next.sessionToken);
      assert.equal((await diag.json()).identityVerified,true);
    }
    for(const prior of old){
      const current=await consents.findOne({_id:prior._id});
      if(approved.includes(prior._id.uid))delete current.identityRegistrationV1;
      assert.deepEqual(current,prior);
    }
    assert.ok(calls.every(url=>url==="https://api.minepi.com/v2/me"));
  });
  await t.test("second independent invitation preserves first and all existing records",async t=>{
    const first=await invites.findOne({_id:slot});
    const saved=await consents.find().toArray();
    time+=60001;
    code=await second.issue();
    await assert.rejects(second.issue());
    for(const id of [...original,newcomer])assert.equal((await submit(id)).status,403);
    const id="fixture-successor";
    assert.equal((await auth(id)).status,403);
    const {match}=await (await submit(id)).json();
    const review=await second.review();
    await assert.rejects(second.approve(review,match,false));
    await second.approve(review,match,true);
    await assert.rejects(second.approve(review,match,true));
    await assert.rejects(second.issue());
    await t.test("successor requires all three scopes through existing registration UI helper",async()=>{
      const {freshRegistration}=await import("../lib/pi-registration.mjs");
      const required=["username","payments","wallet_address"];
      const before=await consents.findOne(key(id));
      for(const missing of [...required,null]){
        claims={credentials:{scopes:required.filter(scope=>scope!==missing)}};
        const result=await freshRegistration({authenticate:async scopes=>{
          assert.deepEqual(scopes,required);
          return {accessToken:id,user:{uid:id}};
        }},id,async token=>(await auth(token)).json(),async(session,body)=>{
          const response=await request(registrationEndpoint+"/identity",body,session);
          assert.equal(response.status,missing?422:200);
          return response.json();
        },assert.fail);
        if(missing)assert.deepEqual(await consents.findOne(key(id)),before);
        else {
          assert.equal(result.state.flags.IDENTITY_REGISTRATION_VERIFIED,true);
          assert.equal(result.state.flags.EXECUTION_AUTHORIZED,false);
        }
      }
      claims={};
    });
    assert.equal((await auth(newcomer)).status,200);
    assert.equal((await auth(owner)).status,403);
    assert.equal((await auth(excluded)).status,403);
    assert.deepEqual(await invites.findOne({_id:slot}),first);
    for(const row of saved)assert.deepEqual(await consents.findOne({_id:row._id}),row);
  });
});
