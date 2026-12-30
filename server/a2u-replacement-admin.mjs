// Local administrative module only. No administrative HTTP endpoints.
import { randomInt, sign, verify } from "node:crypto";
import { consentAppId, registrationCampaign } from "../lib/pi-testnet-a2u-consent.mjs";
import { verifyApprovedConsent, issued, check, collection, slot as firstSlot, secondSlot, checkFirst, day, bytes, mac, equal, checkedClaim, decision } from "./a2u-replacement.js";

export function replacementAdmin(db, pilot, keys, now=Date.now, slot=firstSlot) {
  check(slot===firstSlot || slot===secondSlot);
  check(db.databaseName==="oneconnect_a2u_consent_testnet" && pilot.canInvite &&
    keys.privateKey?.asymmetricKeyType==="ed25519");
  const rows=db.collection(collection);
  const consents=db.collection("a2u_testnet_consents");
  const seal=data=>sign(null,data,keys.privateKey).toString("base64");
  function requireCondition(ok,reason){
    if(!ok)throw Object.assign(new Error(reason),{reason});
  }
  const pending=row=>{
    requireCondition(row?.state==="CONSENT_SUBMITTED" && !Object.hasOwn(row,"priorConsent") &&
      !Object.hasOwn(row,"approval"),"NOT_PENDING");
    const match=checkedClaim(row,keys,pilot);
    const until=+row.claim.consent.acceptedAt+day;
    requireCondition(+row.claim.consent.acceptedAt<=now() && now()<until,"EXPIRED");
    return {match,until};
  };
  return {
    async issue(){
      const alphabet="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const code=Array.from({length:20},()=>alphabet[randomInt(alphabet.length)]).join("");
      const at=now();
      const issue={slot,...(slot===secondSlot && {predecessor:await checkFirst(db,keys,pilot)}),roster:pilot.roster,issuedAt:new Date(at),expiresAt:new Date(at+day),
        codeHash:mac(keys.secret,"code",code)};
      const signature=seal(bytes(issue));
      check(verify(null,bytes(issue),keys.publicKey,Buffer.from(signature,"base64")));
      const fresh={_id:slot,state:"ISSUED",issue,seal:signature};
      await db.client.withSession(session=>session.withTransaction(async()=>{
        if(slot===secondSlot)await checkFirst(db,keys,pilot,session,undefined,issue);
        const prior=await rows.findOne({_id:slot},{session});
        check(!await consents.findOne({"invitationConsentV1.slot":slot},{session,projection:{_id:1}}));
        if(!prior)return rows.insertOne(fresh,{session});
        issued(prior,keys,pilot);
        let deadline=+prior.issue.expiresAt;
        if(prior.state==="CONSENT_SUBMITTED"){
          checkedClaim(prior,keys,pilot);
          deadline=+prior.claim.consent.acceptedAt+day;
        }else check(prior.state==="ISSUED" && !prior.claim && !prior.proof);
        check(!prior.approval && at>=deadline);
        await rows.insertOne({...prior,_id:slot+":"+prior.issue.codeHash,archivedAt:new Date(at)},{session});
        check((await rows.replaceOne({_id:slot,seal:prior.seal,state:prior.state},fresh,{session})).matchedCount===1);
      },{readConcern:{level:"snapshot"},writeConcern:{w:"majority"}}));
      return code;
    },
    async review(){
      const row=await rows.findOne({_id:slot},{readConcern:{level:"majority"}});
      check(row?._id===slot);
      if(slot===secondSlot)await checkFirst(db,keys,pilot,undefined,row.claim.uid,row.issue);
      const {until}=pending(row);
      return {proof:row.proof,until,language:row.claim.consent.language};
    },
    async approve(review,manualCode,confirmed){
      check(confirmed===true && typeof manualCode==="string" && /^[0-9]{6}$/.test(manualCode));
      return db.client.withSession(session=>session.withTransaction(async()=>{
        const row=await rows.findOne({_id:slot},{session});
        check(row?._id===slot);
        if(slot===secondSlot)await checkFirst(db,keys,pilot,session,row.claim.uid,row.issue);
        const {match,until}=pending(row);
        requireCondition(equal(review.proof,row.proof),"REVIEW_CHANGED");
        requireCondition(equal(match,manualCode),"MATCH_FAILED");
        requireCondition(!await consents.findOne({"invitationConsentV1.slot":slot},{session,projection:{_id:1}}),"SLOT_USED");
        const _id={campaign:registrationCampaign,uid:row.claim.uid};
        const previous=await consents.find({"_id.campaign":_id.campaign,"_id.uid":_id.uid},{session}).limit(2).toArray();
        requireCondition(previous.length<=1,"AMBIGUOUS_CONSENT");
        const prior=previous[0];
        if(prior){
          requireCondition(bytes(prior._id).equals(bytes(_id)) && prior.appId===consentAppId &&
            prior.consentedAt instanceof Date && +prior.consentedAt>0 && prior.consentedAt<row.issue.issuedAt &&
            (prior.network===undefined || prior.network==="Pi Testnet"),"PRIOR_SCOPE_INVALID");
          // Only the original minimal consent format is eligible. Unknown status/revocation fields fail closed.
          requireCondition(Object.keys(prior).every(k=>["_id","appId","consentedAt","network"].includes(k)),
            "PRIOR_STATUS_UNSUPPORTED");
          row.priorConsent={appId:consentAppId,campaign:registrationCampaign,consentedAt:prior.consentedAt,
            ...(prior.network!==undefined && {network:prior.network})};
        }
        const approval=seal(decision(row));
        check(verify(null,decision(row),keys.publicKey,Buffer.from(approval,"base64")));
        const change=await rows.updateOne({_id:slot,state:"CONSENT_SUBMITTED",proof:row.proof,
          $expr:{$lt:["$$NOW",new Date(until)]}},{$set:{state:"CONSUMED",approval,...(prior && {priorConsent:row.priorConsent})}},{session});
        check(change.matchedCount===1 && now()<until);
        if(!prior)await consents.insertOne({_id,appId:consentAppId,consentedAt:row.claim.consent.acceptedAt,
          invitationConsentV1:{...row.claim.consent,slot,proof:row.proof,approval}},{session});
        await verifyApprovedConsent(db,{...row,state:"CONSUMED",approval},keys,pilot,session);
        requireCondition(now()<until,"EXPIRED");
        return true;
      },{readConcern:{level:"snapshot"},writeConcern:{w:"majority"}}));
    }
  };
}
