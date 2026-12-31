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

const published={"Y5E6":{"prepared":"video-y5t1e05-1798708984887-08bc252b0f97620a4d","digest":"c4e25be2429a1542d0c49890266386d779b0ce0f9b6bb2c3d2aa2b72ab10669a","global":"video-desc-y5t1e05-1798708985679-2215a20da2ddaad489"},"Y5E7":{"prepared":"video-y5t1e06-1798709028903-24cfd09272337b977f","digest":"b5faeea767fa85bc74ab70a909535f98aa6515498eac9a0f9c73244830a6cf18","global":"video-desc-y5t1e06-1798709029889-3092057b413ebe8384"}};
const vkey=(scope,version)=>'rm:v1:scope:'+encode(scope)+':version:'+encode(version);
for(const spec of included){
 const {canonical:c,raw,p,id,projection}=await snapshot(spec);
 await verifyFiles(id,c,p,'recheck');
 const entry=input[id],v=c.core.video,t=v.screenpal;
 guard(sha(t)===entry.videoHash&&v.contentUrl==='https://screenpal.com/content/video/'+t&&v.watchUrl==='https://go.screenpal.com/watch/'+t&&v.embedUrl==='https://go.screenpal.com/player/'+t+'?ff=1&ahc=1&dcc=1&tl=1&bg=transparent','NEW_VIDEO');
 guard(p.videoVariants.normal.targetUrl===v.embedUrl&&p.videoVariants.elevenPlus.targetUrl===v.embedUrl,'PLAYER');
 guard(projection.pointer.current.version===published[id].prepared&&sha(stable(p.resources))===published[id].digest,'SAME_PDFS');
 guard(c.description===entry.description&&p.description===entry.description,'DESCRIPTION');
 const old=JSON.parse(await kv(models,vkey('lesson:'+id,projection.pointer.previous.version))).payload;
 guard(sha(stable(old))===projection.pointer.previous.sha256,'PREVIOUS_DATA');
 const edited={...old,description:p.description,videoVariants:p.videoVariants};
 guard(stable(edited)===stable(p),'NON_TARGET');
 const replies=[];
 for(const [index,view] of views.entries()){
  const row=glob.payload.catalogues[view].lessons.find(x=>x.lessonId===id);
  guard(row.description===entry.description&&row.displayLessonId===spec[index+1],'CATALOGUE');
  const url=dom+'/api/v2/student/lessons/'+id+'?viewId='+view;
  const r=await fetch(url,{redirect:'manual'});
  guard([401,403].includes(r.status),'ANON');replies.push(r.status);await r.body?.cancel();
 }
 console.log('VERIFIED '+JSON.stringify({id,views:spec.slice(1,3),pdfHashes:6,protectedAnswers:3,ice:1,vrUnchanged:true,videoMatchesBoth:true,descriptionsMatchBoth:true,canonicalHash:sha(raw),descriptionSha256:sha(entry.description),preparedVersion:projection.pointer.current.version,currentHash:projection.pointer.current.sha256,anonymousLessonStatus:replies}));
}
guard(glob.pointer.current.version===published.Y5E7.global&&glob.pointer.previous.version===published.Y5E6.global,'LATEST_GLOBAL');
const beforeSecond=JSON.parse(await kv(models,vkey('global',glob.pointer.previous.version))).payload;
guard(sha(stable(beforeSecond))===glob.pointer.previous.sha256,'OLD_GLOBAL');
for(const view of views)beforeSecond.catalogues[view].lessons.find(q=>q.lessonId==='Y5E7').description=input.Y5E7.description;
guard(stable(beforeSecond)===stable(glob.payload),'GLOBAL_CHANGE');
console.log('PASS Current catalogue, production routes, both video variants, all target documents and retained VR materials.');
const materials=new Map();
const scoped={global:{kind:'prepared-global-read-model',lessonToViews:{},catalogues:Object.fromEntries(views.map(v=>[v,{lessons:[]}]))},models:{}};
for(const spec of included){
 const {p,id}=await snapshot(spec);scoped.global.lessonToViews[id]=glob.payload.lessonToViews[id];
 for(const v of views){
   const {lessonId,title,displayLessonId,description,order}=glob.payload.catalogues[v].lessons.find(q=>q.lessonId===id);
   scoped.global.catalogues[v].lessons.push({lessonId,title,displayLessonId,description,order});
 }
 for(const [i,row] of p.resources.entries()){
   const key=id+'-'+i+'.pdf', file=input[id].files.find(f=>f.fn===row.displayName);
   if(file){
    const resp=await fetch(objectUrl(row.objectKey),{headers:auth,redirect:'error'});
    guard(resp.ok&&resp.headers.get('content-type')?.startsWith('application/pdf'),'LIVE_PDF_METADATA');
    const bytes=Buffer.from(await resp.arrayBuffer());
    guard(sha(bytes)===file.hash,'LIVE_PDF_BYTES');
    materials.set(key,{body:bytes,writeHttpMetadata(h){h.set('content-type',resp.headers.get('content-type'))}});
   }
   row.objectKey=key;
 }
 scoped.models[id]=p;
}
guard(materials.size===12,'ALL');
const {checkDelivery}=await import('./check-delivery.mjs');await checkDelivery(scoped,materials);