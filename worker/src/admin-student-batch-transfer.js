// Signed Admin tool. Explicit preview/confirm/resume, no automatic production run.
import { adminSessionAuthorised, allowedOrigin, adminBatchJson as json } from './admin-batch-manager-v2.js';
import { SCOPE_SALT_KEY, opaqueAccessScopeId, resolveCurrentScope, globalToCatalogue,
  stableStringify, sha256Hex } from './access-read-model-sync.js';
import { loadStudentAccessInput, assertReadModelReconciliationReady,
  refreshStudentAccessReadModel } from './access-read-model-sync-v2.js';
import { planBatchTransfer, compileSnapshot, effectiveProjection, profileAccess,
  patchAccessProfile, ordinaryStudent, assignmentState, entitlementState, batchKeys,
  equal, requireCondition } from './admin-student-batch-transfer-plan.js';

export const TRANSFER_PATH='/api/v1/admin/students/transfer-batch';
const paths=new Set([TRANSFER_PATH+'/preview',TRANSFER_PATH+'/confirm',TRANSFER_PATH+'/resume']);
const clean=v=>String(v??'').trim();
const norm=v=>clean(v).toLowerCase();
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const validId=id=>/^[a-z][a-z0-9_-]{2,39}$/.test(id)&&! /^(admin|trial)/i.test(id);
const fingerprint=plan=>sha256Hex(stableStringify(plan));
const errorCode=error=>typeof error?.code==='string'&&/^[A-Z][A-Z0-9_]{2,80}$/.test(error.code)?error.code:'TRANSFER_VERIFICATION_REQUIRED';

function snapshotParity(a,b) {
  if(!a||!b)return false;
  // Prepared snapshot date can precede today's canonical computation; compare all
  // actual access and navigation/account fields, not publication date.
  const strip=s=>{const x={...s};delete x.asOfDate;return x};
  return equal(strip(a),strip(b));
}

async function pending(env,targetId) {
  return env.DB.prepare("SELECT transfer_id,target_id,reference_id,effective_date,plan_json FROM student_batch_transfers WHERE target_id=? AND state='pending'").bind(targetId).first();
}

async function context(env) {
  await assertReadModelReconciliationReady(env);
  const salt=clean(await env.READ_MODELS_KV.get(SCOPE_SALT_KEY));
  const global=await resolveCurrentScope(env.READ_MODELS_KV,'global');
  return {salt,catalogue:globalToCatalogue(global.payload),date:today()};
}

async function load(env,id,c) {
  requireCondition(validId(id),'INVALID_PORTAL_USER_ID');
  const input=await loadStudentAccessInput(env,id,c.date);
  ordinaryStudent(id,input.user);
  const expiry=clean(input.user.expiresOn||input.user.expires);
  requireCondition(!/^\d{4}-\d{2}-\d{2}$/.test(expiry)||expiry>=c.date,'ORDINARY_ACTIVE_STUDENT_REQUIRED');
  const scope=await opaqueAccessScopeId(id,c.salt);
  const snapshot=compileSnapshot(input,c.catalogue,scope,c.date);
  return {input,scope,snapshot};
}

async function checkPrepared(env,student) {
  const current=await resolveCurrentScope(env.READ_MODELS_KV,'access:'+student.scope);
  requireCondition(!current.usedFallback && snapshotParity(student.snapshot,current.payload?.snapshot),'CANONICAL_PREPARED_DRIFT');
}

async function prepare(env,targetId,referenceId) {
  requireCondition(validId(targetId)&&validId(referenceId)&&targetId!==referenceId,'DISTINCT_ORDINARY_STUDENTS_REQUIRED');
  requireCondition(!(await pending(env,targetId))&&!(await pending(env,referenceId)),'TRANSFER_ALREADY_PENDING');
  const c=await context(env);
  const [target,reference]=await Promise.all([load(env,targetId,c),load(env,referenceId,c)]);
  await Promise.all([checkPrepared(env,target),checkPrepared(env,reference)]);
  const plan=planBatchTransfer({targetId,referenceId,target:target.input,reference:reference.input,
    catalogue:c.catalogue,targetScope:target.scope,referenceScope:reference.scope,date:c.date});
  return {c,target,reference,plan,planToken:await fingerprint(plan)};
}

function previewPayload(prepared) {
  const {plan,target,reference,planToken}=prepared;
  return {ok:true,planToken,effectiveDate:plan.date,
    target:{portalUserId:plan.targetId,name:clean(target.input.user.firstName||target.input.user.name),batches:plan.oldKeys},
    reference:{portalUserId:plan.referenceId,name:clean(reference.input.user.firstName||reference.input.user.name),batches:plan.newKeys},
    summary:plan.summary};
}

// D1 batch is atomic. A CHECK failure in the journal guard aborts the whole
// batch rather than silently accepting stale preview rows.
function guardRows(env,transferId,table,id,rows,kind) {
  const expected=JSON.stringify(rows);
  const match=kind==='assignments'
    ? "a.batch_key=json_extract(j.value,'$[0]') AND a.effective_from=json_extract(j.value,'$[1]') AND a.effective_to IS json_extract(j.value,'$[2]')"
    : "a.lesson_id=json_extract(j.value,'$[0]') AND a.core_access=json_extract(j.value,'$[1]') AND a.vr_access=json_extract(j.value,'$[2]')";
  return env.DB.prepare("UPDATE student_batch_transfers SET guard_ok=CASE WHEN (SELECT COUNT(*) FROM "+table+" WHERE portal_user_id_norm=?)=json_array_length(?) AND NOT EXISTS (SELECT 1 FROM json_each(?) j WHERE NOT EXISTS (SELECT 1 FROM "+table+" a WHERE a.portal_user_id_norm=? AND "+match+")) THEN 1 ELSE 0 END WHERE transfer_id=?")
    .bind(id,expected,expected,id,transferId);
}

async function applyCanonicalD1(env,prepared) {
  const {plan}=prepared;
  const id=crypto.randomUUID(),now=new Date().toISOString(),targetId=plan.targetId;
  const db=env.DB;
  // Last fresh profile access read; do not write if the displayed preview drifted.
  for(const [userId,expected] of [[targetId,plan.beforeProfile],[plan.referenceId,plan.referenceProfile]]) {
    const user=await env.STUDENTS_KV.get('user:'+userId,{type:'json'});
    ordinaryStudent(userId,user);
    requireCondition(equal(profileAccess(user),expected),'STALE_PROFILE_PREVIEW');
  }
  const statements=[
    db.prepare("INSERT INTO student_batch_transfers (transfer_id,target_id,reference_id,effective_date,plan_json,state,created_at,updated_at) VALUES (?,?,?,?,?,'pending',?,?)")
      .bind(id,targetId,plan.referenceId,plan.date,JSON.stringify(plan),now,now),
    guardRows(env,id,'student_batch_assignments',targetId,plan.beforeAssignments,'assignments'),
    guardRows(env,id,'lesson_entitlements',targetId,plan.beforeEntitlements,'entitlements'),
    guardRows(env,id,'student_batch_assignments',plan.referenceId,plan.referenceAssignments,'assignments'),
    guardRows(env,id,'lesson_entitlements',plan.referenceId,plan.referenceEntitlements,'entitlements'),
    db.prepare("UPDATE student_batch_transfers SET guard_ok=CASE WHEN NOT EXISTS (SELECT 1 FROM online_prelesson_entitlements WHERE portal_user_id_norm IN (?,?)) THEN 1 ELSE 0 END WHERE transfer_id=?")
      .bind(targetId,plan.referenceId,id)
  ];
  for(const key of plan.newKeys)statements.push(
    db.prepare("UPDATE student_batch_transfers SET guard_ok=CASE WHEN EXISTS (SELECT 1 FROM batch_definitions WHERE batch_key=? AND (active_from IS NULL OR active_from<=?) AND (active_to IS NULL OR active_to>?)) THEN 1 ELSE 0 END WHERE transfer_id=?")
      .bind(key,plan.date,plan.date,id));
  for(const row of plan.end)statements.push(
    db.prepare("UPDATE student_batch_assignments SET effective_to=?,updated_at=? WHERE portal_user_id_norm=? AND batch_key=? AND effective_from=? AND effective_to IS NULL")
      .bind(plan.date,now,targetId,row.batchKey,row.effectiveFrom));
  for(const key of plan.add)statements.push(
    db.prepare("INSERT INTO student_batch_assignments (portal_user_id_norm,batch_key,effective_from,effective_to,created_at,updated_at) VALUES (?,?,?,NULL,?,?)")
      .bind(targetId,key,plan.date,now,now));
  for(const row of plan.flagChanges)statements.push(
    db.prepare("UPDATE lesson_entitlements SET core_access=?,vr_access=? WHERE portal_user_id_norm=? AND lesson_id=? AND core_access=? AND vr_access=?")
      .bind(row.afterCore,row.afterVr,targetId,row.lessonId,row.beforeCore,row.beforeVr));
  statements.push(
    guardRows(env,id,'student_batch_assignments',targetId,plan.afterAssignments,'assignments'),
    guardRows(env,id,'lesson_entitlements',targetId,plan.afterEntitlements,'entitlements')
  );
  const results=await db.batch(statements);
  requireCondition(results.length===statements.length&&results.every(r=>r.success===true),'D1_TRANSFER_BATCH_UNVERIFIED');
  return {transfer_id:id,target_id:targetId,reference_id:plan.referenceId,effective_date:plan.date,plan_json:JSON.stringify(plan)};
}

function assertReference(plan,student,date) {
  requireCondition(equal(batchKeys(student.input,date),plan.newKeys)&&
    equal(effectiveProjection(student.snapshot),plan.desired)&&
    equal(assignmentState(student.input),plan.referenceAssignments)&&
    equal(entitlementState(student.input),plan.referenceEntitlements)&&
    equal(profileAccess(student.input.user),plan.referenceProfile),
    'REFERENCE_CHANGED_REVIEW_REQUIRED');
}

function assertTargetD1(plan,student,date) {
  requireCondition(equal(batchKeys(student.input,date),plan.newKeys)&&
    equal(assignmentState(student.input),plan.afterAssignments)&&
    equal(entitlementState(student.input),plan.afterEntitlements)&&
    !student.input.onlinePreLessonEntitlements.length,'TARGET_D1_CHANGED_REVIEW_REQUIRED');
}

async function finishPending(env,row) {
  const plan=JSON.parse(row.plan_json);
  requireCondition(plan.schema===1&&row.target_id===plan.targetId&&row.reference_id===plan.referenceId,
    'TRANSFER_JOURNAL_REVIEW_REQUIRED');
  const c=await context(env);
  const reference=await load(env,plan.referenceId,c);
  assertReference(plan,reference,c.date);
  await checkPrepared(env,reference);
  // D1 may have committed while the KV/prepared stage is incomplete. Never
  // repeat the D1 transfer, restore old state, or claim success prematurely.
  let target=await load(env,plan.targetId,c);
  assertTargetD1(plan,target,c.date);
  const currentAccess=profileAccess(target.input.user);
  requireCondition(equal(currentAccess,plan.beforeProfile)||equal(currentAccess,plan.afterProfile),
    'TARGET_PROFILE_CHANGED_REVIEW_REQUIRED');
  if(!equal(currentAccess,plan.afterProfile)) {
    const key='user:'+plan.targetId;
    const latest=await env.STUDENTS_KV.get(key,{type:'json'});
    ordinaryStudent(plan.targetId,latest);
    requireCondition(equal(profileAccess(latest),plan.beforeProfile),'TARGET_PROFILE_CHANGED_REVIEW_REQUIRED');
    const updated=patchAccessProfile(latest,plan.afterProfile);
    await env.STUDENTS_KV.put(key,JSON.stringify(updated));
    const readback=await env.STUDENTS_KV.get(key,{type:'json'});
    requireCondition(equal(readback,updated),'PROFILE_READBACK_PENDING');
  }
  target=await load(env,plan.targetId,c);
  assertTargetD1(plan,target,c.date);
  requireCondition(equal(profileAccess(target.input.user),plan.afterProfile)&&
    equal(effectiveProjection(target.snapshot),plan.desired),'CANONICAL_ACCESS_PARITY_PENDING');
  // Use the established publisher. Its propagation/verification errors remain
  // pending and resumable; no automatic second canonical mutation.
  let prepared=await resolveCurrentScope(env.READ_MODELS_KV,'access:'+target.scope).catch(()=>null);
  if(!prepared||prepared.usedFallback||!snapshotParity(target.snapshot,prepared.payload?.snapshot)) {
    await refreshStudentAccessReadModel(env,plan.targetId,{asOfDate:c.date});
    prepared=await resolveCurrentScope(env.READ_MODELS_KV,'access:'+target.scope);
  }
  requireCondition(!prepared.usedFallback&&snapshotParity(target.snapshot,prepared.payload?.snapshot)&&
    equal(effectiveProjection(prepared.payload.snapshot),plan.desired),'PREPARED_ACCESS_PARITY_PENDING');
  const freshReference=await load(env,plan.referenceId,c);
  assertReference(plan,freshReference,c.date);
  const freshTarget=await load(env,plan.targetId,c);
  assertTargetD1(plan,freshTarget,c.date);
  requireCondition(equal(profileAccess(freshTarget.input.user),plan.afterProfile)&&
    snapshotParity(freshTarget.snapshot,prepared.payload.snapshot),'FINAL_CANONICAL_PARITY_PENDING');
  const completed=await env.DB.prepare("UPDATE student_batch_transfers SET state='complete',updated_at=? WHERE transfer_id=? AND target_id=? AND state='pending'")
    .bind(new Date().toISOString(),row.transfer_id,plan.targetId).run();
  requireCondition(completed.success===true,'TRANSFER_JOURNAL_COMPLETION_PENDING');
  const record=await env.DB.prepare("SELECT state FROM student_batch_transfers WHERE transfer_id=? AND target_id=?").bind(row.transfer_id,plan.targetId).first();
  requireCondition(record?.state==='complete','TRANSFER_JOURNAL_COMPLETION_PENDING');
  return {ok:true,status:'VERIFIED',transferId:row.transfer_id,batches:plan.newKeys,
    access:plan.summary.after,canonicalVerified:true,preparedVerified:true,
    browserVerificationRequired:true,sourceRosterUpdateRequired:true};
}

function pendingPayload(row,code='TRANSFER_VERIFICATION_PENDING') {
  return {ok:false,pending:true,error:code,transferId:row.transfer_id,
    message:'Transfer has a durable pending record. Resume verification; do not start another transfer.'};
}

async function finishResponse(request,env,row) {
  try {return json(await finishPending(env,row),200,request,env)}
  catch(error){return json(pendingPayload(row,errorCode(error)),409,request,env)}
}

export async function handleAdminStudentBatchTransfer(request,env) {
  const path=new URL(request.url).pathname;
  if(!paths.has(path))return null;
  const origin=request.headers.get('Origin')||'';
  if(origin&&!allowedOrigin(origin,env))return json({ok:false,error:'ORIGIN_NOT_ALLOWED'},403,request,env);
  if(request.method==='OPTIONS')return json({ok:true},200,request,env);
  if(request.method!=='POST')return json({ok:false,error:'METHOD_NOT_ALLOWED'},405,request,env);
  if(!env?.ADMIN_IMPORT_SESSION_SECRET||!env?.DB||!env?.STUDENTS_KV||!env?.READ_MODELS_KV)
    return json({ok:false,error:'TRANSFER_NOT_CONFIGURED'},503,request,env);
  if(!(await adminSessionAuthorised(request,env)))return json({ok:false,error:'UNAUTHORISED'},401,request,env);
  const body=await request.json().catch(()=>null);
  const targetId=norm(body?.targetPortalId),referenceId=norm(body?.referencePortalId);
  if(!validId(targetId))return json({ok:false,error:'INVALID_PORTAL_USER_ID'},400,request,env);
  try {
    const existing=await pending(env,targetId);
    if(path.endsWith('/resume')) {
      requireCondition(body?.confirmResume===true,'CONFIRM_RESUME_REQUIRED');
      if(!existing)return json({ok:false,error:'NO_PENDING_TRANSFER'},404,request,env);
      return finishResponse(request,env,existing);
    }
    if(existing)return json(pendingPayload(existing),409,request,env);
    const prepared=await prepare(env,targetId,referenceId);
    if(path.endsWith('/preview'))return json(previewPayload(prepared),200,request,env);
    requireCondition(body?.confirm===true&&clean(body.planToken)===prepared.planToken,'STALE_OR_UNCONFIRMED_PREVIEW');
    requireCondition(!prepared.plan.summary.needsRemovalConsent||body.confirmRemoval===true,'EXPLICIT_REMOVAL_CONSENT_REQUIRED');
    if(prepared.plan.summary.noChanges)return json({ok:true,status:'ALREADY_MATCHES',batches:prepared.plan.newKeys,access:prepared.plan.summary.after},200,request,env);
    let row;
    try {row=await applyCanonicalD1(env,prepared)}
    catch(error) {
      const persisted=await pending(env,targetId).catch(()=>null);
      if(persisted)return json(pendingPayload(persisted,errorCode(error)),409,request,env);
      return json({ok:false,error:'TRANSFER_NOT_APPLIED_REPREVIEW_REQUIRED'},409,request,env);
    }
    return finishResponse(request,env,row);
  }catch(error){return json({ok:false,error:errorCode(error)},409,request,env)}
}
