// Compose around the existing Student Worker using the live-source verified adapters.
// Never handle any Maths, resource, Admin, Trial or non-VR paths here.
const CONTEXT=Object.freeze({audience:'fpt-vr-mastery',year:5,subject:'english',stream:'11plus',active:true,trial:false,allRetainedFamilies:true});
const portal='https://lessons.futureperfect.education';
const vr='https://vrquiz.futureperfect.education';
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
const acceptance=(env,user)=>env.VR_STUDENT_RELEASE==='true'||(typeof env.VR_ACCEPTANCE_USER==='string'&&/^vraccept-[a-f0-9]{32}$/.test(env.VR_ACCEPTANCE_USER)&&user===env.VR_ACCEPTANCE_USER);
const okProfile=p=>p?.active===true&&p?.trial===false&&p?.year===5&&p?.subject==='english'&&p?.stream==='11plus'&&p?.current===true&&!p?.lockedPreview;
export async function activeYear5English11plus(db,user,day){
 const r=await db.prepare(`SELECT a.assignment_id FROM student_batch_assignments a JOIN batch_definitions b ON b.batch_key=a.batch_key
 WHERE a.portal_user_id_norm=? AND lower(b.subject)='english' AND lower(b.stream)='11plus' AND b.school_year=5
 AND a.effective_from<=? AND (a.effective_to IS NULL OR ?<a.effective_to)
 AND (b.active_from IS NULL OR b.active_from<=?) AND (b.active_to IS NULL OR ?<b.active_to) LIMIT 1`).bind(user,day,day,day,day).first();
 return Boolean(r?.assignment_id);
}
export function createVrBridge(next,{verifyPortalSession,loadCurrentProfile,sessionStillValid,clock=Date.now}){
 if(!next?.fetch||typeof verifyPortalSession!=='function'||typeof loadCurrentProfile!=='function'||typeof sessionStillValid!=='function')throw Error('LIVE_PORTAL_ADAPTER_REQUIRED');
 async function profile(env,user){let p=await loadCurrentProfile(env,user);const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(clock()));return okProfile(p)&&await activeYear5English11plus(env.DB,user,day)?p:null;}
 async function acquire(req,env){
  const s=await verifyPortalSession(req,env);
  if(!s||!acceptance(env,s.user)||!s.user||s.user==='admin'||!s.sessionHash||!Number.isSafeInteger(s.expiresAt)||s.expiresAt<=clock())return null;
  return await profile(env,s.user)&&await sessionStillValid(env,s.user,s.sessionHash,s.expiresAt)?s:null;
 }
 return {async fetch(req,env,ctx){
  const path=new URL(req.url).pathname,student=path==='/api/v2/student/vr/eligibility'||path==='/api/v2/student/vr/launch',service=path==='/api/v2/vr-bridge/redeem'||path==='/api/v2/vr-bridge/validate';
  if(!student&&!service)return next.fetch(req,env,ctx);
  if((env.VR_STUDENT_RELEASE!=='true'&&!/^vraccept-[a-f0-9]{32}$/.test(env.VR_ACCEPTANCE_USER||''))||!env.VR_BRIDGE_SECRET)return json({ok:false,eligible:false,error:'VR_DISABLED'},503);
  try{
   if(student){
    if(path.endsWith('eligibility')&&req.method==='GET'){const s=await acquire(req,env);return json({ok:true,eligible:!!s,label:'VR Mastery'});}
    if(!path.endsWith('/launch')||req.method!=='POST')return json({error:'METHOD'},405);
    if(req.headers.get('origin')!==portal)return json({error:'ORIGIN'},403);
    const s=await acquire(req,env);if(!s)return json({error:'NOT_ELIGIBLE'},403);
    const code=random(),at=clock(),expiry=Math.min(at+90000,s.expiresAt);
    await env.DB.prepare('INSERT INTO vr_launch_grants(code_hash,user_id,portal_session_hash,created_at,code_expiry,session_expiry) VALUES(?,?,?,?,?,?)').bind(await hash(code),s.user,s.sessionHash,at,expiry,s.expiresAt).run();
    return json({ok:true,launchUrl:vr+'/launch?code='+code,expiresAt:expiry});
   }
   if(req.method!=='POST'||!env.VR_BRIDGE_SECRET||await hash(req.headers.get('authorization')||'')!==await hash('Bearer '+env.VR_BRIDGE_SECRET))return json({error:'UNAUTHORIZED'},401);
   const b=await req.json(),at=clock(),redeem=path.endsWith('/redeem'),secret=redeem?b.code:b.grant;
   if(typeof secret!=='string'||!/^[a-f0-9]{64}$/.test(secret))return json({error:'BAD_GRANT'},400);
   const key=await hash(secret);
   const row=redeem?await env.DB.prepare('SELECT * FROM vr_launch_grants WHERE code_hash=? AND redeemed_at IS NULL AND revoked_at IS NULL AND code_expiry>? AND session_expiry>?').bind(key,at,at).first():await env.DB.prepare('SELECT * FROM vr_launch_grants WHERE grant_hash=? AND redeemed_at IS NOT NULL AND revoked_at IS NULL AND session_expiry>?').bind(key,at).first();
   const current=row&&acceptance(env,row.user_id)?await profile(env,row.user_id):null;
   if(!row||!current||!(await sessionStillValid(env,row.user_id,row.portal_session_hash,row.session_expiry)))return json({error:'GRANT_INVALID'},403);
   const profileFields={studentDisplayName:current.studentDisplayName||null,howToAvailable:current.howToAvailable===true};
   if(!redeem)return json({ok:true,portalUserId:row.user_id,context:CONTEXT,...profileFields});
   const grant=random(),commitTime=clock();const claim=await env.DB.prepare('UPDATE vr_launch_grants SET grant_hash=?,redeemed_at=? WHERE code_hash=? AND redeemed_at IS NULL AND revoked_at IS NULL AND code_expiry>? AND session_expiry>?').bind(await hash(grant),commitTime,key,commitTime,commitTime).run();
   if(claim.meta?.changes!==1)return json({error:'CODE_USED'},410);
   return json({ok:true,portalUserId:row.user_id,grant,expiresAt:row.session_expiry,context:CONTEXT,...profileFields});
  }catch{return json({error:'VR_BRIDGE_UNAVAILABLE'},503);}
 }};
}
