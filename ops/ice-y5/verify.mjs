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
 guard((active&&sha(js)==='a71119e0dfca2cb57d20b95a9870fc4683b8c93bcf94bba39b58429d1b87777f')||sha(js)===oldFrontend,'UNKNOWN_FRONTEND');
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
const names={
  "Y5E2": {
    "description": "Why does the same pier feel exciting at midday and eerie at dusk? Follow Bea to an empty ticket booth and listen for the tiny sound that changes everything.\n\nIn class, open the Settings ICE Sheet. Read pages 1–10 of The Last Light at Larkspur Station and choose one ending. Answer the questions in class. How do the mist, sounds and light change the way the station feels?\n\nFor homework, compare two descriptions of Gull Harbour. Choose a view and write five to seven sentences that capture one moment.",
    "files": [
      "Homework Y5T1E01 Settings Homework.pdf",
      "Answer Pack Homework Y5T1E01 Settings.pdf",
      "ICE Y5T1E01 Settings.pdf",
      "Answer Pack ICE Y5T1E01 Settings.pdf"
    ]
  },
  "Y5E3": {
    "description": "How can mist swallow a village? In class, open the Figures of Speech ICE Sheet. It contains the whole story of The Last Light at Larkspur Station and all the questions. Read along with your teacher and stop at each ICE task.\n\nUse clues from the story to explain why the station feels mysterious. Spot similes, metaphors and personification, then choose an ending and explain your choice.\n\nFor homework, use figures of speech to bring a fair on the pier to life.",
    "files": [
      "Homework Y5T1E02 Figures of Speech Homework.pdf",
      "Answer Pack Homework Y5T1E02 Figures of Speech.pdf",
      "Homework Y5T1E02 Figures of Speech 11+ Homework.pdf",
      "Answer Pack Homework Y5T1E02 Figures of Speech 11+.pdf",
      "ICE Y5T1E02 Figures of Speech.pdf",
      "Answer Pack ICE Y5T1E02 Figures of Speech.pdf"
    ]
  },
  "Y5E20": {
    "files": [
      "Homework Y5T2E17 Modal Verbs Homework.pdf",
      "Answer Pack Homework Y5T2E17 Modal Verbs.pdf"
    ]
  }
};
import fs from 'node:fs';
const job='ops/ice-y5/';
const input=JSON.parse(fs.readFileSync(job+'request.json','utf8'));
const included=specs.filter(([id])=>id!=='Y5E20'||input[id]);
guard(input.Y5E2&&input.Y5E3&&included.length===Object.keys(input).length,'RELEASE_SCOPE');
const pick=(c,id,i)=>id==='Y5E3'&&i>=4?c.core.homeworks[1][slot(i)]:pairAt(c,id,Math.floor(i/2))[slot(i)];
const newIce=(id,i)=>id==='Y5E2'?i>=2:id==='Y5E3'?i>=4:false;
for(const [id] of included){
 const records=input[id].files;
 guard(records.length===names[id].files.length&&records.every((f,i)=>f.fn===names[id].files[i]&&/^[a-f0-9]{64}$/.test(f.hash)),'FILENAMES');
 for(const [i,f]of records.entries())guard(newIce(id,i)?f.parts?.length>0&&!original[id].some(([,hash])=>hash===f.hash):!f.parts&&original[id][i][1]===f.hash,'PDF_SET');
}
const vkey=(scope,version)=>'rm:v1:scope:'+encode(scope)+':version:'+encode(version);
async function inspectPublished(spec,report){
 const {id,canonical:c,p,projection,key}=await snapshot(spec);
 const entry=input[id],prev=projection.pointer.previous;
 guard(prev.sha256===entry.before[1],'PARENT');
 const old=JSON.parse(await kv(models,vkey(key,prev.version))).payload;
 guard(sha(stable(old))===prev.sha256,'PRIOR');
 const prior=structuredClone(old);
 const files=entry.files;
 const seen=new Set();
 if(id!=='Y5E20'){
  guard(c.description===names[id].description&&p.description===c.description,'DESCRIPTION');
  prior.description=c.description;
  for(const view of views){
   guard(report.payload.catalogues[view].lessons.find(row=>row.lessonId===id).description===c.description,'LISTING');
  }
  guard(c.core.homeworks.length===2,'PAIRS');
 }
 for(const [i,f]of files.entries()){
  const q=pick(c,id,i);
  guard(q?.displayName===f.fn&&!seen.has(q.r2Key),'FILES');
  seen.add(q.r2Key);
  const rows=p.resources.filter(r=>r.objectKey===q.r2Key);
  guard(rows.length===1&&rows[0].displayName===f.fn,'MAPPING');
  checkAccess(rows[0],i,id);
  const index=p.resources.indexOf(rows[0]);
  if(id==='Y5E3'&&i>=4){
   guard(index===prior.resources.length,'NEW_ICE_INDEX');
   const model=prior.resources.find(r=>r.type===rows[0].type&&r.presentationGroup==='core-homework');
   guard(stable({...model,objectKey:q.r2Key,displayName:q.displayName})===stable(rows[0]),'APPENDED_META');
   prior.resources.push(rows[0]);prior.resourceCount++;
  }else{
   const r=prior.resources[index];
   if(newIce(id,i)){
    guard(!stable(p).includes(r.objectKey)&&!stable(c).includes(r.objectKey)&&!stable(c).includes(r.displayName),'OLD_READING');
    await download(r.objectKey,original[id][i][1]);r.objectKey=q.r2Key;
   }
   r.displayName=q.displayName;
  }
  await download(q.r2Key,f.hash);
 }
 guard(stable(prior)===stable(p),'NON_TARGET_PROJECTION_CHANGED');
 for(const view of views){
  const response=await fetch(dom+'/api/v2/student/lessons/'+id+'?viewId='+view,{redirect:'manual'});
  guard(response.status===401||response.status===403,'SIGNED_OUT_ACCESS');await response.body?.cancel();
 }
 console.log('VERIFIED '+JSON.stringify({id,pdfHashes:files.length,protected:files.length/2,ice:id==='Y5E20'?0:1,preLessonAndVRUnchanged:true,videoUnchanged:true,preparedVersion:projection.pointer.current.version,canonicalHash:sha(stable(c)),currentHash:projection.pointer.current.sha256}));
}
guard(await surface(),'FRONTEND');
for(const spec of included)await inspectPublished(spec,glob);
const previousGlobal=glob.pointer.previous;
const oldGlobal=JSON.parse(await kv(models,vkey('global',previousGlobal.version))).payload;
guard(sha(stable(oldGlobal))===previousGlobal.sha256,'OLD_CATALOGUE');
for(const id of ['Y5E2','Y5E3'])for(const view of views){
 const row=oldGlobal.catalogues[view].lessons.find(r=>r.lessonId===id);
 guard(sha(row.description)===oldDescription[id],'CATALOGUE_BEFORE');row.description=names[id].description;
}
guard(stable(oldGlobal)===stable(glob.payload),'CATALOGUE_DRIFT');
console.log('PASS All target materials and both views verified. All other global catalogue data unchanged.');
// Prepare only presentation fields for browser tests. No account, object URLs, object IDs, videos or private keys.
const summaries=[];
for(const spec of included){
 const {p,id}=await snapshot(spec);
 for(const [index,viewId] of views.entries()){
  const rows=p.resources.filter(row=>row.presentationGroup==='core-homework'||(index===1&&row.presentationGroup==='elevenplus-homework')).filter(row=>input[id].files.some(f=>f.fn===row.displayName));
  const resources=rows.map(({displayName,protected:isProtected,type,presentationScopes,presentationGroup},i)=>({resourceId:'demo-'+i,displayName,type,protected:isProtected===true,presentationScopes,presentationGroup}));
  guard(resources.length===(id==='Y5E20'?2:id==='Y5E3'&&index===1?6:4),'DEMO_COUNT');
  summaries.push({viewId,lessonId:id,displayLessonId:spec[1+index],title:spec[3],resources});
 }
}
fs.writeFileSync('ops/ice-y5/fixtures.json',JSON.stringify(summaries));
