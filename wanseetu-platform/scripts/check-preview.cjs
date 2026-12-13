#!/usr/bin/env node
/* Reproducible static preview package. Run from the repository root. */
"use strict";
const fs=require("node:fs"), path=require("node:path"), vm=require("node:vm");
const root=path.resolve(__dirname,"..");
const source={
  "index.html":path.join(root,"index.html"),
  "app.js":path.join(root,"app.js"),
  "data/majalis.json":path.join(root,"data","majalis.json"),
  "data/events.json":path.join(root,"data","events.json")
};
const issues=[];
const html=fs.readFileSync(source["index.html"],"utf8");
const js=fs.readFileSync(source["app.js"],"utf8");
const json=JSON.parse(fs.readFileSync(source["data/majalis.json"],"utf8"));
const schedule=JSON.parse(fs.readFileSync(source["data/events.json"],"utf8"));
try{new vm.Script(js,{filename:"app.js"});}catch(err){issues.push("Invalid JavaScript: "+err.message);}
const ids=new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]));
const needed=[...js.matchAll(/\$\('#([a-zA-Z0-9_-]+)'\)/g)].map(x=>x[1]);
for(const id of needed)if(!ids.has(id))issues.push("JavaScript references missing element #"+id);
for(const id of ["home","majalis","readings","learn","season","volunteer","events","eventResults","eventSeasonFilter","eventSearch","seasonArchive","gallery","familyForm","childrenList","addChild"]){
 if(!ids.has(id))issues.push("Missing required element #"+id);
}
for(const ref of ["./app.js","./data/majalis.json","./data/events.json"]){
 const sourceCode=ref.endsWith(".js")?html:js;
 if(!sourceCode.includes(ref))issues.push("Missing relative resource "+ref);
}
if(/<form\b[^>]*\baction=/i.test(html))issues.push("HTML form must not submit to a real endpoint in the demo.");
if(/\b(localStorage|sessionStorage)\b/.test(js))issues.push("Demo must not retain applicant data.");
if(/\b(fetch|XMLHttpRequest)\s*\([^)]*(?:registration|student|guardian)/i.test(js))issues.push("Potential network call with private registration data.");
if(!Array.isArray(json.majalis))issues.push("Invalid majalis data.");
if(!Array.isArray(schedule.seasons)||!Array.isArray(schedule.events))issues.push("Invalid events data.");
for(const file of ["editor.html","events-editor.html","review-demo.html"]){
 const page=fs.readFileSync(path.join(root,file),"utf8");
 const match=page.match(/<script>([\s\S]*?)<\/script>/);
 if(!match){issues.push("Missing editor script: "+file);continue;}
 try{new vm.Script(match[1],{filename:file});}catch(err){issues.push("Invalid editor JS in "+file+": "+err.message);}
 if(file!=="review-demo.html"&&!page.includes("type=\"file\""))issues.push("Missing local JSON file picker: "+file);
 if(file==="review-demo.html"&&(/\bfetch\s*\(|\blocalStorage\b|\bsessionStorage\b/.test(match[1])))issues.push("Reviewer demo must not access network or browser storage.");
}
if(issues.length){console.error("Preview check failed:\n"+issues.map(x=>" - "+x).join("\n"));process.exit(1);}
console.log("Preview check passed: "+needed.length+" DOM references, "+ids.size+" HTML IDs, "+json.majalis.length+" council drafts.");
if(process.argv.includes("--copy")){
 const out=path.resolve(root,"..","wanseetu-preview");
 for(const [name,src] of Object.entries(source)){
  const dest=path.resolve(out,name);
  if(!dest.startsWith(out+path.sep))throw Error("Invalid destination");
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.copyFileSync(src,dest);
  console.log("Copied "+name+" → "+dest);
 }
 console.log("Preview package created locally. This does not publish or update GitHub.");
}
