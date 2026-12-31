// Single-lesson release. Uses the repository's existing production bindings and transfer contract.
import {scope,guard,views,stable,sha,checkIdentity,verifyRecords,plan} from './model.mjs';
import fs from 'node:fs';
import {commitWithRecovery} from './commit.mjs';
const [mode,id]=process.argv.slice(2);
guard(['inspect','rehearse','publish','verify'].includes(mode) && Object.hasOwn(scope,id),'INVALID_REQUEST');
const spec=scope[id];
const job='ops/y5-ice/';
guard(process.env.GITHUB_REPOSITORY==='FuturePerfectTuitions/futureperfect-lessons-v2' &&
      process.env.GITHUB_REF==='refs/heads/ops/y5-ice-'+id+'-v2' &&
      process.env.GITHUB_RUN_ATTEMPT==='1' && /^\d+$/.test(process.env.GITHUB_RUN_ID),'RUN_SCOPE');
guard(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN,'BINDINGS_UNAVAILABLE');
const api='https://api.cloudflare.com/client/v4/accounts/'+process.env.CLOUDFLARE_ACCOUNT_ID;
const auth={Authorization:'Bearer '+process.env.CLOUDFLARE_API_TOKEN};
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
const pointerKey=scope=>'rm:v1:scope:'+encode(scope)+':current';
const versionKey=(scope,version)=>'rm:v1:scope:'+encode(scope)+':version:'+encode(version);
const included=[[spec.id]];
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
 const version='ice-self-mark-'+id+'-'+process.env.GITHUB_RUN_ID+'-'+process.env.GITHUB_RUN_ATTEMPT+'-'+hash.slice(0,18);
 const raw=stable({schemaVersion:1,kind:'prepared-read-model-envelope',scope,version,sha256:hash,payload});
 const current={version,sha256:hash,envelopeSha256:sha(raw)};
 const pointer={schemaVersion:1,kind:'prepared-read-model-pointer',scope,current,previous:prior.pointer.current,updatedAt:new Date().toISOString()};
 return {scope,versionKey:versionKey(scope,version),raw,pointer,pointerKey:pointerKey(scope),payload,prior};
}
const lessonKey='lesson:'+spec.id;
const surfaceHash=sha(stable(surf));
async function snapshot(){
 const [raw,pr,g]=await Promise.all([kv(lessons,lessonKey),resolve(lessonKey),resolve('global')]);
 const c=JSON.parse(raw),p=pr.payload;
 checkIdentity(spec,c,p,g.payload);
 return {raw,c,p,pr,g};
}
async function validate(snapshot,releasedHash=null){
 const {c,p}=snapshot;
 const items=verifyRecords(spec,c,p,releasedHash);
 for(const x of items)await download(x.key,x.hash);
 return {code:spec.codes[0],id:spec.id,canonical:sha(snapshot.raw),prepared:snapshot.pr.pointer.current.sha256,global:snapshot.g.pointer.current.sha256,
          surface:surfaceHash,checkedFiles:items.length,resourceCount:p.resourceCount,vr:sha(stable([c.vr??null,p.resources.filter(r=>r.presentationGroup?.startsWith('vr-'))])),
          video:sha(stable([c.core.video??null,p.videoVariants??null]))};
}
await checkRoute();
const current=await snapshot();
if(mode==='inspect'){
 const result=await validate(current);
 console.log('INSPECT '+JSON.stringify(result));
 process.exit(0);
}
const request=JSON.parse(fs.readFileSync(job+'request.json','utf8'));
guard(request.code===spec.codes[0] && request.fn===spec.iceName && /^[a-f0-9]{64}$/.test(request.hash),'WRONG_FILE');
const {before,hash}=request;
if(mode==='verify'){
 guard(surfaceHash===before.surface,'BROWSER_CHANGED');
 const result=await validate(current,hash);
 guard(result.vr===before.vr && result.video===before.video && result.global===before.global,'UNRELATED_CHANGE');
 guard(sha(stable(current.c))===request.expected?.canonical && result.prepared===request.expected?.prepared,'DIFFERS_FROM_REHEARSAL');
 console.log('VERIFIED '+JSON.stringify({...result,ice:hash}));
 process.exit(0);
}
const status=await validate(current);
guard(stable(status)===stable(before),'CHANGED_SINCE_INSPECTION');
const {nextC,nextP,key}=plan(spec,current.c,current.p,hash);
const expected={canonical:sha(stable(nextC)),prepared:sha(stable(nextP))};
const proof=sha(stable({expected,before,hash,fn:request.fn,code:request.code}));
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
   guard(/^sheet-[0-9]{3}\.bin$/.test(f),'BAD_PART');
   return decipher.update(Buffer.from(fs.readFileSync(job+'package/'+f,'utf8'),'base64'));
  });
  const bytes=Buffer.concat([...chunks,decipher.final()]);
  guard(bytes.subarray(0,5).toString()==='%PDF-'&&sha(bytes)===hash,'PDF_HASH');
  return bytes;
 }finally{aes.fill(0);}
}
const bytes=reconstruct(request);pem.fill(0);
guard(sha(bytes)===hash && bytes.length===request.size && bytes.length<12000000,'PDF_DIGEST');
const exists=await download(key,hash,true);
const envelope=await candidate(lessonKey,current.pr,nextP);
const pointerBefore=await kv(models,envelope.pointerKey);
guard(stable(JSON.parse(pointerBefore))===stable(current.pr.pointer),'POINTER_DRIFT');
const rows=[
 {ns:lessons,key:lessonKey,before:current.raw,after:JSON.stringify(nextC)},
 {ns:models,key:envelope.pointerKey,before:pointerBefore,after:stable(envelope.pointer)}
];
const readRow=row=>kv(row.ns,row.key);
const writeRow=(row,val)=>write(row.ns,row.key,val);
async function clean(){
 const records=await Promise.all(rows.map(readRow));
 guard(records.every((s,i)=>s===rows[i].before),'DRIFT');
 const g=await resolve('global');guard(g.pointer.current.sha256===before.global,'CATALOGUE_DRIFT');
}
await clean();
if(mode==='rehearse'){
 console.log('REHEARSED '+JSON.stringify({id,code:request.code,hash,expected,proof}));
 process.exit(0);
}
guard(mode==='publish' && request.proof===proof && stable(request.expected)===stable(expected),'REHEARSAL_REQUIRED');
if(!exists){
 const res=await fetch(objectUrl(key),{method:'PUT',headers:{...auth,'Content-Type':'application/pdf'},body:bytes});
 guard(res.ok,'PDF_UPLOAD');await res.arrayBuffer();
}
await download(key,hash);
await write(models,envelope.versionKey,envelope.raw);
await retry(async()=>await kv(models,envelope.versionKey)===envelope.raw,'ENVELOPE_READBACK');
await clean();
await commitWithRecovery(rows,readRow,writeRow,retry,async()=>{
 const now=await snapshot();
 guard(stable(now.c)===stable(nextC) && stable(now.p)===stable(nextP) && now.g.pointer.current.sha256===before.global,'FINAL_STATE');
 const result=await validate(now,hash);
 guard(result.vr===before.vr && result.video===before.video,'NON_TARGET_MUTATION');
 await checkRoute();
 console.log('APPLIED '+JSON.stringify({...result,ice:hash}));
});

