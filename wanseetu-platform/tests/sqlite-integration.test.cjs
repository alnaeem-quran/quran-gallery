"use strict";
/* Real SQLite integration tests: identical migration SQL and actual Worker query strings.
 * No internet, Cloudflare credentials or personal data.
 * node:sqlite in Node 22 is experimental; this suite is intentionally CI-only.
 */
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const {DatabaseSync}=require("node:sqlite"),{webcrypto}=require("node:crypto");
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const {buildRegistrationBatch,checkRegistrationBatch}=require("../backend/registration-storage.cjs");
const {decideApplicant,getReviewSummary,listRequestSummaries}=require("../backend/review-service.cjs");
const dir=path.resolve(__dirname,"../backend/migrations");
const subject="a".repeat(64);
const reviewer={verified:true,role:"reviewer",subjectHash:subject};
const makeFamily=(key="00000000-0000-4000-8000-000000000001")=>({
 idempotencyKey:key,
 guardian:{fullName:"مستخدم افتراضي",phone:"00000000"},
 adult:{apply:true,courseId:"ADULT-TEST"},
 children:[{fullName:"ابن افتراضي",courseId:"CHILD-TEST"}]
});
const sealed={encrypted:"ENCRYPTED-TEST-PLACEHOLDER",iv:"RANDOM-IV-TEST"};
const fingerprint="b".repeat(64);
const connection=()=>{
 const sql=new DatabaseSync(":memory:");
 sql.exec("PRAGMA foreign_keys = ON");
 sql.exec(fs.readFileSync(path.join(dir,"0001_private_registration.sql"),"utf8"));
 sql.exec(fs.readFileSync(path.join(dir,"0002_applicant_review.sql"),"utf8"));
 sql.prepare("INSERT INTO courses(course_id,title,audience,accepting_requests) VALUES (?,?,?,1)").run("ADULT-TEST","Adult placeholder","adult");
 sql.prepare("INSERT INTO courses(course_id,title,audience,accepting_requests) VALUES (?,?,?,1)").run("CHILD-TEST","Child placeholder","child");
 const db={
  prepare(query){
   let values=[];
   return {
    bind(...args){values=args;return this;},
    sql:query,values(){return values;},
    async first(){return sql.prepare(query).get(...values)||null;},
    async all(){return {results:sql.prepare(query).all(...values)};},
    async run(){const info=sql.prepare(query).run(...values);return {meta:{changes:Number(info.changes)}};}
   };
  },
  async batch(statements){
   const results=[];
   sql.exec("BEGIN IMMEDIATE");
   try{
    for(const statement of statements){
     const result=sql.prepare(statement.sql).run(...statement.values());
     results.push({meta:{changes:Number(result.changes)}});
    }
    sql.exec("COMMIT");
    return results;
   }catch(error){sql.exec("ROLLBACK");throw error;}
  }
 };
 return {sql,db,close:()=>sql.close()};
};
const insertFamily=async(db,id="REQ-TEST-0001",family=makeFamily(),options={})=>{
 const bundle=buildRegistrationBatch(db,{requestId:id,value:family,fingerprint:options.fingerprint||fingerprint,sealed});
 const result=await db.batch(bundle.statements);
 return checkRegistrationBatch(result,bundle.applicants.length);
};
test("migrations build related private tables with enforced foreign keys",()=>{
 const {sql,close}=connection();
 try{
  const names=sql.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name);
  for(const table of ["courses","family_requests","family_applicants","review_audit"])assert.ok(names.includes(table));
  assert.equal(sql.prepare("PRAGMA foreign_keys").get().foreign_keys,1);
 }finally{close();}
});
test("one SQLite transaction stores parent and independently indexed applicants",async()=>{
 const {sql,db,close}=connection();
 try{
  assert.equal(await insertFamily(db),"created");
  assert.equal(sql.prepare("SELECT count(*) n FROM family_requests").get().n,1);
  assert.equal(sql.prepare("SELECT count(*) n FROM family_applicants").get().n,2);
  const rows=sql.prepare("SELECT applicant_kind,applicant_index,course_id FROM family_applicants ORDER BY applicant_index").all();
  assert.deepEqual(rows.map(r=>r.applicant_kind),["adult","child"]);
  assert.deepEqual(rows.map(r=>r.applicant_index),[0,1]);
  assert.equal(rows[1].course_id,"CHILD-TEST");
  assert.equal(JSON.stringify(rows).includes("ابن افتراضي"),false);
 }finally{close();}
});
test("duplicate idempotency does not append second family or applicants",async()=>{
 const {sql,db,close}=connection();
 try{
  const request=makeFamily();
  assert.equal(await insertFamily(db,"REQ-TEST-0001",request),"created");
  assert.equal(await insertFamily(db,"REQ-TEST-0002",request),"duplicate");
  assert.equal(sql.prepare("SELECT count(*) n FROM family_requests").get().n,1);
  assert.equal(sql.prepare("SELECT count(*) n FROM family_applicants").get().n,2);
 }finally{close();}
});
test("foreign-key failure rolls back complete family and all applicants",async()=>{
 const {sql,db,close}=connection();
 try{
  const family=makeFamily();family.children[0].courseId="NOT-A-COURSE";
  await assert.rejects(()=>insertFamily(db,"REQ-TEST-0001",family));
  assert.equal(sql.prepare("SELECT count(*) n FROM family_requests").get().n,0);
  assert.equal(sql.prepare("SELECT count(*) n FROM family_applicants").get().n,0);
 }finally{close();}
});
test("individual decisions update audit and overall family status atomically",async()=>{
 const {sql,db,close}=connection();
 try{
  await insertFamily(db);
  const adult="REQ-TEST-0001-A",child="REQ-TEST-0001-C1";
  const first=await decideApplicant(db,reviewer,{applicantId:adult,expectedStatus:"pending_review",toStatus:"approved"});
  assert.equal(first.ok,true);
  assert.equal(sql.prepare("SELECT review_status FROM family_requests").get().review_status,"pending_review");
  assert.equal(sql.prepare("SELECT count(*) n FROM review_audit").get().n,1);
  const next=await decideApplicant(db,reviewer,{applicantId:child,expectedStatus:"pending_review",toStatus:"approved"});
  assert.equal(next.ok,true);
  assert.equal(sql.prepare("SELECT review_status FROM family_requests").get().review_status,"approved");
  assert.equal(sql.prepare("SELECT count(*) n FROM review_audit").get().n,2);
  assert.equal((await getReviewSummary(db,reviewer,"REQ-TEST-0001")).overallStatus,"approved");
  assert.equal((await listRequestSummaries(db,reviewer)).requests[0].status,"approved");
 }finally{close();}
});
test("stale decision cannot alter audit or family aggregate",async()=>{
 const {sql,db,close}=connection();
 try{
  await insertFamily(db);
  const input={applicantId:"REQ-TEST-0001-A",expectedStatus:"pending_review",toStatus:"approved"};
  assert.equal((await decideApplicant(db,reviewer,input)).ok,true);
  const again=await decideApplicant(db,reviewer,input);
  assert.deepEqual(again,{ok:false,error:"conflict_or_not_found"});
  assert.equal(sql.prepare("SELECT count(*) n FROM review_audit").get().n,1);
  assert.equal(sql.prepare("SELECT review_status FROM family_requests").get().review_status,"pending_review");
 }finally{close();}
});
test("needs_info decision changes family status and preserves approved sibling",async()=>{
 const {sql,db,close}=connection();
 try{
  await insertFamily(db);
  await decideApplicant(db,reviewer,{applicantId:"REQ-TEST-0001-A",expectedStatus:"pending_review",toStatus:"approved"});
  const result=await decideApplicant(db,reviewer,{applicantId:"REQ-TEST-0001-C1",expectedStatus:"pending_review",toStatus:"needs_info",reasonCode:"documents_incomplete"});
  assert.equal(result.ok,true);
  assert.equal(sql.prepare("SELECT review_status FROM family_requests").get().review_status,"needs_info");
  assert.equal(sql.prepare("SELECT review_status FROM family_applicants WHERE applicant_kind='adult'").get().review_status,"approved");
 }finally{close();}
});
