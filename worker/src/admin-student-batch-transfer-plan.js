// Pure, read-only batch-transfer planning. No credentials or production IDs.
import { stableStringify, assertCanonicalAccessProjected } from './access-read-model-sync.js';
import { compileAuthoritativeAccessScope } from './access-read-model-sync-v2.js';

const clean = value => String(value ?? '').trim();
const norm = value => clean(value).toLowerCase();
const sorted = values => [...new Set(values || [])].sort();
export const equal = (a,b) => stableStringify(a) === stableStringify(b);

export function requireCondition(ok, code) {
  if (!ok) throw Object.assign(new Error(code), { code });
}

export function activeAssignments(input, date) {
  return (input.batchAssignments || []).filter(r =>
    r.effective_from <= date && (!r.effective_to || date < r.effective_to) &&
    (!r.batch_active_from || r.batch_active_from <= date) &&
    (!r.batch_active_to || date < r.batch_active_to));
}

export const batchKeys = (input,date) => sorted(activeAssignments(input,date).map(r=>r.batch_key));
export const assignmentState = input => (input.batchAssignments || [])
  .map(r=>[r.batch_key,r.effective_from,r.effective_to ?? null])
  .sort((a,b)=>stableStringify(a).localeCompare(stableStringify(b)));
export const entitlementState = input => (input.entitlements || [])
  .map(r=>[r.lesson_id,Number(r.core_access),Number(r.vr_access)])
  .sort((a,b)=>a[0].localeCompare(b[0]));

export function profileAccess(user) {
  return {
    batches:sorted(user.batches),
    vrEligible:user.vrEligible,
    fullLibraries:sorted(user.fullLibraries),
    manualAccess:{
      coreLessons:sorted(user.manualAccess?.coreLessons),
      vrLessons:sorted(user.manualAccess?.vrLessons),
      specialBuckets:sorted(user.manualAccess?.specialBuckets)
    },
    blockedLessons:sorted(user.blockedLessons)
  };
}

export function patchAccessProfile(user, access) {
  // Do not clone reference identity, credentials, history, email or preferences.
  // The target's blocked lessons are also preserved.
  return {...user,batches:access.batches,vrEligible:access.vrEligible,
    fullLibraries:access.fullLibraries,
    manualAccess:{...(user.manualAccess||{}),...access.manualAccess}};
}

export function effectiveProjection(snapshot) {
  return {
    lessons:Object.fromEntries(Object.entries(snapshot.lessonAccess || {})
      .filter(([,a])=>!a.blocked && (a.core || a.vr || a.preLessonOnly))
      .map(([id,a])=>[id,[a.core===true,a.vr===true,a.preLessonOnly===true]])),
    fullViews:sorted(snapshot.fullViewIds),
    specialAreas:sorted(snapshot.specialAreas)
  };
}

export function compileSnapshot(input,catalogue,scope,date) {
  const compiled=compileAuthoritativeAccessScope(input,catalogue,scope,date);
  assertCanonicalAccessProjected(input,compiled);
  return compiled.snapshot;
}

export function ordinaryStudent(id,user) {
  requireCondition(/^[a-z][a-z0-9_-]{2,39}$/.test(id) &&
    !/^(admin|trial)/i.test(id) && user &&
    norm(user.portalUserId || id)===id &&
    !user.isAdmin && !user.superuser &&
    !/admin|trial/i.test(clean(user.role || user.accountType)) &&
    !['withdrawn','disabled','expired','inactive','locked'].includes(norm(user.accountStatus || user.status || 'active')),
    'ORDINARY_ACTIVE_STUDENT_REQUIRED');
}

function validateProfile(user) {
  for(const key of ['batches','fullLibraries','blockedLessons','specialAccess']) {
    requireCondition(user[key]==null || Array.isArray(user[key]) &&
      user[key].every(x=>typeof x==='string'),'UNSUPPORTED_PROFILE_FORMAT');
  }
  requireCondition(typeof user.vrEligible==='boolean','VR_ELIGIBILITY_REVIEW_REQUIRED');
  requireCondition(user.manualAccess==null || typeof user.manualAccess==='object' &&
    !Array.isArray(user.manualAccess),'UNSUPPORTED_PROFILE_FORMAT');
  const allowed=['coreLessons','vrLessons','specialBuckets'];
  requireCondition(Object.keys(user.manualAccess||{}).every(k=>allowed.includes(k)) &&
    allowed.every(k=>user.manualAccess?.[k]==null || Array.isArray(user.manualAccess[k]) &&
      user.manualAccess[k].every(x=>typeof x==='string')),'LEGACY_MANUAL_ACCESS_REVIEW_REQUIRED');
  requireCondition(!Object.keys(user.manualLessonAccess || {}).length && !user.specialAccess?.length,
    'LEGACY_ACCESS_REVIEW_REQUIRED');
}

function programmes(input,date) {
  const definitions=new Map((input.batchDefinitions || []).map(r=>[r.batch_key,r]));
  const rows=activeAssignments(input,date);
  requireCondition(rows.length>0 && rows.length<=2 &&
    new Set(rows.map(r=>r.subject)).size===rows.length &&
    rows.every(r=>['maths','english'].includes(r.subject) && definitions.has(r.batch_key)),
    'UNSUPPORTED_CURRENT_BATCH_ASSIGNMENTS');
  return rows.map(r=>{
    const d=definitions.get(r.batch_key);
    return [d.subject,Number(d.school_year),d.stream,d.maths_level==null?null:Number(d.maths_level),d.academic_year];
  }).sort((a,b)=>a[0].localeCompare(b[0]));
}

function changes(before,after) {
  const ids=sorted([...Object.keys(before.lessons),...Object.keys(after.lessons)]);
  const addedCore=[],addedVr=[],removedCore=[],removedVr=[];
  for(const id of ids) {
    const a=before.lessons[id]||[false,false,false],b=after.lessons[id]||[false,false,false];
    if(!a[0]&&b[0])addedCore.push(id);
    if(!a[1]&&b[1])addedVr.push(id);
    if(a[0]&&!b[0])removedCore.push(id);
    if(a[1]&&!b[1])removedVr.push(id);
  }
  return {addedCore,addedVr,removedCore,removedVr,
    addedLibraries:after.fullViews.filter(x=>!before.fullViews.includes(x)),
    removedLibraries:before.fullViews.filter(x=>!after.fullViews.includes(x)),
    addedSpecialAreas:after.specialAreas.filter(x=>!before.specialAreas.includes(x)),
    removedSpecialAreas:before.specialAreas.filter(x=>!after.specialAreas.includes(x))};
}
export function counts(projection) {
  const list=Object.values(projection.lessons);
  return {core:list.filter(x=>x[0]).length,vr:list.filter(x=>x[1]).length,
    preLessonOnly:list.filter(x=>x[2]).length};
}

export function planBatchTransfer({targetId,referenceId,target,reference,catalogue,targetScope,referenceScope,date}) {
  requireCondition(targetId!==referenceId,'DISTINCT_STUDENTS_REQUIRED');
  ordinaryStudent(targetId,target.user); ordinaryStudent(referenceId,reference.user);
  validateProfile(target.user); validateProfile(reference.user);
  // Initial scope: same programme/subjects and year, moving between teaching batches.
  requireCondition(equal(programmes(target,date),programmes(reference,date)),'PROGRAMME_CHANGE_REVIEW_REQUIRED');
  requireCondition(!(target.onlinePreLessonEntitlements||[]).length &&
    !(reference.onlinePreLessonEntitlements||[]).length,'PRELESSON_TRANSFER_REVIEW_REQUIRED');
  requireCondition(!(target.batchAssignments||[]).some(r=>r.effective_from>date) &&
    !(reference.batchAssignments||[]).some(r=>r.effective_from>date),'FUTURE_ASSIGNMENT_REVIEW_REQUIRED');
  const oldKeys=batchKeys(target,date),newKeys=batchKeys(reference,date);
  for(const [input,keys] of [[target,oldKeys],[reference,newKeys]]) {
    requireCondition(!input.user.batches?.length || equal(sorted(input.user.batches),keys),
      'LEGACY_BATCH_REVIEW_REQUIRED');
    requireCondition(activeAssignments(input,date).every(r=>r.effective_to==null),'DATED_BATCH_REVIEW_REQUIRED');
  }
  const before=effectiveProjection(compileSnapshot(target,catalogue,targetScope,date));
  const desired=effectiveProjection(compileSnapshot(reference,catalogue,referenceScope,date));
  requireCondition(!counts(before).preLessonOnly && !counts(desired).preLessonOnly,'PRELESSON_TRANSFER_REVIEW_REQUIRED');
  const end=activeAssignments(target,date).filter(r=>!newKeys.includes(r.batch_key))
    .map(r=>({batchKey:r.batch_key,effectiveFrom:r.effective_from}));
  requireCondition(end.every(r=>r.effectiveFrom<date),'SAME_DAY_ASSIGNMENT_REVIEW_REQUIRED');
  const add=activeAssignments(reference,date).filter(r=>!oldKeys.includes(r.batch_key))
    .map(r=>({...r,portal_user_id_norm:targetId,effective_from:date,effective_to:null}));
  const projectedAssignments=target.batchAssignments.map(r=>
    end.some(e=>e.batchKey===r.batch_key&&e.effectiveFrom===r.effective_from)?{...r,effective_to:date}:r).concat(add);
  const flagChanges=[];
  const projectedEntitlements=target.entitlements.map(r=>{
    const c=Number(r.core_access),v=Number(r.vr_access);
    requireCondition([0,1].includes(c)&&[0,1].includes(v),'ENTITLEMENT_FORMAT_REVIEW_REQUIRED');
    const wanted=desired.lessons[r.lesson_id]||[false,false,false];
    const newCore=c&&wanted[0]?1:0,newVr=v&&wanted[1]?1:0;
    if(c===newCore&&v===newVr)return r;
    flagChanges.push({lessonId:r.lesson_id,beforeCore:c,beforeVr:v,afterCore:newCore,afterVr:newVr});
    return {...r,core_access:newCore,vr_access:newVr};
  });
  requireCondition(flagChanges.length<=25,'LARGE_REMOVAL_REVIEW_REQUIRED');
  const beforeProfile=profileAccess(target.user);
  const afterProfile={
    ...beforeProfile,
    batches:beforeProfile.batches.length?newKeys:[],
    vrEligible:reference.user.vrEligible,
    fullLibraries:sorted(reference.user.fullLibraries),
    manualAccess:{
      coreLessons:beforeProfile.manualAccess.coreLessons.filter(id=>desired.lessons[id]?.[0]),
      vrLessons:beforeProfile.manualAccess.vrLessons.filter(id=>desired.lessons[id]?.[1]),
      specialBuckets:desired.specialAreas
    }
  };
  const projected={...target,user:patchAccessProfile(target.user,afterProfile),
    batchAssignments:projectedAssignments,entitlements:projectedEntitlements};
  const partial=effectiveProjection(compileSnapshot(projected,catalogue,targetScope,date));
  afterProfile.manualAccess.coreLessons=sorted([...afterProfile.manualAccess.coreLessons,
    ...Object.keys(desired.lessons).filter(id=>desired.lessons[id][0]&&!partial.lessons[id]?.[0])]);
  afterProfile.manualAccess.vrLessons=sorted([...afterProfile.manualAccess.vrLessons,
    ...Object.keys(desired.lessons).filter(id=>desired.lessons[id][1]&&!partial.lessons[id]?.[1])]);
  projected.user=patchAccessProfile(target.user,afterProfile);
  const after=effectiveProjection(compileSnapshot(projected,catalogue,targetScope,date));
  requireCondition(equal(after,desired),'EXACT_ACCESS_PARITY_REVIEW_REQUIRED');
  requireCondition(equal(batchKeys(projected,date),newKeys),'BATCH_PARITY_REVIEW_REQUIRED');
  const delta=changes(before,after);
  const needsRemovalConsent=Boolean(delta.removedCore.length||delta.removedVr.length||
    delta.removedLibraries.length||delta.removedSpecialAreas.length||flagChanges.length);
  return {
    schema:1,targetId,referenceId,date,oldKeys,newKeys,
    beforeProfile,afterProfile,
    beforeAssignments:assignmentState(target),afterAssignments:assignmentState(projected),
    beforeEntitlements:entitlementState(target),afterEntitlements:entitlementState(projected),
    referenceAssignments:assignmentState(reference),referenceEntitlements:entitlementState(reference),
    referenceProfile:profileAccess(reference.user),
    end,add:add.map(r=>r.batch_key),flagChanges,desired,
    summary:{before:counts(before),after:counts(after),...delta,
      endedAssignments:end.length,newAssignments:add.length,earnedFlagsChanged:flagChanges.length,
      needsRemovalConsent,
      noChanges:!end.length&&!add.length&&!flagChanges.length&&equal(beforeProfile,afterProfile)&&equal(before,after)}
  };
}
