/* Wanseetu registration API validation contract.
 * Server-side use only. Pure functions: NO writing to Google Sheets, GitHub, or any network.
 * Never import this into a browser together with credentials.
 */
"use strict";

const MAX_CHILDREN=8;
const ALLOWED_FIELDS=new Set(["schemaVersion","idempotencyKey","guardian","adult","children","consent"]);
const GUARDIAN_FIELDS=new Set(["fullName","phone"]);
const ADULT_FIELDS=new Set(["apply","courseId"]);
const CHILD_FIELDS=new Set(["fullName","courseId"]);
const CONSENT_FIELDS=new Set(["privacyAccepted","guardianDeclarationAccepted"]);
const REQUEST_FIELDS=new Set(["courseId","fullName"]);
const cleanString=(v,max)=>typeof v==="string" ? v.normalize("NFC").trim().replace(/\s+/g," ").slice(0,max+1) : "";
const normalPhone=(v)=>{
  if(typeof v!=="string")return "";
  const digits=v.replace(/[\s()+-]/g,"");
  const number=digits.startsWith("973")&&digits.length===11?digits.slice(3):digits;
  return /^\d{8}$/.test(number)?number:"";
};
function validateFamilyRequest(payload,courseIds){
  const errors=[];
  if(!payload||typeof payload!=="object"||Array.isArray(payload))
    return {ok:false,errors:["invalid_payload"]};
  if(Object.keys(payload).some(k=>!ALLOWED_FIELDS.has(k)))errors.push("unexpected_fields");
  if(payload.schemaVersion!==1)errors.push("schema_version");
  if(typeof payload.idempotencyKey!=="string"||
     !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payload.idempotencyKey))
    errors.push("invalid_idempotency_key");
  const guardian=payload.guardian;
  if(!guardian||typeof guardian!=="object"||Array.isArray(guardian)){
    errors.push("guardian_required");
  }else{
    if(Object.keys(guardian).some(k=>!GUARDIAN_FIELDS.has(k)))errors.push("unexpected_guardian_fields");
    const fullName=cleanString(guardian.fullName,120);
    if(fullName.length<3||fullName.length>120)errors.push("guardian_name");
    if(!normalPhone(guardian.phone))errors.push("guardian_phone");
  }
  const adult=payload.adult;
  if(!adult||typeof adult!=="object"||Array.isArray(adult)){
    errors.push("adult_choice_required");
  }else{
    if(Object.keys(adult).some(k=>!ADULT_FIELDS.has(k)))errors.push("unexpected_adult_fields");
    if(typeof adult.apply!=="boolean")errors.push("adult_choice_invalid");
    if(adult.apply===true){
      if(typeof adult.courseId!=="string"||!courseIds?.has(adult.courseId))errors.push("adult_course_invalid");
    }else if(adult.courseId!==undefined&&adult.courseId!==null&&adult.courseId!==""){
      errors.push("adult_course_without_application");
    }
  }
  if(!Array.isArray(payload.children)||payload.children.length>MAX_CHILDREN){
    errors.push("children_count_invalid");
  }else{
    payload.children.forEach((c,i)=>{
      if(!c||typeof c!=="object"||Array.isArray(c)){errors.push("child_record_invalid_"+i);return;}
      if(Object.keys(c).some(k=>!CHILD_FIELDS.has(k)))errors.push("unexpected_child_fields_"+i);
      const name=cleanString(c.fullName,120);
      if(name.length<3||name.length>120)errors.push("child_name_invalid_"+i);
      if(typeof c.courseId!=="string"||!courseIds?.has(c.courseId))errors.push("child_course_invalid_"+i);
    });
  }
  if(adult?.apply!==true&&(!Array.isArray(payload.children)||payload.children.length===0))
    errors.push("no_applicants");
  const consent=payload.consent;
  if(!consent||typeof consent!=="object"||Array.isArray(consent)||
      Object.keys(consent).some(k=>!CONSENT_FIELDS.has(k))||
      consent.privacyAccepted!==true||consent.guardianDeclarationAccepted!==true)
    errors.push("consent_required");
  if(errors.length)return {ok:false,errors};
  return {
    ok:true,
    value:{
      schemaVersion:1,
      idempotencyKey:payload.idempotencyKey,
      guardian:{fullName:cleanString(guardian.fullName,120),phone:normalPhone(guardian.phone)},
      adult:{apply:adult.apply,courseId:adult.apply?adult.courseId:null},
      children:payload.children.map(c=>({fullName:cleanString(c.fullName,120),courseId:c.courseId})),
      consent:{privacyAccepted:true,guardianDeclarationAccepted:true}
    }
  };
}
function publicReceipt(requestId){
  if(typeof requestId!=="string"||!/^[A-Z0-9_-]{8,48}$/.test(requestId))throw Error("invalid_request_id");
  return {ok:true,requestId,status:"pending_review",message:"تم استلام طلبك للمراجعة، ولا يعني ذلك قبولًا نهائيًا."};
}
module.exports={validateFamilyRequest,normalPhone,publicReceipt,MAX_CHILDREN};
