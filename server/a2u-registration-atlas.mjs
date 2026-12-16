import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MongoClient } from "mongodb";
import { consentAppId as appId, registrationCampaign as campaign } from "../lib/pi-testnet-a2u-consent.mjs";

const field = "testnetWalletAddress";
const indexName = "unique_a2u_testnet_campaign_wallet";
const key = {appId:1,"_id.campaign":1,[field]:1};
const base = {appId,"_id.campaign":campaign};
const consent = {...base,consentedAt:{$type:"date"}};
const valid = uid => typeof uid === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(uid);
const scope = value => ["granted","missing","unreadable"].includes(value) ? value : "unknown";
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);

const database = "oneconnect_a2u_consent_testnet";
const read = {readConcern:{level:"majority"},maxTimeMS:8000};
const stages = ["CONNECT","CONNECTION_STATUS","CONSENTS_FIND","CONSENTS_LIST_INDEXES",
  "HANDOFFS_LIST_INDEXES","AGGREGATION","RECIPIENT_SCOPE_EVIDENCE","OWNER_CONSENT"];

export function classify(e) {
  // AtlasError 8000 is generic. Keep all provider text inside this function.
  const text = [e?.codeName,e?.message,e?.errmsg,e?.errorResponse?.errmsg,e?.cause?.message].join(" ");
  const code = e?.code ?? e?.errorResponse?.code;
  let classification = "OTHER";
  if (code===18 || /authenticationfailed|authentication failed|bad auth|unable to authenticate|requires authentication/i.test(text))
    classification="AUTHENTICATION_FAILED";
  else if (code===13 || /unauthorized|not authorized|not allowed to (execute|do action)|permission denied|insufficient privileges|not permitted to/i.test(text))
    classification="NOT_AUTHORIZED";
  else if (code===26 || /namespacenotfound/i.test(text)) classification="COLLECTION_MISSING";
  else if ([59,115].includes(code) || /commandnot(found|supported)|no such command|not supported|unsupported command|command .*not allowed/i.test(text))
    classification="COMMAND_NOT_SUPPORTED";
  else if ([2,9,14,72].includes(code) || /badvalue|failedtoparse|invalid(options|namespace)|invalid (query|projection|filter)|path collision|unknown operator/i.test(text))
    classification="INVALID_QUERY";
  else if (/network|timeout|serverselection/i.test(e?.name ?? "")) classification="NETWORK_OR_TIMEOUT";
  return {status:"FAILED",code:Number.isSafeInteger(code)?code:"unknown",classification};
}

async function probe(report, stage, fn) {
  try {
    const details = await fn();
    report.STAGES[stage]={status:"OK",...details};
  } catch (e) {
    report.STAGES[stage]=classify(e);
  }
}

export function auditClient(encoded) {
  const password=encoded.trim();
  if (!/^(?:[\w.~-]|%[a-fA-F0-9]{2})+$/.test(password)) throw Error("INVALID_INPUT");
  return new MongoClient("mongodb+srv://a2u_audit_readonly:"+password+
    "@oneconnectcalltest.l2soc5e.mongodb.net/"+database+"?tls=true&authSource=admin", {
      tls:true,tlsAllowInvalidCertificates:false,tlsAllowInvalidHostnames:false,serverSelectionTimeoutMS:8000,
    });
}

export async function inspect(db, ids, owner, report={STAGES:{}}) {
  const rows = db.collection("a2u_testnet_consents");
  const ready=Array.isArray(ids) && ids.length===5 && ids.every(valid) && new Set(ids).size===5;
  const filter=ready ? {...consent,"_id.uid":{$in:ids}} : consent;
  await probe(report,"CONNECTION_STATUS",async()=>{
    const {authInfo}=await db.admin().command({connectionStatus:1,showPrivileges:true});
    const grants=authInfo?.authenticatedUserPrivileges;
    const allowed=action=>!Array.isArray(grants) ? "UNKNOWN" : grants.some(({resource:r,actions})=>
      (r.anyResource || (["",database].includes(r.db) && ["","a2u_testnet_consents"].includes(r.collection))) &&
      (actions.includes(action)||actions.includes("anyAction")));
    return {account:"audit_only",FIND_GRANT:allowed("find"),CONSENTS_LIST_INDEXES_GRANT:allowed("listIndexes")};
  });
  await probe(report,"CONSENTS_FIND",async()=>{
    const found=await rows.find(filter,{...read,projection:{"_id.uid":1,testnetWalletAddress:1}}).toArray();
    return {count:found.length,scope:ready?"FIVE_RECIPIENTS":"CAMPAIGN"};
  });
  for (const name of ["a2u_testnet_consents","a2u_testnet_uid_handoffs"]) {
    const stage = name==="a2u_testnet_consents" ? "CONSENTS_LIST_INDEXES" : "HANDOFFS_LIST_INDEXES";
    await probe(report,stage,async()=>{
      const indexes = await db.collection(name).listIndexes({maxTimeMS:8000}).toArray();
      report[name] = indexes.map(i => ({
        name: [indexName,"_id_","expiresAt_1"].includes(i.name) ? i.name : "other",
        keys:Object.entries(i.key).map(([k,v])=>[Object.hasOwn(key,k)||["_id","expiresAt"].includes(k)?k:"other",
          v===1||v===-1?v:"other"]),
        unique:!!i.unique, ttlSeconds:Number.isFinite(i.expireAfterSeconds)?i.expireAfterSeconds:null,
        partial:i.partialFilterExpression ? same(i.partialFilterExpression,{[field]:{$type:"string"}}) ?
          "wallet_string" : "other" : "none",
      }));
      if (name==="a2u_testnet_consents") {
        report.WALLET_INDEX_MATCH=indexes.some(i=>i.name===indexName && i.unique===true && same(i.key,key) &&
          same(i.partialFilterExpression,{[field]:{$type:"string"}}));
      } else {
        report.HANDOFF_TTL_MATCH=indexes.some(i=>same(i.key,{expiresAt:1}) && i.expireAfterSeconds===0 && !i.partialFilterExpression);
      }
      return {count:indexes.length};
    });
    if (report.STAGES[stage].status==="FAILED") report[name]=report.STAGES[stage].code===26 ?
      "COLLECTION_MISSING" : "INDEX_READ_UNAVAILABLE";
  }
  await probe(report,"AGGREGATION",async()=>{
    const [counts] = await rows.aggregate([{$match:base},{$facet:{
      types:[{$group:{_id:{$cond:[{$eq:["$"+field,""]},"empty",{$type:"$"+field}]},count:{$sum:1}}}],
      duplicates:[{$match:{[field]:{$type:"string"}}},{$group:{_id:"$"+field,n:{$sum:1}}},
        {$match:{n:{$gt:1}}},{$count:"groups"}],
    }}],{maxTimeMS:8000,allowDiskUse:false}).toArray();
    report.WALLET_TYPES=Object.fromEntries(counts.types.map(x=>[x._id,x.count]));
    report.DUPLICATE_STRING_GROUPS_INCLUDING_EMPTY=counts.duplicates[0]?.groups ?? 0;
  });
  report.RECIPIENTS=ready?"READ_FAILED":"LOCAL_LIST_UNAVAILABLE";
  if(!ready) report.STAGES.RECIPIENT_SCOPE_EVIDENCE={status:"SKIPPED",reason:"LOCAL_LIST_UNAVAILABLE"};
  else await probe(report,"RECIPIENT_SCOPE_EVIDENCE",async()=>{
    const saved=await rows.find(filter,{...read,projection:{"_id.uid":1,piScopeEvidence:1}}).toArray();
    report.RECIPIENTS=ids.map((uid,i)=>{
      const matches=saved.filter(row=>row._id.uid===uid);
      const e=matches.length===1 && matches[0].piScopeEvidence;
      const evidence=e?.source==="pi_platform_me" ? e : {};
      return {number:i+1,consents:matches.length,username:scope(evidence.username),payments:scope(evidence.payments),
        wallet_address:scope(evidence.walletAddress),observedAt:evidence.observedAt instanceof Date ? evidence.observedAt.toISOString():null};
    });
    return {count:saved.length};
  });
  report.OWNER_CONSENT="NOT_PROVEN";
  if(!valid(owner)) report.STAGES.OWNER_CONSENT={status:"SKIPPED",reason:"OWNER_NOT_CONFIGURED"};
  else await probe(report,"OWNER_CONSENT",async()=>{
    report.OWNER_CONSENT=Boolean(await rows.findOne({...consent,"_id.uid":owner},{...read,projection:{_id:1}}));
  });
  return report;
}

export async function audit(connect,ids,owner) {
  const report={STAGES:Object.fromEntries(stages.map(stage=>[stage,{status:"SKIPPED",reason:"NO_CONNECTION"}]))};
  let client;
  try {
    await probe(report,"CONNECT",async()=>{
      client=connect();
      await client.connect();
    });
    if(report.STAGES.CONNECT.status==="OK") await inspect(client.db(database),ids,owner,report);
    return report;
  } finally { if(client) await client.close().catch(()=>{}); }
}

async function main(){
  try {
    let ids;
    try {
      const settings=JSON.parse(readFileSync(join(process.env.LOCALAPPDATA,"OneConnect-A2U-Mongo-Testnet",
        "a2u-testnet-inputs.json"),"utf8").replace(/^\uFEFF/,""));
      if(settings.testnetAppId===appId) ids=settings.recipientUids;
    } catch { /* No guessing recipient order. */ }
    // Only use a previously verified, operator-provisioned Testnet identity.
    const owner=process.env.OWNER_DIAGNOSTIC_NETWORK==="Pi Testnet" &&
      process.env.OWNER_DIAGNOSTIC_APP_ID===appId ? process.env.OWNER_DIAGNOSTIC_UID : undefined;
    const report=await audit(()=>auditClient(readFileSync(0,"utf8")),ids,owner);
    console.log(JSON.stringify(report,null,2));
    if(Object.values(report.STAGES).some(stage=>stage.status==="FAILED")) process.exitCode=2;
  } catch(e) {
    console.log(JSON.stringify({LOCAL_SETUP:classify(e)}));
    process.exitCode=2;
  }
}
if(import.meta.main) await main();
