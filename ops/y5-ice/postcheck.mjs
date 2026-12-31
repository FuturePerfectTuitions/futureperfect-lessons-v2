// Single-lesson release. Uses the repository's existing production bindings and transfer contract.
import {scope,guard,views,stable,sha,checkIdentity,verifyRecords} from './model.mjs';
import fs from 'node:fs';

const [mode,id]=process.argv.slice(2);
guard(mode==='student' && Object.hasOwn(scope,id),'INVALID_REQUEST');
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
const request=JSON.parse(fs.readFileSync(job+'request.json','utf8'));
const expected=JSON.parse(fs.readFileSync(job+'verify-expected.json','utf8'));
guard(request.code===spec.codes[0]&&request.fn===spec.iceName&&request.hash===expected.hash,'FILE');
guard(surfaceHash===request.before.surface && surf.versions[1]==='36ac9fc0-761d-4f1e-8bc1-69f8a8324391' && surf.hash==='a71119e0dfca2cb57d20b95a9870fc4683b8c93bcf94bba39b58429d1b87777f','RECHECK_PRODUCTION_LINEAGE');
const result=await validate(current,request.hash);
const {c,p,g}=current;
guard(result.vr===request.before.vr,'VR');
guard(sha(c.description)===expected.description&&p.description===c.description,'DESCRIPTION');
guard(sha(c.core.video.screenpal)===expected.video,'SCREENPAL_ID');
for(const v of ['normal','elevenPlus']){
 const variant=p.videoVariants[v]||p.videoVariants.normal;
 guard(variant?.targetUrl===c.core.video.embedUrl&&variant.targetUrl.includes(c.core.video.screenpal)&&!variant.targetUrl.includes('quiz_id'),'ACTIVE_VIDEO');
}
const single={global:{kind:'prepared-global-read-model',lessonToViews:{[spec.id]:views},catalogues:{}},models:{[spec.id]:structuredClone(p)}};
for(const view of views){
 const {lessonId,title,displayLessonId,description,order}=g.payload.catalogues[view].lessons.find(l=>l.lessonId===spec.id);
 guard(description===c.description,'CATALOGUE_DESCRIPTION');
 single.global.catalogues[view]={lessons:[{lessonId,title,displayLessonId,description,order}]};
}
const files=spec.original.filter(x=>!x.name.includes('ICE ')).map(f=>({fn:f.name,hash:f.sha256})).concat([{fn:spec.iceName,hash:request.hash}]);
const materials=new Map();
for(const [index,row] of single.models[spec.id].resources.entries()){
 const local=spec.id+'-'+index+'.pdf';
 const file=files.find(f=>f.fn===row.displayName);
 if(file){
   const resp=await fetch(objectUrl(row.objectKey),{headers:auth,redirect:'error'});
   guard(resp.ok&&resp.headers.get('content-type')?.startsWith('application/pdf'),'LIVE_PDF_METADATA');
   const bytes=Buffer.from(await resp.arrayBuffer());
   guard(sha(bytes)===file.hash,'LIVE_PDF_BYTES');
   materials.set(local,{body:bytes,writeHttpMetadata(h){h.set('content-type',resp.headers.get('content-type'))}});
 }
 row.objectKey=local;
}
guard(materials.size===files.length,'FILE_COUNT');
const {checkDelivery}=await import('./check-delivery.mjs');
await checkDelivery(single,materials,{[spec.id]:{files,description:c.description}});
console.log('CHECKED '+JSON.stringify({...result,description:expected.description,ice:request.hash,videoReplaced:true}));
