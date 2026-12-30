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
 ['Y5E3','Y5T1E02','Y5T1EE02','Figures of Speech and comprehension']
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
function category(s){
 const t=String(s??'');
 const words=['descript','settings','atmosphere','mandatory','reading','cogston','figure','speech','comprehension','vocab','11plus','11+','creative','writing','vrh','vrp','answer','homework','Y5T1EE01','Y5T1EE02','Y5T1E01','Y5T1E02','Y5E3','Y5E2'];
 return words.filter(w=>t.toLowerCase().includes(w.toLowerCase()));
}
function inspect(o) {
 const {id,raw,canonical:c,p,projection}=o;
 const result={id,canonicalHash:sha(raw),projectionHash:projection.pointer.current.sha256,corePairs:c.core.homeworks.length,extendedPairs:c.phase11Resources?.elevenPlus?.homeworks?.length||0,otherPairs:c.phase11OtherResources?.elevenPlus?.length||0,preparedResources:p.resources.length,resourceCount:p.resourceCount,variants:Object.keys(p.videoVariants||{}).filter(k=>['normal','elevenPlus'].includes(k)),video:['root','core'].filter(x=>x==='core'?c.core.video:c.video),quiz:Boolean(c.core.video?.quiz||c.video?.quiz),matchesDescription:c.description===p.description};
 console.log('LESSON '+JSON.stringify(result));
 function pairRows(section,pairs) {
  for(const [i,pair]of (pairs||[]).entries()){
    for(const type of ['homework','answerPack']){
      const q=pair[type];
      const rs=p.resources.filter(v=>v.objectKey===q?.r2Key);
      console.log('PAIR '+JSON.stringify({id,section,i,type,fields:['displayName','r2Key','resourceId','sha256','sizeBytes','originalFileName'].filter(k=>q&&Object.hasOwn(q,k)),tags:category(q?.displayName),matches:rs.length,visibleNameMatches:rs[0]?.displayName===q?.displayName,protected:!!rs[0]?.protected,scoped:rs[0]?.presentationScopes?.includes('elevenPlus')||false}));
    }
  }
 }
 pairRows('core',c.core.homeworks);pairRows('plus',c.phase11Resources?.elevenPlus?.homeworks);
 let counts={};for(const r of p.resources){
  const k=['core-homework','elevenplus-homework','vr-homework','vr-prelesson','elevenplus-other','core-other','elevenplus-cumulative'].includes(r.presentationGroup)?r.presentationGroup:'other';
  counts[k]=(counts[k]||0)+1;
 }
 console.log('GROUPS '+id+' '+JSON.stringify(counts));
}
for(const spec of specs)inspect(await snapshot(spec));
