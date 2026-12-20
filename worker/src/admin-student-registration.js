import {adminSessionAuthorised,allowedOrigin,json} from './admin-portal-login-lookup.js';

const PREFIX='/api/v1/admin/registrations/';
const clean=v=>String(v??'').trim();
const fields={firstName:60,lastName:100,dateOfBirth:10,parentName:160,parentGreeting:80,parentEmail:254,relationship:60,mobile:40,address:1000,school:160,schoolYear:30,english:10,maths:10,registrationDate:10,notes:4000};
export function proposedId(firstName,dob){return (clean(firstName).normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^A-Za-z0-9_-]+/g,'')+dob.slice(8,10)+dob.slice(5,7)).slice(0,40);}
function validDate(s){return /^\d{4}-\d{2}-\d{2}$/.test(s)&&new Date(s+'T12:00:00Z').toISOString().slice(0,10)===s;}
export function normaliseRegistration(input,existing={}){
 const out={...existing};
 for(const [key,max] of Object.entries(fields)){
  const value=clean(input?.[key]);
  if(value.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))throw Error('INVALID_'+key);
  if(value)out[key]=value;else if(!(key in out))out[key]=''; // Blank imports never erase saved data.
 }
 for(const k of ['firstName','lastName','dateOfBirth','parentName','parentGreeting','parentEmail'])if(!out[k])throw Error('REQUIRED_'+k);
 if(!validDate(out.dateOfBirth)||out.dateOfBirth>new Date().toISOString().slice(0,10))throw Error('INVALID_DATE_OF_BIRTH');
 if(out.registrationDate&&!validDate(out.registrationDate))throw Error('INVALID_REGISTRATION_DATE');
 if(!/^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(out.parentEmail))throw Error('INVALID_PARENT_EMAIL');
 if(/[\r\n]/.test(out.parentName+out.parentGreeting))throw Error('INVALID_PARENT_NAME');
 out.parentEmail=out.parentEmail.toLowerCase();return out;
}
const identity=d=>(d.firstName+'|'+d.lastName+'|'+d.dateOfBirth).normalize('NFKC').toLowerCase();
function serialise(row){return row?{registrationId:row.registration_id,portalUserId:row.portal_user_id_norm||'',version:row.version,details:JSON.parse(row.details_json),updatedAt:row.updated_at}:null;}
async function load(env,id){return id?env.DB.prepare('SELECT * FROM student_registrations WHERE registration_id=?').bind(id).first():null;}
async function plan(env,body){
 let old=await load(env,clean(body.registrationId));
 if(body.registrationId&&!old)throw Error('REGISTRATION_NOT_FOUND');
 let details=normaliseRegistration(body.details,old?JSON.parse(old.details_json):{});
 const same=await env.DB.prepare('SELECT * FROM student_registrations WHERE identity_key=?').bind(identity(details)).first();
 if(same&&old&&same.registration_id!==old.registration_id)throw Error('DUPLICATE_REGISTRATION');
 if(!old&&same){old=same;details=normaliseRegistration(body.details,JSON.parse(old.details_json));}
 // Blank linked IDs retain an existing link. Linking never creates or modifies a portal account.
 const portalId=clean(body.portalUserId||old?.portal_user_id_norm).toLowerCase();
 if(old?.portal_user_id_norm&&portalId!==old.portal_user_id_norm)throw Error('EXISTING_LINK_CANNOT_CHANGE');
 let account=null;
 if(portalId){
  if(!/^[a-z][a-z0-9_-]{2,39}$/.test(portalId)||/^(trial|admin)/.test(portalId))throw Error('INVALID_PORTAL_USER_ID');
  account=await env.STUDENTS_KV.get('user:'+portalId,{type:'json'});
  if(!account)throw Error('STUDENT_NOT_FOUND');
  const other=await env.DB.prepare('SELECT registration_id FROM student_registrations WHERE portal_user_id_norm=?').bind(portalId).first();
  if(other&&other.registration_id!==old?.registration_id)throw Error('ACCOUNT_ALREADY_LINKED');
 }
 const before=old?JSON.parse(old.details_json):{};
 return {old,details,portalId,changes:Object.keys(fields).filter(k=>details[k]!==before[k]).map(field=>({field,before:before[field]||'',after:details[field]})),account:account?{portalUserId:portalId,firstName:clean(account.firstName||account.name),status:clean(account.accountStatus||account.status)}:null};
}
export async function handleStudentRegistration(request,env){
 const path=new URL(request.url).pathname;if(!path.startsWith(PREFIX))return null;
 const reply=(b,s=200)=>json(b,s,request,env);
 if(!allowedOrigin(request.headers.get('Origin')||'',env))return reply({ok:false,error:'ORIGIN_NOT_ALLOWED'},403);
 if(request.method==='OPTIONS')return reply({ok:true});
 if(request.method!=='POST')return reply({ok:false,error:'METHOD_NOT_ALLOWED'},405);
 if(!await adminSessionAuthorised(request,env))return reply({ok:false,error:'UNAUTHORISED'},401);
 try{
  const raw=await request.text();if(raw.length>40000)return reply({ok:false,error:'REQUEST_TOO_LARGE'},413);
  const body=JSON.parse(raw),action=path.slice(PREFIX.length);
  if(action==='search'){
   const q=clean(body.query).slice(0,160).toLowerCase();
   const results=await env.DB.prepare(`SELECT * FROM student_registrations WHERE instr(lower(first_name||' '||last_name||' '||parent_name||' '||parent_email||' '||coalesce(portal_user_id_norm,'')),?)>0 ORDER BY last_name,first_name LIMIT 101`).bind(q).all();
   return reply({ok:true,more:results.results.length>100,records:results.results.slice(0,100).map(serialise)});
  }
  if(action==='missing'){
   const ids=[...new Set((Array.isArray(body.portalUserIds)?body.portalUserIds:[]).map(x=>clean(x).toLowerCase()))];
   if(ids.length>300||ids.some(id=>!/^[a-z][a-z0-9_-]{2,39}$/.test(id)))throw Error('INVALID_STUDENT_LIST');
   const missing=[];for(const id of ids){const row=await env.DB.prepare('SELECT registration_id FROM student_registrations WHERE portal_user_id_norm=?').bind(id).first();if(!row)missing.push(id);}
   return reply({ok:true,missing});
  }
  if(!['preview','save'].includes(action))return reply({ok:false,error:'NOT_FOUND'},404);
  const p=await plan(env,body);
  if(action==='preview')return reply({ok:true,registrationId:p.old?.registration_id||'',version:p.old?.version||0,details:p.details,portalUserId:p.portalId,account:p.account,changes:p.changes,proposedPortalUserId:proposedId(p.details.firstName,p.details.dateOfBirth)});
  if(body.confirmed!==true||Number(body.expectedVersion)!==(p.old?.version||0))return reply({ok:false,error:'REVIEW_REQUIRED_OR_RECORD_CHANGED'},409);
  const now=new Date().toISOString(),id=p.old?.registration_id||crypto.randomUUID(),version=(p.old?.version||0)+1;
  let result;
  if(p.old)result=await env.DB.prepare(`UPDATE student_registrations SET identity_key=?,portal_user_id_norm=?,first_name=?,last_name=?,parent_email=?,parent_name=?,parent_greeting=?,details_json=?,version=?,updated_at=? WHERE registration_id=? AND version=?`).bind(identity(p.details),p.portalId||null,p.details.firstName,p.details.lastName,p.details.parentEmail,p.details.parentName,p.details.parentGreeting,JSON.stringify(p.details),version,now,id,p.old.version).run();
  else result=await env.DB.prepare(`INSERT INTO student_registrations(registration_id,identity_key,portal_user_id_norm,first_name,last_name,parent_email,parent_name,parent_greeting,details_json,version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,identity(p.details),p.portalId||null,p.details.firstName,p.details.lastName,p.details.parentEmail,p.details.parentName,p.details.parentGreeting,JSON.stringify(p.details),version,now,now).run();
  if(result.meta?.changes!==1)return reply({ok:false,error:'RECORD_CHANGED_REVIEW_AGAIN'},409);
  const saved=await load(env,id);if(saved?.version!==version||saved.details_json!==JSON.stringify(p.details)||clean(saved.portal_user_id_norm)!==p.portalId)throw Error('SAVE_READBACK_FAILED');
  return reply({ok:true,record:serialise(saved)});
 }catch(error){
  const msg=String(error?.message||'');
  const safe=/^(REQUIRED_|INVALID_|REGISTRATION_NOT_FOUND|DUPLICATE_REGISTRATION|EXISTING_LINK_CANNOT_CHANGE|STUDENT_NOT_FOUND|ACCOUNT_ALREADY_LINKED|SAVE_READBACK_FAILED)/.test(msg)?msg:'REGISTRATION_OPERATION_FAILED';
  return reply({ok:false,error:safe},safe==='REGISTRATION_OPERATION_FAILED'?500:400);
 }
}
