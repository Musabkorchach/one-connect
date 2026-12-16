import test from "node:test";
import assert from "node:assert/strict";
import { audit, auditClient, classify } from "./a2u-registration-atlas.mjs";

const ids=Array.from({length:5},(_,i)=>"fixture_uid_"+i);
const fail=message=>{throw Object.assign(Error(message+" sensitive_marker"),{code:8000});};
function client(errors={}) {
  const operation=(stage,value)=>errors[stage]?fail(errors[stage]):value;
  const collection=name=>({
    listIndexes:()=>({toArray:()=>operation(name==="a2u_testnet_consents"?
      "CONSENTS_LIST_INDEXES":"HANDOFFS_LIST_INDEXES",[])}),
    aggregate:()=>({toArray:()=>operation("AGGREGATION",[{types:[],duplicates:[]}])}),
    find:(_,options)=>({toArray:()=>operation(options.projection.piScopeEvidence?
      "RECIPIENT_SCOPE_EVIDENCE":"CONSENTS_FIND",ids.map(uid=>({_id:{uid},
      piScopeEvidence:{source:"pi_platform_me",payments:"granted",walletAddress:"missing"}})))}),
    findOne:()=>operation("OWNER_CONSENT",{}),
  });
  return {connect:()=>operation("CONNECT",true),close:async()=>{},
    db:()=>({collection,admin:()=>({command:()=>operation("CONNECTION_STATUS",{})})})};
}

test("encoded stdin including spaces, non-ASCII and URI punctuation is decoded once without connecting",()=>{
  const value="  é/ع:#@+%20?$&=  ";
  const options=auditClient("\uFEFF"+encodeURIComponent(value)+"\r\n").options;
  assert.ok(options.credentials.password===value);
  assert.equal(options.credentials.source,"admin");
  assert.equal(options.credentials.username,"a2u_audit_readonly");
  assert.equal(options.dbName,"oneconnect_a2u_consent_testnet");
  assert.equal(options.srvHost,"oneconnectcalltest.l2soc5e.mongodb.net");
  assert.equal(options.tls,true);
  assert.equal(options.serverSelectionTimeoutMS,8000);
});

test("8000 alone never implies authentication failure",()=>{
  for(const [text,expected] of [["bad auth","AUTHENTICATION_FAILED"],["not authorized","NOT_AUTHORIZED"],
    ["unsupported command","COMMAND_NOT_SUPPORTED"],["invalid query","INVALID_QUERY"],["AtlasError","OTHER"]]){
    assert.equal(classify({code:8000,errorResponse:{errmsg:text}}).classification,expected);
  }
});

test("independent failures retain all unaffected results and suppress raw provider data",async()=>{
  const success=await audit(()=>client(),ids,ids[0]);
  assert.equal(Object.keys(success.STAGES).length,8);
  assert.ok(Object.values(success.STAGES).every(s=>s.status==="OK"));
  for(const stage of Object.keys(success.STAGES)){
    const report=await audit(()=>client({[stage]:"not authorized"}),ids,ids[0]);
    assert.deepEqual(report.STAGES[stage],{status:"FAILED",code:8000,classification:"NOT_AUTHORIZED"});
    for(const [key,value] of Object.entries(report.STAGES)) if(key!==stage)
      assert.equal(value.status,stage==="CONNECT"?"SKIPPED":"OK");
    assert.ok(!/fixture_uid|sensitive_marker/.test(JSON.stringify(report)));
  }
  const partial=await audit(()=>client({CONSENTS_LIST_INDEXES:"not allowed to execute",
    HANDOFFS_LIST_INDEXES:"unsupported command",AGGREGATION:"invalid query"}),ids);
  assert.equal(partial.RECIPIENTS.length,5);
  assert.ok(partial.RECIPIENTS.every(row=>row.payments==="granted"));
  assert.equal(partial.STAGES.OWNER_CONSENT.status,"SKIPPED");
});
