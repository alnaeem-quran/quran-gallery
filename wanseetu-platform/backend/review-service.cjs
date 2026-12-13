/* Private review application service.
 * Backend-only component, not an HTTP endpoint.
 * Caller MUST authenticate via verified server-side identity and MFA.
 * No plain names, phones, national IDs or full payloads in queries/responses.
 */
"use strict";
const {reviewDecision,reviewSummary}=require("./review-contract.cjs");
const safeId=s=>typeof s==="string"&&/^[A-Z0-9_-]{8,48}$/.test(s);
const allowedRole=new Set(["reviewer","supervisor"]);
const allowedStatus=new Set(["pending_review","needs_info","approved","rejected"]);
const jsonSafeRow=row=>({
 applicantId:row.applicant_id,
 kind:row.applicant_kind,
 courseId:row.course_id,
 status:row.review_status
});
function authorize(identity,role){
 // verified is ONLY asserted by a separate server-side authentication adapter.
 if(!identity||identity.verified!==true||
    typeof identity.subjectHash!=="string"||
    !/^[a-f0-9]{64}$/.test(identity.subjectHash)||
    !allowedRole.has(identity.role)){
   return {ok:false,error:"access_denied"};
 }
 if(role==="supervisor"&&identity.role!=="supervisor")return {ok:false,error:"insufficient_role"};
 return {ok:true,subjectHash:identity.subjectHash};
}
async function listRequestSummaries(db,identity,{limit=20,offset=0}={}){
 const auth=authorize(identity);if(!auth.ok)return auth;
 if(!Number.isInteger(limit)||limit<1||limit>50||
    !Number.isInteger(offset)||offset<0||offset>10000)
   return {ok:false,error:"invalid_pagination"};
 const rows=await db.prepare(
   "SELECT request_id,applicant_count,review_status,created_at FROM family_requests ORDER BY created_at DESC,request_id DESC LIMIT ? OFFSET ?"
 ).bind(limit,offset).all();
 return {ok:true,requests:(rows.results||[]).map(row=>({
   requestId:row.request_id,applicantCount:row.applicant_count,
   status:row.review_status,createdAt:row.created_at
 }))};
}
async function getReviewSummary(db,identity,requestId){
 const auth=authorize(identity);if(!auth.ok)return auth;
 if(!safeId(requestId))return {ok:false,error:"invalid_request_id"};
 const rows=await db.prepare(
   "SELECT applicant_id,applicant_kind,course_id,review_status FROM family_applicants WHERE request_id=? ORDER BY applicant_index"
 ).bind(requestId).all();
 if(!rows.results?.length)return {ok:false,error:"not_found"};
 const normalized=rows.results.map(jsonSafeRow);
 return {ok:true,...reviewSummary(requestId,normalized)};
}
async function decideApplicant(db,identity,input){
 const auth=authorize(identity);if(!auth.ok)return auth;
 if(!input||typeof input!=="object"||Array.isArray(input))return {ok:false,error:"invalid_input"};
 const {applicantId,expectedStatus,toStatus,reasonCode=null}=input;
 if(!safeId(applicantId)||!allowedStatus.has(expectedStatus)||!allowedStatus.has(toStatus))
   return {ok:false,error:"invalid_input"};
 if(Object.keys(input).some(k=>!["applicantId","expectedStatus","toStatus","reasonCode"].includes(k)))
   return {ok:false,error:"unexpected_fields"};
 const transition=reviewDecision(expectedStatus,toStatus,reasonCode);
 if(!transition.ok)return transition;
 // reviewer_subject_hash is an HMAC of a VERIFIED reviewer identity, never a user input.
 const auditId="AUD-"+crypto.randomUUID().replace(/-/g,"").toUpperCase().slice(0,20);
 const update=db.prepare(
   "UPDATE family_applicants SET review_status=?,decision_reason_code=?,reviewed_at=CURRENT_TIMESTAMP,reviewer_subject_hash=? WHERE applicant_id=? AND review_status=?"
 ).bind(toStatus,transition.reasonCode,auth.subjectHash,applicantId,expectedStatus);
 // SQLite changes() checks immediately prior UPDATE; D1 batch runs transactionally.
 const audit=db.prepare(
   "INSERT INTO review_audit (audit_id,request_id,applicant_id,from_status,to_status,decision_reason_code,reviewer_subject_hash) SELECT ?,request_id,applicant_id,?,?,?,? FROM family_applicants WHERE applicant_id=? AND changes()=1"
 ).bind(auditId,expectedStatus,toStatus,transition.reasonCode,auth.subjectHash,applicantId);
 // Recalculate the family's overall status after the audit is inserted.
 // This conditional statement touches the family only if the preceding
 // audit INSERT succeeded. D1 runs the entire batch as a transaction.
 const aggregate=db.prepare(
   "UPDATE family_requests SET review_status=CASE "+
     "WHEN NOT EXISTS (SELECT 1 FROM family_applicants WHERE request_id=family_requests.request_id AND review_status!='approved') THEN 'approved' "+
     "WHEN NOT EXISTS (SELECT 1 FROM family_applicants WHERE request_id=family_requests.request_id AND review_status!='rejected') THEN 'rejected' "+
     "WHEN EXISTS (SELECT 1 FROM family_applicants WHERE request_id=family_requests.request_id AND review_status='needs_info') THEN 'needs_info' "+
     "ELSE 'pending_review' END, updated_at=CURRENT_TIMESTAMP "+
     "WHERE request_id=(SELECT request_id FROM family_applicants WHERE applicant_id=?) AND changes()=1"
 ).bind(applicantId);
 const result=await db.batch([update,audit,aggregate]);
 if(result?.[0]?.meta?.changes!==1)return {ok:false,error:"conflict_or_not_found"};
 if(result?.[1]?.meta?.changes!==1)throw Error("audit_not_committed");
 if(result?.[2]?.meta?.changes!==1)throw Error("family_status_not_committed");
 return {ok:true,applicantId,status:toStatus,reasonCode:transition.reasonCode};
}
module.exports={authorize,listRequestSummaries,getReviewSummary,decideApplicant};
