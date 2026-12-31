import {createStudentRuntime} from '../../pinned/rebuild/student/src/lib/runtime.mjs';
import {issueSessionToken} from '../../pinned/rebuild/shared/auth/auth-core.mjs';
import {opaqueAccessScopeId} from '../../pinned/rebuild/student/src/lib/access-scope.mjs';
import {pointerKey,versionKey,sha256Hex,stableStringify} from '../../pinned/rebuild/student/src/lib/read-model-resolver.mjs';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
const root='ops/y5-english-05-06/';
const payloads=JSON.parse(fs.readFileSync(root+'clean-data.json','utf8'));
const input=JSON.parse(fs.readFileSync(root+'input.json','utf8'));
const guard=(ok,msg)=>{if(!ok)throw Error('CHECK_'+msg)};
class KV{map=new Map();async get(k,o){const v=this.map.get(k);return o?.type==='json'&&typeof v==='string'?JSON.parse(v):v??null;}put(k,v){this.map.set(k,v);}}
const store=new KV();
async function publish(scope,payload,version){const sha256=await sha256Hex(stableStringify(payload));store.put(versionKey(scope,version),JSON.stringify({schemaVersion:1,kind:'prepared-read-model-envelope',scope,version,sha256,payload}));store.put(pointerKey(scope),JSON.stringify({schemaVersion:1,kind:'prepared-read-model-pointer',scope,current:{version,sha256},previous:null}));}
const origin='https://test.invalid',rand=()=>randomBytes(36).toString('hex');
const cfg={AUTH_SIGNING_SECRET:rand(),ACCESS_SCOPE_SECRET:rand(),ALLOWED_ORIGINS:origin,READ_MODELS_KV:store};
const secret=rand(),issued=await issueSessionToken({secret:cfg.AUTH_SIGNING_SECRET,userId:'demo-english',now:Date.now()});
const scopeId=await opaqueAccessScopeId('demo-english',cfg.ACCESS_SCOPE_SECRET);
const cookie='fpt_session='+issued.token;
const answer=async({resource,answerPack})=>Response.json({name:resource.displayName,answerPack});
const runtime=createStudentRuntime({deliverVideo:async({resource})=>Response.json({name:resource.displayName,match:resource.targetUrl===origin+'/watch'}),deliverResource:answer,checkRateLimit:async()=>({allowed:true}),validateCurrentPassword:async({password})=>password===secret,recordFailedAttempt:async()=>{},clearFailedAttempts:async()=>{}});
const call=(path,body)=>runtime.fetch(new Request(new URL(path,origin),{headers:{cookie,origin,...(body?{'Content-Type':'application/json'}:{})},...(body?{method:'POST',body:JSON.stringify(body)}:{})}),cfg);
await publish('global',payloads.global,'g1');
let count=0;const fixtures=[];
for(const [lessonId,model]of Object.entries(payloads.models)){
 await publish('lesson:'+lessonId,model,'m'+lessonId);
 for(const [index,viewId] of ['english-year5','english-year5-11plus'].entries()){
  const view={viewId,subject:'english',current:true,label:'Year 5',group:'current',catalogueAvailable:true,lockedPreview:false};
  const stage=async state=>publish('access:'+scopeId,{kind:'prepared-access-read-model',scopeId,snapshot:{account:{status:'active',trial:false},views:[view],lessonAccess:{[lessonId]:state}}},'a'+ ++count);
  const path='/api/v2/student/lessons/'+lessonId;
  const query='?viewId='+viewId;
  const detail=async()=>{const q=await call(path+query);guard(q.status===200,'DETAIL_'+q.status);return q.json()};
  await stage({core:true,vr:false});
  const data=await detail(),entry=input[lessonId];
  const docs=data.resources.filter(r=>r.type!=='video');
  guard(data.lesson.description===entry.description&&data.resources.length===(index?7:5),'PUPIL_RESPONSE');
  guard(docs.every(r=>entry.files.find(f=>r.displayName===f.fn)&&(index||!r.displayName.includes('11+'))),'STREAM');
  for(const r of data.resources){
   const open=path+'/resources/'+r.resourceId+'/open'+query;
   const res=await call(open);let url;
   if(r.protected){
    guard(res.status===405&&(await call(open,{password:'invalid-example'})).status===401,'ANSWER_PROTECTED');
    const unlocked=await call(open,{password:secret});guard(unlocked.ok,'ANSWER_OPEN_'+unlocked.status);
    url=(await unlocked.json()).viewerUrl;
   }else{
    guard(res.status===302,'REDIRECT_'+res.status);url=res.headers.get('location');
   }
   guard(url,'NO_DESTINATION');
   const delivery=await call(url);guard(delivery.status===200,'DELIVERY_'+delivery.status);
   const result=await delivery.json();guard(result.name===r.displayName&&(r.type==='video'?result.match:result.answerPack===r.protected),'RESOURCE');
  }
  fixtures.push({lessonId,viewId,title:data.lesson.title,displayLessonId:data.lesson.displayLessonId,resources:docs.map((r,i)=>({...r,resourceId:'demo-'+i}))});
  await stage({core:true,vr:true});
  guard((await detail()).resources.length===data.resources.length+4,'VR');
  await stage({blocked:true,core:true,vr:true});const locked=await detail();
  guard(locked.resources.length===0&&!locked.lesson.open,'BLOCKED');
  console.log('PASS Student runtime '+data.lesson.displayLessonId+' full='+docs.length+' video=1, password prompts, invalid rejection, valid access, document delivery selection, optional VR and locked access');
 }
}
fs.writeFileSync(root+'fixtures.json',JSON.stringify(fixtures));
