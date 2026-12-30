import { generateKeyPairSync, randomBytes, createPrivateKey, createPublicKey } from "node:crypto";
import { MongoClient } from "mongodb";
import { replacementAdmin } from "./a2u-replacement-admin.mjs";
import { a2uConsentSettings, consentDatabase } from "./pi-testnet-a2u-consent.js";
import { registrationCampaign, consentAppId } from "../lib/pi-testnet-a2u-consent.mjs";
import { verifyApprovedConsent, check, collection, slot as firstSlot, secondSlot, issued, day } from "./a2u-replacement.js";

async function run({action,config,vault,host,password,review,code,second=false}) {
  check(typeof second==="boolean");
  const slot=second?secondSlot:firstSlot;
  check(config.appId===consentAppId && config.campaign===registrationCampaign &&
    config.network==="Pi Testnet" && config.service==="oneconnect-a2u-owner-pilot-testnet");
  const raw=config.A2U_RESTRICTED_PILOT;
  const {pilot}=a2uConsentSettings({ONECONNECT_DEPLOYMENT:"a2u-consent-testnet",
    ONECONNECT_A2U_CONSENT_MONGODB_URI:"local",ONECONNECT_A2U_CONSENT_APP_ID:consentAppId,
    ONECONNECT_A2U_CONSENT_CAMPAIGN:registrationCampaign,OWNER_DIAGNOSTIC_NETWORK:"Pi Testnet",
    OWNER_DIAGNOSTIC_MODE:"0",OWNER_IDENTITY_PILOT_MODE:"0",ONECONNECT_A2U_REGISTRATION_COMPLETION:"1",
    A2U_RESTRICTED_PILOT:raw});
  check(pilot.canInvite);
  if(action==="Prepare"){
    const {privateKey}=generateKeyPairSync("ed25519");
    return {roster:pilot.roster,secret:randomBytes(32).toString("hex"),
      key:privateKey.export({format:"der",type:"pkcs8"}).toString("base64")};
  }
  check(vault.roster===pilot.roster && /^[a-f0-9]{64}$/.test(vault.secret));
  const privateKey=createPrivateKey({key:Buffer.from(vault.key,"base64"),format:"der",type:"pkcs8"});
  const publicKey=createPublicKey(privateKey);
  check(publicKey.asymmetricKeyType==="ed25519");
  if(action==="Verify")return {status:"VERIFIED"};
  if(action==="Public")return {value:publicKey.export({format:"der",type:"spki"}).toString("base64")};
  check(/^oneconnectcalltest\.[a-z0-9]+\.mongodb\.net$/.test(host) && password);
  const username="a2u_pilot_invitation_admin";
  const client=new MongoClient("mongodb+srv://"+host+"/"+consentDatabase+"?authSource=admin&tls=true",
    {auth:{username,password},serverSelectionTimeoutMS:15000});
  try {
    const info=(await client.db("admin").command({connectionStatus:1,showPrivileges:true})).authInfo;
    check(info.authenticatedUsers.length===1 && info.authenticatedUsers[0].user===username);
    const required=new Set([collection+":find",collection+":insert",collection+":update",
      "a2u_testnet_consents:find","a2u_testnet_consents:insert"]);
    for(const {resource,actions} of info.authenticatedUserPrivileges){
      check(resource.db===consentDatabase);
      for(const a of actions)check(required.delete(resource.collection+":"+a));
    }
    check(!required.size);
    const db=client.db(consentDatabase);
    const keys={privateKey,publicKey,secret:Buffer.from(vault.secret,"hex")};
    const admin=replacementAdmin(db,pilot,keys,Date.now,slot);
    if(action==="Issue")return {value:await admin.issue()};
    if(action==="Review")return await admin.review();
    check(action==="Approve" || action==="Status");
    if(action==="Approve")await admin.approve(review,code,true);
    const row=await db.collection(collection).findOne({_id:slot},{readConcern:{level:"majority"}});
    if(action==="Approve")check(row?.state==="CONSUMED" && row.proof===review.proof);
    if(!row)return {status:"EMPTY"};
    issued(row,keys,pilot);
    if(row.state==="CONSUMED"){
      await verifyApprovedConsent(db,row,keys,pilot);
      return {status:"CONSUMED",verified:true,reused:!!row.priorConsent};
    }
    check(["ISSUED","CONSENT_SUBMITTED"].includes(row.state));
    const deadline=row.state==="ISSUED"?+row.issue.expiresAt:+row.claim.consent.acceptedAt+day;
    return {status:Date.now()>=deadline?"EXPIRED":row.state,deadline:new Date(deadline).toISOString()};
  } finally {await client.close();}
}
// Output is a private pipe to the PowerShell wrapper only.
if(!process.stdin.isTTY && !process.stdout.isTTY){
  try {
    let data="";
    process.stdin.setEncoding("utf8");
    for await(const chunk of process.stdin)data+=chunk;
    process.stdout.write(JSON.stringify(await run(JSON.parse(data.trim()))));
  } catch (error) {
    const reasons=["NOT_PENDING","EXPIRED","REVIEW_CHANGED","MATCH_FAILED","SLOT_USED",
      "AMBIGUOUS_CONSENT","PRIOR_SCOPE_INVALID","PRIOR_STATUS_UNSUPPORTED"];
    const i=reasons.indexOf(error.reason);
    process.exitCode=i>=0?40+i:1;
  }
}
