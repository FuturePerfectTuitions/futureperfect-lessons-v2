// Allow at least 75 seconds after the initial production readback.
const earliest=Date.parse('2026-12-30T17:30:43Z');
if(Date.now()<earliest)await new Promise(resolve=>setTimeout(resolve,earliest-Date.now()));
console.log('PROOF Independent readback time '+new Date().toISOString());
import {createHash} from 'node:crypto';
const api='https://api.cloudflare.com/client/v4/accounts/'+process.env.CLOUDFLARE_ACCOUNT_ID;
const auth={Authorization:'Bearer '+process.env.CLOUDFLARE_API_TOKEN};
const sha=s=>createHash('sha256').update(s).digest('hex');
const sort=o=>Array.isArray(o)?o.map(sort):o&&typeof o==='object'?Object.fromEntries(Object.keys(o).sort().map(k=>[k,sort(o[k])])):o;
const stable=o=>JSON.stringify(sort(o))??'undefined';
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
import fs from 'node:fs';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
const job='ops/y5-english-01-02/';
const input=JSON.parse(fs.readFileSync(job+'request.json','utf8'));
const pem=execFileSync('openssl',['enc','-d','-aes-256-cbc','-salt','-pbkdf2','-iter','200000','-in','.github/secure-transfer/l3t1m02/private.pem.enc','-pass','env:CLOUDFLARE_API_TOKEN'],{stdio:['ignore','pipe','ignore']});
const unlock=enc=>crypto.privateDecrypt({key:pem,padding:crypto.constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},Buffer.from(enc,'base64'));
const checkFiles=new Set(['FPT-Y5T1E01-Settings-Homework.pdf','FPT-Y5T1E01-Settings-Answers.pdf','FPT-Y5T1E01-Reading.pdf','FPT-Y5T1E01-Reading-Answers.pdf','FPT-Y5T1E02-Figures-Homework.pdf','FPT-Y5T1E02-Figures-Answers.pdf','FPT-Y5T1E02-11Plus-Homework.pdf','FPT-Y5T1E02-11Plus-Answers.pdf']);
const assets=[];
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
for(const spec of specs){
 const record=await snapshot(spec);
 const {id,raw,canonical:c,p,projection}=record;
 const entry=input[id];
 guard(sha(raw)!==entry.before[0]&&projection.pointer.previous.sha256===entry.before[1],'SOURCE');
 guard(p.resources.length===8&&p.resourceCount===9,'RESOURCE_COUNT');
 const link=unlock(entry.screenPalUrlEncrypted).toString('utf8');
 const token=link.match(/^https:\/\/screenpal\.com\/content\/video\/([A-Za-z0-9]+)$/)?.[1];
 guard(token&&c.core.video.screenpal===token&&c.core.video.contentUrl===link,'VIDEO');
 const embed='https://go.screenpal.com/player/'+token+'?ff=1&ahc=1&dcc=1&tl=1&bg=transparent';
 guard(c.core.video.embedUrl===embed&&p.videoVariants?.elevenPlus.targetUrl===embed&&p.videoVariants?.normal.targetUrl===embed,'EMBED');
 guard(c.description===entry.description&&p.description===entry.description,'DESCRIPTION');
 const prev=projection.pointer.previous;
 const old=JSON.parse(await kv(models,'rm:v1:scope:'+encode(record.key)+':version:'+encode(prev.version)));
 guard(sha(stable(old.payload))===entry.before[1],'PRIOR');
 const rows=old.payload.resources;
 guard(stable(rows.filter(x=>x.presentationGroup.startsWith('vr-')))===stable(p.resources.filter(x=>x.presentationGroup.startsWith('vr-'))),'VR');
 for(const view of views){
  const m=glob.payload.catalogues[view].lessons.find(r=>r.lessonId===id);
  guard(m.description===entry.description,'DETAIL');
  const response=await fetch('https://lessons.futureperfect.education/api/v2/student/lessons/'+id+'?viewId='+view,{redirect:'manual'});
  guard(response.status===401||response.status===403,'PUBLIC_ACCESS');
  await response.body?.cancel();
 }
 for(const [i,item] of entry.files.entries()){
  const extra=id==='Y5E3'&&i>1;
  const pair=extra?c.phase11Resources.elevenPlus.homeworks[0]:c.core.homeworks[Math.floor(i/2)];
  const current=pair[i%2?'answerPack':'homework'];
  guard(current.displayName===item.fn&&checkFiles.delete(item.fn),'FILENAME');
  const matching=p.resources.filter(r=>r.objectKey===current.r2Key&&r.displayName===item.fn);
  guard(matching.length===1,'CURRENT_PDF');
  const m=matching[0],idx=p.resources.indexOf(m),o=rows[idx];
  const meta=({displayName,objectKey,...fields})=>fields;
  guard(stable(meta(m))===stable(meta(o))&&Boolean(m.protected)===!!(i%2)&&Boolean(m.presentationScopes?.includes('elevenPlus'))===extra,'PERMISSION');
  guard(!p.resources.some(r=>r.objectKey===o.objectKey||r.displayName===o.displayName),'OBSOLETE');
  await download(m.objectKey,item.hash);
  await download(o.objectKey);
 }
 console.log('PROOF '+JSON.stringify({id,standard:spec[1],elevenPlus:spec[2],video:true,catalogues:2,pdfHashes:4,protectedAnswerKeys:2,additional11plusFiles:id==='Y5E3'?2:0,VR:'unchanged',originals:'retained off active lesson',signedOut:'blocked'}));
}
pem.fill(0);
guard(checkFiles.size===0,'PDF_COVERAGE');
