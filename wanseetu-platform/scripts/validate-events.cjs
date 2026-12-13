#!/usr/bin/env node
"use strict";
const fs=require("node:fs"),path=require("node:path");
const root=path.resolve(__dirname,".."),data=JSON.parse(fs.readFileSync(path.join(root,"data/events.json"),"utf8"));
const errors=[],fail=(path,msg)=>errors.push(path+": "+msg);
if(!Array.isArray(data.seasons)||!Array.isArray(data.events))fail("root","seasons and events must be arrays");
const seasonIds=new Set(),eventIds=new Set();
const allowedStatus=new Set(["draft","pending_review","published","cancelled","completed","archived"]);
if(Array.isArray(data.seasons))data.seasons.forEach((s,i)=>{
 if(!s||typeof s!=="object"){fail("season "+i,"invalid record");return;}
 if(typeof s.id!=="string"||!s.id.trim()||seasonIds.has(s.id))fail("season "+i,"unique ID required");
 seasonIds.add(s.id);
 if(typeof s.title!=="string"||!s.title.trim())fail("season "+i,"title required");
 if(!Number.isInteger(s.year)||s.year<2020||s.year>2100)fail("season "+i,"year must be credible");
});
if(Array.isArray(data.events))data.events.forEach((e,i)=>{
 const id="event "+i;
 if(!e||typeof e!=="object"){fail(id,"invalid record");return;}
 if(typeof e.id!=="string"||!e.id.trim()||eventIds.has(e.id))fail(id,"unique ID required");
 eventIds.add(e.id);
 if(!allowedStatus.has(e.status))fail(id,"invalid status");
 if(e.seasonId&&!seasonIds.has(e.seasonId))fail(id,"seasonId not found");
 if(e.status==="published"){
  if(e.verified!==true||e.publicationConsent!==true)fail(id,"verified and publicationConsent are both required");
  for(const field of ["title","venue","sourceNote","startsAt"]){if(typeof e[field]!=="string"||!e[field].trim())fail(id,field+" required");}
  const date=Date.parse(e.startsAt);
  if(!Number.isFinite(date)||!/(?:Z|[+-]\d\d:\d\d)$/.test(e.startsAt))fail(id,"startsAt must be ISO 8601 with timezone");
 }
 for(const forbidden of ["nationalId","national_id","guardianPhone","studentPhone","person_id","registration_id","request_id","accessToken","secret","apiKey"]){
  if(Object.prototype.hasOwnProperty.call(e,forbidden))fail(id,"private field prohibited: "+forbidden);
 }
});
if(errors.length){console.error(errors.join("\n"));process.exit(1);}
console.log("Events validation passed: "+data.seasons.length+" seasons, "+data.events.length+" events.");
