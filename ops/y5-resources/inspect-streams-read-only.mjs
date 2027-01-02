// Discovery. GET only. No write path.
// Scope guard for this run.
import {createHash, randomBytes, createCipheriv, publicEncrypt, constants} from 'node:crypto';
import {writeFileSync} from 'node:fs';
export const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const sort=x=>Array.isArray(x)?x.map(sort):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sort(x[k])])):x;
export const stable=x=>JSON.stringify(sort(x));
export function guard(ok,code){if(!ok)throw new Error(code)}
export const views=['english-year4','english-year4-11plus'];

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
   const found=selected.length===1&&/^Y4E[0-9]+$/.test(selected[0].lessonId);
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
     guard(/^[A-Za-z0-9_.-]{1,90}$/.test(k),'UNEXPECTED_FIELD');
     walk(val,path?path+'.'+k:k);
   }
 }
 walk(c,'');
 for(const [index,row]of p.resources.entries()){
   if(!row.objectKey)continue;
   const key=safeKey(row.objectKey);
   const f=files.find(r=>r.key===key)||{key,canonical:[],rows:[]};
   if(!files.includes(f))files.push(f);
   f.rows.push({index,name:row.displayName??null,type:row.type,protected:row.protected??null,
    group:row.presentationGroup,scopes:row.presentationScopes??null,fields:fields(row)});
 }
 const pairs=x=>(x||[]).map(r=>({fields:fields(r),pairId:/^[a-zA-Z0-9_-]{1,70}$/.test(r.pairId||'')?r.pairId:null}));
 return {files,layout:{core:fields(c.core),phase11:fields(c.phase11Resources),elevenPlus:fields(c.phase11Resources?.elevenPlus),
  corePairs:pairs(c.core?.homeworks),plusPairs:pairs(c.phase11Resources?.elevenPlus?.homeworks),
  nonFile:p.resources.filter(r=>!r.objectKey).map(r=>({type:r.type,fields:fields(r),group:r.presentationGroup})),
  resourceCount:p.resourceCount,totalRows:p.resources.length,vrRows:p.resources.filter(vr).length}};
}
export function vrHash(c,p){
 return digest([c.vr??null,c.phase11Resources?.vr??null,p.resources.filter(vr)]);
}
export const filmHash=(c,p)=>digest([c.video??null,c.core?.video??null,p.videoVariants??null,p.resources.filter(r=>/video/i.test(r.type))]);



// Single-purpose guarded read-only inspection. No output of private lesson details.
guard(process.env.GITHUB_REPOSITORY==='FuturePerfectTuitions/futureperfect-lessons-v2' && process.env.GITHUB_REF==='refs/heads/ops/y5-stream-evidence-20270101' && process.env.GITHUB_RUN_ATTEMPT==='1' && /^\d+$/.test(process.env.GITHUB_RUN_ID),'RUN_SCOPE');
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
const active=paths[0].pathname==='/assets/portal-D6ydxLvq.js'&&sha(js)==='2f3a285d1f146bccc90bbc9eaeb1d20e653ae4a42b2958e04d6edf3ddc337fc0'&&js.includes('core-prelesson')&&js.includes('Protected Answer Pack');
const versions=await Promise.all([parent,student,browser].map(async service=>{const v=JSON.parse(await read('/workers/scripts/'+service+'/deployments')).result.deployments[0].versions;guard(v.length===1&&v[0].percentage===100,'SPLIT');return v[0].version_id;}));
guard(arrayEq(versions,['267abf02-281a-4b92-af14-27af6e145246','8dfb9315-eaa3-4a41-a734-4f5b19b2a16c','46b70317-10c5-4896-97a9-461a576d0f5b']),'CURRENT_DEPLOYMENT_DRIFT');
const surf={versions,asset:paths[0].pathname,ice:active,hash:sha(js)};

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

const scope = [["11","Y4T2E11","Y4T2EE11","Term Starter"]];
const norm=s=>String(s??'').toLowerCase().replace(/[^a-z0-9]/g,'');
const stableGlobal=await resolve('global');
const g=stableGlobal.payload;
const result=[];
const homeworkKey=(row)=>row.rows.some(r=>/homework|answer.?pack|answer.?key/i.test([r.type,r.group,r.name].join(' ')))||row.canonical.some(r=>/homework|answer.?pack|answer.?key/i.test([r.at,r.name].join(' ')));
const poster=(row)=>row.canonical.some(r=>r.at==='core.otherResources.0'&&/display posters/i.test(r.name||''));
const relevant=(row,lesson)=>homeworkKey(row)||row.rows.some(r=>vr({presentationGroup:r.group,type:r.type})||/ice|prelesson|\.pdf$/i.test([r.type,r.group,r.name].join(' ')))||row.canonical.some(r=>/vr|verbalreasoning|ice|prelesson|\.pdf$/i.test([r.at,r.name].join(' ')));
for (const [lesson,normal,plus,title] of scope) {
 try {
  const targetCodes=[normal,plus];
  const found=[];
  for(const [view,cat] of Object.entries(g.catalogues??{})){
    if(!/^english-year4(?:-11plus)?$/.test(view))continue;
    const expectedCode=view==='english-year4-11plus'?plus:normal;
    guard(Array.isArray(cat.lessons),'CATALOGUE');
    // A title-only hit is never accepted without canonical display-id validation.
    const exact=cat.lessons.filter(x=>targetCodes.includes(x.displayLessonId));
    const fallback=cat.lessons.filter(x=>!x.displayLessonId&&norm(x.title)===norm(title));
    const matches=exact.length?exact:fallback;
    guard(matches.length<=1,'AMBIGUOUS_CATALOGUE');
    if(matches.length)found.push({view,expectedCode,row:matches[0],by:exact.length?'display':'title-confirmed-canonical'});
  }
  guard(found.length>0,'NO_MATCH');
  const records=[];
  for(const id of new Set(found.map(r=>r.row.lessonId))){
    guard(/^Y4E[0-9]+$/.test(id),'CANONICAL_ID_PATTERN');
    const [raw,prepared]=await Promise.all([kv(lessons,'lesson:'+id),resolve('lesson:'+id)]);
    const c=JSON.parse(raw),p=prepared.payload;
    guard(c.active&&c.lessonId===id&&c.subject==='english'&&p.lessonId===id,'CANONICAL_IDENTITY');
    const actualViews=g.lessonToViews?.[id];
    guard(Array.isArray(actualViews)&&actualViews.length&&actualViews.every(v=>/^english-year4(?:-11plus)?$/.test(v)),'VIEW_SET_UNEXPECTED');
    const scoped=found.filter(x=>x.row.lessonId===id);
    guard(stable(actualViews.slice().sort())===stable(scoped.map(x=>x.view).sort()),'VIEW_MAP_DISAGREEMENT');
    for(const r of scoped){
      guard(targetCodes.includes(c.displayIds?.[r.view])&&(!r.row.displayLessonId||r.row.displayLessonId===c.displayIds[r.view]),'DISPLAY_MAP_DISAGREEMENT');
    }
    const d=describe(c,p),material=[];
    for(const f of d.files){
      const {key,...refs}=f;
      for(const r of [...refs.canonical,...refs.rows])guard(!r.name||(!/[\\/\x00-\x1f]/.test(r.name)&&r.name.length<=250),'INVALID_NAME');
      material.push({...refs,keyHash:sha(key),file:relevant(f,lesson)?await fileProof(key):null,verifiedHomeworkOrKey:homeworkKey(f),verifiedVr:f.rows.some(r=>vr({presentationGroup:r.group,type:r.type}))||f.canonical.some(r=>/vr|verbalreasoning/i.test(r.at))});
    }
    const routes=await Promise.all(scoped.map(async r=>({view:r.view,displayId:c.displayIds[r.view],catalogueDisplayId:r.row.displayLessonId??null,method:r.by,signedOut:await route(id,r.view)})));
    const [afterRaw,afterPrepared]=await Promise.all([kv(lessons,'lesson:'+id),resolve('lesson:'+id)]);
    guard(sha(raw)===sha(afterRaw)&&stable(prepared.pointer)===stable(afterPrepared.pointer),'LESSON_DRIFT');
    records.push({canonicalLessonId:id,title:c.title,actualViews,routes,canonicalSha256:sha(raw),preparedSha256:prepared.pointer.current.sha256,layout:d.layout,resources:material,vrDigest:vrHash(c,p),videoDigest:filmHash(c,p),screenPalIds:[...new Set([...screenPalIds(c),...screenPalIds(p)].map(r=>r.id))].sort()});
  }
  result.push({lesson,requestedCodes:targetCodes,status:'VERIFIED',records});
 } catch(e){result.push({lesson,status:'WAITING',reason:typeof e?.message==='string'&&/^[A-Z0-9_]{1,80}$/.test(e.message)?e.message:'INTERNAL_INSPECTION_ERROR'});}
}
const afterGlobal=await resolve('global');
guard(stable(stableGlobal.pointer)===stable(afterGlobal.pointer),'GLOBAL_DRIFT');
const receipt={schema:'fpt.portal.year4.term-starter.stream-evidence.v1',utc:new Date().toISOString(),runId:process.env.GITHUB_RUN_ID,head:process.env.GITHUB_SHA,readOnly:true,chain,surface:{hash:surfaceHash,assetHash:surf.hash,versionIds:surf.versions},globalSha256:stableGlobal.pointer.current.sha256,results:result};
const pub="-----BEGIN PUBLIC KEY-----\nMIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEAxbDuGVGw0SSuATme8uzq\n9zY0uCj+detFIE6nyDflYh8wSnphovIGzmAWZC/O5pNr7kaeHtDfv88DKU48QdYi\nIOusFVfihEOGA6ZaQ9EiPAlEtH559qd4HtITF84/Fab63te0p1vkXMwqzlBCmgGl\nJUrtadowF25YFnD2W24MQ4uWx2oN3d1WtFLN+UiFW2v22dlg7Y5oJn31+hS3hbRx\nzvpaRcJU5AMWp2yjpt3239eqbPB8DMJuQKhsllcyJA/TK3j6iIb2NWX4/WrZv22T\n+/5A99ptsYjeilV5487wsu+QJURdlX+N0vPDNDl7+qAslZld+Lwwb7jLqKtfTMKX\ni15279V0+tK4X2uOY4KO1GNxrdaqgYfgjbKYCrR8i+O9W1qHrWWWkfCuuwuxL0wg\nLvbroEI0cYsNTe4o6TC73+NmrlCD/XJCS8+pDVEUIR2bGBkmCcO0qUSnhgeByj3G\noHDo1MeEoYXzwU46Q5YdMvkBqptpUs8ZRcP8f0OggFo3AgMBAAE=\n-----END PUBLIC KEY-----\n";
const aes=randomBytes(32),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',aes,iv);
const ciphertext=Buffer.concat([cipher.update(Buffer.from(JSON.stringify(receipt))),cipher.final()]);
const envelope={schema:'fpt.encrypted-evidence.v1',key:publicEncrypt({key:pub,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},aes).toString('base64'),iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),ciphertext:ciphertext.toString('base64')};
writeFileSync('route-evidence.encrypted.json',JSON.stringify(envelope),{mode:0o600});
console.log('READ_ONLY_EVIDENCE_ENCRYPTED '+result.filter(r=>r.status==='VERIFIED').length+'/'+result.length);
