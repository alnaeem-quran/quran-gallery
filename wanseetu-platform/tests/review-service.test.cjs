"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {webcrypto}=require("node:crypto");
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const {authorize,listRequestSummaries,getReviewSummary,decideApplicant}=require("../backend/review-service.cjs");
const subject="a".repeat(64);
const reviewer={verified:true,subjectHash:subject,role:"reviewer"};
const fake=()=>{
 const state={
  applications:new Map([
   ["REQ-DEMO-2027-A",{request_id:"REQ-DEMO-2027",applicant_id:"REQ-DEMO-2027-A",applicant_kind:"adult",course_id:"ADULT-TEST",review_status:"pending_review",applicant_index:0}],
   ["REQ-DEMO-2027-C1",{request_id:"REQ-DEMO-2027",applicant_id:"REQ-DEMO-2027-C1",applicant_kind:"child",course_id:"CHILD-TEST",review_status:"pending_review",applicant_index:1}]
  ]),
  audits:[],batchCalls:0,queries:0,familyStatus:"pending_review"
 };
 const prepare=sql=>{
  let bound=[];
  const stmt={
   bind(...args){bound=args;return stmt;},
   async all(){
    state.queries++;
    if(sql.includes("FROM family_requests"))return {results:[{request_id:"REQ-DEMO-2027",applicant_count:2,review_status:state.familyStatus,created_at:"2026-12-14"}]};
    if(sql.includes("FROM family_applicants")){
     const list=[...state.applications.values()].filter(x=>x.request_id===bound[0]).sort((a,b)=>a.applicant_index-b.applicant_index);
     return {results:list};
    }
    throw Error("unexpected query");
   },
   sql,bound:()=>bound
  };
  return stmt;
 };
 return {state,prepare,async batch(ops){
   state.batchCalls++;
   const [update,audit,aggregate]=ops;
   assert.equal(ops.length,3);
   assert.match(update.sql,/review_status=\?/);
   assert.match(update.sql,/AND review_status=\?/);
   assert.match(audit.sql,/INSERT INTO review_audit/);
   assert.match(aggregate.sql,/UPDATE family_requests/);
   assert.match(aggregate.sql,/AND changes\(\)=1/);
   const [target,reason,actor,id,expected]=update.bound();
   const row=state.applications.get(id);
   if(!row||row.review_status!==expected)
     return [{meta:{changes:0}},{meta:{changes:0}},{meta:{changes:0}}];
   row.review_status=target;
   row.decision_reason_code=reason;
   state.audits.push({request_id:row.request_id,applicant_id:id,from:expected,to:target,reason,actor});
   const all=[...state.applications.values()].map(x=>x.review_status);
   state.familyStatus=all.every(x=>x==="approved")?"approved":
     all.every(x=>x==="rejected")?"rejected":
     all.includes("needs_info")?"needs_info":"pending_review";
   return [{meta:{changes:1}},{meta:{changes:1}},{meta:{changes:1}}];
 }};
};
test("denies missing or unverified identity before any query",async()=>{
 const db=fake();
 for(const identity of [null,{role:"reviewer",subjectHash:subject},{verified:true,role:"guest",subjectHash:subject},{verified:true,role:"reviewer",subjectHash:"x"}]){
  const response=await listRequestSummaries(db,identity);
  assert.equal(response.ok,false);
 }
 assert.equal(db.state.queries,0);
});
test("authorized review list has IDs/status only and limited pagination",async()=>{
 const db=fake(),response=await listRequestSummaries(db,reviewer,{limit:5});
 assert.equal(response.ok,true);assert.equal(response.requests[0].applicantCount,2);
 assert.deepEqual(Object.keys(response.requests[0]).sort(),["applicantCount","createdAt","requestId","status"]);
 assert.equal((await listRequestSummaries(db,reviewer,{limit:999})).ok,false);
});
test("request detail excludes guardian identity and phone",async()=>{
 const db=fake(),response=await getReviewSummary(db,reviewer,"REQ-DEMO-2027");
 assert.equal(response.ok,true);assert.equal(response.applicants.length,2);
 assert.deepEqual(Object.keys(response.applicants[0]).sort(),["applicantId","courseId","kind","status"]);
 assert.equal(JSON.stringify(response).includes("00000000"),false);
});
test("rejects invalid request ID without querying",async()=>{
 const db=fake(),response=await getReviewSummary(db,reviewer,"../invalid");
 assert.equal(response.error,"invalid_request_id");assert.equal(db.state.queries,0);
});
test("independent decision atomically appends audit",async()=>{
 const db=fake();
 const a=await decideApplicant(db,reviewer,{applicantId:"REQ-DEMO-2027-A",expectedStatus:"pending_review",toStatus:"approved"});
 assert.equal(a.ok,true);assert.equal(db.state.audits.length,1);
 assert.equal(db.state.audits[0].actor,subject);
 assert.equal(db.state.applications.get("REQ-DEMO-2027-A").review_status,"approved");
 assert.equal(db.state.applications.get("REQ-DEMO-2027-C1").review_status,"pending_review");
});
test("conflicting status does not write new audit",async()=>{
 const db=fake(),input={applicantId:"REQ-DEMO-2027-C1",expectedStatus:"pending_review",toStatus:"approved"};
 assert.equal((await decideApplicant(db,reviewer,input)).ok,true);
 const again=await decideApplicant(db,reviewer,input);
 assert.deepEqual(again,{ok:false,error:"conflict_or_not_found"});
 assert.equal(db.state.audits.length,1);
});
test("reason-code transitions enforce expected policy before DB writes",async()=>{
 const db=fake();
 const invalid=await decideApplicant(db,reviewer,{applicantId:"REQ-DEMO-2027-C1",expectedStatus:"pending_review",toStatus:"rejected",reasonCode:"unstructured personal notes"});
 assert.equal(invalid.error,"reason_required");
 assert.equal(db.state.batchCalls,0);
 const valid=await decideApplicant(db,reviewer,{applicantId:"REQ-DEMO-2027-C1",expectedStatus:"pending_review",toStatus:"needs_info",reasonCode:"documents_incomplete"});
 assert.equal(valid.ok,true);
 assert.equal(db.state.audits[0].reason,"documents_incomplete");
});
test("unverified user cannot write review even with matching IDs",async()=>{
 const db=fake();
 const response=await decideApplicant(db,{verified:false,subjectHash:subject,role:"reviewer"},{applicantId:"REQ-DEMO-2027-A",expectedStatus:"pending_review",toStatus:"approved"});
 assert.equal(response.error,"access_denied");
 assert.equal(db.state.batchCalls,0);
});
test("rejects unexpected decision fields",async()=>{
 const db=fake();
 const response=await decideApplicant(db,reviewer,{applicantId:"REQ-DEMO-2027-A",expectedStatus:"pending_review",toStatus:"approved",rawPhone:"00000000"});
 assert.equal(response.error,"unexpected_fields");
 assert.equal(db.state.batchCalls,0);
});
test("fails closed if audit write does not occur",async()=>{
 const db=fake(),original=db.batch;
 db.batch=async actions=>{const result=await original(actions);result[1].meta.changes=0;return result;};
 await assert.rejects(()=>decideApplicant(db,reviewer,{applicantId:"REQ-DEMO-2027-A",expectedStatus:"pending_review",toStatus:"approved"}),/audit_not_committed/);
});

test("family stays pending while only adult is approved",async()=>{
 const db=fake();
 await decideApplicant(db,reviewer,{applicantId:"REQ-DEMO-2027-A",expectedStatus:"pending_review",toStatus:"approved"});
 assert.equal(db.state.familyStatus,"pending_review");
 assert.equal(db.state.audits.length,1);
});
test("family becomes approved only after both applicants are approved",async()=>{
 const db=fake();
 await decideApplicant(db,reviewer,{applicantId:"REQ-DEMO-2027-A",expectedStatus:"pending_review",toStatus:"approved"});
 await decideApplicant(db,reviewer,{applicantId:"REQ-DEMO-2027-C1",expectedStatus:"pending_review",toStatus:"approved"});
 assert.equal(db.state.familyStatus,"approved");
 assert.equal(db.state.audits.length,2);
 const list=await listRequestSummaries(db,reviewer);
 assert.equal(list.requests[0].status,"approved");
});
test("needs information on one child changes family status without affecting adult",async()=>{
 const db=fake();
 await decideApplicant(db,reviewer,{applicantId:"REQ-DEMO-2027-A",expectedStatus:"pending_review",toStatus:"approved"});
 await decideApplicant(db,reviewer,{applicantId:"REQ-DEMO-2027-C1",expectedStatus:"pending_review",toStatus:"needs_info",reasonCode:"documents_incomplete"});
 assert.equal(db.state.familyStatus,"needs_info");
 assert.equal(db.state.applications.get("REQ-DEMO-2027-A").review_status,"approved");
});
test("conflicting applicant decision cannot change family aggregate",async()=>{
 const db=fake(),input={applicantId:"REQ-DEMO-2027-A",expectedStatus:"pending_review",toStatus:"approved"};
 await decideApplicant(db,reviewer,input);
 const before=db.state.familyStatus;
 const result=await decideApplicant(db,reviewer,input);
 assert.equal(result.error,"conflict_or_not_found");
 assert.equal(db.state.familyStatus,before);
});
