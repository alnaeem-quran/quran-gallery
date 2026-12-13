#!/usr/bin/env node
/* Public-content quality gate for Wanseetu. Never store applicant/student data in this repo. */
"use strict";
const fs=require("node:fs");
const path=require("node:path");
const file=path.join(__dirname,"..","data","majalis.json");
const errors=[];
function error(where,msg){errors.push(where+": "+msg);}
const VALID_STATUS=new Set(["draft","pending_review","published","archived"]);
const VALID_READINGS=new Set(["draft","pending_verification","confirmed","cancelled","completed"]);
const PRIVATE_KEYS=new Set([
  "nationalId","national_id","cpr","رقم الهوية الوطنية",
  "studentPhone","guardianPhone","guardian_id","person_id",
  "registration_id","request_id","password","accessToken","secret","apiKey"
]);
const isString=s=>typeof s==="string";
const datePattern=/^\d{4}-\d{2}-\d{2}$/;
const dateValid=s=>datePattern.test(s)&&!Number.isNaN(new Date(s+"T00:00:00Z").getTime())&&new Date(s+"T00:00:00Z").toISOString().startsWith(s);
const traverse=(v,loc)=>{
  if(Array.isArray(v)){v.forEach((x,i)=>traverse(x,loc+"["+i+"]"));return;}
  if(v&&typeof v==="object")for(const [k,x] of Object.entries(v)){
    if(PRIVATE_KEYS.has(k))error(loc+"."+k,"حقل بيانات خاص ممنوع في مستودع عام");
    traverse(x,loc+"."+k);
  }
};
let db;
try {db=JSON.parse(fs.readFileSync(file,"utf8"));}catch(e){console.error("Cannot read directory JSON:",e.message);process.exit(1);}
if(!Array.isArray(db.majalis)){error("root","majalis must be an array");}
else{
 const ids=new Set(), names=new Set();
 db.majalis.forEach((m,i)=>{
  const at="majalis["+i+"]";
  if(!m||typeof m!=="object"){error(at,"must be object");return;}
  if(!isString(m.id)||!m.id.trim()||ids.has(m.id))error(at,"id required and unique");else ids.add(m.id);
  if(!isString(m.name)||!m.name.trim()||names.has(m.name.trim()))error(at,"name required and unique");else names.add(m.name.trim());
  if(!VALID_STATUS.has(m.status))error(at,"unrecognized status");
  if(typeof m.verified!=="boolean"||typeof m.publicationConsent!=="boolean")error(at,"boolean verification/consent required");
  if(!Array.isArray(m.readingPrograms))error(at,"readingPrograms must be array");
  if(m.status==="published"){
    if(m.verified!==true||m.publicationConsent!==true)error(at,"cannot publish without verification and publication consent");
    if(!isString(m.summary)||!m.summary.trim())error(at,"published councils require a verified summary");
    if(!isString(m.sourceNote)||!m.sourceNote.trim())error(at,"source of verification required");
    if(!dateValid(m.lastVerifiedAt))error(at,"published councils require valid lastVerifiedAt YYYY-MM-DD");
    if(m.publicContact&&!m.contactConsent)error(at,"publicContact requires explicit contactConsent");
  }
  if(Array.isArray(m.readingPrograms)){
   const readingIds=new Set();
   m.readingPrograms.forEach((r,j)=>{
    const where=at+".readingPrograms["+j+"]";
    if(!r||typeof r!=="object"){error(where,"must be object");return;}
    if(!isString(r.id)||!r.id.trim()||readingIds.has(r.id))error(where,"id required and unique within council");else readingIds.add(r.id);
    if(!VALID_READINGS.has(r.status))error(where,"unrecognized reading status");
    if(r.status==="confirmed"){
      if(m.status!=="published")error(where,"confirmed reading cannot belong to unpublished council");
      if(!isString(r.title)||!r.title.trim())error(where,"confirmed reading needs title");
      if(!isString(r.schedule)||!r.schedule.trim())error(where,"confirmed reading needs verified schedule");
      if(!isString(r.sourceNote)||!r.sourceNote.trim())error(where,"confirmed reading needs sourceNote");
      if(!dateValid(r.verifiedAt))error(where,"confirmed reading needs verifiedAt YYYY-MM-DD");
    }
   });
  }
 });
}
traverse(db,"root");
if(errors.length){console.error("✖ Directory validation failed:\n"+errors.map(e=>" • "+e).join("\n"));process.exit(1);}
const drafts=db.majalis.filter(m=>m.status!=="published").length;
const published=db.majalis.length-drafts;
console.log("✓ Public-content gate passed: "+db.majalis.length+" records ("+published+" published, "+drafts+" unpublished)");
