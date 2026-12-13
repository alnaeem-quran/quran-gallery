/* Store encrypted family request and per-applicant review index in ONE D1 batch.
 * D1 batch executes in a transaction; failures roll back all statements.
 * If an idempotency collision prevents the family insert, conditional inserts
 * cannot attach applicants to an unrelated family.
 */
"use strict";
const {createApplicantIndex}=require("./review-contract.cjs");
function buildRegistrationBatch(db,{requestId,value,fingerprint,sealed}){
 if(!db||typeof db.prepare!=="function"||!value||!sealed||
    typeof fingerprint!=="string"||!/^[a-f0-9]{64}$/.test(fingerprint)||
    typeof sealed.encrypted!=="string"||typeof sealed.iv!=="string")
   throw Error("invalid_registration_batch_input");
 const applicants=createApplicantIndex(requestId,value);
 const familyInsert=db.prepare(
   "INSERT OR IGNORE INTO family_requests (request_id,idempotency_key,request_fingerprint,encrypted_payload,payload_iv,applicant_count) VALUES (?,?,?,?,?,?)"
 ).bind(requestId,value.idempotencyKey,fingerprint,sealed.encrypted,sealed.iv,applicants.length);
 const statements=[familyInsert];
 for(const applicant of applicants){
   statements.push(db.prepare(
     "INSERT INTO family_applicants (applicant_id,request_id,applicant_index,applicant_kind,course_id) "+
     "SELECT ?,request_id,?,?,? FROM family_requests "+
     "WHERE request_id=? AND idempotency_key=? AND request_fingerprint=?"
   ).bind(
     applicant.applicantId,applicant.applicantIndex,applicant.kind,applicant.courseId,
     requestId,value.idempotencyKey,fingerprint
   ));
 }
 return {statements,applicants};
}
function checkRegistrationBatch(results,count){
 if(!Array.isArray(results)||results.length!==count+1)throw Error("invalid_registration_batch_result");
 const inserted=results[0]?.meta?.changes;
 if(inserted===0){
   // This may be an existing request with the same idempotency key.
   // Applicant insert results MUST be empty in this collision case.
   if(results.slice(1).some(r=>r.meta?.changes!==0))throw Error("idempotency_collision_dangling_applicant");
   return "duplicate";
 }
 if(inserted!==1||results.slice(1).some(r=>r.meta?.changes!==1))
   throw Error("incomplete_registration_batch");
 return "created";
}
module.exports={buildRegistrationBatch,checkRegistrationBatch};
