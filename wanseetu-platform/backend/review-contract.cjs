/* Private reviewer workflow: deterministic domain rules, no network and no credentials.
 * API routes MUST authenticate an authorized reviewer before invoking this code.
 * This module intentionally does NOT expose any public route or decrypt user records.
 */
"use strict";
const ALLOWED=new Set(["pending_review","needs_info","approved","rejected"]);
const REASONS=new Set([
 "documents_incomplete","course_ineligible","duplicate_application",
 "needs_guardian_confirmation","manual_review","withdrawn","other"
]);
const MAX_APPLICANTS=9;
const isId=id=>typeof id==="string"&&/^[A-Z0-9_-]{8,48}$/.test(id);
function createApplicantIndex(requestId,request){
 if(!isId(requestId))throw Error("invalid_request_id");
 if(!request||!request.adult||!Array.isArray(request.children))throw Error("invalid_family_request");
 const applicants=[];
 if(request.adult.apply===true){
   if(typeof request.adult.courseId!=="string"||!request.adult.courseId)throw Error("invalid_course");
   applicants.push({applicantId:requestId+"-A",requestId,applicantIndex:0,kind:"adult",courseId:request.adult.courseId,status:"pending_review"});
 }
 request.children.forEach((child,i)=>{
   if(!child||typeof child.courseId!=="string"||!child.courseId)throw Error("invalid_course");
   applicants.push({applicantId:requestId+"-C"+(i+1),requestId,applicantIndex:i+1,kind:"child",courseId:child.courseId,status:"pending_review"});
 });
 if(!applicants.length||applicants.length>MAX_APPLICANTS)throw Error("invalid_applicant_count");
 return applicants;
}
function reviewDecision(existing,target,reason){
 if(!ALLOWED.has(existing)||!ALLOWED.has(target))return {ok:false,error:"invalid_review_status"};
 if(!["needs_info","approved","rejected","pending_review"].includes(target))return {ok:false,error:"invalid_target"};
 if(existing===target)return {ok:false,error:"no_change"};
 if(existing==="approved"||existing==="rejected")return {ok:false,error:"terminal_decision"};
 if(target==="pending_review"&&existing!=="needs_info")return {ok:false,error:"invalid_transition"};
 if(target==="needs_info"&&existing!=="pending_review")return {ok:false,error:"invalid_transition"};
 if((target==="rejected"||target==="needs_info")&&!REASONS.has(reason))
   return {ok:false,error:"reason_required"};
 if(target==="approved"&&(reason!==null&&reason!==undefined&&reason!==""))
   return {ok:false,error:"unexpected_reason"};
 if(target==="pending_review"&&(reason!==null&&reason!==undefined&&reason!==""))
   return {ok:false,error:"unexpected_reason"};
 return {ok:true,from:existing,to:target,reasonCode:(target==="approved"||target==="pending_review")?null:reason};
}
function aggregateStatus(statuses){
 if(!Array.isArray(statuses)||!statuses.length||statuses.some(s=>!ALLOWED.has(s)))throw Error("invalid_applicant_statuses");
 if(statuses.every(s=>s==="approved"))return "approved";
 if(statuses.every(s=>s==="rejected"))return "rejected";
 if(statuses.some(s=>s==="needs_info"))return "needs_info";
 return "pending_review";
}
function reviewSummary(requestId,rows){
 if(!isId(requestId)||!Array.isArray(rows))throw Error("invalid_review_summary");
 return {
   requestId,applicants:rows.map(r=>({applicantId:r.applicantId,kind:r.kind,courseId:r.courseId,status:r.status})),
   overallStatus:aggregateStatus(rows.map(r=>r.status))
 };
}
module.exports={createApplicantIndex,reviewDecision,aggregateStatus,reviewSummary,REASONS};
