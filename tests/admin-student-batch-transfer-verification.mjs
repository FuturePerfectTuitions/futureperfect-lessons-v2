import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createHmac } from 'node:crypto';
import { handleAdminStudentBatchTransfer, TRANSFER_PATH } from '../worker/src/admin-student-batch-transfer.js';
import { SCOPE_SALT_KEY, publishScopeAtomic, opaqueAccessScopeId, pointerKey, resolveCurrentScope } from '../worker/src/access-read-model-sync.js';
import { refreshStudentAccessReadModel } from '../worker/src/access-read-model-sync-v2.js';
import { effectiveProjection } from '../worker/src/admin-student-batch-transfer-plan.js';

const sql=new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys = ON;');
for(const file of ['0001_lesson_entitlements.sql','0008_phase12_batch_configuration.sql','0009_online_prelesson_entitlements.sql','0012_student_batch_transfers.sql'])
  sql.exec(fs.readFileSync('worker/migrations/'+file,'utf8'));
const plain=rows=>rows.map(r=>({...r}));
function prepare(query,args=[]){
  return {bind:(...params)=>prepare(query,params),
    async first(){const r=sql.prepare(query).get(...args);return r?{...r}:null},
    async all(){return {results:plain(sql.prepare(query).all(...args))}},
    async run(){const r=sql.prepare(query).run(...args);return {success:true,meta:{changes:Number(r.changes)}}}};
}
const db={prepare,async batch(statements){
  sql.exec('BEGIN IMMEDIATE');
  try{const result=[];for(const s of statements)result.push(await s.run());sql.exec('COMMIT');return result}
  catch(e){sql.exec('ROLLBACK');throw e}
}};
class KV{
  constructor(){this.map=new Map();this.writes=0;this.staleKey='';this.staleValue=null;this.staleRead=false;}
  async get(k,o){let v=this.map.get(k)??null;
    if(this.staleRead&&k===this.staleKey){v=this.staleValue;this.staleRead=false;this.staleKey=''}
    return o?.type==='json'&&v!==null?JSON.parse(v):v}
  async put(k,v){
    if(k===this.staleKey){this.staleValue=this.map.get(k)??null;this.staleRead=true}
    this.map.set(k,String(v));this.writes++;
  }
}
const students=new KV(),readModels=new KV();
const env={DB:db,STUDENTS_KV:students,READ_MODELS_KV:readModels,
  ADMIN_IMPORT_SESSION_SECRET:'synthetic-unit-test-secret',ALLOWED_ORIGINS:'https://admin.example.test'};
const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const start='2020-09-01',stamp='2020-09-01T00:00:00.000Z';
const salt='a'.repeat(64);
const target='fixturetarget',ref='fixturereference',other='fixtureother';
const student=(id,name)=>({portalUserId:id,firstName:name,status:'active',batches:[],
  vrEligible:true,manualAccess:{coreLessons:[],vrLessons:[],specialBuckets:['VR_HOWTO']},
  fullLibraries:[],blockedLessons:[],upsellViews:[],loginPassword:'TEST-'+id,
  answerPassword:'ANSWER-'+id,unrelatedHistory:{counter:17}});
for(const [id,name] of [[target,'Target'],[ref,'Reference'],[other,'Other']])await students.put('user:'+id,JSON.stringify(student(id,name)));
const definitions=[['OLD_M','maths',3],['NEW_M','maths',3],['OLD_E','english',null],['NEW_E','english',null]];
for(const [key,subject,level] of definitions)sql.prepare('INSERT INTO batch_definitions VALUES (?,?,?,?,?,?,?,?,?,?)').run(key,'2026-27',subject,5,'11plus',level,start,null,stamp,stamp);
for(const [id,keys] of [[target,['OLD_E','OLD_M']],[ref,['NEW_E','NEW_M']],[other,['OLD_E','OLD_M']]])for(const key of keys)
  sql.prepare('INSERT INTO student_batch_assignments (portal_user_id_norm,batch_key,effective_from,effective_to,created_at,updated_at) VALUES (?,?,?,NULL,?,?)').run(id,key,start,stamp,stamp);
function earn(id,lesson,batch,vr){
  sql.prepare("INSERT INTO lesson_entitlements VALUES (?,?,1,?,'excel',?,?,?,?)").run(id,lesson,vr,stamp,stamp,batch,start);
}
earn(target,'E_EXTRA','OLD_E',1);earn(target,'M_COMMON','OLD_M',0);
earn(ref,'E_NEW','NEW_E',1);earn(ref,'M_COMMON','NEW_M',0);earn(ref,'M_NEW','NEW_M',0);
earn(other,'M_COMMON','OLD_M',0);
sql.exec('CREATE TABLE fixture_learning_history (student_id TEXT PRIMARY KEY,score INTEGER)');
sql.prepare('INSERT INTO fixture_learning_history VALUES (?,?)').run(target,91);

const view=(label,ids)=>({label,lessonCount:ids.length,lessons:ids.map(lessonId=>({lessonId}))});
await readModels.put(SCOPE_SALT_KEY,salt);
await publishScopeAtomic(readModels,{scope:'global',payload:{
  schemaVersion:1,kind:'prepared-global-read-model',navigation:[],
  catalogues:{'maths-year6':view('Lessons',['M_COMMON','M_NEW']),
    'maths-level3':view('L3',['M_COMMON','M_NEW']),'maths-sats':view('SATS',['Y6M51']),
    'english-year5-11plus':view('Year 5 11+',['E_EXTRA','E_NEW'])},
  lessonToViews:{M_COMMON:['maths-year6','maths-level3'],M_NEW:['maths-year6','maths-level3'],
    Y6M51:['maths-sats'],E_EXTRA:['english-year5-11plus'],E_NEW:['english-year5-11plus']}
}});
for(const id of [target,ref,other])await refreshStudentAccessReadModel(env,id,{asOfDate:date});
const originalProfile=await students.get('user:'+target,{type:'json'});
const referenceProfile=await students.get('user:'+ref),otherProfile=await students.get('user:'+other);
const beforeRows=plain(sql.prepare('SELECT * FROM student_batch_assignments ORDER BY assignment_id').all());
const beforeEarned=plain(sql.prepare('SELECT * FROM lesson_entitlements ORDER BY portal_user_id_norm,lesson_id').all());
const payload=Buffer.from(JSON.stringify({scope:'lesson-release-import',exp:Math.floor(Date.now()/1000)+3600})).toString('base64url');
const token=payload+'.'+createHmac('sha256',env.ADMIN_IMPORT_SESSION_SECRET).update(payload).digest('base64url');
const input={targetPortalId:target,referencePortalId:ref};
async function request(action,body={},authenticated=true,method='POST',origin='https://admin.example.test'){
  const headers={Origin:origin,'content-type':'application/json'};
  if(authenticated)headers.Authorization='Bearer '+token;
  const response=await handleAdminStudentBatchTransfer(new Request('https://worker.example.test'+TRANSFER_PATH+'/'+action,
    {method,headers,...(method==='POST'?{body:JSON.stringify(body)}:{})}),env);
  return {status:response.status,data:await response.json()};
}
assert.equal((await request('preview',input,false)).status,401);
assert.equal((await request('preview',input,true,'POST','https://evil.example.test')).status,403);
assert.equal((await request('preview',{},false,'OPTIONS')).status,200);
assert.equal((await request('preview',input,true,'GET')).status,405);
assert.equal((await request('preview',{targetPortalId:'trialx',referencePortalId:ref})).status,400);
const writes=students.writes+readModels.writes;
const preview=(await request('preview',input)).data;
assert.equal(preview.ok,true,JSON.stringify(preview));
assert.deepEqual(preview.target.batches,['OLD_E','OLD_M']);
assert.deepEqual(preview.reference.batches,['NEW_E','NEW_M']);
assert.deepEqual(preview.summary.before,{core:2,vr:1,preLessonOnly:0});
assert.deepEqual(preview.summary.after,{core:3,vr:1,preLessonOnly:0});
assert.deepEqual(preview.summary.removedCore,['E_EXTRA']);
assert.deepEqual(preview.summary.removedVr,['E_EXTRA']);
assert.equal(preview.summary.addedCore.length,2);
assert.equal(preview.summary.addedVr.length,1);
assert.equal(preview.summary.needsRemovalConsent,true);
assert.doesNotMatch(JSON.stringify(preview),/TEST-|ANSWER-|unrelatedHistory|loginPassword/);
assert.equal(students.writes+readModels.writes,writes,'Preview must not write KV');
assert.deepEqual(plain(sql.prepare('SELECT * FROM student_batch_assignments ORDER BY assignment_id').all()),beforeRows);
assert.deepEqual(plain(sql.prepare('SELECT * FROM lesson_entitlements ORDER BY portal_user_id_norm,lesson_id').all()),beforeEarned);
const confirm={...input,planToken:preview.planToken,confirm:true};
assert.equal((await request('confirm',confirm)).data.error,'EXPLICIT_REMOVAL_CONSENT_REQUIRED');
assert.equal((await request('confirm',{...confirm,confirmRemoval:true,planToken:'stale'})).data.error,'STALE_OR_UNCONFIRMED_PREVIEW');
const scope=await opaqueAccessScopeId(target,salt);
// Simulate the same delayed pointer verification that blocked the earlier transfer.
readModels.staleKey=pointerKey('access:'+scope);
const first=await request('confirm',{...confirm,confirmRemoval:true});
assert.equal(first.data.pending,true,JSON.stringify(first));
assert.equal(sql.prepare("SELECT state FROM student_batch_transfers WHERE target_id=?").get(target).state,'pending');
assert.equal(sql.prepare('SELECT COUNT(*) n FROM student_batch_assignments WHERE portal_user_id_norm=? AND effective_to IS NULL').get(target).n,2);
assert.equal((await request('confirm',{...confirm,confirmRemoval:true})).data.pending,true);
const resume=await request('resume',{targetPortalId:target,confirmResume:true});
assert.equal(resume.data.status,'VERIFIED',JSON.stringify(resume));
assert.deepEqual(resume.data.access,{core:3,vr:1,preLessonOnly:0});
assert.equal(resume.data.canonicalVerified,true);
assert.equal(resume.data.preparedVerified,true);
assert.equal(sql.prepare('SELECT state FROM student_batch_transfers WHERE target_id=?').get(target).state,'complete');
assert.equal(sql.prepare('SELECT COUNT(*) n FROM student_batch_assignments WHERE portal_user_id_norm=?').get(target).n,4);
assert.equal(sql.prepare("SELECT COUNT(*) n FROM student_batch_assignments WHERE portal_user_id_norm=? AND effective_to=?").get(target,date).n,2);
assert.deepEqual({...sql.prepare("SELECT core_access,vr_access,first_granted_at,last_confirmed_at FROM lesson_entitlements WHERE portal_user_id_norm=? AND lesson_id='E_EXTRA'").get(target)},
  {core_access:0,vr_access:0,first_granted_at:stamp,last_confirmed_at:stamp});
const updated=await students.get('user:'+target,{type:'json'});
for(const key of ['portalUserId','loginPassword','answerPassword','unrelatedHistory','firstName','status'])assert.deepEqual(updated[key],originalProfile[key]);
assert.equal(sql.prepare('SELECT score FROM fixture_learning_history WHERE student_id=?').get(target).score,91);
assert.equal(await students.get('user:'+ref),referenceProfile);
assert.equal(await students.get('user:'+other),otherProfile);
assert.deepEqual(plain(sql.prepare('SELECT * FROM student_batch_assignments WHERE portal_user_id_norm<>? ORDER BY assignment_id').all(target)),beforeRows.filter(r=>r.portal_user_id_norm!==target));
assert.deepEqual(plain(sql.prepare('SELECT * FROM lesson_entitlements WHERE portal_user_id_norm<>? ORDER BY portal_user_id_norm,lesson_id').all(target)),beforeEarned.filter(r=>r.portal_user_id_norm!==target));
const refScope=await opaqueAccessScopeId(ref,salt);
const targetPrepared=await resolveCurrentScope(readModels,'access:'+scope);
const refPrepared=await resolveCurrentScope(readModels,'access:'+refScope);
assert.deepEqual(effectiveProjection(targetPrepared.payload.snapshot),effectiveProjection(refPrepared.payload.snapshot));
assert.equal((await request('resume',{targetPortalId:target,confirmResume:true})).status,404);
assert.equal((await request('preview',input)).data.summary.noChanges,true);
console.log('SYNTHETIC_ADMIN_BATCH_TRANSFER_PASS');
