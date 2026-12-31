// Scope guard for this run.
import {createHash} from 'node:crypto';
export const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const sort=x=>Array.isArray(x)?x.map(sort):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sort(x[k])])):x;
export const stable=x=>JSON.stringify(sort(x));
export function guard(ok,code){if(!ok)throw new Error(code)}
export const views=['english-year5','english-year5-11plus'];

export function checkIdentity(spec,c,p,global){
 guard(c.active && c.subject==='english' && c.lessonId===spec.id && p.lessonId===spec.id &&
       c.title.toLowerCase()===spec.title.toLowerCase(),'WRONG_LESSON');
 guard(stable(global.lessonToViews[spec.id].slice().sort())===stable(views.slice().sort()),'VIEW_SET');
 for(let i=0;i<2;i++){
  const v=views[i],code=spec.codes[i];
  const rows=global.catalogues[v].lessons.filter(r=>r.lessonId===spec.id || r.displayLessonId===code);
  guard(c.displayIds[v]===code && rows.length===1 && rows[0].lessonId===spec.id && (!rows[0].displayLessonId || rows[0].displayLessonId===code),'DISPLAY_MAP');
 }
}


export const digest=x=>sha(stable(x));
export const arrayEq=(a,b)=>stable(a)===stable(b);
export const isHash=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
export const fields=x=>Object.keys(x??{}).sort();
export const vr=r=>/^vr(?:-|$)/i.test(r?.presentationGroup)||/^vr(?:-|$)/i.test(r?.type);
export function safeKey(key){
 guard(typeof key==='string' && key.includes('/')&&!/[\\\0-\x1f]/.test(key)&&!key.split('/').some(s=>['','.','..'].includes(s)),'UNSAFE_FILE_KEY');
 return key;
}
export function matches(spec,global){
 return views.map((v,i)=>{
   const rows=global.catalogues?.[v]?.lessons;
   guard(Array.isArray(rows),'CATALOGUE');
   const hits=rows.filter(r=>r.displayLessonId===spec.codes[i]);
   // Legacy catalogue rows may omit the display code. Candidate selection is never proof.
   const fallback=rows.filter(r=>!r.displayLessonId&&r.title?.trim().toLowerCase()===spec.driveTopic.toLowerCase());
   const selected=hits.length?hits:fallback;
   const found=selected.length===1&&/^Y5E[0-9]+$/.test(selected[0].lessonId);
   return {view:v,code:spec.codes[i],count:selected.length,by:hits.length?'display':'title-only',id:found?selected[0].lessonId:null,fields:fields(rows[0])};
 });
}
function screenPalIds(value,path='root',out=[]){
  if(value==null) return out;
  if(typeof value==='string'){
    const patterns=[
      /screenpal\.com\/content\/video\/([A-Za-z0-9]+)/g,
      /go\.screenpal\.com\/player\/([A-Za-z0-9]+)/g,
      /go\.screenpal\.com\/watch\/([A-Za-z0-9]+)/g
    ];
    for(const re of patterns){ let mm; while((mm=re.exec(value))) out.push({path,id:mm[1]}); }
    if(/screenpal/i.test(path)&&/^[A-Za-z0-9]+$/.test(value)) out.push({path,id:value});
    return out;
  }
  if(Array.isArray(value)){ value.forEach((v,i)=>screenPalIds(v,`${path}[${i}]`,out)); return out; }
  if(typeof value==='object'){ for(const [k,v] of Object.entries(value)) screenPalIds(v,`${path}.${k}`,out); }
  return out;
}
export function videoInfo(c,p){
 const hashes=x=>[...new Set(screenPalIds(x).map(r=>sha(r.id)))].sort();
 const v=p.videoVariants||{};
 return {canonical:hashes(c),prepared:hashes(p),variantKeys:fields(v),
  normal:hashes(v.normal),elevenPlus:hashes(v.elevenPlus),canonicalKeys:fields(c.core?.video),
  flags:{hasQuiz:/(?:quiz|bridge)/i.test(stable([c.core?.video??null,v])),hasExtraVideo:p.resources.some(r=>/video/i.test(r.type))}};
}
export function describe(c,p){
 const files=[],seen=new Set();
 function walk(x,path){
   if(!x || typeof x!=='object')return;
   if(Object.hasOwn(x,'r2Key')){
      const key=safeKey(x.r2Key);
      const record=files.find(f=>f.key===key);
      const ref={at:path,fields:fields(x),name:x.displayName||null};
      if(record)record.canonical.push(ref);
      else files.push({key,canonical:[ref],rows:[]});
   }
   for(const [k,val]of Object.entries(x)){
     if(/^vr($|[A-Z_-])/.test(k)||/^verbalReasoning/i.test(k))continue;
     guard(/^[A-Za-z0-9_.-]{1,90}$/.test(k),'UNEXPECTED_FIELD');
     walk(val,path?path+'.'+k:k);
   }
 }
 walk(c,'');
 for(const [index,row]of p.resources.entries()){
   if(vr(row)||!row.objectKey)continue;
   const key=safeKey(row.objectKey);
   const f=files.find(r=>r.key===key)||{key,canonical:[],rows:[]};
   if(!files.includes(f))files.push(f);
   f.rows.push({index,name:row.displayName??null,type:row.type,protected:row.protected??null,
    group:row.presentationGroup,scopes:row.presentationScopes??null,fields:fields(row)});
 }
 const pairs=x=>(x||[]).map(r=>({fields:fields(r),pairId:/^[a-zA-Z0-9_-]{1,70}$/.test(r.pairId||'')?r.pairId:null}));
 return {files,layout:{core:fields(c.core),phase11:fields(c.phase11Resources),elevenPlus:fields(c.phase11Resources?.elevenPlus),
  corePairs:pairs(c.core?.homeworks),plusPairs:pairs(c.phase11Resources?.elevenPlus?.homeworks),
  nonFile:p.resources.filter(r=>!vr(r)&&!r.objectKey).map(r=>({type:r.type,fields:fields(r),group:r.presentationGroup})),
  resourceCount:p.resourceCount,totalRows:p.resources.length,vrRows:p.resources.filter(vr).length}};
}
export function vrHash(c,p){
 return digest([c.vr??null,c.phase11Resources?.vr??null,p.resources.filter(vr)]);
}
export const filmHash=(c,p)=>digest([c.video??null,c.core?.video??null,p.videoVariants??null,p.resources.filter(r=>/video/i.test(r.type))]);


const scope={"codes":["Y5T1E07","Y5T1EE07"],"driveTopic":"Compare and Contrast Text"};
const [mode,id]=process.argv.slice(2);
guard(mode==="publish"&&id==="07","INVALID_REQUEST");
guard(process.env.GITHUB_REPOSITORY==='FuturePerfectTuitions/futureperfect-lessons-v2' &&
      process.env.GITHUB_REF==='refs/heads/ops/y5-materials-'+id+'-v2' &&
      process.env.GITHUB_RUN_ATTEMPT==='1' && /^\d+$/.test(process.env.GITHUB_RUN_ID),'RUN_SCOPE');
guard(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN,'BINDINGS_UNAVAILABLE');
const api='https://api.cloudflare.com/client/v4/accounts/'+process.env.CLOUDFLARE_ACCOUNT_ID;
const auth={Authorization:'Bearer '+process.env.CLOUDFLARE_API_TOKEN};
async function read(path) {
 const r=await fetch(api+path,{headers:auth,redirect:'error'});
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
 guard(pointer?.scope===scope&&pointer?.kind==='prepared-read-model-pointer'&&pointer?.schemaVersion===1,'INVALID_POINTER');
 const v=pointer.current;
 const raw=await kv(models,prefix+':version:'+encode(v.version));
 const env=JSON.parse(raw);
 guard(env.schemaVersion===1&&env.kind==='prepared-read-model-envelope'&&env.scope===scope&&env.version===v.version&&env.sha256===v.sha256&&sha(stable(env.payload))===v.sha256&&(!v.envelopeSha256||v.envelopeSha256===sha(raw)),'POINTER');
 return {pointer,payload:env.payload};
}


guard(Object.values(chain).every(Boolean),'ROUTING');
const dom='https://lessons.futureperfect.education';
const html=await fetch(dom+'/?check='+Date.now(),{redirect:'manual'});guard(html.ok,'PAGE');
const paths=[...(await html.text()).matchAll(/<script[^>]+src=['"]([^'"]+)['"]/gi)].map(x=>new URL(x[1],dom)).filter(url=>url.origin===dom&&/^\/assets\/portal-[\w-]+\.js$/.test(url.pathname));
guard(paths.length===1,'ENTRY');
const asset=await fetch(paths[0],{redirect:'manual'});guard(asset.ok,'JS');const js=await asset.text();
const active=js.includes('core-ice')&&js.includes('During the lesson')&&js.includes('ICE Sheets (In-Class Exercises)')&&js.includes('data-answer=')&&js.includes('Protected Answer Pack')&&js.includes('core-prelesson')&&js.includes('elevenplus-homework');
const versions=await Promise.all([parent,student,browser].map(async service=>{const v=JSON.parse(await read('/workers/scripts/'+service+'/deployments')).result.deployments[0].versions;guard(v.length===1&&v[0].percentage===100,'SPLIT');return v[0].version_id;}));
const surf={versions,asset:paths[0].pathname,ice:active,hash:sha(js)};
console.log('SURFACE '+JSON.stringify(surf));
guard(active,'ACTIVE_FRONTEND');
const objectUrl=key=>api+'/r2/buckets/'+encodeURIComponent(bucket)+'/objects/'+safeKey(key).split('/').map(encodeURIComponent).join('/');

const surfaceHash=digest(surf);
async function fileProof(key,allowMissing=false){
 const r=await fetch(objectUrl(key),{headers:auth,redirect:'error'});
 if(allowMissing&&r.status===404)return null;
 guard(r.ok,'OBJECT_GET_'+r.status);
 const bytes=Buffer.from(await r.arrayBuffer());
 return {sha256:sha(bytes),size:bytes.length,pdf:bytes.subarray(0,5).toString()==='%PDF-'};
}
async function route(id,view){
 const res=await fetch(dom+'/api/v2/student/lessons/'+id+'?viewId='+view,{redirect:'manual'});
 await res.body?.cancel();
 guard([401,403].includes(res.status),'LESSON_ACCESS');
 return res.status;
}
async function snapshot(spec){
 const key='lesson:'+spec.id;
 const [raw,pr,g]=await Promise.all([kv(lessons,key),resolve(key),resolve('global')]);
 const c=JSON.parse(raw),p=pr.payload;
 checkIdentity(spec,c,p,g.payload);
 return {raw,c,p,pr,g};
}
function freeze({raw,c,p,pr,g}){
 return {canonical:sha(raw),prepared:pr.pointer.current.sha256,global:g.pointer.current.sha256,
   lessonPointer:digest(pr.pointer),globalPointer:digest(g.pointer),surface:surfaceHash,vr:vrHash(c,p),video:filmHash(c,p)};
}
async function inspect(spec,snap){
 const {c,p}=snap;
 const {layout,files}=describe(c,p);
 const material=[];
 for(const {key,...refs}of files){
   for(const r of [...refs.canonical,...refs.rows])guard(!r.name||(!/[\/\\\x00-\x1f]/.test(r.name)&&r.name.length<=250),'INVALID_NAME');
   material.push({...refs,keyHash:sha(key),...await fileProof(key)});
 }
 return {code:spec.codes[0],codes:spec.codes,id:spec.id,title:c.title,viewIds:views,...freeze(snap),layout,files:material,films:videoInfo(c,p)};
}
async function unchanged(spec,state){
 const after=await snapshot(spec);
 guard(arrayEq(freeze(after),freeze(state)),'DRIFT');
}


import fs from 'node:fs';
import {assess,checkOutput,plan} from './plan.mjs';
const job='ops/y5-resources/';
const request=JSON.parse(fs.readFileSync(job+'request.json','utf8'));
const {spec,before,manifest,positions,deck,description}=request;
guard(spec&&arrayEq(scope.codes,spec.codes)&&spec.driveTopic===scope.driveTopic&&before.id===spec.id&&
 /^Y5E[0-9]+$/.test(spec.id)&&before.code===scope.codes[0]&&before.title===spec.title&&
 surfaceHash===before.surface&&request.sourceProof===digest({spec,before,manifest,deck,description})&&
 request.planHash===sha(fs.readFileSync(job+'plan.mjs'))&&request.modelHash===sha(fs.readFileSync(job+'model.mjs'))&&
 arrayEq(positions,assess(spec,before,manifest,request.original)),'PRECONDITION');
const verifyRoutes=async()=>{
 const statuses=await Promise.all(views.map(v=>route(spec.id,v)));
 console.log('ROUTES '+stable(statuses));
};
await verifyRoutes();
const current=await snapshot(spec);
async function checkPublished(state,expected,afterVideo=false){
 const result=freeze(state);
 guard(result.vr===before.vr&&result.surface===before.surface,'ENVIRONMENT_DRIFT');
 guard(digest(state.p.resources)===expected.resources&&manifest.length===5&&digest(manifest)===expected.files,'RESOURCE_DRIFT');
 if(!afterVideo){
  guard(result.globalPointer===before.globalPointer&&result.global===before.global&&result.video===before.video&&
    result.canonical===expected.canonical&&result.prepared===expected.prepared&&state.p.resourceCount===expected.resourceCount,'PUBLICATION_DRIFT');
  guard(state.pr.pointer.previous?.sha256===before.prepared,'RECOVERY_POINTER');
 }
 const keys=checkOutput(state.c,state.p,manifest);
 for(const [i,k]of keys.entries()){
  const m=manifest[i],proof=await fileProof(k);
  guard(proof.pdf&&proof.size===m.size&&proof.sha256===m.hash,'PUBLISHED_PDF_'+m.role);
 }
 return {code:scope.codes[0],id:spec.id,...result,checkedFiles:keys.length,resourceCount:state.p.resourceCount,ice:manifest.at(-1).hash,files:expected.files};
}


const verified=await inspect(spec,current);
guard(arrayEq(verified,before),'CHANGED_SINCE_INSPECTION');
const {nextC,nextP,keys,old,expected}=plan(spec,current,before,manifest,positions);
const proof=digest({expected,sourceProof:request.sourceProof,positions,bundles:digest(request.bundles),planHash:request.planHash,modelHash:request.modelHash});
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
const pem=execFileSync('openssl',['enc','-d','-aes-256-cbc','-salt','-pbkdf2','-iter','200000','-in','.github/secure-transfer/l3t1m02/private.pem.enc','-pass','env:CLOUDFLARE_API_TOKEN'],{stdio:['ignore','pipe','ignore']});
const unlock=enc=>crypto.privateDecrypt({key:pem,padding:crypto.constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},Buffer.from(enc,'base64'));

function reconstruct(m,b){
 guard(m.role===b.role&&b.parts.length===Math.ceil(m.size/66000),'PACKAGE_SHAPE');
 const key=unlock(b.key);
 try{
  const cipher=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(b.iv,'base64'));
  cipher.setAAD(Buffer.from(stable(m)));
  cipher.setAuthTag(Buffer.from(b.tag,'base64'));
  const parts=b.parts.map((part,index)=>{
    guard(part===m.role+'-'+String(index).padStart(3,'0')+'.bin','INVALID_CHUNK');
    return cipher.update(Buffer.from(fs.readFileSync(job+'package/'+part,'utf8'),'base64'));
  });
  const bytes=Buffer.concat([...parts,cipher.final()]);
  guard(bytes.length===m.size&&sha(bytes)===m.hash&&bytes.subarray(0,5).toString()==='%PDF-','PACKAGE_BYTES');
  return bytes;
 }finally{key.fill(0)}
}
let documents;
try{documents=manifest.map((m,i)=>reconstruct(m,request.bundles[i]));}finally{pem.fill(0);}
async function checkTargets(){
 const exists=[];
 for(const [i,k]of keys.entries()){
  const found=await fileProof(k,true);
  guard(!found||(found.pdf&&found.sha256===manifest[i].hash&&found.size===manifest[i].size),'OBJECT_COLLISION');
  exists.push(!!found);
 }
 return exists;
}
const present=await checkTargets();
await unchanged(spec,current);


import {commitWithRecovery} from './commit.mjs';
guard(mode==='publish'&&proof===request.proof&&arrayEq(expected,request.expected)&&isHash(request.releaseProof),'REHEARSAL_REQUIRED');
const pointerKey=scope=>'rm:v1:scope:'+encode(scope)+':current';
const versionKey=(scope,version)=>'rm:v1:scope:'+encode(scope)+':version:'+encode(version);
async function write(ns,key,value){
 const url=api+'/storage/kv/namespaces/'+ns+'/values/'+encodeURIComponent(key);
 const r=await fetch(url,{method:'PUT',redirect:'error',headers:{...auth,'Content-Type':'text/plain;charset=UTF-8'},body:value});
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
 const version='materials-'+id+'-'+process.env.GITHUB_RUN_ID+'-'+process.env.GITHUB_RUN_ATTEMPT+'-'+hash.slice(0,18);
 const raw=stable({schemaVersion:1,kind:'prepared-read-model-envelope',scope,version,sha256:hash,payload});
 const current={version,sha256:hash,envelopeSha256:sha(raw)};
 const pointer={schemaVersion:1,kind:'prepared-read-model-pointer',scope,current,previous:prior.pointer.current,updatedAt:new Date().toISOString()};
 return {scope,versionKey:versionKey(scope,version),raw,pointer,pointerKey:pointerKey(scope),payload,prior};
}

const lessonKey='lesson:'+spec.id;
const envelope=await candidate(lessonKey,current.pr,nextP);
const pointerBefore=await kv(models,envelope.pointerKey);
guard(arrayEq(JSON.parse(pointerBefore),current.pr.pointer),'PREPARED_CHANGED');
const rows=[
 {ns:lessons,key:lessonKey,before:current.raw,after:JSON.stringify(nextC)},
 {ns:models,key:envelope.pointerKey,before:pointerBefore,after:stable(envelope.pointer)}
];
const readRow=r=>kv(r.ns,r.key),writeRow=(r,val)=>write(r.ns,r.key,val);
async function clean(){
 await unchanged(spec,current);
 for(const r of rows)guard(await readRow(r)===r.before,'PRECONDITION_CHANGED');
}
async function untouched(){
 for(const f of old)guard((await fileProof(f.key)).sha256===f.sha256,'ORIGINAL_CHANGED');
}
await clean();
for(const [i,k]of keys.entries()){
 if(present[i])continue;
 const latest=await fileProof(k,true);
 if(latest){guard(latest.sha256===manifest[i].hash&&latest.pdf,'NEW_COLLISION');continue;}
 const res=await fetch(objectUrl(k),{method:'PUT',redirect:'error',headers:{...auth,'Content-Type':'application/pdf','If-None-Match':'*'},body:documents[i]});
 guard(res.ok,'NEW_PDF_UPLOAD_'+res.status);
 await res.arrayBuffer();
}
guard((await checkTargets()).every(Boolean),'NEW_FILE_READBACK');
await untouched();
await clean();
await write(models,envelope.versionKey,envelope.raw);
await retry(async()=>await kv(models,envelope.versionKey)===envelope.raw,'ENVELOPE_READBACK');
await clean();
await commitWithRecovery(rows,readRow,writeRow,retry,async()=>{
 const now=await snapshot(spec);
 guard(arrayEq(now.p,nextP)&&arrayEq(now.c,nextC),'STATE_READBACK');
 const result=await checkPublished(now,expected);
 await untouched();
 await verifyRoutes();
 await unchanged(spec,now);
 console.log('APPLIED '+JSON.stringify({...result,oldFiles:old.length,proof}));
});

