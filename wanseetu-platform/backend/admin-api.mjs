/* Wanseetu private admin endpoints. UNDEPLOYED.
 * These routes require a dedicated ADMIN_HOSTNAME and a signed Cloudflare Access
 * JWT verified server-side. No cross-origin admin access or personal-data output.
 */
import reviewService from "./review-service.cjs";
import {verifyAccessIdentity} from "./access-auth.mjs";
const {listRequestSummaries,getReviewSummary,decideApplicant}=reviewService;
const headers={"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff","referrer-policy":"no-referrer"};
const answer=(data,status=200)=>new Response(JSON.stringify(data),{status,headers});
const error=(code,status)=>answer({ok:false,error:code},status);
const routeId=/^\/api\/admin\/requests\/(REQ-[A-Z0-9_-]{4,44})$/;
const decisionId=/^\/api\/admin\/applicants\/(REQ-[A-Z0-9_-]{4,40}-(?:A|C[1-8]))\/decision$/;
const MAX_ADMIN_BODY=2048;
async function parseDecision(request){
 if(!/^application\/json(?:\s*;.*)?$/i.test(request.headers.get("content-type")||""))
  throw Object.assign(Error("unsupported_media_type"),{status:415});
 const announced=Number(request.headers.get("content-length")||"0");
 if(announced>MAX_ADMIN_BODY)throw Object.assign(Error("payload_too_large"),{status:413});
 let total=0;const chunks=[];const reader=request.body?.getReader();
 if(!reader)throw Object.assign(Error("invalid_json"),{status:400});
 for(;;){
  const {value,done}=await reader.read();if(done)break;
  total+=value.length;
  if(total>MAX_ADMIN_BODY){await reader.cancel();throw Object.assign(Error("payload_too_large"),{status:413});}
  chunks.push(value);
 }
 const bytes=new Uint8Array(total);let at=0;
 chunks.forEach(c=>{bytes.set(c,at);at+=c.length;});
 try{return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));}
 catch{throw Object.assign(Error("invalid_json"),{status:400});}
}
export async function handleAdminRequest(request,env,deps={}){
 const url=new URL(request.url),path=url.pathname;
 if(!path.startsWith("/api/admin/"))return null;
 // Non-public hostname requirement prevents accidental exposure through the
 // registration API hostname, even if a route is introduced in the future.
 if(!env?.DB||!env.ADMIN_HOSTNAME||
    !/^[a-z0-9.-]+$/i.test(env.ADMIN_HOSTNAME)||
    url.hostname!==env.ADMIN_HOSTNAME)
  return error("service_unavailable",503);
 // No CORS support on admin. Reject cross-origin browser requests outright.
 const origin=request.headers.get("Origin");
 if(origin&&origin!=="https://"+env.ADMIN_HOSTNAME)return error("origin_not_allowed",403);
 if(request.method==="OPTIONS")return error("method_not_allowed",405);
 let auth;
 try{
  const verify=deps.verifyAccessIdentity||verifyAccessIdentity;
  auth=await verify(request,env);
 }catch{return error("unauthorized",401);}
 if(!auth?.ok||!auth.identity?.verified)return error("unauthorized",401);
 const identity=auth.identity;
 try{
  if(path==="/api/admin/requests"&&request.method==="GET"){
   const query=url.searchParams;
   if([...query.keys()].some(x=>x!=="limit"&&x!=="offset"))return error("invalid_query",400);
   const limit=query.has("limit")?Number(query.get("limit")):20;
   const offset=query.has("offset")?Number(query.get("offset")):0;
   const result=await listRequestSummaries(env.DB,identity,{limit,offset});
   return result.ok?answer(result):error(result.error,400);
  }
  const detail=path.match(routeId);
  if(detail&&request.method==="GET"){
   const result=await getReviewSummary(env.DB,identity,detail[1]);
   return result.ok?answer(result):error(result.error,result.error==="not_found"?404:400);
  }
  const decision=path.match(decisionId);
  if(decision&&request.method==="POST"){
   const payload=await parseDecision(request);
   if(!payload||typeof payload!=="object"||Array.isArray(payload)||
      Object.keys(payload).some(x=>!["expectedStatus","toStatus","reasonCode"].includes(x)))
    return error("invalid_payload",400);
   const result=await decideApplicant(env.DB,identity,{...payload,applicantId:decision[1]});
   if(result.ok)return answer(result);
   if(result.error==="conflict_or_not_found")return error(result.error,409);
   if(result.error==="access_denied"||result.error==="insufficient_role")return error(result.error,403);
   return error(result.error,400);
  }
  return error("not_found",404);
 }catch(err){
  if(err.status===413)return error("payload_too_large",413);
  if(err.status===415)return error("unsupported_media_type",415);
  if(err.status===400)return error("invalid_json",400);
  // Do not log reviewer identities, request details or encrypted payloads.
  return error("service_unavailable",503);
 }
}
