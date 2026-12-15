import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { issueSessionToken } from '../rebuild/shared/auth/auth-core.mjs';
import { opaqueAccessScopeId } from '../rebuild/student/src/lib/access-scope.mjs';
import { createVrMasteryRuntime } from '../rebuild/student/src/lib/vr-mastery-runtime.mjs';
import { pointerKey,versionKey,sha256Hex,stableStringify } from '../rebuild/student/src/lib/read-model-resolver.mjs';
const now=Date.parse('2026-12-15T12:00:00Z');let time=now;
const cfg={AUTH_SIGNING_SECRET:'synthetic-auth-secret-long-enough-abcdefghijklmnopqrstuvwxyz',ACCESS_SCOPE_SECRET:'synthetic-scope-secret-long-enough-abcdefghijklmnopqrstuvwxyz',VR_BRIDGE_SECRET:'synthetic-vr-bridge-secret',VR_SPARK_SECRET:'synthetic-vr-spark-secret',VR_STUDENT_RELEASE:'true',ALLOWED_ORIGINS:'https://lessons.futureperfect.education'};
const user='vraccept-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',origin='https://lessons.futureperfect.education',scopeId=await opaqueAccessScopeId(user,cfg.ACCESS_SCOPE_SECRET);
const mem=new DatabaseSync(':memory:');mem.exec('CREATE TABLE student_batch_assignments(assignment_id INTEGER,portal_user_id_norm TEXT,batch_key TEXT,effective_from TEXT,effective_to TEXT);CREATE TABLE batch_definitions(batch_key TEXT,subject TEXT,school_year INTEGER,stream TEXT,active_from TEXT,active_to TEXT);');
mem.exec(readFileSync('rebuild/student/migrations/0001_vr_mastery.sql','utf8'));
mem.exec("INSERT INTO batch_definitions VALUES('test','english',5,'11plus','2026-09-01',NULL); INSERT INTO student_batch_assignments VALUES(1,'vraccept-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','test','2026-09-01',NULL);");
let dbFail=false,writeFail=false;
const db={prepare(sql){let args=[];return {bind(...p){args=p;return this;},async first(){if(dbFail)throw Error('db');return mem.prepare(sql).get(...args)||null;},async run(){if(dbFail||writeFail&&sql.includes('INSERT INTO vr_portal_logout_revocations'))throw Error('db');return {meta:{changes:Number(mem.prepare(sql).run(...args).changes)}};}}}};
class KV{map=new Map();async get(k,o){const v=this.map.get(k);return o?.type==='json'&&typeof v==='string'?JSON.parse(v):v??null;}put(k,v){this.map.set(k,v);}}
const store=new KV(),students=new KV();
const profile={portalUserId:user,accountStatus:'active'};
students.put('user:'+user,profile);
const env={...cfg,READ_MODELS_KV:store,STUDENTS_KV:students,DB:db};
const view={viewId:'english-year5-11plus',subject:'english',current:true,group:'current',lockedPreview:false,catalogueAvailable:true};
async function publish(scope,payload,version){const sha256=await sha256Hex(stableStringify(payload));store.put(versionKey(scope,version),JSON.stringify({schemaVersion:1,kind:'prepared-read-model-envelope',scope,version,sha256,payload}));store.put(pointerKey(scope),JSON.stringify({schemaVersion:1,kind:'prepared-read-model-pointer',scope,current:{version,sha256},previous:null}));}
await publish('global',{kind:'prepared-global-read-model',catalogues:{'english-year5-11plus':{subject:'english',stream:'11plus',schoolYear:5}}},'g1');
let a=0;const prepare=async(overrides={})=>publish('access:'+scopeId,{kind:'prepared-access-read-model',scopeId,snapshot:{account:{status:'active',trial:false},views:[{...view,...overrides}]}},'a'+ ++a);
await prepare();
const issued=await issueSessionToken({secret:cfg.AUTH_SIGNING_SECRET,userId:user,now});const second=await issueSessionToken({secret:cfg.AUTH_SIGNING_SECRET,userId:user,now});
const cookie='fpt_session='+issued.token,secondCookie='fpt_session='+second.token;
let delegates=0;
const runtime=createVrMasteryRuntime({async fetch(req){delegates++;return new Response('next',{status:200,headers:new URL(req.url).pathname.endsWith('/logout')?{'set-cookie':'fpt_session=; Max-Age=0'}:{}});}},()=>time);
async function call(path,method='GET',{session=cookie,auth,body,originValue=origin}={}){const headers={origin:originValue};if(session)headers.cookie=session;if(auth)headers.authorization='Bearer '+auth;if(body)headers['content-type']='application/json';return runtime.fetch(new Request(origin+path,{method,headers,...(body?{body:JSON.stringify(body)}:{})}),env);}
const eligibility='/api/v2/student/vr/eligibility',launch='/api/v2/student/vr/launch',redeem='/api/v2/vr-bridge/redeem',validate='/api/v2/vr-bridge/validate',spark='/api/v2/vr-bridge/spark-eligibility';
async function okEligible(expected,session=cookie){const r=await call(eligibility,'GET',{session});assert.equal((await r.json()).eligible,expected);}
env.VR_STUDENT_RELEASE='false';assert.equal((await call(eligibility)).status,503);assert.equal((await call('/api/v2/student/quiz/eligibility')).status,200);assert.equal((await call('/api/v2/auth/logout','POST')).status,200);assert.equal(delegates,2);env.VR_ACCEPTANCE_USER='vraccept-'+'b'.repeat(32);await okEligible(false);assert.equal((await call(launch,'POST')).status,403);
env.VR_ACCEPTANCE_USER=user;await okEligible(true);await okEligible(false,'');delete env.VR_ACCEPTANCE_USER;env.VR_STUDENT_RELEASE='true';
await okEligible(false,'');await okEligible(true);
for(const p of [{...profile,accountStatus:'withdrawn'},{...profile,trialViews:['english-year5-11plus']},{...profile,role:'admin'},{...profile,expiresOn:'2026-12-14'}]){students.put('user:'+user,p);await okEligible(false);}
students.put('user:'+user,profile);
for(const v of [{current:false},{lockedPreview:true},{catalogueAvailable:false},{group:'previous'},{viewId:'english-year4-11plus'}]){await prepare(v);await okEligible(false);}
await prepare();
for(const update of ["UPDATE batch_definitions SET school_year=4","UPDATE batch_definitions SET school_year=5,stream='normal'","UPDATE batch_definitions SET stream='11plus'; UPDATE student_batch_assignments SET effective_from='2026-12-16'","UPDATE student_batch_assignments SET effective_from='2026-09-01',effective_to='2026-12-15'"]){mem.exec(update);await okEligible(false);}
mem.exec("UPDATE student_batch_assignments SET effective_to=NULL;");await okEligible(true);
assert.equal((await call(launch,'POST',{originValue:'https://evil.example'})).status,403);
assert.equal((await call(spark,'POST',{body:{portalUserId:user}})).status,401);
assert.deepEqual(await (await call(spark,'POST',{auth:cfg.VR_SPARK_SECRET,body:{portalUserId:user}})).json(),{eligible:true});
assert.equal((await call(redeem,'POST',{auth:cfg.VR_SPARK_SECRET,body:{code:'f'.repeat(64)}})).status,401);
async function newGrant(session){const l=await call(launch,'POST',{session});assert.equal(l.status,200);const code=new URL((await l.json()).launchUrl).searchParams.get('code');const r=await call(redeem,'POST',{auth:cfg.VR_BRIDGE_SECRET,body:{code}});assert.equal(r.status,200);assert.equal((await call(redeem,'POST',{auth:cfg.VR_BRIDGE_SECRET,body:{code}})).status,403);const b=await r.json();assert.equal(b.context.allRetainedFamilies,true);assert.equal(b.portalUserId,user);return b.grant;}
const g1=await newGrant(cookie),g2=await newGrant(secondCookie);
const valid=async grant=>call(validate,'POST',{auth:cfg.VR_BRIDGE_SECRET,body:{grant}});
assert.equal((await valid(g1)).status,200);assert.equal((await valid(g2)).status,200);
writeFail=true;const retry=await call('/api/v2/auth/logout','POST');assert.equal(retry.status,503);assert.equal(retry.headers.get('set-cookie'),null);assert.equal((await retry.json()).error,'VR_LOGOUT_RETRY');writeFail=false;
const logout=await call('/api/v2/auth/logout','POST');assert.equal(logout.status,200);assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);
assert.equal((await valid(g1)).status,403);assert.equal((await valid(g2)).status,200);await okEligible(false,cookie);await okEligible(true,secondCookie);
assert.equal((await call('/api/v2/auth/logout','POST')).status,200,'repeat revocation safe');
students.put('user:'+user,{...profile,accountStatus:'withdrawn'});assert.equal((await valid(g2)).status,403);students.put('user:'+user,profile);
env.AUTH_SIGNING_SECRET='rotated-test-auth-secret-abcdefghijklmnopqrstuvwxyz';assert.equal((await valid(g2)).status,403);env.AUTH_SIGNING_SECRET=cfg.AUTH_SIGNING_SECRET;
const l=await call(launch,'POST',{session:secondCookie});assert.equal(l.status,200);const code=new URL((await l.json()).launchUrl).searchParams.get('code');time=now+90001;assert.equal((await call(redeem,'POST',{auth:cfg.VR_BRIDGE_SECRET,body:{code}})).status,403);
time=now+8*60*60*1000+1;assert.equal((await valid(g2)).status,403);
console.log('VR_MASTERY_PORTAL_SYNTHETIC_PASS');
