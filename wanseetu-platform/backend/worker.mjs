/* Cloudflare Worker prototype — private family registration API.
 * Do NOT deploy until the committee approves data protection, rates, access and retention.
 * Never expose D1 binding or secrets in GitHub Pages.
 */
import contract from "./registration-contract.cjs";
import storage from "./registration-storage.cjs";
import {handleAdminRequest} from "./admin-api.mjs";
const {buildRegistrationBatch,checkRegistrationBatch}=storage;
const {validateFamilyRequest,publicReceipt}=contract;
const encoder=new TextEncoder();
const decode=new TextDecoder("utf-8",{fatal:true});
const MAX_BODY=12288;
const HEADERS={"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"};
const serialize=x=>JSON.stringify(x);
const json=(data,status=200,origin="")=>{
  const headers=new Headers(HEADERS);
  if(origin){headers.set("access-control-allow-origin",origin);headers.set("vary","Origin");}
  return new Response(serialize(data),{status,headers});
};
const fail=(code,status,origin)=>json({ok:false,error:code},status,origin);
const validOrigin=(request,env)=>{
  const origin=request.headers.get("Origin")||"";
  return origin&&origin===env.PUBLIC_ORIGIN?origin:"";
};
const fromBase64=b64=>{
  if(typeof b64!=="string"||!/^[A-Za-z0-9+/]{43}=$/.test(b64))throw new Error("invalid_secret");
  const raw=atob(b64);if(raw.length!==32)throw new Error("invalid_secret");
  return Uint8Array.from(raw,c=>c.charCodeAt(0));
};
const toBase64=bytes=>btoa(String.fromCharCode(...bytes));
async function encryptPayload(value,requestId,secret){
  const key=await crypto.subtle.importKey("raw",fromBase64(secret),"AES-GCM",false,["encrypt"]);
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=encoder.encode(serialize(value));
  const bytes=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:encoder.encode(requestId)},key,data));
  return {encrypted:toBase64(bytes),iv:toBase64(iv)};
}
async function fingerprint(value,secret){
  const key=await crypto.subtle.importKey("raw",fromBase64(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const signature=new Uint8Array(await crypto.subtle.sign("HMAC",key,encoder.encode(serialize(value))));
  return [...signature].map(x=>x.toString(16).padStart(2,"0")).join("");
}
async function readJson(request){
  const length=Number(request.headers.get("content-length")||"0");
  if(length>MAX_BODY)throw Object.assign(new Error("too_large"),{status:413});
  if(!request.body)throw Object.assign(new Error("empty"),{status:400});
  const reader=request.body.getReader();let size=0;const chunks=[];
  for(;;){
    const {done,value}=await reader.read();if(done)break;
    size+=value.byteLength;
    if(size>MAX_BODY){await reader.cancel();throw Object.assign(new Error("too_large"),{status:413});}
    chunks.push(value);
  }
  const bytes=new Uint8Array(size);let cursor=0;
  for(const chunk of chunks){bytes.set(chunk,cursor);cursor+=chunk.length;}
  try{return JSON.parse(decode.decode(bytes));}catch{throw Object.assign(new Error("invalid_json"),{status:400});}
}
async function verifyTurnstile(token,request,env){
  const form=new URLSearchParams({secret:env.TURNSTILE_SECRET,response:token});
  const ip=request.headers.get("CF-Connecting-IP");
  if(ip)form.set("remoteip",ip);
  try{
    const response=await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify",{
      method:"POST",body:form,headers:{"content-type":"application/x-www-form-urlencoded"},
      signal:AbortSignal.timeout(7000)
    });
    if(!response.ok)return false;
    const result=await response.json();
    return result.success===true&&result.hostname===env.TURNSTILE_EXPECTED_HOSTNAME&&result.action==="family-registration";
  }catch{return false;}
}
function ready(env){
  if(!env.DB||!env.PUBLIC_ORIGIN)return false;
  return /^https:\/\/[^/]+$/.test(env.PUBLIC_ORIGIN);
}
function submissionReady(env){
  if(!ready(env)||!env.TURNSTILE_SECRET||!env.TURNSTILE_EXPECTED_HOSTNAME)return false;
  try{fromBase64(env.DATA_ENCRYPTION_KEY);fromBase64(env.DATA_HMAC_KEY);}catch{return false;}
  return env.DATA_ENCRYPTION_KEY!==env.DATA_HMAC_KEY;
}
export async function handleRequest(request,env,deps={}){
  if(new URL(request.url).pathname.startsWith("/api/admin/"))
    return handleAdminRequest(request,env,deps);
  const origin=validOrigin(request,env);
  const url=new URL(request.url);
  const path=url.pathname;
  if(request.method==="OPTIONS"){
    if(!origin)return fail("origin_not_allowed",403);
    const headers=new Headers({"access-control-allow-origin":origin,"access-control-allow-methods":"GET, POST, OPTIONS","access-control-allow-headers":"Content-Type","access-control-max-age":"600","vary":"Origin"});
    return new Response(null,{status:204,headers});
  }
  if(path==="/api/public/courses"&&request.method==="GET"){
    if(!ready(env))return fail("service_unavailable",503,origin);
    try{
      const result=await env.DB.prepare("SELECT course_id, title, audience FROM courses WHERE accepting_requests=1 ORDER BY title").all();
      return json({ok:true,courses:(result.results||[]).map(c=>({id:c.course_id,title:c.title,audience:c.audience}))},200,origin);
    }catch{return fail("service_unavailable",503,origin);}
  }
  if(path==="/api/registration-requests"&&request.method==="POST"){
    if(!origin)return fail("origin_not_allowed",403);
    if(!submissionReady(env))return fail("service_unavailable",503,origin);
    if(!/^(application\/json)(?:\s*;.*)?$/i.test(request.headers.get("content-type")||""))
      return fail("unsupported_media_type",415,origin);
    let body;
    try{body=await readJson(request);}catch(err){return fail(err.status===413?"payload_too_large":"invalid_json",err.status||400,origin);}
    if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).some(k=>!["request","turnstileToken"].includes(k)))
      return fail("invalid_payload",400,origin);
    if(typeof body.turnstileToken!=="string"||body.turnstileToken.length<20||body.turnstileToken.length>2048)
      return fail("verification_required",400,origin);
    try{
      const result=await env.DB.prepare("SELECT course_id, audience FROM courses WHERE accepting_requests=1").all();
      const courseRows=result.results||[];
      const allowed=new Set(courseRows.map(c=>c.course_id));
      const catalog=new Map(courseRows.map(c=>[c.course_id,c.audience]));
      const checked=validateFamilyRequest(body.request,allowed);
      if(!checked.ok)return fail("validation_failed",400,origin);
      const value=checked.value;
      if(value.adult.apply&&catalog.get(value.adult.courseId)!=="adult")return fail("course_audience_invalid",400,origin);
      if(value.children.some(c=>catalog.get(c.courseId)!=="child"))return fail("course_audience_invalid",400,origin);
      const digest=await fingerprint(value,env.DATA_HMAC_KEY);
      const existing=await env.DB.prepare("SELECT request_id, request_fingerprint FROM family_requests WHERE idempotency_key=?")
        .bind(value.idempotencyKey).first();
      if(existing)return existing.request_fingerprint===digest?
        json(publicReceipt(existing.request_id),200,origin):fail("idempotency_conflict",409,origin);
      // Caller can inject a fake verifier for automated tests; production always calls Turnstile.
      const verify=deps.verifyTurnstile||verifyTurnstile;
      if(!(await verify(body.turnstileToken,request,env)))return fail("verification_failed",403,origin);
      const requestId="REQ-"+crypto.randomUUID().replace(/-/g,"").toUpperCase().slice(0,20);
      const sealed=await encryptPayload(value,requestId,env.DATA_ENCRYPTION_KEY);
      // All applicant indexes are committed with the encrypted parent record,
      // or none of them are. Requires migrations 0001 and 0002.
      const bundle=buildRegistrationBatch(env.DB,{
        requestId,value,fingerprint:digest,sealed
      });
      const written=await env.DB.batch(bundle.statements);
      const outcome=checkRegistrationBatch(written,bundle.applicants.length);
      if(outcome==="created")return json(publicReceipt(requestId),202,origin);
      // Unique constraint handles concurrent submissions atomically, including retries.
      const retry=await env.DB.prepare("SELECT request_id, request_fingerprint FROM family_requests WHERE idempotency_key=?")
        .bind(value.idempotencyKey).first();
      if(retry)return retry.request_fingerprint===digest?
        json(publicReceipt(retry.request_id),200,origin):fail("idempotency_conflict",409,origin);
      return fail("service_unavailable",503,origin);
    }catch(_err){
      // Never log request bodies, decrypted data, phone numbers or student names.
      return fail("service_unavailable",503,origin);
    }
  }
  return fail("not_found",404,origin);
}
export default {fetch(request,env,ctx){return handleRequest(request,env);}};
