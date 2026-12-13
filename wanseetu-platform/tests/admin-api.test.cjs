"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {webcrypto}=require("node:crypto");
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const subject="a".repeat(64);
const identity={verified:true,role:"reviewer",subjectHash:subject};
const approved=async()=>({ok:true,identity});
const denied=async()=>({ok:false,error:"unauthorized"});
const env=()=>({
 ADMIN_HOSTNAME:"admin.example.invalid",
 DB:{prepare(sql){
  let values=[];
  return {
   bind(...args){values=args;return this;},
   async all(){
    if(sql.includes("FROM family_requests"))
      return {results:[{request_id:"REQ-DEMO-2027",applicant_count:2,review_status:"pending_review",created_at:"2026-12-14"}]};
    if(sql.includes("FROM family_applicants"))
      return {results:[{applicant_id:"REQ-DEMO-2027-A",applicant_kind:"adult",course_id:"ADULT-TEST",review_status:"pending_review",applicant_index:0}]};
    throw Error("unexpected query");
   }
  };
 }}
});
const call=(path,method="GET",opts={})=>new Request("https://"+(opts.host||"admin.example.invalid")+path,{
 method,headers:{...(opts.origin?{Origin:opts.origin}:{}),...(opts.body?{"content-type":"application/json"}:{})},
 ...(opts.body?{body:JSON.stringify(opts.body)}:{})
});
const handle=async()=> (await import("../backend/admin-api.mjs")).handleAdminRequest;
test("wrong hostname fails before identity verifier",async()=>{
 const h=await handle(),e=env();
 const r=await h(call("/api/admin/requests","GET",{host:"public.example.invalid"}),e,{verifyAccessIdentity:()=>{throw Error("should not verify");}});
 assert.equal(r.status,503);
});
test("denies anonymous admin GET, even without CORS origin header",async()=>{
 const h=await handle(),r=await h(call("/api/admin/requests"),env(),{verifyAccessIdentity:denied});
 assert.equal(r.status,401);
 assert.equal(r.headers.get("access-control-allow-origin"),null);
});
test("denies foreign origin even when identity verifier would approve",async()=>{
 const h=await handle(),r=await h(call("/api/admin/requests","GET",{origin:"https://evil.example.invalid"}),env(),{verifyAccessIdentity:approved});
 assert.equal(r.status,403);
});
test("returns bounded ID-only request summaries for signed reviewer",async()=>{
 const h=await handle(),r=await h(call("/api/admin/requests?limit=5&offset=0"),env(),{verifyAccessIdentity:approved});
 assert.equal(r.status,200);
 const body=await r.json();
 assert.equal(body.requests.length,1);
 assert.deepEqual(Object.keys(body.requests[0]).sort(),["applicantCount","createdAt","requestId","status"]);
 assert.equal(r.headers.get("access-control-allow-origin"),null);
 assert.equal(r.headers.get("cache-control"),"no-store");
});
test("rejects unsafe pagination and unknown query arguments",async()=>{
 const h=await handle();
 assert.equal((await h(call("/api/admin/requests?limit=500"),env(),{verifyAccessIdentity:approved})).status,400);
 assert.equal((await h(call("/api/admin/requests?studentPhone=1"),env(),{verifyAccessIdentity:approved})).status,400);
});
test("allows private applicant summary without student names",async()=>{
 const h=await handle(),r=await h(call("/api/admin/requests/REQ-DEMO-2027"),env(),{verifyAccessIdentity:approved});
 assert.equal(r.status,200);
 const body=await r.json();
 assert.deepEqual(Object.keys(body.applicants[0]).sort(),["applicantId","courseId","kind","status"]);
 assert.equal(JSON.stringify(body).includes("00000000"),false);
});
test("no network or DB query for unconfigured admin host",async()=>{
 const h=await handle(),e=env();delete e.ADMIN_HOSTNAME;
 assert.equal((await h(call("/api/admin/requests"),e,{verifyAccessIdentity:approved})).status,503);
});
test("anonymous POST decision fails before reading body",async()=>{
 const h=await handle(),r=await h(call("/api/admin/applicants/REQ-DEMO-2027-A/decision","POST",{body:{toStatus:"approved",expectedStatus:"pending_review"}}),env(),{verifyAccessIdentity:denied});
 assert.equal(r.status,401);
});
test("no cross origin OPTIONS on private endpoints",async()=>{
 const h=await handle(),r=await h(call("/api/admin/requests","OPTIONS",{origin:"https://admin.example.invalid"}),env(),{verifyAccessIdentity:approved});
 assert.equal(r.status,405);
});
test("rejects unexpected personal fields in decision payload",async()=>{
 const h=await handle(),r=await h(call("/api/admin/applicants/REQ-DEMO-2027-A/decision","POST",{body:{toStatus:"approved",expectedStatus:"pending_review",guardianPhone:"00000000"}}),env(),{verifyAccessIdentity:approved});
 assert.equal(r.status,400);
});
test("normal public routes are not consumed by admin handler",async()=>{
 const h=await handle();
 assert.equal(await h(call("/api/public/courses"),env(),{verifyAccessIdentity:approved}),null);
});
