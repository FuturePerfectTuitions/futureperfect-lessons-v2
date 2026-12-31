// GET-only verification of one existing lesson and its resources. No publication paths.
import {createHash} from 'node:crypto';

const scope={"04":{"id":"Y5E5","title":"Punctuation Quiz, Verbal Reasoning and Comprehension","codes":["Y5T1E04","Y5T1EE04"],"iceName":"ICE Y5T1E04 Punctuation and Comprehension.pdf","original":[{"name":"Homework Y5T1E04 Punctuation and Comprehension Homework.pdf","sha256":"1c34898146d4d91dccee1c2a1ddd91c3789c6c0a48a09301aa492482549e0035"},{"name":"Answer Pack Homework Y5T1E04 Punctuation and Comprehension.pdf","sha256":"9c9e0a8b659f45d5945ba25baf3e57829260adb098d0e0c9648f41a63d146178"},{"name":"Homework Y5T1E04 Punctuation and Comprehension 11+ Homework.pdf","sha256":"06275e2fb0b39701e1fe9c1112904fa7fdd448a6261e935544e9c5978308c0c7"},{"name":"Answer Pack Homework Y5T1E04 Punctuation and Comprehension 11+.pdf","sha256":"9386768bc0d3f6826afbf8a1f583597fd4a3696fe3a614667e3e4d9ec02fa91b"},{"name":"ICE Y5T1E04 Punctuation and Comprehension.pdf","sha256":"38157331babc0fdd63fe37495897dfb61dab0f87a9aaa997e1f6711194649464"},{"name":"Answer Pack ICE Y5T1E04 Punctuation and Comprehension.pdf","sha256":"88a7f54416b818181c59428fc161cc357c3fa8922ce1d0c1b5d5cecee4233024"}],"source":"gch/portal-v2-current/evidence/2026-12-31_YEAR5_ENGLISH_03_04.json"}};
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

export function findRow(p,file,ap=false,plus=false){
 guard(file?.r2Key && file?.displayName,'SOURCE_FILE');
 const rows=p.resources.filter(x=>x.objectKey===file.r2Key || x.displayName===file.displayName);
 const row=rows[0];
 guard(rows.length===1 && row.objectKey===file.r2Key && row.displayName===file.displayName,'UNIQUE_ROW');
 guard(row.type===(ap?'answer-pack':'homework') && (ap?row.protected===true:!row.protected),'PROTECTION');
 guard(row.presentationGroup===(plus?'elevenplus-homework':'core-homework') &&
       stable(row.presentationScopes||['core'])===stable([plus?'elevenPlus':'core']),'SCOPE');
 return row;
}
export function verifyRecords(spec,c,p,releasedHash=null){
 guard(Number.isSafeInteger(p.resourceCount)&&p.resourceCount>=p.resources.length,'RESOURCE_COUNT');
 const existing=spec.original.some(f=>f.name===spec.iceName);
 const core=c.core.homeworks, plus=c.phase11Resources?.elevenPlus?.homeworks||[];
 guard(core.length===(existing||releasedHash?2:1) && plus.length===(spec.original.some(f=>f.name.includes('11+'))?1:0),'PAIR_COUNT');
 const files=[];
 for(const f of spec.original){
  if(releasedHash && f.name.includes('ICE '))continue;
  const extra=f.name.includes('11+'), ap=f.name.startsWith('Answer Pack ');
  const pair=extra?plus[0]:core[f.name.includes('ICE ')?1:0];
  const file=pair[ap?'answerPack':'homework'];
  guard(file?.displayName===f.name,'ORIGINAL_FILE');
  const row=findRow(p,file,ap,extra);
  files.push({key:row.objectKey,hash:f.sha256});
 }
 const activeIce=p.resources.filter(x=>/^(?:Answer Pack )?ICE /i.test(x.displayName));
 if(releasedHash){
   const ice=core[1];
   guard(!ice.answerPack && ice.homework.displayName===spec.iceName && activeIce.length===1,'STANDALONE_ICE');
   const row=findRow(p,ice.homework);
   guard(row.objectKey.endsWith('__replacement_'+releasedHash.slice(0,18)+'.pdf'),'NEW_OBJECT_NAME');
   guard(!stable([c,p]).includes('Answer Pack '+spec.iceName),'STALE_KEY_NAME');
   files.push({key:row.objectKey,hash:releasedHash});
 } else guard(activeIce.length===(existing?2:0),'BEFORE_ICE');
 return files;
}



const [mode,id]=process.argv.slice(2);
guard(mode==='inspect' && Object.hasOwn(scope,id),'INVALID_REQUEST');
const spec=scope[id];

guard(process.env.GITHUB_REPOSITORY==='FuturePerfectTuitions/futureperfect-lessons-v2' &&
      process.env.GITHUB_REF==='refs/heads/ops/y5-ice-'+id+'-v2' &&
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
 const res=await fetch(objectUrl(key),{headers:auth,redirect:'error'});
 if(allowMissing&&res.status===404)return false;
 guard(res.ok,'OBJECT_GET_'+res.status);
 const data=Buffer.from(await res.arrayBuffer());
 guard(data.subarray(0,5).toString()==='%PDF-','PDF_HEADER');
 if(expected)guard(sha(data)===expected,'R2_HASH');
 return true;
};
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
const result=await validate(current);
console.log('INSPECT '+JSON.stringify(result));
