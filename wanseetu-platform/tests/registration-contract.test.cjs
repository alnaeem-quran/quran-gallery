"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {validateFamilyRequest,normalPhone,publicReceipt,MAX_CHILDREN}=require("../backend/registration-contract.cjs");
const courses=new Set(["ADULT-A","CHILD-A","CHILD-B"]);
const sample=()=>({
 schemaVersion:1,
 idempotencyKey:"49b055c0-e835-4ad5-853c-155a200327bc",
 guardian:{fullName:"ولي أمر تجريبي",phone:"+973 0000 0000"},
 adult:{apply:true,courseId:"ADULT-A"},
 children:[{fullName:"طالب تجريبي أول",courseId:"CHILD-A"},{fullName:"طالب تجريبي ثان",courseId:"CHILD-B"}],
 consent:{privacyAccepted:true,guardianDeclarationAccepted:true}
});
const validate=p=>validateFamilyRequest(p,courses);
test("accepts independent family applications and normalizes Bahrain phone",()=>{
 const r=validate(sample());
 assert.equal(r.ok,true);
 assert.equal(r.value.children.length,2);
 assert.equal(r.value.guardian.phone,"00000000");
 assert.equal(r.value.children[1].courseId,"CHILD-B");
});
test("accepts guardian-only applicant with children",()=>{
 const p=sample();p.adult={apply:false};assert.equal(validate(p).ok,true);
});
test("accepts adult-only application",()=>{
 const p=sample();p.children=[];assert.equal(validate(p).ok,true);
});
test("rejects no applicants",()=>{
 const p=sample();p.children=[];p.adult={apply:false};assert.ok(validate(p).errors.includes("no_applicants"));
});
test("rejects missing privacy consent",()=>{
 const p=sample();p.consent.privacyAccepted=false;assert.ok(validate(p).errors.includes("consent_required"));
});
test("rejects hidden fields and credentials",()=>{
 const p=sample();p.apiKey="not-allowed";assert.ok(validate(p).errors.includes("unexpected_fields"));
});
test("rejects unknown course IDs",()=>{
 const p=sample();p.children[0].courseId="CLOSED-COURSE";assert.ok(validate(p).errors.includes("child_course_invalid_0"));
});
test("rejects too many child applicants",()=>{
 const p=sample();p.children=Array(MAX_CHILDREN+1).fill({fullName:"طالب تجريبي",courseId:"CHILD-A"});assert.ok(validate(p).errors.includes("children_count_invalid"));
});
test("rejects short or invalid Bahrain phone",()=>{
 const p=sample();p.guardian.phone="123";assert.ok(validate(p).errors.includes("guardian_phone"));
});
test("rejects missing request idempotency key",()=>{
 const p=sample();p.idempotencyKey="same-key";assert.ok(validate(p).errors.includes("invalid_idempotency_key"));
});
test("normalPhone accepts eight-digit Bahrain inputs and rejects unexpected lengths",()=>{
 assert.equal(normalPhone("+973 0000 0000"),"00000000");
 assert.equal(normalPhone("00000000"),"00000000");
 assert.equal(normalPhone("00973 0000 0000"),"");
});
test("public receipt never includes personal names or phone",()=>{
 const r=publicReceipt("REQ-2027-00001");
 assert.deepEqual(Object.keys(r).sort(),["message","ok","requestId","status"]);
 assert.equal(r.status,"pending_review");
});
