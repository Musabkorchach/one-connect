// Local administrative module only. No administrative HTTP endpoints.
import { randomInt, sign, verify } from "node:crypto";
import { consentAppId, registrationCampaign } from "../lib/pi-testnet-a2u-consent.mjs";
import { issued, check, collection, slot, day, bytes, mac, equal, checkedClaim, decision } from "./a2u-replacement.js";

export function replacementAdmin(db, pilot, keys, now=Date.now) {
  check(db.databaseName==="oneconnect_a2u_consent_testnet" && pilot.canInvite &&
    keys.privateKey?.asymmetricKeyType==="ed25519");
  const rows=db.collection(collection);
  const consents=db.collection("a2u_testnet_consents");
  const seal=data=>sign(null,data,keys.privateKey).toString("base64");
  const pending=row=>{
    const match=checkedClaim(row,keys,pilot);
    const until=+row.claim.consent.acceptedAt+day;
    check(row.state==="CONSENT_SUBMITTED" && +row.claim.consent.acceptedAt<=now() && now()<until);
    return {match,until};
  };
  return {
    async issue(){
      const alphabet="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const code=Array.from({length:20},()=>alphabet[randomInt(alphabet.length)]).join("");
      const at=now();
      const issue={slot,roster:pilot.roster,issuedAt:new Date(at),expiresAt:new Date(at+day),
        codeHash:mac(keys.secret,"code",code)};
      const signature=seal(bytes(issue));
      check(verify(null,bytes(issue),keys.publicKey,Buffer.from(signature,"base64")));
      const fresh={_id:slot,state:"ISSUED",issue,seal:signature};
      await db.client.withSession(session=>session.withTransaction(async()=>{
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
      const {until}=pending(row);
      return {proof:row.proof,until,language:row.claim.consent.language};
    },
    async approve(review,manualCode,confirmed){
      check(confirmed===true && typeof manualCode==="string" && /^[0-9]{6}$/.test(manualCode));
      return db.client.withSession(session=>session.withTransaction(async()=>{
        const row=await rows.findOne({_id:slot},{session});
        const {match,until}=pending(row);
        check(equal(match,manualCode) && equal(review.proof,row.proof));
        const approval=seal(decision(row));
        check(verify(null,decision(row),keys.publicKey,Buffer.from(approval,"base64")));
        check(!await consents.findOne({"invitationConsentV1.slot":slot},{session,projection:{_id:1}}));
        const _id={campaign:registrationCampaign,uid:row.claim.uid};
        check(!await consents.findOne({"_id.campaign":_id.campaign,"_id.uid":_id.uid},{projection:{_id:1},session}));
        const change=await rows.updateOne({_id:slot,state:"CONSENT_SUBMITTED",proof:row.proof,
          $expr:{$lt:["$$NOW",new Date(until)]}},{$set:{state:"CONSUMED",approval}},{session});
        check(change.matchedCount===1 && now()<until);
        await consents.insertOne({_id,appId:consentAppId,consentedAt:row.claim.consent.acceptedAt,
          invitationConsentV1:{...row.claim.consent,slot,proof:row.proof,approval}},{session});
        check(now()<until);
        return true;
      },{readConcern:{level:"snapshot"},writeConcern:{w:"majority"}}));
    }
  };
}
