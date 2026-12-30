import {api,auth,guard,sha,stable,read,glob,plans,assets,lessons,models,specs,views,input,nextGlobal,resolve,encode,kv,download,objectUrl,snapshot} from './prepare.mjs';
// Build and verify new immutable envelopes first. No changes to access or student data.
const pointerKey=scope=>'rm:v1:scope:'+encode(scope)+':current';
const versionKey=(scope,version)=>'rm:v1:scope:'+encode(scope)+':version:'+encode(version);
const checkRoute=async()=>{
 const results=[];
 for(const [id]of specs)for(const view of views){
  const response=await fetch('https://lessons.futureperfect.education/api/v2/student/lessons/'+id+'?viewId='+view,{redirect:'manual'});
  results.push(response.status);
  await response.body?.cancel();
 }
 console.log('ROUTES '+JSON.stringify(results));
 guard(results.every(s=>s===401||s===403),'LESSON_ACCESS');
};
async function write(ns,key,value){
 const url=api+'/storage/kv/namespaces/'+ns+'/values/'+encodeURIComponent(key);
 const r=await fetch(url,{method:'PUT',headers:{...auth,'Content-Type':'text/plain;charset=UTF-8'},body:value});
 guard(r.ok&&(await r.json()).success,'PUT_'+r.status);
}
async function retry(check,label){
 for(let i=0;i<45;i++){
  try{if(await check())return;}catch{}
  if(i!==44)await new Promise(r=>setTimeout(r,2000));
 }
 throw Error(label);
}
async function candidate(scope,prior,payload){
 const hash=sha(stable(payload));
 const version='english-y5-01-02-'+process.env.GITHUB_RUN_ID+'-'+process.env.GITHUB_RUN_ATTEMPT+'-'+hash.slice(0,18);
 const raw=stable({schemaVersion:1,kind:'prepared-read-model-envelope',scope,version,sha256:hash,payload});
 const current={version,sha256:hash,envelopeSha256:sha(raw)};
 const pointer={schemaVersion:1,kind:'prepared-read-model-pointer',scope,current,previous:prior.pointer.current,updatedAt:new Date().toISOString()};
 return {scope,versionKey:versionKey(scope,version),raw,pointer,pointerKey:pointerKey(scope),payload,prior};
}
const changes=await Promise.all([...plans.map(plan=>candidate(plan.key,plan.projection,plan.preparedNext)),candidate('global',glob,nextGlobal)]);
for(const plan of plans){
 const before=plan.canonical.core.video.screenpal;
 guard(before&&before!==plan.canonicalNext.core.video.screenpal,'ORIGINAL_ID');
 guard(!stable(plan.canonicalNext.core.video).includes(before)&&!stable(plan.preparedNext.videoVariants).includes(before),'OLD_VIDEO');
 guard(plan.p.description===plan.canonical.description,'PRIOR_DESCRIPTION');
 guard(plan.preparedNext.videoVariants.normal.targetUrl===plan.canonicalNext.core.video.embedUrl&&plan.preparedNext.videoVariants.elevenPlus.targetUrl===plan.canonicalNext.core.video.embedUrl,'EMBED');
 for(const x of assets.filter(x=>x.id===plan.id)){
  guard(!stable(plan.preparedNext.resources).includes(x.prior)&&!stable(plan.canonicalNext.core.homeworks).includes(x.prior),'PRIOR_RESOURCE');
 }
}
await checkRoute();
guard(process.env.GITHUB_REF==='refs/heads/ops/y5-english-01-02-20261230'&&process.env.GITHUB_REPOSITORY==='FuturePerfectTuitions/futureperfect-lessons-v2','REPOSITORY');
guard(process.env.GITHUB_RUN_ID&&process.env.GITHUB_RUN_ATTEMPT,'RUN');
const active=[];
for(const plan of plans){
 active.push({ns:lessons,key:plan.key,before:plan.raw,after:JSON.stringify(plan.canonicalNext)});
}
for(const c of changes){
 const old=await kv(models,c.pointerKey);
 guard(stable(JSON.parse(old))===stable(c.prior.pointer),'POINTER_DRIFT');
 active.push({ns:models,key:c.pointerKey,before:old,after:stable(c.pointer)});
}
async function compareLive(){
 const curr=await Promise.all(active.map(row=>kv(row.ns,row.key)));
 guard(active.every((row,i)=>row.before===curr[i]),'LIVE_CHANGED');
}
await compareLive();
console.log('PHASE All source records and targets passed. '+JSON.stringify({canonical:plans.length,projections:changes.length,protectedPDFs:assets.filter(x=>x.slot==='answerPack').length}));
if(!process.argv.includes('--publish')){
 console.log('PHASE Dry run only. No production writes.');
 process.exit(0);
}
// Save new content under new paths. Never overwrite an existing differing PDF.
for(const a of assets){
 if(!a.exists){
  const r=await fetch(objectUrl(a.replacement),{method:'PUT',headers:{...auth,'Content-Type':'application/pdf'},body:a.bytes});
  guard(r.ok,'OBJECT_PUT_'+r.status);
  await r.arrayBuffer();
 }
 await download(a.replacement,a.hash);
}
console.log('PHASE All eight replacement PDFs match their supplied hashes.');
for(const c of changes)await write(models,c.versionKey,c.raw);
await Promise.all(changes.map(c=>retry(async()=>await kv(models,c.versionKey)===c.raw,'VERSION_VERIFY')));
console.log('PHASE Three candidate envelopes read back exactly.');
await compareLive();
const sent=[];
async function commitRows(rows){
 const updates=await Promise.allSettled(rows.map(async r=>{
  guard(await kv(r.ns,r.key)===r.before,'RECORD_DRIFT');
  sent.push(r);
  await write(r.ns,r.key,r.after);
 }));
 for(const result of updates)if(result.status==='rejected')throw result.reason;
 await Promise.all(rows.map(r=>retry(async()=>await kv(r.ns,r.key)===r.after,'READBACK_FAILED')));
}
async function verifyLive(){
 const g=await resolve('global');
 guard(stable(g.payload)===stable(nextGlobal),'CATALOGUE');
 for(const spec of specs){
  const snapshotNow=await snapshot(spec);
  const plan=plans.find(o=>o.id===snapshotNow.id);
  const {canonical:c,p,id}=snapshotNow;
  guard(stable(c)===stable(plan.canonicalNext)&&stable(p)===stable(plan.preparedNext),'STATE');
  for(const view of views){
   const row=g.payload.catalogues[view].lessons.find(row=>row.lessonId===id);
   guard(c.description===row.description&&c.description===input[id].description&&p.description===c.description,'DESCRIPTION');
  }
  const files=assets.filter(x=>x.id===id);
  for(const x of files){
   const m=p.resources.filter(o=>o.objectKey===x.replacement&&o.displayName===x.name);
   guard(m.length===1&&Boolean(m[0].protected)===(x.slot==='answerPack')&&Boolean(m[0].presentationScopes?.includes('elevenPlus'))===x.extra,'RESOURCES');
   await download(x.replacement,x.hash);
  }
  console.log('READBACK '+JSON.stringify({id,standard:spec[1],elevenPlus:spec[2],canonical:true,currentProjection:true,videoVariants:2,descriptions:2,oldReferencesRemoved:true,homeworkPairs:2,protectedAnswers:2,only11plusPairs:files.filter(x=>x.extra&&x.slot==='homework').length,vrUnchanged:true,fileHashes:4,preparedVersion:snapshotNow.projection.pointer.current.version}));
 }
}
try{
 await commitRows(active.slice(0,2));
 await commitRows(active.slice(2));
 await verifyLive();
 console.log('APPLIED Year 5 English 01 & 02. Four catalogue descriptions, four video variants, four protected pairs, original objects retained. No entitlement writes.');
}catch(e){
 console.log('ROLLBACK Reverting only records changed by this run.');
 await new Promise(r=>setTimeout(r,2500));
 const result=await Promise.allSettled([...sent].reverse().map(async r=>{
   const live=await kv(r.ns,r.key);
   if(live===r.before)return;
   guard(live===r.after,'UNRELATED_EDIT');
   await write(r.ns,r.key,r.before);
   await retry(async()=>await kv(r.ns,r.key)===r.before,'RESTORE_READBACK');
 }));
 guard(result.every(r=>r.status==='fulfilled'),'CHECK_INCOMPLETE_RESTORE');
 console.log('ROLLBACK Verified originals restored.');
 throw e;
}
