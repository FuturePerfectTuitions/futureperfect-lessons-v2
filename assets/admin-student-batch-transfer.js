// Transfer preview/confirm is available only through the existing signed Admin session.
(() => {
  const $=id=>document.getElementById(id);
  const meta=document.querySelector('meta[name="fpt-worker-base"]');
  if(!$('studentTransferSection')||!meta)return;
  const base=meta.content.replace(/\/$/,'')+'/api/v1/admin/students/transfer-batch';
  let preview=null,pendingId='',busy=false;
  const fields=()=>({targetPortalId:$('transferTargetId').value.trim(),referencePortalId:$('transferReferenceId').value.trim()});
  const status=(message,kind='')=>{const n=$('transferStatus');n.textContent=message;n.className=('status '+kind).trim()};
  const show=(id,yes)=>$(id).classList.toggle('hidden',!yes);
  function setBusy(value){
    busy=value;
    for(const id of ['transferTargetId','transferReferenceId','transferPreviewBtn','transferResumeBtn','transferRemovalConsent'])$(id).disabled=value;
    $('transferConfirmBtn').disabled=value||!preview||preview.summary.noChanges||
      (preview.summary.needsRemovalConsent&&!$('transferRemovalConsent').checked);
  }
  function clear(){
    preview=null;pendingId='';show('transferPreviewBox',false);show('transferPendingBox',false);
    $('transferRemovalConsent').checked=false;setBusy(false);
  }
  const errors={
    UNAUTHORISED:'Sign in to Admin again.',
    DISTINCT_ORDINARY_STUDENTS_REQUIRED:'Enter two different ordinary student Portal IDs.',
    ORDINARY_ACTIVE_STUDENT_REQUIRED:'Only active normal student accounts can be transferred.',
    PROGRAMME_CHANGE_REVIEW_REQUIRED:'This version supports transfers between batches in the same teaching programme.',
    PRELESSON_TRANSFER_REVIEW_REQUIRED:'PreLesson-only grants need a separate reviewed transfer.',
    CANONICAL_PREPARED_DRIFT:'Current access needs reconciliation before transferring.',
    STALE_OR_UNCONFIRMED_PREVIEW:'Preview again before confirming.',
    TRANSFER_NOT_APPLIED_REPREVIEW_REQUIRED:'The transfer was not applied. Preview again to inspect current state.',
    EXACT_ACCESS_PARITY_REVIEW_REQUIRED:'Exact access cannot be safely matched under the supported transfer rules.',
    NO_PENDING_TRANSFER:'No pending transfer was found. Preview the current state.',
    REFERENCE_CHANGED_REVIEW_REQUIRED:'The reference account changed; the pending transfer requires review.',
    TARGET_D1_CHANGED_REVIEW_REQUIRED:'Target records changed; the pending transfer requires review.',
    TARGET_PROFILE_CHANGED_REVIEW_REQUIRED:'Target access changed; the pending transfer requires review.'
  };
  async function api(action,body){
    const token=localStorage.getItem('fptAdminImportToken')||'';
    if(!token)throw Object.assign(Error('UNAUTHORISED'),{code:'UNAUTHORISED'});
    const response=await fetch(base+'/'+action,{method:'POST',headers:{
      'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body)});
    const data=await response.json().catch(()=>({ok:false,error:'INVALID_RESPONSE'}));
    if(!response.ok||!data.ok)throw Object.assign(Error(data.error||'TRANSFER_VERIFICATION_REQUIRED'),{code:data.error,data});
    return data;
  }
  function row(label,before,after){
    const tr=document.createElement('tr');
    for(const v of [label,before,after]){
      const td=document.createElement('td');td.textContent=String(v);tr.append(td);
    }
    $('transferAccessRows').append(tr);
  }
  function render(data){
    preview=data;
    const s=data.summary;
    $('transferStudentSummary').textContent=data.target.name+' ('+data.target.portalUserId+') — '+data.target.batches.join(', ')+' → '+data.reference.batches.join(', ')+'; matching '+data.reference.name+' ('+data.reference.portalUserId+'), effective '+data.effectiveDate+'.';
    $('transferAccessRows').replaceChildren();
    row('Core lessons',s.before.core,s.after.core);
    row('VR lessons',s.before.vr,s.after.vr);
    row('PreLesson-only',s.before.preLessonOnly,s.after.preLessonOnly);
    row('Batch assignments ended / added',s.endedAssignments,s.newAssignments);
    $('transferGrantSummary').textContent='Add '+s.addedCore.length+' core and '+s.addedVr.length+' VR grants. New Full Libraries: '+(s.addedLibraries.join(', ')||'None')+'. New special areas: '+(s.addedSpecialAreas.join(', ')||'None')+'.';
    $('transferRemovalList').replaceChildren();
    for(const [label,items] of [['Core lesson',s.removedCore],['VR lesson',s.removedVr],['Full Library',s.removedLibraries],['Special area',s.removedSpecialAreas]]){
      for(const item of items){const li=document.createElement('li');li.textContent=label+': '+item;$('transferRemovalList').append(li)}
    }
    if(s.earnedFlagsChanged){const li=document.createElement('li');li.textContent='Existing earned records retained with access flags changed: '+s.earnedFlagsChanged;$('transferRemovalList').append(li)}
    show('transferRemovalBox',s.needsRemovalConsent);
    $('transferRemovalConsent').checked=false;
    show('transferPreviewBox',true);show('transferPendingBox',false);
    status(s.noChanges?'Already matches. No transfer needed.':'Preview only. No changes made.',s.noChanges?'good':'warn');
  }
  function handleError(error,targetId){
    preview=null;show('transferPreviewBox',false);
    if(error.data?.pending){pendingId=targetId;show('transferPendingBox',true)}
    status((errors[error.code]||'Operation needs verification. Error: '+(error.code||'UNKNOWN'))+
      (error.data?.pending?' A durable transfer record is pending. Resume verification.':''),'bad');
  }
  async function loadPreview(){
    if(busy)return;
    clear();setBusy(true);const body=fields();
    status('Checking current batches and access…','warn');
    try{render(await api('preview',body))}catch(e){handleError(e,body.targetPortalId)}finally{setBusy(false)}
  }
  function result(data){
    clear();
    status(data.status==='ALREADY_MATCHES'?'Already matches. No records changed.':
      'Canonical and prepared access verified. Batches: '+data.batches.join(', ')+'. Core: '+data.access.core+'; VR: '+data.access.vr+'. Update FuturePerfectLive roster and check the student browser.','good');
  }
  async function confirm(){
    if(busy||!preview||$('transferConfirmBtn').disabled)return;
    const data=preview,body=fields(),confirmRemoval=$('transferRemovalConsent').checked;
    if(!window.confirm('Confirm transfer of '+data.target.name+' to '+data.reference.batches.join(', ')+' with matching access?'))return;
    setBusy(true);status('Applying and verifying transfer…','warn');
    try{result(await api('confirm',{...body,planToken:data.planToken,confirm:true,confirmRemoval}))}
    catch(e){handleError(e,body.targetPortalId)}finally{setBusy(false)}
  }
  async function resume(){
    if(busy||!pendingId)return;
    const id=pendingId;
    if(!window.confirm('Resume verification for the pending transfer?'))return;
    setBusy(true);status('Verifying the existing transfer…','warn');
    try{result(await api('resume',{targetPortalId:id,confirmResume:true}))}catch(e){handleError(e,id)}finally{setBusy(false)}
  }
  for(const id of ['transferTargetId','transferReferenceId'])$(id).addEventListener('input',()=>{if(!busy){clear();status('Enter both Portal IDs and preview the transfer.')}});
  $('transferPreviewBtn').addEventListener('click',loadPreview);
  $('transferConfirmBtn').addEventListener('click',confirm);
  $('transferResumeBtn').addEventListener('click',resume);
  $('transferRemovalConsent').addEventListener('change',()=>setBusy(false));
})();
