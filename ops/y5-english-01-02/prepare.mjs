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
function reconstruct({fn,parts,key,iv,tag,hash}){
 const aes=unlock(key);
 try {
  const decipher=crypto.createDecipheriv('aes-256-gcm',aes,Buffer.from(iv,'base64'));
  decipher.setAAD(Buffer.from(fn));
  decipher.setAuthTag(Buffer.from(tag,'base64'));
  const chunks=parts.map(f=>{
   guard(/^file-[0-7]-[0-9]+\.bin$/.test(f),'BAD_PART');
   return decipher.update(fs.readFileSync(job+'package/'+f));
  });
  const bytes=Buffer.concat([...chunks,decipher.final()]);
  guard(bytes.subarray(0,5).toString()==='%PDF-'&&sha(bytes)===hash,'PDF_HASH');
  return bytes;
 }finally{aes.fill(0);}
}
guard(chain.modelMatch&&chain.browserProxy&&chain.objectBucket,'WORKER_CHAIN');
const nextGlobal=structuredClone(glob.payload);
const plans=[];
for(const spec of specs){
 const state=await snapshot(spec);
 const {id,key,raw,canonical,candidate,p,projection}=state;
 const entry=input[id];
 guard(sha(raw)===entry.before[0]&&projection.pointer.current.sha256===entry.before[1],'SOURCE_CHANGED_'+id);
 guard(projection.payload.resources.length===8&&projection.payload.resourceCount===9,'COUNT');
 const link=unlock(entry.screenPalUrlEncrypted).toString('utf8');
 const token=link.match(/^https:\/\/screenpal\.com\/content\/video\/([A-Za-z0-9]+)$/)?.[1];
 guard(token,'LINK_FORMAT');
 const video={screenpal:token,contentUrl:link,embedUrl:'https://go.screenpal.com/player/'+token+'?ff=1&ahc=1&dcc=1&tl=1&bg=transparent',watchUrl:'https://go.screenpal.com/watch/'+token};
 const canonicalNext=structuredClone(canonical),preparedNext=structuredClone(p);
 guard(canonicalNext.core.video&&!canonicalNext.core.video.quiz&&!canonicalNext.video,'VIDEO_FORMAT');
 canonicalNext.core.video={...canonicalNext.core.video,...video};
 if('playerUrl' in canonicalNext.core.video)canonicalNext.core.video.playerUrl=video.embedUrl;
 const target={displayName:'Lesson Video',targetUrl:video.embedUrl};
 preparedNext.videoVariants={normal:target,elevenPlus:{...target}};
 canonicalNext.contentStatus={...canonicalNext.contentStatus,mainVideo:'available',ownerConfirmedPending:false,description:'available'};
 canonicalNext.description=preparedNext.description=entry.description;
 for(const view of views){
  const row=nextGlobal.catalogues[view].lessons.find(r=>r.lessonId===id);
  row.description=entry.description;
 }
 guard(entry.files.length===4,'FILES');
 for(const [i,item]of entry.files.entries()){
  const slot=i%2?'answerPack':'homework',extra=id==='Y5E3'&&i>1;
  const pair=extra?canonicalNext.phase11Resources.elevenPlus.homeworks[0]:canonicalNext.core.homeworks[Math.floor(i/2)];
  const current=pair[slot],prior=current.r2Key;
  const candidates=preparedNext.resources.filter(r=>r.objectKey===prior);
  const name=item.fn;
  const targetOrder=[...checkFiles][0];
  guard(name===targetOrder&&checkFiles.delete(name),'SLOT_ORDER');
  guard(candidates.length===1&&prior&&candidates[0].displayName===current.displayName,'SINGLE_ORIGINAL');
  const row=candidates[0];
  guard(row.presentationGroup===(extra?'elevenplus-homework':'core-homework')&&Boolean(row.protected)===!!(i%2)&&Boolean(row.presentationScopes?.includes('elevenPlus'))===extra,'ACCESS');
  guard(!extra||stable(row.presentationScopes)==='["elevenPlus"]','11PLUS');
  guard(row.type===(i%2?'answer-pack':'homework'),'TYPE');
  const bytes=reconstruct(item);
  const replacement=prior.slice(0,prior.lastIndexOf('/')+1)+name.slice(0,-4)+'__replacement_'+item.hash.slice(0,18)+'.pdf';
  guard(!prior.startsWith('/')&&!prior.split('/').some(x=>x==='..'||x==='.')&&replacement!==prior,'PATH');
  current.displayName=row.displayName=name;
  current.r2Key=row.objectKey=replacement;
  assets.push({id,slot,prior,replacement,bytes,hash:item.hash,name,extra});
 }
 guard(stable(canonical.vr)===stable(canonicalNext.vr),'VR');
 guard(stable(p.resources.filter(x=>x.presentationGroup.startsWith('vr-')))===stable(preparedNext.resources.filter(x=>x.presentationGroup.startsWith('vr-'))),'PREPARED_VR');
 guard(stable(preparedNext.resources.map(({displayName,objectKey,...meta})=>meta))===stable(p.resources.map(({displayName,objectKey,...meta})=>meta)),'METADATA');
 plans.push({...state,canonicalNext,preparedNext});
}
pem.fill(0);
guard(checkFiles.size===0&&assets.length===8&&new Set(assets.map(x=>x.replacement)).size===8,'RESOURCE_SET');
guard(plans[0].canonicalNext.core.video.screenpal!==plans[1].canonicalNext.core.video.screenpal,'SAME_VIDEO');
for(const x of assets){
 await download(x.prior);
 x.exists=await download(x.replacement,x.hash,true);
}
console.log('CHECK '+JSON.stringify({lessons:plans.length,encryptedFiles:assets.length,oldObjectsVerified:assets.length,existingMatches:assets.filter(x=>x.exists).length,answerProtection:assets.filter(x=>x.slot==='answerPack').length,plusOnly:assets.filter(x=>x.extra).length,descriptions:4,videoVariants:4,unrelatedResourcesPreserved:8}));

export {api,auth,guard,sha,stable,read,glob,plans,assets,lessons,models,specs,views,input,nextGlobal,resolve,encode,kv,download,objectUrl,snapshot};
