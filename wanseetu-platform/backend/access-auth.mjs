/* Cloudflare Access JWT verification for a FUTURE private reviewer API.
 * Do NOT route any /api/admin URL until this verifier is deployed, tested and
 * identity allowlists plus MFA are configured in Cloudflare Zero Trust.
 * Never trust role or verified flags passed from a browser.
 */
const encoder=new TextEncoder();
const base64urlToBytes=input=>{
 if(typeof input!=="string"||!/^[A-Za-z0-9_-]+$/.test(input))throw Error("malformed_base64url");
 const base64=input.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-input.length%4)%4);
 return Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
};
const readJson=(input)=>{
 const bytes=base64urlToBytes(input);
 if(bytes.length>8192)throw Error("oversized_claims");
 return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
};
const decodeKey=secret=>{
 if(typeof secret!=="string"||!/^[A-Za-z0-9+/]{43}=$/.test(secret))throw Error("invalid_key");
 const bytes=Uint8Array.from(atob(secret),c=>c.charCodeAt(0));
 if(bytes.length!==32)throw Error("invalid_key");
 return bytes;
};
const digestSubject=async(sub,secret)=>{
 const key=await crypto.subtle.importKey("raw",decodeKey(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const signature=new Uint8Array(await crypto.subtle.sign("HMAC",key,encoder.encode(sub)));
 return [...signature].map(x=>x.toString(16).padStart(2,"0")).join("");
};
function validConfig(env){
 if(!env||typeof env.ACCESS_ISSUER!=="string"||
    !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/i.test(env.ACCESS_ISSUER)||
    typeof env.ACCESS_AUD!=="string"||env.ACCESS_AUD.length<8||
    !env.REVIEWER_IDENTITY_HMAC)return false;
 try{
  decodeKey(env.REVIEWER_IDENTITY_HMAC);
  const roles=JSON.parse(env.REVIEWER_ROLES_JSON);
  if(!roles||typeof roles!=="object"||Array.isArray(roles)||Object.keys(roles).length===0)return false;
  if(!Object.values(roles).every(x=>x==="reviewer"||x==="supervisor"))return false;
  return true;
 }catch{return false;}
}
export async function verifyAccessIdentity(request,env,{getCerts=fetch,now=Math.floor(Date.now()/1000)}={}){
 if(!validConfig(env))return {ok:false,error:"auth_unconfigured"};
 const jwt=request.headers.get("Cf-Access-Jwt-Assertion")||"";
 if(jwt.length<100||jwt.length>10000)return {ok:false,error:"unauthorized"};
 const parts=jwt.split(".");
 if(parts.length!==3)return {ok:false,error:"unauthorized"};
 let header,claims,signature;
 try{
  header=readJson(parts[0]);claims=readJson(parts[1]);signature=base64urlToBytes(parts[2]);
 }catch{return {ok:false,error:"unauthorized"};}
 if(!header||header.alg!=="RS256"||typeof header.kid!=="string"||header.kid.length>200)
   return {ok:false,error:"unauthorized"};
 if(!claims||claims.iss!==env.ACCESS_ISSUER||
    !(typeof claims.aud==="string"?claims.aud===env.ACCESS_AUD:Array.isArray(claims.aud)&&claims.aud.includes(env.ACCESS_AUD))||
    typeof claims.sub!=="string"||!claims.sub||
    !Number.isFinite(claims.exp)||claims.exp<=now||
    !Number.isFinite(claims.nbf)||claims.nbf>now||
    !Number.isFinite(claims.iat)||claims.iat>now+60)
   return {ok:false,error:"unauthorized"};
 try{
  const response=await getCerts(env.ACCESS_ISSUER+"/cdn-cgi/access/certs",{signal:AbortSignal.timeout(5000)});
  if(!response.ok)return {ok:false,error:"unauthorized"};
  const jwks=await response.json();
  const candidate=(jwks.keys||[]).find(k=>k.kid===header.kid&&k.kty==="RSA"&&k.alg==="RS256");
  if(!candidate)return {ok:false,error:"unauthorized"};
  const publicKey=await crypto.subtle.importKey("jwk",candidate,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
  const good=await crypto.subtle.verify("RSASSA-PKCS1-v1_5",publicKey,signature,encoder.encode(parts[0]+"."+parts[1]));
  if(!good)return {ok:false,error:"unauthorized"};
  const roles=JSON.parse(env.REVIEWER_ROLES_JSON);
  if(!Object.prototype.hasOwnProperty.call(roles,claims.sub))return {ok:false,error:"access_denied"};
  const role=roles[claims.sub];
  if(role!=="reviewer"&&role!=="supervisor")return {ok:false,error:"access_denied"};
  return {ok:true,identity:{verified:true,role,subjectHash:await digestSubject(claims.sub,env.REVIEWER_IDENTITY_HMAC)}};
 }catch{return {ok:false,error:"unauthorized"};}
}
