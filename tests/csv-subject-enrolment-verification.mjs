import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHmac} from 'node:crypto';
import {handleAdminLessonReleaseImport as handle} from '../worker/src/admin-lesson-release-import-manual-email-reconciled.js';
import {publishScopeAtomic,resolveCurrentScope,opaqueAccessScopeId} from '../worker/src/access-read-model-sync.js';
import {subjectEnrolmentStatements} from '../worker/src/admin-csv-subject-enrolment.js';
const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const start=`${Number(date.slice(0,4))-(Number(date.slice(5,7))<9?1:0)}-09-01`;
const academic=start.slice(0,4)+'-'+String(Number(start.slice(0,4))+1).slice(2);
function database(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(readFileSync('worker/migrations/0008_phase12_batch_configuration.sql','utf8'));
 sql.exec(`CREATE TABLE lesson_entitlements(portal_user_id_norm TEXT,lesson_id TEXT,core_access INTEGER,vr_access INTEGER,source TEXT,first_granted_at TEXT,last_confirmed_at TEXT,source_batch_code TEXT,source_lesson_date TEXT,PRIMARY KEY(portal_user_id_norm,lesson_id));
 CREATE TABLE online_prelesson_entitlements(portal_user_id_norm TEXT,lesson_id TEXT,batch_key TEXT,lesson_date TEXT,vr_access INTEGER,source_row_id TEXT,first_granted_at TEXT,last_confirmed_at TEXT);
 CREATE TABLE student_batch_transfers(transfer_id TEXT,target_id TEXT,state TEXT);`);
 const db={sql,fail:false,prepare(text){const stmt=sql.prepare(text);let args=[];return {bind(...a){args=a;return this;},first:async()=>stmt.get(...args)||null,all:async()=>({results:stmt.all(...args)}),run:async()=>({meta:stmt.run(...args)})};},async batch(statements){sql.exec('BEGIN');try{const out=[];for(const stmt of statements){out.push(await stmt.run());if(db.fail)throw Error('synthetic SQL failure');}sql.exec('COMMIT');return out;}catch(e){sql.exec('ROLLBACK');throw e;}}};return db;
}
class KV{values=new Map();fail=false;async get(key,opt){const v=this.values.get(key);return v==null?null:opt?.type==='json'?JSON.parse(v):v;}async put(key,v){if(this.fail&&key.includes(':current'))throw Error('synthetic publication failure');this.values.set(key,v);}}
async function fixture(year=4,first='english',stream='11plus'){
 const DB=database(),kv=new KV(),students=new KV(),lessons=new KV();
 const prefix=`Y${year}${stream==='11plus'?'11':''}`;
 const batches={maths:prefix+'FM',english:prefix+'FE',online:prefix+'OE',alternate:prefix+'FM_ALT'};
 for(const [subject,key] of [['maths',batches.maths],['english',batches.english],['english',batches.online],['maths',batches.alternate]])DB.sql.prepare('INSERT INTO batch_definitions VALUES (?,?,?,?,?,?,?,?,?,?)').run(key,academic,subject,year,stream,subject==='maths'&&stream==='11plus'?year-3:null,start,null,date,date);
 for(const id of ['example0101','sibling0202']){await students.put('user:'+id,JSON.stringify({portalUserId:id,firstName:'Synthetic',schoolYear:year,status:'active',vrEligible:false,batches:[batches[first]],p:'synthetic-password',parentEmail:'shared@example.test'}));DB.sql.prepare('INSERT INTO student_batch_assignments(portal_user_id_norm,batch_key,effective_from,created_at,updated_at) VALUES (?,?,?,?,?)').run(id,batches[first],start,date,date);}
 const catalogues={'maths-year6':{label:'Lessons',lessons:[],lessonCount:0},'maths-sats':{lessons:[{lessonId:'Y6M51'}],lessonCount:1}},lessonToViews={};
 for(const subject of ['maths','english']){const lessonId=`Y${year}${subject==='maths'?'M':'E'}1`;await lessons.put('lesson:'+lessonId,JSON.stringify({lessonId,subject,active:true}));const view=subject==='maths'?(stream==='11plus'?`maths-level${year-3}`:`maths-year${year}`):`english-year${year}${stream==='11plus'?'-11plus':''}`;catalogues[view]={viewId:view,lessonCount:1,lessons:[{lessonId}]};lessonToViews[lessonId]=[view];}
 await kv.put('meta:scope-salt','a'.repeat(64));await publishScopeAtomic(kv,{scope:'global',payload:{kind:'prepared-global-read-model',catalogues,lessonToViews,navigation:[]}});
 const env={DB,STUDENTS_KV:students,LESSONS_KV:lessons,READ_MODELS_KV:kv,CSV_SUBJECT_ENROLMENT_ENABLE:'true',ADMIN_IMPORT_PASSWORD:'synthetic',ADMIN_IMPORT_SESSION_SECRET:'synthetic-session',ALLOWED_ORIGINS:'https://futureperfecttuitions.github.io'};
 const payload=Buffer.from(JSON.stringify({scope:'lesson-release-import',exp:Math.floor(Date.now()/1000)+3600})).toString('base64url');const token=payload+'.'+createHmac('sha256',env.ADMIN_IMPORT_SESSION_SECRET).update(payload).digest('base64url');
 const row=(subject=first==='maths'?'english':'maths',overrides={})=>({Student:'Example0101',Mode:batches[subject],Subject:subject,Lesson:`Y${year}${subject==='maths'?'M':'E'}1`,LessonDated:date,LessonStatus:'Completed',...overrides});
 const call=async(action,rows,auth=true)=>{const r=await handle(new Request('https://worker.test/api/v1/admin/lesson-releases/'+action,{method:'POST',headers:{Origin:env.ALLOWED_ORIGINS,'content-type':'application/json',...(auth?{authorization:'Bearer '+token}:{})},body:JSON.stringify({rows})}),env);return {status:r.status,...await r.json()};};
 const assignments=id=>DB.sql.prepare('SELECT batch_key FROM student_batch_assignments WHERE portal_user_id_norm=? ORDER BY batch_key').all(id).map(r=>r.batch_key);
 return {env,DB,kv,students,batches,row,call,assignments};
}
// Exercise the signed route, real SQLite transaction and actual prepared publisher.
for(const year of [4,5])for(const first of ['maths','english']){
 const f=await fixture(year,first);const rows=[f.row(),f.row()];const before=f.students.values.get('user:example0101');
 assert.equal((await f.call('confirm',rows,false)).status,401);
 const preview=await f.call('preview',rows);assert.equal(preview.results[0].enrolment.action,'ADD_SUBJECT');assert.equal(f.assignments('example0101').length,1);
 let result=await f.call('confirm',rows);assert.equal(result.summary.failed,0);assert.equal(result.emailSendDeferred,true);assert.deepEqual(result.emailResults,[]);assert.equal(result.results.length,1);assert.equal(result.results[0].enrolmentStatus,'SUBJECT_ADDED');assert.equal(result.results[0].readModelSynced,true);
 assert.equal(f.assignments('example0101').length,2);assert.equal(f.assignments('sibling0202').length,1);assert.equal(f.students.values.get('user:example0101'),before);
 const scope=await opaqueAccessScopeId('example0101','a'.repeat(64));const snapshot=(await resolveCurrentScope(f.kv,'access:'+scope)).payload.snapshot;
 assert.equal(snapshot.views.filter(v=>v.current&&!v.lockedPreview).length,2);
 if(first==='maths')assert.equal(snapshot.lessonAccess[f.row().Lesson].vr,true);
 // SPARK's canonical roster source now has both subject assignments for this ID.
 const subjects=f.DB.sql.prepare(`SELECT DISTINCT b.subject FROM student_batch_assignments a JOIN batch_definitions b ON b.batch_key=a.batch_key WHERE a.portal_user_id_norm=? AND b.stream='11plus' AND b.school_year IN(4,5) AND a.effective_from<=? AND (a.effective_to IS NULL OR ?<a.effective_to)`).all('example0101',date,date).map(r=>r.subject).sort();assert.deepEqual(subjects,['english','maths']);
 result=await f.call('confirm',rows);assert.equal(result.summary.failed,0);assert.equal(result.results[0].enrolmentStatus,'UNCHANGED');assert.equal(f.assignments('example0101').length,2);
}
// PreLesson preserves restricted access while establishing English membership.
{const f=await fixture(4,'maths');const r=await f.call('confirm',[f.row('english',{Mode:f.batches.online,LessonStatus:'Scheduled'})]);assert.equal(r.summary.failed,0);assert.equal(r.results[0].accessMode,'prelesson');assert.equal(f.DB.sql.prepare('SELECT COUNT(*) n FROM lesson_entitlements').get().n,0);assert.equal(f.assignments('example0101').length,2);}
// Unscheduled face-to-face SKIP does not enrol.
{const f=await fixture();const r=await f.call('confirm',[f.row('maths',{LessonStatus:'Scheduled'})]);assert.equal(r.results.length,0);assert.equal(f.assignments('example0101').length,1);}
for(const [override,expected] of [[{Mode:'UNKNOWN'},'CSV_BATCH_NOT_FOUND'],[{Subject:'English'},'CSV_SUBJECT_MISMATCH'],[{Student:'unknown0101'},'STUDENT_NOT_FOUND'],[{LessonDated:'2020-01-01'},'CSV_ENROLMENT_DATE_MISMATCH']]){const f=await fixture();const r=await f.call('confirm',[f.row('maths',override)]);assert.equal(r.status,409);assert.equal(r.results[0].action,expected);assert.equal(f.assignments('example0101').length,1);}
{const f=await fixture();const r=await f.call('confirm',[f.row(),f.row('maths',{Mode:f.batches.alternate,Lesson:'Y4M1 another'})]);assert.equal(r.status,409);assert.equal(r.results[1].action,'CSV_DUPLICATE_BATCH_CONFLICT');assert.equal(f.assignments('example0101').length,1);}
{const f=await fixture();await f.env.LESSONS_KV.put('lesson:Y4M2',JSON.stringify({lessonId:'Y4M2',subject:'maths',active:true}));const r=await f.call('confirm',[f.row(),f.row('maths',{Mode:f.batches.alternate,Lesson:'Y4M2'})]);assert.equal(r.status,409);assert.equal(f.assignments('example0101').length,1);}
{const f=await fixture();f.DB.sql.prepare("INSERT INTO student_batch_transfers VALUES ('synthetic','example0101','pending')").run();const r=await f.call('confirm',[f.row()]);assert.equal(r.results[0].action,'CSV_TRANSFER_PENDING');}
{const f=await fixture();f.DB.sql.prepare('INSERT INTO student_batch_assignments(portal_user_id_norm,batch_key,effective_from,effective_to,created_at,updated_at) VALUES (?,?,?,?,?,?)').run('example0101',f.batches.maths,'2020-01-01','2020-02-01',date,date);const r=await f.call('confirm',[f.row()]);assert.equal(r.results[0].action,'CSV_ENROLMENT_REVIEW_REQUIRED');}
// A database failure cannot leave enrolment without its lesson grant.
{const f=await fixture();f.DB.fail=true;const r=await f.call('confirm',[f.row()]);assert.equal(r.summary.failed,1);assert.equal(f.assignments('example0101').length,1);assert.equal(f.DB.sql.prepare('SELECT COUNT(*) n FROM lesson_entitlements').get().n,0);}
// A failed prepared publication is reported and retry repairs it without duplicates.
{const f=await fixture();f.kv.fail=true;const r=await f.call('confirm',[f.row()]);assert.equal(r.summary.failed,1);assert.equal(r.results[0].status,'READ_MODEL_SYNC_FAILED');assert.equal(f.assignments('example0101').length,2);f.kv.fail=false;assert.equal((await f.call('confirm',[f.row()])).summary.failed,0);assert.equal(f.assignments('example0101').length,2);}
// Concurrent stale plans cannot create two new memberships for one subject.
{const f=await fixture();const plan={action:'ADD_SUBJECT',subject:'maths',batchKey:f.batches.maths,effectiveFrom:date};const item={portalUserIdNorm:'example0101'};await f.DB.batch(subjectEnrolmentStatements(f.env,item,plan));await f.DB.batch(subjectEnrolmentStatements(f.env,item,{...plan,batchKey:f.batches.alternate}));assert.equal(f.assignments('example0101').length,2);}
// Ordinary-year enrolment works but does not qualify the student for 11+ SPARK.
{const f=await fixture(3,'english','normal');assert.equal((await f.call('confirm',[f.row()])).summary.failed,0);assert.equal(f.DB.sql.prepare("SELECT COUNT(*) n FROM student_batch_assignments a JOIN batch_definitions b ON a.batch_key=b.batch_key WHERE b.stream='11plus'").get().n,0);}
// Existing subject lessons do not transfer a student between teaching batches.
{const f=await fixture(4,'maths');const before=f.assignments('example0101');assert.equal((await f.call('confirm',[f.row('maths',{Mode:f.batches.alternate})])).summary.failed,0);assert.deepEqual(f.assignments('example0101'),before);}
for(const change of [{status:'disabled'},{accountStatus:'withdrawn'},{expiresOn:'2020-01-01'},{role:'admin'}]){const f=await fixture();const old=await f.students.get('user:example0101',{type:'json'});await f.students.put('user:example0101',JSON.stringify({...old,...change}));const r=await f.call('confirm',[f.row()]);assert.equal(r.results[0].action,'CSV_ACTIVE_STUDENT_REQUIRED');assert.equal(f.assignments('example0101').length,1);}
{const f=await fixture();f.DB.sql.prepare('UPDATE batch_definitions SET school_year=5 WHERE batch_key=?').run(f.batches.maths);const r=await f.call('confirm',[f.row()]);assert.equal(r.results[0].action,'CSV_ENROLMENT_YEAR_MISMATCH');}
{const f=await fixture();const old=await f.students.get('user:example0101',{type:'json'});await f.students.put('user:example0101',JSON.stringify({...old,blockedLessons:['Y4M1']}));const r=await f.call('confirm',[f.row()]);assert.equal(r.results[0].action,'BLOCKED');assert.equal(f.assignments('example0101').length,1);}
console.log('CSV_SUBJECT_ENROLMENT_SIGNED_SQL_ATOMIC_PREPARED_RETRY_SIBLINGS_Y4_Y5_PASS');
