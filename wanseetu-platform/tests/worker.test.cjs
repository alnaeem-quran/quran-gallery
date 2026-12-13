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
  guardian:{fullName:"ولي أمر تجريبي",phone:"+973 0000 0000"},
  adult:{apply:true,courseId:"ADULT-A"},
  children:[{fullName:"طالب تجريبي أول",courseId:"CHILD-A"}],
  consent:{privacyAccepted:true,guardianDeclarationAccepted:true}
});
function db(){
 const rows=new Map(),applicants=new Map(),catalog=[{course_id:"ADULT-A",title:"Adults test",audience:"adult"},{course_id:"CHILD-A",title:"Children test",audience:"child"}];
 const state={batchCalls:0,failApplicantInsert:false,hideExistingOnce:false};
 return {
  rows,applicants,catalog,state,
  prepare(sql){
    let values=[];
    const chain={
      sql,
      bind(...args){values=args;return chain;},
      values(){return values;},
      async all(){
        if(sql.includes("FROM courses"))return {results:catalog.map(c=>({...c}))};
        throw Error("unexpected SQL all");
      },
      async first(){
        if(sql.includes("FROM family_requests")){
          if(state.hideExistingOnce){state.hideExistingOnce=false;return null;}
          return rows.get(values[0])||null;
        }
        throw Error("unexpected SQL first");
      }
    };
    return chain;
  },
  async batch(statements){
    state.batchCalls++;
    // A transactional fake: work against copies, commit only if all statements succeed.
    const pendingRows=new Map(rows),pendingApplicants=new Map(applicants);
    const results=[];
    for(const stmt of statements){
      const values=stmt.values(),sql=stmt.sql;
      if(sql.startsWith("INSERT OR IGNORE INTO family_requests")){
        if(pendingRows.has(values[1])){results.push({meta:{changes:0}});continue;}
        pendingRows.set(values[1],{request_id:values[0],request_fingerprint:values[2],encrypted_payload:values[3],payload_iv:values[4],applicant_count:values[5]});
        results.push({meta:{changes:1}});
      }else if(sql.startsWith("INSERT INTO family_applicants")){
        if(state.failApplicantInsert)throw Error("injected DB write failure");
        const [id,index,kind,course,requestId,idempotencyKey,digest]=values;
        const family=pendingRows.get(idempotencyKey);
        if(!family||family.request_id!==requestId||family.request_fingerprint!==digest){
          results.push({meta:{changes:0}});continue;
        }
        if(pendingApplicants.has(id))throw Error("duplicate applicant id");
        pendingApplicants.set(id,{applicant_id:id,request_id:requestId,applicant_index:index,kind,course_id:course,review_status:"pending_review"});
        results.push({meta:{changes:1}});
      }else throw Error("unexpected batch SQL");
    }
    rows.clear();for(const [k,v] of pendingRows)rows.set(k,v);
    applicants.clear();for(const [k,v] of pendingApplicants)applicants.set(k,v);
    return results;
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
 assert.ok(!JSON.stringify(record).includes("00000000"));
 assert.ok(!JSON.stringify(receipt).includes("00000000"));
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
test("admin routes fail closed when private admin hostname is not provisioned",async()=>{
 const env=envWithDb(),fetch=await handler();
 const result=await fetch(new Request("https://api.example.invalid/api/admin/requests"),env);
 assert.equal(result.status,503);
 assert.equal(result.headers.get("access-control-allow-origin"),null);
});

test("creates one encrypted family with separately indexed adult and child",async()=>{
 const env=envWithDb(),handlerFn=await handler();
 const response=await handlerFn(post(family()),env,{verifyTurnstile:async()=>true});
 assert.equal(response.status,202);
 assert.equal(env.DB.applicants.size,2);
 const list=[...env.DB.applicants.values()];
 assert.deepEqual(list.map(x=>x.kind),["adult","child"]);
 assert.deepEqual(list.map(x=>x.applicant_index),[0,1]);
 assert.deepEqual(list.map(x=>x.course_id),["ADULT-A","CHILD-A"]);
 assert.ok(list.every(x=>typeof x.request_id==="string"&&x.request_id.startsWith("REQ-")));
 assert.ok(!JSON.stringify(list).includes("ولي أمر تجريبي"));
 assert.ok(!JSON.stringify(list).includes("00000000"));
});
test("does not store partial family when one applicant insert fails",async()=>{
 const env=envWithDb(),handlerFn=await handler();
 env.DB.state.failApplicantInsert=true;
 const response=await handlerFn(post(family()),env,{verifyTurnstile:async()=>true});
 assert.equal(response.status,503);
 assert.equal(env.DB.rows.size,0);
 assert.equal(env.DB.applicants.size,0);
});
test("retry has no duplicate applicant index rows",async()=>{
 const env=envWithDb(),handlerFn=await handler();
 const first=await handlerFn(post(family()),env,{verifyTurnstile:async()=>true});
 assert.equal(first.status,202);
 const second=await handlerFn(post(family()),env,{verifyTurnstile:async()=>true});
 assert.equal(second.status,200);
 assert.equal(env.DB.applicants.size,2);
 assert.equal(env.DB.state.batchCalls,1);
});
test("simulated concurrent idempotency collision cannot index duplicate applicant rows",async()=>{
 const env=envWithDb(),handlerFn=await handler();
 assert.equal((await handlerFn(post(family()),env,{verifyTurnstile:async()=>true})).status,202);
 env.DB.state.hideExistingOnce=true;
 const next=await handlerFn(post(family()),env,{verifyTurnstile:async()=>true});
 assert.equal(next.status,200);
 assert.equal(env.DB.applicants.size,2);
 assert.equal(env.DB.rows.size,1);
 assert.equal(env.DB.state.batchCalls,2);
});
test("children only and adult only are each indexed correctly",async()=>{
 const handlerFn=await handler();
 for(const apply of [true,false]){
  const env=envWithDb(),v=family();
  if(apply)v.children=[];
  else v.adult={apply:false};
  const response=await handlerFn(post(v),env,{verifyTurnstile:async()=>true});
  assert.equal(response.status,202);
  assert.equal(env.DB.applicants.size,1);
  assert.equal([...env.DB.applicants.values()][0].kind,apply?"adult":"child");
 }
});
