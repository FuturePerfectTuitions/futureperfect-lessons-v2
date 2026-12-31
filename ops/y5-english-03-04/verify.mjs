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

const published={"Y5E4":{"prepared":"video-y5t1e03-1798704035038-b18851b2acc2cd1f43","digest":"c2d5c064f603783a0921f163b09cffbd4a537430f2c22259133e1a9535934a5b","global":"video-desc-y5t1e03-1798704035963-be7f03581658f9410c"},"Y5E5":{"prepared":"video-y5t1e04-1798704066497-c666c0623c525920ec","digest":"d22e1a90ea5aacd22901728900930a7e695f5a8d5b251be611e1c28461784d3d","global":"video-desc-y5t1e04-1798704067628-fa4ee6377fcc33490c"}};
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
guard(glob.pointer.current.version===published.Y5E5.global&&glob.pointer.previous.version===published.Y5E4.global,'LATEST_GLOBAL');
const beforeSecond=JSON.parse(await kv(models,vkey('global',glob.pointer.previous.version))).payload;
guard(sha(stable(beforeSecond))===glob.pointer.previous.sha256,'OLD_GLOBAL');
for(const view of views)beforeSecond.catalogues[view].lessons.find(q=>q.lessonId==='Y5E5').description=input.Y5E5.description;
guard(stable(beforeSecond)===stable(glob.payload),'GLOBAL_CHANGE');
console.log('PASS Current catalogue, production routes, both video variants, all target documents and retained VR materials.');
// Prepare only presentation fields for browser tests. No account, object URLs, object IDs, videos or private keys.
const summaries=[];
for(const spec of included){
 const {p,id}=await snapshot(spec);
 for(const [index,viewId] of views.entries()){
  const rows=p.resources.filter(row=>row.presentationGroup==='core-homework'||(index===1&&row.presentationGroup==='elevenplus-homework')).filter(row=>input[id].files.some(f=>f.fn===row.displayName));
  const resources=rows.map(({displayName,protected:isProtected,type,presentationScopes,presentationGroup},i)=>({resourceId:'demo-'+i,displayName,type,protected:isProtected===true,presentationScopes,presentationGroup}));
  guard(resources.length===(index===1?6:4),'DEMO_COUNT');
  summaries.push({viewId,lessonId:id,displayLessonId:spec[1+index],title:spec[3],resources});
 }
}
fs.writeFileSync('ops/y5-english-03-04/fixtures.json',JSON.stringify(summaries));
