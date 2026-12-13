"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {webcrypto}=require("node:crypto"),{Buffer}=require("node:buffer");
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const encoder=new TextEncoder();
const b64=x=>Buffer.from(x).toString("base64url");
const now=2000000000,issuer="https://team-example.cloudflareaccess.com",aud="example-audience-id";
const secret=Buffer.alloc(32,73).toString("base64");
const sub="test-reviewer-subject";
const env={ACCESS_ISSUER:issuer,ACCESS_AUD:aud,REVIEWER_ROLES_JSON:JSON.stringify({[sub]:"reviewer"}),REVIEWER_IDENTITY_HMAC:secret};
const make=async(options={})=>{
 const keypair=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
 const jwk=await crypto.subtle.exportKey("jwk",keypair.publicKey);
 jwk.kid="test-kid";jwk.alg="RS256";jwk.use="sig";
 const header={alg:"RS256",kid:"test-kid"};
 const claims={iss:issuer,aud,sub,iat:now-30,nbf:now-30,exp:now+300,...options};
 const head=b64(JSON.stringify(header)),body=b64(JSON.stringify(claims));
 const signature=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",keypair.privateKey,encoder.encode(head+"."+body));
 const token=head+"."+body+"."+b64(signature);
 const request=new Request("https://admin.example.invalid/api/admin/requests",{headers:{"Cf-Access-Jwt-Assertion":token}});
 const getCerts=async()=>new Response(JSON.stringify({keys:[jwk]}),{status:200,headers:{"content-type":"application/json"}});
 return {request,getCerts};
};
test("verified and allowlisted reviewer yields internal identity only",async()=>{
 const {verifyAccessIdentity}=await import("../backend/access-auth.mjs");
 const parts=await make(),r=await verifyAccessIdentity(parts.request,env,{getCerts:parts.getCerts,now});
 assert.equal(r.ok,true);
 assert.equal(r.identity.role,"reviewer");
 assert.match(r.identity.subjectHash,/^[a-f0-9]{64}$/);
 assert.equal(JSON.stringify(r).includes(sub),false);
});
test("denies JWT with wrong audience",async()=>{
 const {verifyAccessIdentity}=await import("../backend/access-auth.mjs");
 const parts=await make({aud:"wrong-audience"});
 const r=await verifyAccessIdentity(parts.request,env,{getCerts:parts.getCerts,now});
 assert.equal(r.ok,false);
});
test("denies expired JWT",async()=>{
 const {verifyAccessIdentity}=await import("../backend/access-auth.mjs");
 const parts=await make({exp:now-1});
 assert.equal((await verifyAccessIdentity(parts.request,env,{getCerts:parts.getCerts,now})).ok,false);
});
test("denies altered unsigned claims",async()=>{
 const {verifyAccessIdentity}=await import("../backend/access-auth.mjs");
 const parts=await make();
 const token=parts.request.headers.get("Cf-Access-Jwt-Assertion");
 const elements=token.split(".");
 elements[1]=b64(JSON.stringify({iss:issuer,aud,sub,iat:now-30,nbf:now-30,exp:now+300,extra:"tampered"}));
 const request=new Request("https://admin.example.invalid/api/admin/requests",{headers:{"Cf-Access-Jwt-Assertion":elements.join(".")}});
 assert.equal((await verifyAccessIdentity(request,env,{getCerts:parts.getCerts,now})).ok,false);
});
test("denies unlisted signed reviewer identity",async()=>{
 const {verifyAccessIdentity}=await import("../backend/access-auth.mjs");
 const parts=await make({sub:"unlisted-user"});
 const r=await verifyAccessIdentity(parts.request,env,{getCerts:parts.getCerts,now});
 assert.equal(r.error,"access_denied");
});
test("requires configured issuer and reviewer allowlist",async()=>{
 const {verifyAccessIdentity}=await import("../backend/access-auth.mjs");
 const parts=await make();
 const missing={...env,REVIEWER_ROLES_JSON:"{}"};
 const r=await verifyAccessIdentity(parts.request,missing,{getCerts:parts.getCerts,now});
 assert.equal(r.error,"auth_unconfigured");
});
test("does not trust role or identity header without JWT",async()=>{
 const {verifyAccessIdentity}=await import("../backend/access-auth.mjs");
 const request=new Request("https://admin.example.invalid/api/admin/requests",{headers:{"X-Role":"supervisor","X-Verified":"true"}});
 assert.equal((await verifyAccessIdentity(request,env,{getCerts:async()=>{throw Error("should not fetch");},now})).ok,false);
});
