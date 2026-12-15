import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {refreshStudentAccessReadModel,opaqueAccessScopeId,pointerKey,versionKey,resolveCurrentScope} from '../worker/src/access-read-model-sync.js';
const fixture='vraccept-458d2aaeb44aa26cca299c550a172f2e';
const PORTAL='https://lessons.futureperfect.education', VR='https://vrquiz.futureperfect.education';
const cf='https://api.cloudflare.com/client/v4/accounts/'+process.env.CLOUDFLARE_ACCOUNT_ID;
const hdr={Authorization:'Bearer '+process.env.CLOUDFLARE_API_TOKEN};
const portalDb='97250a54-fa91-45ad-a002-3c4566b1fc38',vrDb='01193b69-1acf-4a38-828d-261ad6cad4a6';
const students='c9723c8806334e4ea54d1b456d31b794',models='77b35165c8694087bc1b0515c35a7e89';
let phase='preflight';
const ck=(x,msg)=>{if(!x)throw Error(msg);};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function api(path,method='GET',data){
 const r=await fetch(cf+path,{method,headers:{...hdr,...(data===undefined?{}:{'content-type':'application/json'})},...(data===undefined?{}:{body:JSON.stringify(data)})});
 ck(r.ok,'CLOUDFLARE_HTTP_'+r.status);let j=await r.json();ck(j.success===true,'CLOUDFLARE_API');return j.result;
}
async function query(db,sql,params=[]){
 const x=await api('/d1/database/'+db+'/query','POST',{sql,params});ck(x[0]?.success,'D1_FAILED');return x[0].results||[];
}
const kvPath=(ns,k)=>'/storage/kv/namespaces/'+ns+'/values/'+encodeURIComponent(k);
async function kvGet(ns,k){const r=await fetch(cf+kvPath(ns,k),{headers:hdr});if(r.status===404)return null;ck(r.ok,'KV_READ_'+r.status);return r.text();}
async function kvPut(ns,k,v){const r=await fetch(cf+kvPath(ns,k)+'?expiration_ttl=1800',{method:'PUT',headers:{...hdr,'content-type':'text/plain'},body:v});ck(r.ok&&(await r.json()).success,'KV_PUT');}
async function kvDelete(ns,k){const r=await fetch(cf+kvPath(ns,k),{method:'DELETE',headers:hdr});ck(r.ok&&(await r.json()).success,'KV_DELETE');}
async function settings(w){return Object.fromEntries((await api('/workers/scripts/'+w+'/settings')).bindings.map(x=>[x.name,x]));}
const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),tomorrow=new Date(Date.parse(day+'T00:00:00Z')+86400000).toISOString().slice(0,10);
const pass='A'+crypto.randomBytes(1).toString('hex').slice(0,1).replace(/[0-9]/,'q')+crypto.randomInt(0,10)+'z';
const profileKey='user:'+fixture;
let scope=null,version=null,owned=false,cleanupOK=false,tutorSent=false,flowOK=false;
const written=new Set();
const userStore={async get(k,o){ck(k===profileKey,'FIXTURE_PROFILE_ONLY');const x=await kvGet(students,k);return o?.type==='json'&&x!==null?JSON.parse(x):x;}};
const modelStore={async get(k,o){const x=await kvGet(models,k);return o?.type==='json'&&x!==null?JSON.parse(x):x;},async put(k,v){ck(scope&&(k===pointerKey(scope)||k.startsWith(pointerKey(scope).replace(/:current$/,':version:'))),'FIXTURE_SCOPE_ONLY');written.add(k);await kvPut(models,k,v);for(let i=0;i<20;i++){if(await kvGet(models,k)===v)return;await sleep(5000)}throw Error('MODEL_WRITE_PROPAGATION_TIMEOUT');}};
const db={prepare(sql){ck(/^\s*SELECT\b/i.test(sql),'COMPILER_READONLY');let p=[];return{bind(...x){p=x;return this;},async all(){return{results:await query(portalDb,sql,p)}}};}};
const ua='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36';
async function web(host,path,method='GET',cookie='',body){
 const r=await fetch(host+path,{method,redirect:'manual',headers:{'user-agent':ua,'accept':'application/json,text/html,*/*','origin':host,'referer':host+'/',...(cookie?{cookie}:{}),...(body!==undefined?{'content-type':'application/json'}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 return r;
}
async function body(r,status,mark){ck(r.status===status,mark+'_HTTP_'+r.status);let j;try{j=await r.json()}catch{throw Error(mark+'_NOT_JSON')}return j;}
const onlyCookie=r=>{const c=r.headers.get('set-cookie');ck(c&&/HttpOnly/i.test(c)&&/Secure/i.test(c),'COOKIE_POLICY');return c.split(';')[0];};
try{
 const p=await settings('fpt-portal-v2-rebuild-student-prod'),v=await settings('fpt-vr-mastery'),s=await settings('fpt-spark-reporting');
 ck(p.VR_STUDENT_RELEASE?.text==='false'&&v.STUDENT_RELEASE?.text==='false'&&s.VR_SPARK_ENABLE?.text==='false','RELEASE_MUST_STAY_DISABLED');
 ck(p.VR_ACCEPTANCE_USER?.text===fixture&&v.VR_ACCEPTANCE_USER?.text===fixture,'FIXTURE_GATE_MISSING');
 ck(v.TUTOR_EMAIL?.destination_address==='sej@futureperfect.education','EXACT_TUTOR_BINDING');
 ck((p.DB.database_id||p.DB.id)===portalDb&&p.STUDENTS_KV.namespace_id===students&&p.READ_MODELS_KV.namespace_id===models&&(v.DB.id||v.DB.database_id)===vrDb,'STORAGE_DRIFT');
 ck((await query(vrDb,'SELECT count(*) n FROM question WHERE reserved=0'))[0].n===12385,'BANK_COUNT');
 ck((await query(portalDb,"SELECT count(*) n FROM batch_definitions WHERE batch_key='Y511FE' AND school_year=5 AND subject='english' AND stream='11plus' AND (active_from IS NULL OR active_from<=?) AND (active_to IS NULL OR active_to>?)",[day,day]))[0].n===1,'BATCH_NOT_ACTIVE');
 // Refuse to touch a pre-existing account, scope, grants or test records.
 const salt=await kvGet(models,'meta:scope-salt');ck(/^[0-9a-f]{64}$/i.test(salt||''),'SCOPE_SALT');
 scope='access:'+await opaqueAccessScopeId(fixture,salt);
 const versionPrefix=pointerKey(scope).replace(/:current$/,':version:');
 const list=await api('/storage/kv/namespaces/'+models+'/keys?prefix='+encodeURIComponent(versionPrefix));
 ck(Array.isArray(list),'FIXTURE_VERSION_LIST');for(const x of list){ck(x.name.startsWith(versionPrefix),'FIXTURE_VERSION_SCOPE');await kvDelete(models,x.name);}
 const leftovers=await api('/storage/kv/namespaces/'+models+'/keys?prefix='+encodeURIComponent(versionPrefix));ck(leftovers.length===0,'PRIOR_FIXTURE_VERSION_NOT_CLEARED');
 let absent=false;for(let i=0;i<20;i++){if(await kvGet(students,profileKey)===null&&await kvGet(models,pointerKey(scope))===null){absent=true;break}await sleep(5000)}ck(absent,'PROFILE_OR_SCOPE_ALREADY_EXISTS');
 ck((await query(portalDb,'SELECT count(*) n FROM student_batch_assignments WHERE portal_user_id_norm=?',[fixture]))[0].n===0,'ASSIGNMENT_EXISTS');
 ck((await query(portalDb,'SELECT count(*) n FROM vr_launch_grants WHERE user_id=?',[fixture]))[0].n===0,'GRANT_EXISTS');
 for(const t of ['paper','auth','exposure','vocabulary','tutor_request'])ck((await query(vrDb,'SELECT count(*) n FROM '+t+' WHERE user_id=?',[fixture]))[0].n===0,'VR_FIXTURE_EXISTS');
 const hidden=await web(PORTAL,'/api/v2/student/vr/eligibility');ck((await body(hidden,200,'UNAUTH_PORTAL')).eligible===false,'UNAUTH_ELIGIBILITY');
 const health=await body(await web(VR,'/health'),200,'VR_HEALTH');ck(health.studentRelease===false,'VR_NOT_DISABLED');
 phase='fixture-create';owned=true;
 const stamp=new Date().toISOString();
 await query(portalDb,'INSERT INTO student_batch_assignments(portal_user_id_norm,batch_key,effective_from,effective_to,created_at,updated_at) VALUES(?,?,?,?,?,?)',[fixture,'Y511FE',day,tomorrow,stamp,stamp]);
 await kvPut(students,profileKey,JSON.stringify({portalUserId:fixture,status:'active',accountStatus:'active',expires:day,expiresOn:day,p:pass,firstName:'SYNTHETIC VR LAUNCH TEST',fullName:'SYNTHETIC VR LAUNCH TEST',manualAccess:{specialBuckets:['VR_HOWTO']}}));
 let writtenProfile=null;
 for(let i=0;i<15;i++){const raw=await kvGet(students,profileKey);if(raw){try{const rec=JSON.parse(raw);if(rec.portalUserId===fixture&&rec.p===pass){writtenProfile=rec;break}}catch{}}await sleep(5000);}
 ck(writtenProfile,'PROFILE_KV_PROPAGATION_TIMEOUT');
 const result=await refreshStudentAccessReadModel({STUDENTS_KV:userStore,READ_MODELS_KV:modelStore,DB:db},fixture,{asOfDate:day});
 ck(result.ok&&'access:'+result.scopeId===scope,'COMPILER_FIXTURE_SCOPE');version=result.version;
 let rm=null;for(let i=0;i<15;i++){try{rm=await resolveCurrentScope(modelStore,scope);break}catch{await sleep(5000)}}ck(rm,'MODEL_KV_PROPAGATION_TIMEOUT');ck(!rm.usedFallback&&rm.payload.snapshot.views.some(x=>x.viewId==='english-year5-11plus'&&x.current===true&&x.group==='current'&&x.catalogueAvailable===true),'CANONICAL_FIXTURE_VIEW');
 phase='signed-portal-login';
 let login;
 for(let i=0;i<8;i++){login=await web(PORTAL,'/api/v2/auth/login','POST','',{username:fixture,password:pass});if(login.status===200)break;await sleep(7000);}
 const loginBody=await body(login,200,'PORTAL_LOGIN');ck(loginBody.ok===true&&!loginBody.accountLocked,'PORTAL_LOGIN_RESULT');const pc=onlyCookie(login);
 const eligibility=await body(await web(PORTAL,'/api/v2/student/vr/eligibility','GET',pc),200,'PORTAL_ELIGIBILITY');ck(eligibility.eligible===true,'SIGNED_STUDENT_NOT_ELIGIBLE');
 const launch=await body(await web(PORTAL,'/api/v2/student/vr/launch','POST',pc,{}),200,'LAUNCH');ck(launch.ok===true&&new URL(launch.launchUrl).origin===VR,'LAUNCH_DESTINATION');
 const lp=new URL(launch.launchUrl).pathname+new URL(launch.launchUrl).search;
 phase='vr-single-use-login';
 const handoff=await web(VR,lp);ck(handoff.status===303&&handoff.headers.get('location')==='/app','VR_HANDOFF_HTTP_'+handoff.status);const vc=onlyCookie(handoff);
 const replay=await web(VR,lp);ck(replay.status===303&&replay.headers.get('location')===PORTAL+'/'&&!replay.headers.get('set-cookie'),'SINGLE_USE_REPLAY');
 const app=await web(VR,'/app','GET',vc);ck(app.status===200&&(await app.text()).includes('VR Mastery'),'VR_APP_RENDER');
 const home=await body(await web(VR,'/api/home','GET',vc),200,'VR_HOME');ck(home.ok&&home.progress.attempted===0,'FIXTURE_HISTORY_INITIAL');
 const p1=await body(await web(VR,'/api/papers','POST',vc,{mode:'STRETCH'}),201,'STRETCH_CREATE');let paper=p1.paper;
 ck(paper.items.length===20&&paper.deadline===null&&paper.items.every(q=>!('correctAnswer' in q)&&!('explanation' in q)),'STRETCH_SECURITY');
 phase='stretch-submit';
 for(let i=1;i<=20;i++)ck((await body(await web(VR,'/api/papers/'+paper.id+'/answer','POST',vc,{position:i,choice:'A'}),200,'ANSWER')).ok,'ANSWER_FAIL');
 const complete=(await body(await web(VR,'/api/papers/'+paper.id+'/submit','POST',vc,{}),200,'STRETCH_SUBMIT')).paper;
 ck(complete.state==='SUBMITTED'&&complete.items.length===20&&complete.items.every(q=>q.correctAnswer&&q.explanation),'AFTER_SUBMISSION_EXPLANATIONS');
 phase='tutor-exact-email';
 const tutor=await body(await web(VR,'/api/papers/'+paper.id+'/tutor','POST',vc,{position:1}),200,'TUTOR_REQUEST');
 ck(tutor.status==='SENT','TUTOR_DELIVERY_'+(tutor.status==='PENDING'?'PENDING':'UNVERIFIED'));tutorSent=true;
 ck((await body(await web(VR,'/api/papers/'+paper.id+'/tutor','POST',vc,{position:1}),200,'TUTOR_DEDUP')).status==='SENT','TUTOR_DEDUP_STATUS');
 ck((await query(vrDb,"SELECT COUNT(*) n FROM tutor_request WHERE user_id=? AND status='SENT'",[fixture]))[0].n===1,'TUTOR_DEDUP_LEDGER');
 phase='timed-and-cooldown';
 const timed=(await body(await web(VR,'/api/papers','POST',vc,{mode:'TIMED'}),201,'TIMED_CREATE')).paper;
 ck(timed.items.length===40&&timed.deadline-timed.created_at===1500000,'TIMED_LENGTH_DEADLINE');
 const dup=(await query(vrDb,'SELECT COUNT(*) n FROM item a JOIN item b ON a.question_id=b.question_id WHERE a.paper_id=? AND b.paper_id=?',[paper.id,timed.id]))[0].n;ck(dup===0,'CROSS_MODE_REPEAT');
 ck((await body(await web(VR,'/api/vocabulary','POST',vc,{word:'Reticent'}),200,'VOCAB_SAVE')).ok,'VOCAB_FAIL');
 const vocab=await body(await web(VR,'/api/vocabulary','GET',vc),200,'VOCAB_READ');ck(vocab.words.length===1&&vocab.words[0].word==='Reticent'&&vocab.printAllowed===false,'VOCAB_STATE');
 phase='logout-revocation';
 ck((await web(PORTAL,'/api/v2/auth/logout','POST',pc,{})).status===200,'PORTAL_LOGOUT');
 ck((await web(VR,'/api/home','GET',vc)).status===401,'VR_LOGOUT_REVOCATION');
 flowOK=true;
}catch(e){console.log('FIXTURE_FAILURE_PHASE',phase,'CODE',/^[A-Z0-9_]+$/.test(e.message)?e.message:e.message.includes('Candidate read-model version')?'CANDIDATE_READBACK':e.message.includes('Current-version pointer')?'POINTER_READBACK':'UNCLASSIFIED_FAILURE');}
finally{
 if(owned){
   try{
     // Remove credentials first, then only exact synthetic records. No frozen questions or real student records.
     await kvDelete(students,profileKey);
     for(const k of written)await kvDelete(models,k);
     if(scope&&version){for(const k of [pointerKey(scope),versionKey(scope,version)])if(!written.has(k))await kvDelete(models,k);}
     await query(portalDb,'DELETE FROM vr_portal_logout_revocations WHERE session_hash IN (SELECT portal_session_hash FROM vr_launch_grants WHERE user_id=?)',[fixture]);
     await query(portalDb,'DELETE FROM vr_launch_grants WHERE user_id=?',[fixture]);
     await query(portalDb,'DELETE FROM student_batch_assignments WHERE portal_user_id_norm=? AND batch_key=?',[fixture,'Y511FE']);
     await query(vrDb,'DELETE FROM tutor_request WHERE user_id=?',[fixture]);
     await query(vrDb,'DELETE FROM item WHERE paper_id IN (SELECT id FROM paper WHERE user_id=?)',[fixture]);
     for(const t of ['paper','auth','exposure','vocabulary'])await query(vrDb,'DELETE FROM '+t+' WHERE user_id=?',[fixture]);
     let cleared=false;for(let i=0;i<20;i++){const missing=await Promise.all([kvGet(students,profileKey),kvGet(models,pointerKey(scope)),...Array.from(written,k=>kvGet(models,k))]);if(missing.every(x=>x===null)){cleared=true;break}await sleep(5000)}ck(cleared,'CLEANUP_KV');
     for(const t of ['paper','auth','exposure','vocabulary','tutor_request'])ck((await query(vrDb,'SELECT count(*) n FROM '+t+' WHERE user_id=?',[fixture]))[0].n===0,'CLEANUP_VR');
     ck((await query(portalDb,'SELECT count(*) n FROM student_batch_assignments WHERE portal_user_id_norm=?',[fixture]))[0].n===0,'CLEANUP_ASSIGNMENT');
     ck((await query(portalDb,'SELECT count(*) n FROM vr_launch_grants WHERE user_id=?',[fixture]))[0].n===0,'CLEANUP_GRANT');
     cleanupOK=true;
   }catch(e){console.log('FIXTURE_CLEANUP_FAILED',/^[A-Z0-9_]+$/.test(e.message)?e.message:'UNCLASSIFIED');}
 }else cleanupOK=true;
 console.log(JSON.stringify({marker:'VR_LIVE_SYNTHETIC_ACCEPTANCE',flowOK,cleanupOK,tutorSent,studentRelease:false,noFrozenQuestionsChanged:true}));
}
if(!flowOK||!cleanupOK||!tutorSent)process.exitCode=1;
