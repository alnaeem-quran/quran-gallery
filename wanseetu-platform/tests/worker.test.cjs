"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {Buffer}=require("node:buffer");
const {webcrypto}=require("node:crypto");
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const ORIGIN="https://preview.example.invalid";
const encKey=Buffer.alloc(32,11).toString("base64");
const hmacKey=Buffer.alloc(32,22).toString("base64");
const UUID="49b055c0-e835-4ad5-853c-155a200327bc";
const family=()=>({
  schemaVersion:1,idempotencyKey:UUID,
  guardian:{fullName:"ولي أمر تجريبي",phone:"+973 3900 2212"},
  adult:{apply:true,courseId:"ADULT-A"},
  children:[{fullName:"طالب تجريبي أول",courseId:"CHILD-A"}],
  consent:{privacyAccepted:true,guardianDeclarationAccepted:true}
});
function db(){
 const rows=new Map(),catalog=[{course_id:"ADULT-A",title:"Adults test",audience:"adult"},{course_id:"CHILD-A",title:"Children test",audience:"child"}];
 return {
  rows,catalog,
  prepare(sql){
    let values=[];
    const chain={
      bind(...args){values=args;return chain;},
      async all(){
        if(sql.includes("FROM courses")){
          const result=sql.includes("ORDER BY title")?catalog.map(c=>({...c})):catalog.map(c=>({...c}));
          return {results:result};
        }
        throw Error("unexpected SQL all");
      },
      async first(){
        if(sql.includes("FROM family_requests"))return rows.get(values[0])||null;
        throw Error("unexpected SQL first");
      },
      async run(){
        if(!sql.includes("INSERT OR IGNORE"))throw Error("unexpected SQL run");
        if(rows.has(values[1]))return {meta:{changes:0}};
        rows.set(values[1],{request_id:values[0],request_fingerprint:values[2],encrypted_payload:values[3],payload_iv:values[4],applicant_count:values[5]});
        return {meta:{changes:1}};
      }
    };
    return chain;
  }
 };
}
function envWithDb(){
 return {DB:db(),PUBLIC_ORIGIN:ORIGIN,TURNSTILE_SECRET:"test-secret",TURNSTILE_EXPECTED_HOSTNAME:"preview.example.invalid",DATA_ENCRYPTION_KEY:encKey,DATA_HMAC_KEY:hmacKey};
}
function post(value,options={}){
 return new Request("https://api.example.invalid/api/registration-requests",{
  method:"POST",headers:{"content-type":options.contentType||"application/json",Origin:options.origin===undefined?ORIGIN:options.origin},
  body:JSON.stringify({request:value,turnstileToken:"test-token-long-enough-value"})
 });
}
const handler=async()=> (await import("../backend/worker.mjs")).handleRequest;
test("public courses only exposes publishable course fields",async()=>{
 const env=envWithDb();const fetch=await handler();
 const result=await fetch(new Request("https://api.example.invalid/api/public/courses"),env);
 assert.equal(result.status,200);
 const data=await result.json();assert.equal(data.courses.length,2);
 assert.deepEqual(Object.keys(data.courses[0]).sort(),["audience","id","title"]);
});
test("blocks cross-origin submissions before reading applicant payload",async()=>{
 const env=envWithDb(),fetch=await handler();
 const result=await fetch(post(family(),{origin:"https://untrusted.example.invalid"}),env);
 assert.equal(result.status,403);assert.equal(env.DB.rows.size,0);
});
test("fails closed without encryption key",async()=>{
 const env=envWithDb();delete env.DATA_ENCRYPTION_KEY;
 const fetch=await handler(),response=await fetch(post(family()),env,{verifyTurnstile:async()=>true});
 assert.equal(response.status,503);
});
test("valid submission stores AES-GCM ciphertext and no clear personal data",async()=>{
 const env=envWithDb(),fetch=await handler();
 const res=await fetch(post(family()),env,{verifyTurnstile:async()=>true});
 assert.equal(res.status,202);
 const receipt=await res.json();
 assert.equal(receipt.status,"pending_review");
 assert.equal(env.DB.rows.size,1);
 const record=[...env.DB.rows.values()][0];
 assert.equal(record.applicant_count,2);
 assert.ok(!JSON.stringify(record).includes("ولي أمر تجريبي"));
 assert.ok(!JSON.stringify(record).includes("39002212"));
 assert.ok(!JSON.stringify(receipt).includes("39002212"));
 assert.ok(record.encrypted_payload.length>40);
 assert.ok(record.payload_iv.length>=16);
});
test("repeated idempotency key returns same reference without second write",async()=>{
 const env=envWithDb(),fetch=await handler();
 const a=await fetch(post(family()),env,{verifyTurnstile:async()=>true});
 const b=await fetch(post(family()),env,{verifyTurnstile:async()=>false});
 assert.equal(a.status,202);assert.equal(b.status,200);
 assert.equal((await a.json()).requestId,(await b.json()).requestId);
 assert.equal(env.DB.rows.size,1);
});
test("same idempotency key with changed applicant rejects conflict",async()=>{
 const env=envWithDb(),fetch=await handler(),changed=family();changed.children[0].fullName="اسم آخر للاختبار";
 await fetch(post(family()),env,{verifyTurnstile:async()=>true});
 const response=await fetch(post(changed),env,{verifyTurnstile:async()=>true});
 assert.equal(response.status,409);assert.equal(env.DB.rows.size,1);
});
test("adult cannot select child course",async()=>{
 const env=envWithDb(),fetch=await handler(),value=family();value.adult.courseId="CHILD-A";
 const result=await fetch(post(value),env,{verifyTurnstile:async()=>true});
 assert.equal(result.status,400);assert.equal(env.DB.rows.size,0);
});
test("child cannot select adult course",async()=>{
 const env=envWithDb(),fetch=await handler(),value=family();value.children[0].courseId="ADULT-A";
 const result=await fetch(post(value),env,{verifyTurnstile:async()=>true});
 assert.equal(result.status,400);
});
test("rejects failed Turnstile challenge",async()=>{
 const env=envWithDb(),fetch=await handler();
 const response=await fetch(post(family()),env,{verifyTurnstile:async()=>false});
 assert.equal(response.status,403);assert.equal(env.DB.rows.size,0);
});
test("rejects unexpected request data with names of private internal identifiers",async()=>{
 const env=envWithDb(),fetch=await handler(),value=family();value.guardian.person_id="PER-123";
 const result=await fetch(post(value),env,{verifyTurnstile:async()=>true});
 assert.equal(result.status,400);
});
test("CORS preflight permits only configured origin",async()=>{
 const env=envWithDb(),fetch=await handler();
 const allowed=await fetch(new Request("https://api.example.invalid/api/registration-requests",{method:"OPTIONS",headers:{Origin:ORIGIN}}),env);
 assert.equal(allowed.status,204);assert.equal(allowed.headers.get("access-control-allow-origin"),ORIGIN);
 const denied=await fetch(new Request("https://api.example.invalid/api/registration-requests",{method:"OPTIONS",headers:{Origin:"https://bad.example.invalid"}}),env);
 assert.equal(denied.status,403);
});
test("does not respond on nonexistent admin routes",async()=>{
 const env=envWithDb(),fetch=await handler();
 const result=await fetch(new Request("https://api.example.invalid/api/admin/requests"),env);
 assert.equal(result.status,404);
});
