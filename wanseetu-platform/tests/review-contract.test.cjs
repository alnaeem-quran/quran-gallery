"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {createApplicantIndex,reviewDecision,aggregateStatus,reviewSummary}=require("../backend/review-contract.cjs");
const requestId="REQ-2027-ABCDEF1234";
const sample=()=>({
 guardian:{fullName:"ولي أمر تجريبي",phone:"00000000"},
 adult:{apply:true,courseId:"ADULT-TEST"},
 children:[{fullName:"طالب تجريبي 1",courseId:"CHILD-TEST-A"},{fullName:"طالب تجريبي 2",courseId:"CHILD-TEST-B"}]
});
test("creates independent applicant rows with no personal identity data",()=>{
 const rows=createApplicantIndex(requestId,sample());
 assert.equal(rows.length,3);
 assert.equal(rows[0].applicantId,requestId+"-A");
 assert.equal(rows[1].applicantId,requestId+"-C1");
 assert.equal(rows[2].applicantId,requestId+"-C2");
 assert.deepEqual(rows.map(x=>x.courseId),["ADULT-TEST","CHILD-TEST-A","CHILD-TEST-B"]);
 const serialized=JSON.stringify(rows);
 assert.equal(serialized.includes("00000000"),false);
 assert.equal(serialized.includes("ولي أمر"),false);
 assert.equal(serialized.includes("طالب تجريبي"),false);
});
test("children-only case skips adult row without changing child order",()=>{
 const s=sample();s.adult.apply=false;
 const rows=createApplicantIndex(requestId,s);
 assert.equal(rows.length,2);
 assert.equal(rows[0].applicantIndex,1);
});
test("adult-only request gets a single applicant",()=>{
 const s=sample();s.children=[];
 assert.equal(createApplicantIndex(requestId,s).length,1);
});
test("empty applicant family fails closed",()=>{
 const s=sample();s.adult.apply=false;s.children=[];
 assert.throws(()=>createApplicantIndex(requestId,s),/invalid_applicant_count/);
});
test("blocks invalid course id in child",()=>{
 const s=sample();delete s.children[0].courseId;
 assert.throws(()=>createApplicantIndex(requestId,s),/invalid_course/);
});
test("permits pending -> approved without reason",()=>{
 assert.deepEqual(reviewDecision("pending_review","approved",null),
 {ok:true,from:"pending_review",to:"approved",reasonCode:null});
});
test("requires structured reason for pending -> rejected",()=>{
 assert.deepEqual(reviewDecision("pending_review","rejected",null),{ok:false,error:"reason_required"});
 assert.equal(reviewDecision("pending_review","rejected","course_ineligible").ok,true);
});
test("needs_info can return to pending_review",()=>{
 assert.equal(reviewDecision("pending_review","needs_info","documents_incomplete").ok,true);
 assert.equal(reviewDecision("needs_info","pending_review",null).ok,true);
});
test("approved and rejected cannot silently reverse",()=>{
 assert.deepEqual(reviewDecision("approved","pending_review",null),{ok:false,error:"terminal_decision"});
 assert.deepEqual(reviewDecision("rejected","approved",null),{ok:false,error:"terminal_decision"});
});
test("rejects no-op or unauthorized direct transition",()=>{
 assert.equal(reviewDecision("pending_review","pending_review").ok,false);
 assert.equal(reviewDecision("pending_review","invalid").ok,false);
 assert.equal(reviewDecision("pending_review","needs_info","free text with personal data").ok,false);
});
test("aggregate status distinguishes complete from mixed outcomes",()=>{
 assert.equal(aggregateStatus(["approved","approved"]),"approved");
 assert.equal(aggregateStatus(["rejected","rejected"]),"rejected");
 assert.equal(aggregateStatus(["approved","rejected"]),"pending_review");
 assert.equal(aggregateStatus(["approved","needs_info"]),"needs_info");
});
test("summary contains decision status and course IDs only",()=>{
 const rows=createApplicantIndex(requestId,sample());
 rows[0].status="approved";
 const summary=reviewSummary(requestId,rows);
 assert.equal(summary.overallStatus,"pending_review");
 assert.deepEqual(Object.keys(summary.applicants[0]).sort(),["applicantId","courseId","kind","status"]);
});
