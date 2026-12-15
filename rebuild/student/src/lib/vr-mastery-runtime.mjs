// VR Mastery adapter for the exact deployed signed-cookie Student runtime.
import { AuthTokenError, sessionTokenFromCookie, verifySessionToken } from '../../../shared/auth/auth-core.mjs';
import { opaqueAccessScopeId } from './access-scope.mjs';
import { kvReadStore, resolveCurrentScope, sha256Hex } from './read-model-resolver.mjs';
import { createVrBridge, activeYear5English11plus } from './vr-mastery-bridge.mjs';

const norm=x=>String(x??'').trim().toLowerCase();
const dayAt=now=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
const validUser=id=>typeof id==='string'&&id===norm(id)&&/^[a-z0-9][a-z0-9_-]{1,79}$/.test(id)&&!/^(admin|trial)/i.test(id);
const hex=x=>Array.from(new Uint8Array(x),b=>b.toString(16).padStart(2,'0')).join('');
const secret=(env,key)=>{if(typeof env?.[key]!=='string'||!env[key])throw Error('VR_REQUIRED_BINDING');return env[key];};
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
const isActive=(status,expires,day)=>norm(status||'active')==='active'&&(!expires||(/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(String(expires))&&String(expires).slice(0,10)>=day));
async function hmac(value,key){
 const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return hex(await crypto.subtle.sign('HMAC',k,new TextEncoder().encode(value)));
}
const proof=(env,user,hash,expiry)=>hmac('vr-mastery-session-v1:'+user+':'+hash+':'+expiry,secret(env,'AUTH_SIGNING_SECRET'));
export function createVrMasteryAdapters(clock=Date.now){
 async function verifyPortalSession(req,env){
  const token=sessionTokenFromCookie(req.headers.get('cookie'));if(!token)return null;
  let session;
  try{session=await verifySessionToken({secret:secret(env,'AUTH_SIGNING_SECRET'),token,now:clock()});}
  catch(error){if(error instanceof AuthTokenError)return null;throw error;}
  const user=norm(session.sub),expiresAt=session.exp*1000;
  if(!validUser(user)||!Number.isSafeInteger(expiresAt)||expiresAt<=clock())return null;
  const hash=await sha256Hex(token);
  return {user,expiresAt,sessionHash:hash+'.'+await proof(env,user,hash,expiresAt)};
 }
 async function loadCurrentProfile(env,user){
  if(!validUser(user))return null;
  const source=await env.STUDENTS_KV.get('user:'+user,{type:'json'}),day=dayAt(clock());
  if(!source||norm(source.portalUserId)!==user||source.isAdmin||source.superuser||source.trial===true||source.trialDeletedAt||
     /admin|trial/i.test(String(source.role||source.accountType||''))||
     (Array.isArray(source.trialViews)&&source.trialViews.length>0)||
     !isActive(source.accountStatus||source.status,source.expiresOn||source.expires,day))return null;
  const scopeId=await opaqueAccessScopeId(user,secret(env,'ACCESS_SCOPE_SECRET'));
  const store=kvReadStore(env.READ_MODELS_KV);
  const [access,global]=await Promise.all([resolveCurrentScope(store,'access:'+scopeId),resolveCurrentScope(store,'global')]);
  if(access.usedFallback||global.usedFallback||access.payload?.kind!=='prepared-access-read-model'||access.payload.scopeId!==scopeId||global.payload?.kind!=='prepared-global-read-model')throw Error('VR_CURRENT_MODEL_UNAVAILABLE');
  const snapshot=access.payload.snapshot,account=snapshot?.account;
  if(!account||account.trial===true||account.superuser||!isActive(account.status,account.expiresOn,day))return null;
  const view=snapshot.views?.find(v=>v.viewId==='english-year5-11plus');
  const catalogue=global.payload.catalogues?.['english-year5-11plus'];
  if(!view||view.subject!=='english'||view.current!==true||view.group!=='current'||view.lockedPreview===true||view.catalogueAvailable!==true||
     !catalogue||catalogue.subject!=='english'||catalogue.stream!=='11plus'||Number(catalogue.schoolYear)!==5)return null;
  const display=String(source.fullName||source.studentName||[source.firstName||account.firstName,source.lastName||source.surname].filter(Boolean).join(' ')).trim();
  const studentDisplayName=display&&display.length<=120&&!/[\u0000-\u001f]/.test(display)?display:null;
  const howToAvailable=(Array.isArray(access.payload.manualSpecialAreas)?access.payload.manualSpecialAreas:[]).some(x=>String(x).trim().toUpperCase()==='VR_HOWTO');
  return {active:true,trial:false,year:5,subject:'english',stream:'11plus',current:true,lockedPreview:false,studentDisplayName,howToAvailable};
 }
 async function sessionStillValid(env,user,sessionHash,expiresAt){
  if(!validUser(user)||!Number.isSafeInteger(expiresAt)||expiresAt<=clock())return false;
  const m=/^([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(sessionHash||'');
  if(!m||await proof(env,user,m[1],expiresAt)!==m[2])return false;
  const revoked=await env.DB.prepare('SELECT session_hash FROM vr_portal_logout_revocations WHERE session_hash=? LIMIT 1').bind(sessionHash).first();
  return !revoked;
 }
 return {verifyPortalSession,loadCurrentProfile,sessionStillValid};
}
export function createVrMasteryRuntime(next,clock=Date.now){
 const a=createVrMasteryAdapters(clock),bridge=createVrBridge(next,{...a,clock});
 return {async fetch(req,env,ctx){
  const path=new URL(req.url).pathname;
  if(path==='/api/v2/vr-bridge/spark-eligibility'){
   if(req.method!=='POST'||!env.VR_SPARK_SECRET||await sha256Hex(req.headers.get('authorization')||'')!==await sha256Hex('Bearer '+env.VR_SPARK_SECRET))return json({eligible:false},401);
   try{
    const b=await req.json(),id=b?.portalUserId;
    if(!validUser(id))return json({eligible:false},400);
    const eligible=!!(await a.loadCurrentProfile(env,id))&&await activeYear5English11plus(env.DB,id,dayAt(clock()));
    return json({eligible});
   }catch{return json({eligible:false},503);}
  }
  // For a currently VR-linked or VR-eligible signed session, persist revocation
  // before clearing the Portal cookie. The hash includes only the exact session,
  // so other devices remain untouched. Non-VR requests otherwise pass through.
  if(path==='/api/v2/auth/logout'&&req.method==='POST'&&(env.VR_STUDENT_RELEASE==='true'||/^vraccept-[a-f0-9]{32}$/.test(env.VR_ACCEPTANCE_USER||''))&&new Set(['https://futureperfecttuitions.github.io',...String(env.ALLOWED_ORIGINS||'').split(',').map(v=>v.trim())]).has(req.headers.get('origin'))){
   let s;
   try{s=await a.verifyPortalSession(req,env);}catch{return json({ok:false,error:'VR_LOGOUT_RETRY'},503);}
   if(s&&(env.VR_STUDENT_RELEASE==='true'||s.user===env.VR_ACCEPTANCE_USER)){
    try{
     const linked=await env.DB.prepare('SELECT code_hash FROM vr_launch_grants WHERE portal_session_hash=? AND session_expiry>? AND revoked_at IS NULL LIMIT 1').bind(s.sessionHash,clock()).first();
     const eligible=linked||(await a.loadCurrentProfile(env,s.user)&&await activeYear5English11plus(env.DB,s.user,dayAt(clock())));
     if(eligible){
      await env.DB.prepare('INSERT INTO vr_portal_logout_revocations(session_hash,expires_at,revoked_at) VALUES(?,?,?) ON CONFLICT(session_hash) DO NOTHING').bind(s.sessionHash,s.expiresAt,clock()).run();
      const readback=await env.DB.prepare('SELECT session_hash FROM vr_portal_logout_revocations WHERE session_hash=? LIMIT 1').bind(s.sessionHash).first();
      if(!readback)throw Error('VR_LOGOUT_READBACK');
     }
    }catch{return json({ok:false,error:'VR_LOGOUT_RETRY'},503);}
   }
  }
  return bridge.fetch(req,env,ctx);
 }};
}
