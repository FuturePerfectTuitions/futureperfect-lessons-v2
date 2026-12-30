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
const specs=[
 ['Y5E2','Y5T1E01','Y5T1EE01','Descriptive Writing Settings and Atmosphere'],
 ['Y5E3','Y5T1E02','Y5T1EE02','Figures of Speech and comprehension'],
 ['Y5E20','Y5T2E17','Y5T2EE17','Modal Verbs']
];
const views=['english-year5','english-year5-11plus'];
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
const original={"Y5E2": [["FPT-Y5T1E01-Settings-Homework.pdf", "55b4bef31eab11ebd0929171b330bba7488f7ac5b3b0e47bc87b6e519dfba579"], ["FPT-Y5T1E01-Settings-Answers.pdf", "c5b789ec65c690652d9d44f5a9106f89c681824336635fcbc34e27eeb9cff5fd"], ["FPT-Y5T1E01-Reading.pdf", "0d1ca1c8efb95c0b63f0f9a0533732714b3b6129f9b8b045c869469548d3cd76"], ["FPT-Y5T1E01-Reading-Answers.pdf", "71844048c799bf1a501233609771ab546e4610cdbf06bacfdf591e7d3f7ed6a6"]], "Y5E3": [["FPT-Y5T1E02-Figures-Homework.pdf", "0453ac0b540925979ae8f072a6095d3680ae19427cbe100f062c0923e42b2468"], ["FPT-Y5T1E02-Figures-Answers.pdf", "25b2f03681bc87182c025f2073f8c57eb6963a5e23c56132e9821a2ba4967de0"], ["FPT-Y5T1E02-11Plus-Homework.pdf", "159b289d78c11043889898c68cc05ec68f649b17ae15fb29076bb9f320773fe4"], ["FPT-Y5T1E02-11Plus-Answers.pdf", "5c11632e7ba2568dd7a76fb49a083f5cc27d71dcd7570c68de6ece494818b784"]], "Y5E20": [["FPT-Y5T2E17-Modal-Verbs-Homework.pdf", "a73bff4d773fd931289380709e72eb1f94dcaedfe7a3e4c2a92e7726ea2ce051"], ["FPT-Y5T2E17-Modal-Verbs-Answers.pdf", "4ae971034d318ff38d4c6894c6fba98b48755f1f005c47c80f1f9224e8543fba"]]};
const oldDescription={"Y5E2": "da61b046fe46b0f5b6c9ccfc4e5e4464ddbece0f0b5a97286b0f963132d3fa9c", "Y5E3": "eb53c2232e60ab9784a0b6f228cd16e0182d7129ff8503a741e16137687d26fb"};
const oldProjectionVersion={"Y5E2": "english-y5-01-02-52802641235-1-b9ed9b4908f9628b1f", "Y5E3": "english-y5-01-02-52802641235-1-4fecfc8a4ae7c5af2a"};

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
guard(chain.modelMatch&&chain.browserProxy&&chain.objectBucket,'WORKER_CHAIN');
const dom='https://lessons.futureperfect.education';
const oldFrontend='2618ef61d71f13eb7daec4622344c046447701ba47f2b34049f7d55152e5d210';
async function surface(){
 const headers={'Cache-Control':'no-cache'};
 const html=await fetch(dom+'/?iceCheck='+Date.now(),{headers,redirect:'manual'});
 guard(html.ok,'LIVE_INDEX');
 const paths=[...(await html.text()).matchAll(/<script[^>]+src=['"]([^'"]+)['"]/gi)].map(x=>new URL(x[1],dom)).filter(url=>url.origin===dom&&/^\/assets\/portal-[\w-]+\.js$/.test(url.pathname));
 guard(paths.length===1,'LIVE_SCRIPT');
 const core=await fetch(paths[0],{headers,redirect:'manual'});guard(core.ok,'LIVE_CORE');
 const js=await core.text();
 const active=js.includes('core-ice')&&js.includes('During the lesson')&&js.includes('ICE Sheets (In-Class Exercises)');
 const service=JSON.parse(await read('/workers/scripts/'+student+'/deployments')).result.deployments[0].versions;
 guard(service.length===1&&service[0].percentage===100&&service[0].version_id==='36ac9fc0-761d-4f1e-8bc1-69f8a8324391','STUDENT_VERSION');
 guard(js.includes('data-answer=')&&js.includes('Protected Answer Pack')&&js.includes('core-prelesson')&&js.includes('elevenplus-homework')&&js.includes('VR Mastery'),'PROTECTED_UI');
 guard(active||sha(js)===oldFrontend,'UNKNOWN_FRONTEND');
 console.log('UI '+JSON.stringify({sha256:sha(js),ice:active,studentVersionMatch:true}));
 return active;
}
function pairAt(c,id,index){
 return id==='Y5E3'&&index===1?c.phase11Resources.elevenPlus.homeworks[0]:c.core.homeworks[index];
}
function checkAccess(r,i,id){
 const ap=i%2===1,plus=id==='Y5E3'&&(i===2||i===3);
 guard((r.type===(ap?'answer-pack':'homework'))&&(ap?r.protected===true:!r.protected),'PROTECTION_'+id);
 guard((r.presentationGroup===(plus?'elevenplus-homework':'core-homework'))&&stable(r.presentationScopes||['core'])===stable([plus?'elevenPlus':'core']),'SCOPE_'+id);
}
const slot=i=>i%2?'answerPack':'homework';
async function checkBefore(state){
 const {id,projection,canonical:c,p}=state;
 if(id!=='Y5E20') {
  guard(oldProjectionVersion[id]===projection.pointer.current.version&&oldDescription[id]===sha(c.description)&&p.description===c.description,'BEFORE_STATE_'+id);
  guard(c.core.homeworks.length===(id==='Y5E2'?2:1)&&p.resources.length===8&&p.resourceCount===9,'BEFORE_COUNT_'+id);
  for(const view of views)guard(glob.payload.catalogues[view].lessons.find(r=>r.lessonId===id)?.description===c.description,'CATALOGUE_'+id);
 }
 for(const [i,[name,hash]]of original[id].entries()){
  const q=pairAt(c,id,Math.floor(i/2))[slot(i)];
  const matches=p.resources.filter(r=>r.objectKey===q.r2Key);
  guard(q?.r2Key&&matches.length===1&&matches[0].displayName===q.displayName,'NOT_UNIQUE_'+id+'_'+i);
  guard(q.displayName===name||id==='Y5E20','ORIGINAL_NAME_'+id+'_'+i);
  checkAccess(matches[0],i,id);
  await download(q.r2Key,hash);
 }
}
await surface();
for(const spec of specs){
 const id=spec[0];
 try{
  const state=await snapshot(spec);
  const {canonical:c,p,raw,projection}=state;
  const first=c.core.homeworks[0];
  const fields=x=>Object.keys(x).filter(k=>/^[A-Za-z][A-Za-z0-9]{0,35}$/.test(k));
  const row=p.resources.find(r=>r.objectKey===first.homework.r2Key);
  console.log('STRUCTURE '+JSON.stringify({id,pair:fields(first),file:fields(first.homework),key:fields(first.answerPack),row:fields(row),corePairs:c.core.homeworks.length,resources:p.resources.length,resourceCount:p.resourceCount,coreScopes:row.presentationScopes,sourceMatches:first.homework.displayName===original[id][0][0],answerMatches:first.answerPack.displayName===original[id][1][0]}));
  await checkBefore(state);
  console.log('READY '+JSON.stringify({id,canonicalHash:sha(raw),projectionHash:projection.pointer.current.sha256,hashMatches:original[id].length}));
 }catch(e){console.log('HOLD '+id+' '+String(e.message).slice(0,70));if(id!=='Y5E20')process.exitCode=1;}
}
