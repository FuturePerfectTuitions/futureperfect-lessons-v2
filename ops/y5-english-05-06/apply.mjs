import {createHash} from 'node:crypto';
const api='https://api.cloudflare.com/client/v4/accounts/'+process.env.CLOUDFLARE_ACCOUNT_ID;
const auth={Authorization:'Bearer '+process.env.CLOUDFLARE_API_TOKEN};
const sha=s=>createHash('sha256').update(s).digest('hex');
const sort=o=>Array.isArray(o)?o.map(sort):o&&typeof o==='object'?Object.fromEntries(Object.keys(o).sort().map(k=>[k,sort(o[k])])):o;
const stable=o=>JSON.stringify(sort(o));
const guard=(ok,label)=>{if(!ok)throw new Error(label)};
async function read(path) {
 const r=await fetch(api+path,{headers:auth});
 guard(r.ok,'GET_'+r.status);
 return r.text();
}
async function bindings(service){
 const o=JSON.parse(await read('/workers/scripts/'+service+'/settings'));
 guard(o.success,'SETTINGS');
 return Object.fromEntries(o.result.bindings.map(b=>[b.name,b]));
}
const parent='fpt-portal-v2-worker',student='fpt-portal-v2-rebuild-student-prod',browser='fpt-portal-v2-rebuild-browser-prod';
const [base,s,b]=await Promise.all([parent,student,browser].map(bindings));
guard(base.ENVIRONMENT.text==='production','ENV');
const lessons=base.LESSONS_KV.namespace_id,models=s.READ_MODELS_KV.namespace_id,bucket=base.MATERIALS_R2.bucket_name;
guard(lessons&&models&&base.READ_MODELS_KV.namespace_id===models&&bucket,'BINDINGS');
const chain={modelMatch:base.READ_MODELS_KV.namespace_id===models,browserProxy:b.STAGING_API?.service===student,objectBucket:Object.values(s).some(r=>r.type==='r2_bucket'&&r.bucket_name===bucket)};
console.log('CHAIN '+JSON.stringify(chain));
const encode=x=>encodeURIComponent(x).replace(/%/g,'_');
const kv=(ns,key)=>read('/storage/kv/namespaces/'+ns+'/values/'+encodeURIComponent(key));
async function resolve(scope) {
 const prefix='rm:v1:scope:'+encode(scope);
 const pointer=JSON.parse(await kv(models,prefix+':current'));
 const v=pointer.current;
 const raw=await kv(models,prefix+':version:'+encode(v.version));
 const env=JSON.parse(raw);
 guard(env.scope===scope&&env.version===v.version&&env.sha256===v.sha256&&sha(stable(env.payload))===v.sha256&&(!v.envelopeSha256||v.envelopeSha256===sha(raw)),'POINTER');
 return {pointer,payload:env.payload};
}
const glob=await resolve('global');

guard(Object.values(chain).every(Boolean),'ROUTING');
const dom='https://lessons.futureperfect.education';
const views=['english-year5','english-year5-11plus'];
const html=await fetch(dom+'/?check='+Date.now(),{redirect:'manual'});guard(html.ok,'PAGE');
const paths=[...(await html.text()).matchAll(/<script[^>]+src=['"]([^'"]+)['"]/gi)].map(x=>new URL(x[1],dom)).filter(url=>url.origin===dom&&/^\/assets\/portal-[\w-]+\.js$/.test(url.pathname));
guard(paths.length===1,'ENTRY');
const asset=await fetch(paths[0],{redirect:'manual'});guard(asset.ok,'JS');const js=await asset.text();
const active=js.includes('core-ice')&&js.includes('During the lesson')&&js.includes('ICE Sheets (In-Class Exercises)')&&js.includes('data-answer=')&&js.includes('Protected Answer Pack')&&js.includes('core-prelesson')&&js.includes('elevenplus-homework');
const versions=await Promise.all([parent,student,browser].map(async service=>{const v=JSON.parse(await read('/workers/scripts/'+service+'/deployments')).result.deployments[0].versions;guard(v.length===1&&v[0].percentage===100,'SPLIT');return v[0].version_id;}));
const surf={versions,asset:paths[0].pathname,ice:active,hash:sha(js)};
console.log('SURFACE '+JSON.stringify(surf));
const lookup=(n,v)=>glob.payload.catalogues[views[v]].lessons.filter(q=>q.displayLessonId==='Y5T1'+(v?'EE':'E')+'0'+n);

guard(stable(surf)===stable({"versions":["e0667bad-7a0f-4972-8b5e-ec383c3aad54","36ac9fc0-761d-4f1e-8bc1-69f8a8324391","024e349e-1d67-4cab-861f-e3da63d788c2"],"asset":"/assets/portal-B-N5NUac.js","ice":true,"hash":"a71119e0dfca2cb57d20b95a9870fc4683b8c93bcf94bba39b58429d1b87777f"}),'SURFACE');
const included=[["Y5E6","Y5T1E05","Y5T1EE05","Instructional reports"],["Y5E7","Y5T1E06","Y5T1EE06","Verbal Reasoning"]];
async function snapshot([id,normal,plus,title]){
 const key='lesson:'+id;
 const [raw,projection]=await Promise.all([kv(lessons,key),resolve(key)]),canonical=JSON.parse(raw),p=projection.payload;
 guard(canonical.active&&canonical.subject==='english'&&canonical.lessonId===id&&p.lessonId===id&&canonical.title.toLowerCase()===title.toLowerCase(),'TARGET');
 guard(stable(glob.payload.lessonToViews[id].slice().sort())===stable(views.slice().sort()),'VIEWS');
 for(let i=0;i<2;i++){
  const view=views[i],d=i?plus:normal;
  const rows=glob.payload.catalogues[view].lessons.filter(r=>r.lessonId===id);
  guard(canonical.displayIds[view]===d&&rows.length===1&&(!rows[0].displayLessonId||rows[0].displayLessonId===d),'ID');
 }
 return {id,key,raw,canonical,p,projection};
}
const objectUrl=key=>api+'/r2/buckets/'+encodeURIComponent(bucket)+'/objects/'+key.split('/').map(encodeURIComponent).join('/');
const download=async(key,expected,allowMissing=false)=>{
 const res=await fetch(objectUrl(key),{headers:auth});
 if(allowMissing&&res.status===404)return false;
 guard(res.ok,'OBJECT_GET_'+res.status);
 const data=Buffer.from(await res.arrayBuffer());
 guard(data.subarray(0,5).toString()==='%PDF-','PDF_HEADER');
 if(expected)guard(sha(data)===expected,'R2_HASH');
 return true;
};

import fs from 'node:fs';
const job='ops/y5-english-05-06/';
const input=JSON.parse(fs.readFileSync(job+'input.json','utf8'));
const frozen={"Y5E6":{"pVR":"a806fe18a9651c5b3f1381c473a15e36db0a1ef04a0216172d0a7fc3a8b959bd","cVR":"93ab459770cebb97b44d5f2467fb7688aba17807999109cd7196feaa1ccff66d","prior":["abbbb254dcce4b3355b4af31b9d2e2e48e6e539118d38289cf28bfc5b3acaded","efab7d7a45a26d1d0e275d8e8929734c281687cd561d8874139461ef755d3c0e","5f36594c2296c32c482ef129cea5f23791cbe5b4444a11f80068247d9bfb31e7","a5460745ec36e1c2df3fddd5e063a2eefb7775ad22c2d1dda638e9f943323cc4","fce1722a821237aafdda739846a8a322261f4fbde81e04df05ba3bbef349fc47"]},"Y5E7":{"pVR":"c5351c55c7798b36cddb96049c0a69c9b8a939e64c4c0b9ebb70f43c4ba56bd9","cVR":"7aaa445c09b11ff94329f0281b606c951426ce5ea414e200db59dd32bd9d3cb3","prior":["f3f32356f7d7fdccf3bb01fa91dfadf370c94c84cf96b6a1742d38c7adf66d35","dc5d780f3a86900caa33ecf98c69bffa5fe3e44df6b850b54694c738c67a3a98","638c06eff0440fd09c2f9acd27b1a5dd1bbd0c6d1652a3e0665ed809a3df7c2a","c8c9aa23be32a273a7008c9b9622ccc7d4f532de99c5f43986bb1376b4b0b503"]}};
const isVr=r=>r.presentationGroup?.startsWith('vr-');
const checkVR=(id,c,p)=>guard(sha(stable(c.vr))===frozen[id].cVR&&sha(stable(p.resources.filter(isVr)))===frozen[id].pVR,'VR_CHANGED');
const slot=i=>i%2?'answerPack':'homework';
const slotAt=(c,i)=>(i<2?c.core.homeworks[0]:i<4?c.phase11Resources.elevenPlus.homeworks[0]:c.core.homeworks[1])[slot(i)];
function checkAccess(r,i,id){
 const ap=i%2===1,plus=i===2||i===3;
 guard((r.type===(ap?'answer-pack':'homework'))&&(ap?r.protected===true:!r.protected),'PROTECTION_'+id);
 guard((r.presentationGroup===(plus?'elevenplus-homework':'core-homework'))&&stable(r.presentationScopes||['core'])===stable([plus?'elevenPlus':'core']),'SCOPE_'+id);
}
async function verifyFiles(id,c,p,mode){
 checkVR(id,c,p);
 const entry=input[id];
 guard(c.core.otherResources.length===0&&c.core.preLessonSheets.length===0&&c.core.homeworks.length===2&&c.phase11Resources.elevenPlus.homeworks.length===1,'GROUPS');
 guard(p.resources.length===10&&p.resourceCount===11&&new Set(p.resources.map(r=>r.objectKey)).size===10,'ROWS');
 guard(entry.prior.every(name=>!stable(c).includes(name)&&!stable(p).includes(name))&&p.resources.every(r=>!frozen[id].prior.includes(sha(r.objectKey))),'OLD_RECORD');
 for(const [i,f] of entry.files.entries()){
  const q=slotAt(c,i);
  const rows=p.resources.filter(r=>r.objectKey===q.r2Key&&r.displayName===q.displayName);
  guard(rows.length===1&&q.displayName===f.fn,'MAP');checkAccess(rows[0],i,id);
  guard(q.r2Key.endsWith('__replacement_'+f.hash.slice(0,18)+'.pdf'),'HASH_SUFFIX');
  if(mode!=='dry')await download(q.r2Key,f.hash);
 }
 console.log('FILES '+JSON.stringify({id,mode,pdfs:entry.files.length,protected:3,standard:4,withElevenPlus:6,vrMatch:true,oldEnglishLinks:0,resourcesDigest:sha(stable(p.resources))}));
}
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
const pem=execFileSync('openssl',['enc','-d','-aes-256-cbc','-salt','-pbkdf2','-iter','200000','-in','.github/secure-transfer/l3t1m02/private.pem.enc','-pass','env:CLOUDFLARE_API_TOKEN'],{stdio:['ignore','pipe','ignore']});
const unlock=enc=>crypto.privateDecrypt({key:pem,padding:crypto.constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},Buffer.from(enc,'base64'));
function reconstruct({fn,parts,key,iv,tag,hash}){
 const aes=unlock(key);
 try {
  const decipher=crypto.createDecipheriv('aes-256-gcm',aes,Buffer.from(iv,'base64'));
  decipher.setAAD(Buffer.from(fn));
  decipher.setAuthTag(Buffer.from(tag,'base64'));
  const chunks=parts.map(f=>{
   guard(/^file-Y5E[67]-[0-5]-[0-9]+\.bin$/.test(f),'BAD_PART');
   return decipher.update(fs.readFileSync(job+'package/'+f));
  });
  const bytes=Buffer.concat([...chunks,decipher.final()]);
  guard(bytes.subarray(0,5).toString()==='%PDF-'&&sha(bytes)===hash,'PDF_HASH');
  return bytes;
 }finally{aes.fill(0);}
}
const assets=[],plans=[];
const nextGlobal=glob.payload;
for(const spec of included){
 const state=await snapshot(spec);
 const {id,raw,canonical,p,projection}=state,entry=input[id];
 guard(sha(raw)===entry.before[0]&&projection.pointer.current.sha256===entry.before[1],'DRIFT_'+id);
 checkVR(id,canonical,p);
 const canonicalNext=structuredClone(canonical),preparedNext=structuredClone(p);
 const short=canonicalNext.core;
 guard(short.homeworks.length===1&&short.homeworks[0].pairId===id+'-hw-01','PAIR');
 guard(short.preLessonSheets.length===0&&short.otherResources.length===(id==='Y5E6'?1:0),'RESOURCES');
 const rows=p.resources.filter(r=>!isVr(r));
 guard(stable(rows.map(r=>r.displayName))===stable(entry.prior)&&entry.files.length===6,'ENGLISH');
 if(id==='Y5E6'){
   const old=short.otherResources[0],r=rows[2];
   guard(r.type==='other'&&r.presentationGroup==='core-other'&&old.r2Key===r.objectKey&&old.displayName===r.displayName&&r.displayName===entry.prior[2]&&r.displayName.endsWith('.mp4'),'RETIRED');
   short.otherResources=[];
   preparedNext.resources=preparedNext.resources.filter(x=>x.objectKey!==old.r2Key);
   preparedNext.resourceCount--;
 }
 short.homeworks.push({pairId:id+'-hw-02',homework:{},answerPack:{}});
 for(const [i,item] of entry.files.entries()){
   const {fn,hash}=item;
   guard(fn.includes(spec[1])&&fn.endsWith('.pdf')&&fn.startsWith('Answer Pack ')===!!(i%2)&&fn.includes('11+')===(i===2||i===3)&&fn.includes('ICE ')===(i>=4)&&!fn.includes('/'),'INPUT');
   const template=slotAt(canonical,i>=4?i-4:i),q=slotAt(canonicalNext,i);
   const match=preparedNext.resources.filter(r=>r.objectKey===template.r2Key&&r.displayName===template.displayName);
   const original=p.resources.find(r=>r.objectKey===template.r2Key&&r.displayName===template.displayName);
   guard(original&&stable(Object.keys(template).sort())==='["displayName","r2Key"]','TEMPLATE');
   const row=i>=4?structuredClone(original):match[0];
   checkAccess(row,i,id);
   if(i>=4){preparedNext.resources.push(row);preparedNext.resourceCount++;}
   const prior=template.r2Key;
   guard(!prior.startsWith('/')&&!prior.split('/').some(x=>['.','..'].includes(x))&&prior.includes('/'),'OBJECT_LOCATION');
   const bytes=reconstruct(item);
   const replacement=prior.slice(0,prior.lastIndexOf('/')+1)+fn.slice(0,-4).replaceAll(' ','-').replaceAll('+','Plus')+'__replacement_'+hash.slice(0,18)+'.pdf';
   guard(!stable(canonical).includes(replacement),'DUPLICATE');
   q.r2Key=row.objectKey=replacement;q.displayName=row.displayName=fn;
   assets.push({id,slot:slot(i),replacement,bytes,hash,name:fn,exists:await download(replacement,hash,true)});
 }
 await verifyFiles(id,canonicalNext,preparedNext,'dry');
 guard(stable(canonical.core.video)===stable(canonicalNext.core.video)&&stable(p.videoVariants)===stable(preparedNext.videoVariants),'VIDEO_CHANGED');
 plans.push({...state,canonicalNext,preparedNext});
}
pem.fill(0);
guard(assets.length===12&&new Set(assets.map(a=>a.hash)).size===12,'COVERAGE');
// Build and verify new immutable envelopes first. No changes to access or student data.
const pointerKey=scope=>'rm:v1:scope:'+encode(scope)+':current';
const versionKey=(scope,version)=>'rm:v1:scope:'+encode(scope)+':version:'+encode(version);
const checkRoute=async()=>{
 const results=[];
 for(const [id]of included)for(const view of views){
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
 const version='english-y5-05-06-'+process.env.GITHUB_RUN_ID+'-'+process.env.GITHUB_RUN_ATTEMPT+'-'+hash.slice(0,18);
 const raw=stable({schemaVersion:1,kind:'prepared-read-model-envelope',scope,version,sha256:hash,payload});
 const current={version,sha256:hash,envelopeSha256:sha(raw)};
 const pointer={schemaVersion:1,kind:'prepared-read-model-pointer',scope,current,previous:prior.pointer.current,updatedAt:new Date().toISOString()};
 return {scope,versionKey:versionKey(scope,version),raw,pointer,pointerKey:pointerKey(scope),payload,prior};
}
const changes=await Promise.all(plans.map(plan=>candidate(plan.key,plan.projection,plan.preparedNext)));
await checkRoute();
guard(process.env.GITHUB_REF==='refs/heads/ops/y5-english-05-06-20261231'&&process.env.GITHUB_REPOSITORY==='FuturePerfectTuitions/futureperfect-lessons-v2','REPOSITORY');
guard(process.env.GITHUB_RUN_ID&&process.env.GITHUB_RUN_ATTEMPT==="1",'RUN');
const targets=[];
for(const plan of plans){
 targets.push({ns:lessons,key:plan.key,before:plan.raw,after:JSON.stringify(plan.canonicalNext)});
}
for(const c of changes){
 const old=await kv(models,c.pointerKey);
 guard(stable(JSON.parse(old))===stable(c.prior.pointer),'POINTER_DRIFT');
 targets.push({ns:models,key:c.pointerKey,before:old,after:stable(c.pointer)});
}
async function compareLive(){
 const curr=await Promise.all(targets.map(row=>kv(row.ns,row.key)));
 guard(targets.every((row,i)=>row.before===curr[i]),'LIVE_CHANGED');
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
console.log('PHASE All twelve PDFs match their supplied hashes.');
for(const c of changes)await write(models,c.versionKey,c.raw);
await Promise.all(changes.map(c=>retry(async()=>await kv(models,c.versionKey)===c.raw,'VERSION_VERIFY')));
console.log('PHASE All candidate envelopes read back exactly.');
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
 for(const spec of included){
  const now=await snapshot(spec),plan=plans.find(o=>o.id===now.id);
  guard(stable(now.canonical)===stable(plan.canonicalNext)&&stable(now.p)===stable(plan.preparedNext),'STATE');
  await verifyFiles(now.id,now.canonical,now.p,'live');
 }
}
try{
 await commitRows(targets.slice(0,plans.length));
 await commitRows(targets.slice(plans.length));
 await verifyLive();
 console.log('APPLIED ICE sheets and homework. Original objects retained. No access changes.');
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
