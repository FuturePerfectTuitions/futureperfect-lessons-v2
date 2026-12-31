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
const included=[["Y5E4","Y5T1E03","Y5T1EE03","Non Chronological Report Writing"],["Y5E5","Y5T1E04","Y5T1EE04","Punctuation Quiz, Verbal Reasoning and Comprehension"]];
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
const job='ops/y5-english-03-04/';
const input=JSON.parse(fs.readFileSync(job+'input.json','utf8'));
const frozen={"Y5E4":{"pVR":"409d81fe41e65cdbb9c0e77ba6e46c9477c4f68cc94ba97a33dc33d12bb6de44","cVR":"8606e655b6bb9666ff5c0cfde0ca8cbe9d6d45ebfc964a8f5cca302441726b16","prior":["637c8f41980690c9e7d144fe0c87fe01982260dba32df4e6f732dd5939ce9020","a0c4f5a729293748bfb27b18cce45db160a6ac5b70b5d7b82e51531fae62857d","ef87e6b03761d4bca750474abe335e4e2ab6297cdd1648cd203e7f07e3d4e31d","9da9672021dc10fbeaebd68a228f95a1b7a762a53ed2d0e1738261689c09647b"]},"Y5E5":{"pVR":"6c5f3a54aad2abf982bf056e87824a841a67c9e32bb544c0cb73895cab9d96c1","cVR":"8993fe65555a4e430b84d0b3acfcdeb1d6fcdb3fb3349e17ce945aff036470a5","prior":["98458646332aa1628ae68ca44fb69593d775f85ae5d60273d2e9264b00601087","07f07071afff2949f784db00b60a81354d7b9f023692852822c7ec2150c573d0","7e8d709232b05ed3f542cdc11094a3df7e8a67e06d11247d20f46789c14565f0","5bbc6fed58d3619d2c1ca8bb26b4c1faf42fdb1da4b58b62d12e1c067fc7a400","6a8dd91e060fae99e2d34630e1d77154c414bdb8fff07b770258c661de2b9acf"]}};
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
 guard(c.core.preLessonSheets.length===0&&c.core.homeworks.length===2&&c.phase11Resources.elevenPlus.homeworks.length===1,'GROUPS');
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
   guard(/^file-Y5E[45]-[0-5]-[0-9]+\.bin$/.test(f),'BAD_PART');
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
 guard(short.preLessonSheets.length===(id==='Y5E5'?1:0),'PRELESSON');
 const rows=p.resources.filter(r=>!isVr(r));
 guard(stable(rows.map(r=>r.displayName))===stable(entry.prior)&&entry.files.length===6,'ENGLISH');
 if(id==='Y5E5'){
   const old=short.preLessonSheets[0],r=rows[0];
   guard(r.type==='prelesson'&&r.presentationGroup==='core-prelesson'&&old.r2Key===r.objectKey&&old.displayName===r.displayName,'RETIRED');
   short.preLessonSheets=[];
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
 const version='english-y5-03-04-'+process.env.GITHUB_RUN_ID+'-'+process.env.GITHUB_RUN_ATTEMPT+'-'+hash.slice(0,18);
 const raw=stable({schemaVersion:1,kind:'prepared-read-model-envelope',scope,version,sha256:hash,payload});
 const current={version,sha256:hash,envelopeSha256:sha(raw)};
 const pointer={schemaVersion:1,kind:'prepared-read-model-pointer',scope,current,previous:prior.pointer.current,updatedAt:new Date().toISOString()};
 return {scope,versionKey:versionKey(scope,version),raw,pointer,pointerKey:pointerKey(scope),payload,prior};
}
const changes=await Promise.all(plans.map(plan=>candidate(plan.key,plan.projection,plan.preparedNext)));
await checkRoute();
guard(process.env.GITHUB_REF==='refs/heads/ops/y5-english-03-04-20261231'&&process.env.GITHUB_REPOSITORY==='FuturePerfectTuitions/futureperfect-lessons-v2','REPOSITORY');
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
