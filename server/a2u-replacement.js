import { createHash, createHmac, createPublicKey, timingSafeEqual, verify } from "node:crypto";
import { BSON } from "mongodb";
import { consentAppId, registrationCampaign, registrationEndpoint } from "../lib/pi-testnet-a2u-consent.mjs";
import { consentVersion, statements } from "../lib/pi-testnet-a2u-invitation.mjs";

export const collection = "a2u_recipient_invitations_v1";
export const slot = consentAppId + ":" + registrationCampaign + ":Pi Testnet:restricted-replacement";
export const secondSlot = slot + ":owner-successor";
export const day = 86400000;
export const bytes = doc => BSON.serialize(doc);
export const hash = data => createHash("sha256").update(data).digest("hex");
export function check(value) {
  if (!value) throw new Error("Invitation unavailable");
}
export function equal(a,b) {
  return typeof a === "string" && typeof b === "string" &&
    timingSafeEqual(Buffer.from(hash(a),"hex"), Buffer.from(hash(b),"hex"));
}
export function mac(secret, kind, value) {
  check(Buffer.isBuffer(secret) && secret.length === 32);
  return createHmac("sha256",secret).update(kind+"\0").update(value).digest("hex");
}
export function normalize(raw) {
  check(typeof raw === "string" && /^[a-zA-Z2-9 -]{20,30}$/.test(raw));
  const code = raw.replace(/[ -]/g,"").toUpperCase();
  check(/^[A-HJ-NP-Z2-9]{20}$/.test(code));
  return code;
}
export function evidence(language, now) {
  check(typeof language === "string" && Object.hasOwn(statements,language));
  return { accepted:true, acceptedAt:new Date(now), language, version:consentVersion,
    textHash:hash(statements[language]), source:"pi_authenticated_explicit_consent" };
}

// Two independent signed slots. No invitation documents are created by HTTP.
export function invitationKeys(env, pilot) {
  if (env.A2U_INVITE_SECRET === undefined && env.A2U_INVITE_PUBLIC_KEY === undefined) return;
  check(pilot?.canInvite && /^[a-f0-9]{64}$/.test(env.A2U_INVITE_SECRET) &&
    typeof env.A2U_INVITE_PUBLIC_KEY === "string");
  const publicKey = createPublicKey({key:Buffer.from(env.A2U_INVITE_PUBLIC_KEY,"base64"),format:"der",type:"spki"});
  check(publicKey.asymmetricKeyType === "ed25519");
  return { publicKey, secret:Buffer.from(env.A2U_INVITE_SECRET,"hex") };
}
export function issued(row, keys, pilot) {
  check([slot,secondSlot].includes(row?._id) && row.issue.slot === row._id && row.issue.roster === pilot.roster &&
    row.issue.issuedAt instanceof Date && row.issue.expiresAt instanceof Date &&
    +row.issue.expiresAt === +row.issue.issuedAt + day &&
    verify(null,bytes(row.issue),keys.publicKey,Buffer.from(row.seal,"base64")));
}
export function checkedClaim(row, keys, pilot) {
  issued(row,keys,pilot);
  const {uid,consent}=row.claim;
  check(pilot.newcomer(uid) && consent.acceptedAt instanceof Date &&
    consent.acceptedAt >= row.issue.issuedAt && consent.acceptedAt < row.issue.expiresAt &&
    bytes(consent).equals(bytes(evidence(consent.language,+consent.acceptedAt))) &&
    equal(row.proof,mac(keys.secret,"consent",bytes({issue:row.issue,claim:row.claim}))));
  return String(parseInt(mac(keys.secret,"match",row.proof).slice(0,12),16)%1000000).padStart(6,"0");
}
// Omit the extension entirely for legacy approvals. The signed claim already binds the UID.
export const decision = row => bytes({issue:row.issue,claim:row.claim,proof:row.proof,
  ...(Object.hasOwn(row,"priorConsent") && {priorConsent:row.priorConsent})});

export function approvedFilter(row,keys,pilot) {
  check(row.state==="CONSUMED");
  checkedClaim(row,keys,pilot);
  check(verify(null,decision(row),keys.publicKey,Buffer.from(row.approval,"base64")));
  if(!Object.hasOwn(row,"priorConsent"))return {
    invitationConsentV1:{...row.claim.consent,slot:row._id,proof:row.proof,approval:row.approval},
    consentedAt:row.claim.consent.acceptedAt
  };
  const prior=row.priorConsent;
  check(prior.appId===consentAppId && prior.campaign===registrationCampaign &&
    prior.consentedAt instanceof Date && prior.consentedAt<row.issue.issuedAt &&
    (prior.network===undefined || prior.network==="Pi Testnet"));
  // Repeat this guard on the actual conditional update, including after authentication.
  return {consentedAt:prior.consentedAt, $and:[{$expr:{$and:[
    {$eq:["$appId",consentAppId]}, {$eq:["$consentedAt",prior.consentedAt]},
    prior.network===undefined ? {$eq:[{$type:"$network"},"missing"]} : {$eq:["$network","Pi Testnet"]},
    {$setIsSubset:[{$map:{input:{$objectToArray:"$$ROOT"},as:"field",in:"$$field.k"}},
      ["_id","appId","consentedAt","network","identityRegistrationV1","identityRegistrationHistoryV1"]]}
  ]}}]};
}
export async function checkFirst(db,keys,pilot,session,uid,issue) {
  const first=await db.collection(collection).findOne({_id:slot},session?{session}:{readConcern:{level:"majority"}});
  check(first?.state==="CONSUMED" && first.claim.uid!==uid);
  await verifyApprovedConsent(db,first,keys,pilot,session);
  const predecessor=hash(first.approval);
  if(issue)check(issue.predecessor===predecessor);
  return predecessor;
}
export async function verifyApprovedConsent(db,row,keys,pilot,session) {
  if(row._id===secondSlot)await checkFirst(db,keys,pilot,session,row.claim.uid,row.issue);
  const filter=approvedFilter(row,keys,pilot);
  const id={campaign:registrationCampaign,uid:row.claim.uid};
  const rows=db.collection("a2u_testnet_consents");
  const opts=session?{session}:{readConcern:{level:"majority"},maxTimeMS:4000};
  check(await rows.countDocuments({"_id.campaign":id.campaign,"_id.uid":id.uid},{...opts,limit:2})===1);
  check(await rows.findOne({_id:id,appId:consentAppId,...filter},{...opts,projection:{_id:1}}));
  return {approval:row.approval,filter};
}
export function registerReplacement({app,db,settings,verifyFetch,parseBody,now}) {
  const {pilot,inviteKeys:keys}=settings;
  const rows=db.collection(collection);
  const read=(id=slot)=>rows.findOne({_id:id},{readConcern:{level:"majority"},maxTimeMS:4000});
  let windowStart=now(), count=0;
  app.post(registrationEndpoint+"/replacement",parseBody,async(req,res)=>{
    const {accessToken,language,code,accept,version,accountProof}=req.body??{};
    if (accept!==true || version!==consentVersion || typeof accessToken!=="string" ||
        !/^[!-~]{1,3000}$/.test(accessToken) || Object.keys(req.query).length ||
        Object.keys(req.body).length!==6) return res.sendStatus(400);
    if(now()-windowStart>=60000){windowStart=now();count=0;}
    if(++count>20)return res.sendStatus(429);
    try {
      const first=await read();
      const row=first?.state==="CONSUMED"?await read(secondSlot):first;
      issued(row,keys,pilot);
      check(equal(row.issue.codeHash,mac(keys.secret,"code",normalize(code))));
      const response=await verifyFetch("https://api.minepi.com/v2/me",{
        headers:{Authorization:"Bearer "+accessToken},redirect:"error",signal:AbortSignal.timeout(8000)});
      check(response.ok);
      const {uid,app_id,network}=await response.json();
      check(app_id===consentAppId && (network===undefined || network==="Pi Testnet") &&
        pilot.newcomer(uid) && equal(accountProof,hash(accessToken+":"+uid)));
      if(row._id===secondSlot)await checkFirst(db,keys,pilot,undefined,uid,row.issue);
      if(row.state==="ISSUED"){
        check(!row.claim && !row.proof && !row.approval);
        const at=now();
        check(at>=row.issue.issuedAt && at<row.issue.expiresAt);
        const claim={uid,consent:evidence(language,at)};
        const proof=mac(keys.secret,"consent",bytes({issue:row.issue,claim}));
        await rows.updateOne({_id:row._id,state:"ISSUED",issue:row.issue,seal:row.seal,
          $expr:{$lt:["$$NOW","$issue.expiresAt"]}},
          {$set:{state:"CONSENT_SUBMITTED",claim,proof}},{upsert:false,writeConcern:{w:"majority"}});
      }
      const saved=await read(row._id);
      const match=checkedClaim(saved,keys,pilot);
      const until=+saved.claim.consent.acceptedAt+day;
      check(saved.state==="CONSENT_SUBMITTED" && saved.seal===row.seal && saved.claim.uid===uid &&
        saved.claim.consent.language===language && now()<until);
      return res.json({match,until});
    }catch{return res.sendStatus(403);}
  });
  return async uid=>{
    if(!pilot.newcomer(uid))return false;
    const first=await read();
    const row=first?.claim?.uid===uid?first:await read(secondSlot);
    if(row?.state!=="CONSUMED" || row.claim?.uid!==uid)return false;
    return verifyApprovedConsent(db,row,keys,pilot);
  };
}
