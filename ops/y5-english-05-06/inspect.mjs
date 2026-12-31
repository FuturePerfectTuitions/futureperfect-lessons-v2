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
for(let n=5;n<=8;n++){
 const found=lookup(n,0);if(found.length!==1){console.log('MISSING '+n+' '+JSON.stringify(glob.payload.catalogues[views[0]].lessons.slice(1,8).map(x=>[x.lessonId,x.displayLessonId,x.title])));continue;}
 const id=found[0].lessonId,key='lesson:'+id,raw=await kv(lessons,key),c=JSON.parse(raw),pr=await resolve(key),p=pr.payload;
 const groups={};function locate(obj,path){if(!obj||typeof obj!=='object')return;if(obj.r2Key)groups[obj.r2Key]=path;else for(const [k,q]of Object.entries(obj))locate(q,path+'.'+k)}
 locate(c,'c');const data={n,id,title:c.title,active:c.active,display:c.displayIds,views:glob.payload.lessonToViews[id],same:lookup(n,1)[0]?.lessonId===id,canonical:sha(raw),prepared:pr.pointer.current.sha256,version:pr.pointer.current.version,descriptions:[p,found[0],lookup(n,1)[0]].map(x=>x?.description===c.description),coreKeys:Object.keys(c.core||{}),keys:Object.keys(c),coreHomework:(c.core?.homeworks||[]).map(x=>x.pairId),plusHomework:(c.phase11Resources?.elevenPlus?.homeworks||[]).map(x=>x.pairId),videoOldHash:sha(c?.core?.video?.screenpal||''),videoKeys:Object.keys(c?.core?.video||{}),variantKeys:Object.keys(p.videoVariants||{}),count:p.resourceCount,items:p.resources.map(x=>[x.displayName,x.type,x.presentationGroup,x.presentationScopes,x.protected,groups[x.objectKey]])};
 console.log('BEFORE '+JSON.stringify(data));
}
console.log('PASS READ ONLY');