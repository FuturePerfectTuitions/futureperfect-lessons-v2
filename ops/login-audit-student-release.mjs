// Forward-only release of the existing Student Worker. Never log binding values or credentials.
// The live module and configuration are read twice before deployment, then checked again afterwards.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const worker='fpt-portal-v2-rebuild-student-prod',browser='fpt-portal-v2-rebuild-browser-prod',shared='fpt-portal-v2-worker',host='lessons.futureperfect.education';
const account=process.env.CLOUDFLARE_ACCOUNT_ID,token=process.env.CLOUDFLARE_API_TOKEN;
if(!account||!token)throw Error('CLOUDFLARE_CREDENTIALS_REQUIRED');
const api='https://api.cloudflare.com/client/v4',base='/accounts/'+account,headers={Authorization:'Bearer '+token};
const DB='97250a54-fa91-45ad-a002-3c4566b1fc38';
const originalHash='88dd58bca6a2d6317cb7cfa2e085b779c6c1341c28d3337b248c5d3c5c520d60';
const targetHash='aa5b276eca783c5d29bc13383f3fcea1a6e287af04be9ba0fc4f6180203fad5e';
const productionVersion='1705a286-6ddc-4041-81e7-dc6092e6264a';
const browserVersion='46b70317-10c5-4896-97a9-461a576d0f5b';
const sharedVersion='267abf02-281a-4b92-af14-27af6e145246';
const baseCommit='ef215b5d7983a5b9b51a2f06cb191e0e08d984f5';
const releaseRef='refs/heads/feature/lesson-monitor-student-20270102';
const tmp=process.env.RUNNER_TEMP+'/student-login-release';
const mode=process.argv[2];
assert(['preflight','recheck','post'].includes(mode),'UNKNOWN_MODE');
assert(process.env.RUNNER_TEMP && process.env.GITHUB_ACTIONS==='true' &&
  process.env.GITHUB_REPOSITORY?.toLowerCase()==='futureperfecttuitions/futureperfect-lessons-v2' &&
  process.env.GITHUB_REF===releaseRef && process.env.GITHUB_EVENT_NAME==='push' &&
  process.env.GITHUB_RUN_ATTEMPT==='1','UNEXPECTED_RELEASE_CONTEXT');
assert(execFileSync('git',['rev-list','-1','--parents','HEAD'],{encoding:'utf8'}).trim()===
  process.env.GITHUB_SHA+' '+baseCommit,'RELEASE_PARENT_DRIFT');
if(mode!=='post')checkWindow();
function checkWindow(){
 const now=Date.now();
 assert(now>=Date.parse('2027-01-02T00:00:00Z')&&now<Date.parse('2027-01-03T00:00:00Z'),'RELEASE_WINDOW_CLOSED');
}
fs.mkdirSync(tmp,{recursive:true,mode:0o700});
async function cf(path,options={}){
 const r=await fetch(api+path,{...options,headers:{...headers,...options.headers}});if(!r.ok)throw Error('CF_API_'+r.status);
 const j=await r.json();if(!j.success)throw Error('CF_API_FAILED');return j.result;
}
function assert(condition,code){if(!condition)throw Error(code);}
const sha=b=>createHash('sha256').update(b).digest('hex');
const ordered=x=>Array.isArray(x)?x.map(ordered):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,ordered(x[k])])):x;
const same=(a,b)=>JSON.stringify(ordered(a))===JSON.stringify(ordered(b));
const normalized=b=>({name:b.name,type:b.type,...(b.type==='plain_text'?{text:b.text}:{}),...(b.type==='kv_namespace'?{namespace_id:b.namespace_id}:{}),...(b.type==='d1'?{id:b.database_id||b.id}:{}),...(b.type==='r2_bucket'?{bucket_name:b.bucket_name}:{})});
const bindingSort=x=>x.map(normalized).sort((a,b)=>a.name.localeCompare(b.name));
const origTypes={ACCESS_SCOPE_SECRET:'secret_text',ALLOWED_ORIGINS:'plain_text',AUTH_SIGNING_SECRET:'secret_text',CHECKPOINT:'plain_text',DB:'d1',DEPLOYMENT_IDENTITY:'plain_text',ENVIRONMENT:'plain_text',MATERIALS_R2:'r2_bucket',READ_MODELS_KV:'kv_namespace',STUDENT_LOGIN_ENABLED:'plain_text',STUDENTS_KV:'kv_namespace'};
const extraTypes={VR_BRIDGE_SECRET:'secret_text',VR_SPARK_SECRET:'secret_text',VR_STUDENT_RELEASE:'plain_text',VR_ACCEPTANCE_USER:'plain_text'};
async function active(n){const x=await cf(base+'/workers/scripts/'+n+'/deployments');const d=x.deployments?.[0];assert(d?.versions?.length===1&&d.versions[0]?.percentage===100,'NON_SINGLE_DEPLOYMENT');return d.versions[0].version_id;}
async function moduleHash(){
 const r=await fetch(api+base+'/workers/scripts/'+worker,{headers});assert(r.ok,'PACKAGE_UNAVAILABLE');
 const mime=r.headers.get('content-type');assert(mime,'PACKAGE_MIME_MISSING');
 fs.writeFileSync(tmp+'/package.bin',Buffer.from(await r.arrayBuffer()),{mode:0o600});
 fs.writeFileSync(tmp+'/mime.txt',mime,{mode:0o600});
 const p=execFileSync('python3',['-c',`from email.parser import BytesParser
from email.policy import default
import pathlib
import os
d=pathlib.Path(os.environ['RUNNER_TEMP'])/'student-login-release'
m=BytesParser(policy=default).parsebytes(('Content-Type: '+(d/'mime.txt').read_text()+'\\r\\nMIME-Version: 1.0\\r\\n\\r\\n').encode('latin-1')+(d/'package.bin').read_bytes())
parts=[p for p in m.iter_parts() if (p.get_filename() or p.get_param('name',header='content-disposition') or p.get_param('name'))=='index.js']
assert len(parts)==1
(d/'module.js').write_bytes(parts[0].get_payload(decode=True))`],{stdio:'pipe'});
 return sha(fs.readFileSync(tmp+'/module.js'));
}
async function topology(){
 const [sv,bv,shv,settings,bs,zones,subdomain]=await Promise.all([
  active(worker),active(browser),active(shared),
  cf(base+'/workers/scripts/'+worker+'/settings'),cf(base+'/workers/scripts/'+browser+'/settings'),
  cf('/zones?name=futureperfect.education'),
  cf(base+'/workers/scripts/'+worker+'/subdomain')
 ]);
 assert(zones.length===1,'ZONE_NOT_UNIQUE');const routes=await cf('/zones/'+zones[0].id+'/workers/routes');
 const matches=routes.filter(r=>String(r.pattern||'').toLowerCase().includes(host));
 assert(matches.length===2&&matches.some(r=>r.pattern===host+'/year4-vr/*'&&r.script==='fpt-year4-vr-foundation'),'YEAR_FOUR_ROUTE_DRIFT');
 const route=matches.filter(r=>r.pattern===host+'/*');
 assert(route.length===1&&route[0].pattern===host+'/*'&&route[0].script===browser,'PUBLIC_ROUTE_DRIFT');
 const services=bs.bindings.filter(b=>b.type==='service');assert(services.length===1&&services[0].name==='STAGING_API'&&services[0].service===worker&&services[0].environment==='production','SERVICE_BINDING_DRIFT');
 assert(settings.compatibility_date==='2026-08-20','COMPATIBILITY_DATE_DRIFT');
 assert(settings.bindings.every(b=>origTypes[b.name]===b.type||extraTypes[b.name]===b.type),'UNEXPECTED_BINDING');
 const bindings=bindingSort(settings.bindings);assert(new Set(bindings.map(b=>b.name)).size===bindings.length,'DUPLICATE_BINDING');
 const map=Object.fromEntries(bindings.map(b=>[b.name,b]));
 for(const [n,t] of Object.entries(origTypes))assert(map[n]?.type===t,'MISSING_ORIGINAL_BINDING_'+n);
 for(const n of ['VR_BRIDGE_SECRET','VR_SPARK_SECRET'])assert(map[n]?.type==='secret_text','REQUIRED_SECRET_BINDING_'+n);
 assert(map.VR_STUDENT_RELEASE?.text==='true'&&map.STUDENT_LOGIN_ENABLED?.text==='true','LIVE_FLAG_DRIFT');
 assert(map.VR_ACCEPTANCE_USER?.text==='','ACCEPTANCE_SCOPE_DRIFT');
 assert(map.DB.id===DB&&map.STUDENTS_KV.namespace_id==='c9723c8806334e4ea54d1b456d31b794'&&map.READ_MODELS_KV.namespace_id==='77b35165c8694087bc1b0515c35a7e89'&&map.MATERIALS_R2.bucket_name==='fpt-materials-dev','AUTHORITATIVE_STORAGE_DRIFT');
 assert(subdomain.enabled===true,'WORKERS_DEV_DRIFT');
 // Read-only live settings audit run 49550105910: compatibility flags [], placement {},
 // observability null, usage_model standard, limits null, no tails/logpush.
 // An empty API placement object means no placement configuration; preserve it by
 // omitting the Wrangler placement block. Any configured placement is drift.
 assert((settings.compatibility_flags||[]).length===0,'UNSUPPORTED_COMPATIBILITY_FLAGS');
 assert(settings.placement&&same(settings.placement,{}),'UNSUPPORTED_PLACEMENT');
 assert(settings.usage_model==='standard','UNSUPPORTED_USAGE_MODEL');
 assert(settings.observability==null,'UNSUPPORTED_OBSERVABILITY_DRIFT');
 assert(!settings.tail_consumers||settings.tail_consumers.length===0,'TAIL_CONSUMERS_PRESENT');
 assert(!settings.logpush,'LOGPUSH_PRESENT');
 assert(!settings.limits||Object.keys(settings.limits).length===0,'CUSTOM_LIMITS_PRESENT');
 return {sv,bv,shv,bindings,route:{pattern:route[0].pattern,script:route[0].script},service:{name:services[0].name,service:services[0].service,environment:services[0].environment},runtime:{compatibility_date:settings.compatibility_date,compatibility_flags:settings.compatibility_flags||[],placement:settings.placement||null,observability:settings.observability||null,usage_model:settings.usage_model||null,tail_consumers:settings.tail_consumers||[],limits:settings.limits||null,logpush:settings.logpush||false,subdomain},hash:await moduleHash()};
}
async function d1(sql,params=[]){const r=await cf(base+'/d1/database/'+DB+'/query',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sql,params})});assert(r.every(x=>x.success===true),'D1_QUERY_FAILED');return r[0]?.results||[];}
async function requireLoginTable(){
 const columns=await d1('PRAGMA table_info(portal_login_activity)');
 const byName=new Map(columns.map(c=>[c.name,c]));
 for(const name of ['portal_user_id_norm','first_observed_at','last_login_at','tracking_gap_at']){
  assert(byName.get(name)?.type?.toUpperCase()==='TEXT','LOGIN_TABLE_MISSING_OR_INVALID');
 }
 assert(Number(byName.get('portal_user_id_norm').pk)===1&&Number(byName.get('first_observed_at').notnull)===1,
   'LOGIN_TABLE_CONSTRAINT_DRIFT');
 // A LIMIT 0 probe validates the projection without fetching any pupil data.
 await d1('SELECT portal_user_id_norm, first_observed_at, last_login_at, tracking_gap_at FROM portal_login_activity LIMIT 0');
}
const beforeFile=tmp+'/before.json';
if(mode==='preflight'){
 const before=await topology();
 assert(before.sv===productionVersion&&before.hash===originalHash,'LIVE_MODULE_NOT_EXACT_BASE');
 assert(before.bv===browserVersion&&before.shv===sharedVersion,'OTHER_WORKER_VERSION_DRIFT');
 await requireLoginTable();
 fs.writeFileSync(beforeFile,JSON.stringify(before),{mode:0o600});
 const q=x=>JSON.stringify(String(x));
 let toml='name = '+q(worker)+'\nmain = "src/index.js"\ncompatibility_date = "2026-08-20"\nworkers_dev = true\nkeep_vars = true\n';
 if(before.runtime.subdomain.previews_enabled!==undefined)toml+='preview_urls = '+String(before.runtime.subdomain.previews_enabled)+'\n';
 if(before.runtime.observability){
  // Preserve supported observability options from the deployed settings.
  const obj=before.runtime.observability;
  assert(Object.keys(obj).every(k=>['enabled','head_sampling_rate','logs','traces'].includes(k)),'UNSUPPORTED_OBSERVABILITY');
  const emit=(key,o)=>{toml+='\n['+key+']\n';for(const [k,v] of Object.entries(o)){if(v===null||v===undefined||typeof v==='object')continue;assert(/^[a-z_]+$/.test(k)&&['boolean','number'].includes(typeof v),'UNSUPPORTED_OBSERVABILITY_VALUE');toml+=k+' = '+String(v)+'\n';}};
  emit('observability',obj);if(obj.logs)emit('observability.logs',obj.logs);if(obj.traces)emit('observability.traces',obj.traces);
 }
 toml+='\n[vars]\n';
 for(const b of before.bindings.filter(b=>b.type==='plain_text'))toml+=b.name+' = '+q(b.text)+'\n';
 for(const b of before.bindings.filter(b=>b.type==='kv_namespace'))toml+='\n[[kv_namespaces]]\nbinding = '+q(b.name)+'\nid = '+q(b.namespace_id)+'\n';
 for(const b of before.bindings.filter(b=>b.type==='r2_bucket'))toml+='\n[[r2_buckets]]\nbinding = '+q(b.name)+'\nbucket_name = '+q(b.bucket_name)+'\n';
 const db=await cf(base+'/d1/database/'+DB);
 toml+='\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = '+q(db.name)+'\ndatabase_id = '+q(DB)+'\n';
 fs.writeFileSync('rebuild/student/wrangler.login-prod.toml',toml,{mode:0o600});
 console.log('PREFLIGHT_PASS version='+before.sv+' module='+before.hash+' bindings='+before.bindings.length);
}else if(mode==='recheck'){
 const before=JSON.parse(fs.readFileSync(beforeFile,'utf8'));
 const dryHash=fs.readFileSync(tmp+'/dryhash','utf8').trim();
 assert(dryHash===targetHash&&dryHash!==originalHash&&
   sha(fs.readFileSync(tmp+'/dryrun/index.js'))===dryHash,'BUNDLE_DRIFT');
 await requireLoginTable();
 const current=await topology();
 assert(same(before,current)&&current.sv===productionVersion&&current.hash===originalHash,
   'LIVE_STATE_CHANGED_SINCE_PREFLIGHT');
 checkWindow();
 console.log('PREDEPLOY_RECHECK_PASS');
}else if(mode==='post'){
 const before=JSON.parse(fs.readFileSync(beforeFile,'utf8')),after=await topology();
 assert(same(before.bindings,after.bindings),'BINDING_PRESERVATION_FAILED');
 assert(before.sv!==after.sv&&before.bv===after.bv&&before.shv===after.shv&&same(before.route,after.route)&&
   same(before.service,after.service)&&same(before.runtime,after.runtime),'TOPOLOGY_OR_RUNTIME_DRIFT');
 const dryHash=fs.readFileSync(tmp+'/dryhash','utf8').trim();
 assert(after.hash===dryHash&&dryHash===targetHash&&dryHash!==originalHash,'DEPLOYED_MODULE_MISMATCH');
 await requireLoginTable();
 console.log('STUDENT_NO_LOGIN_TRACKING_DEPLOY_READBACK_PASS version='+after.sv+' module='+after.hash+' bindings='+after.bindings.length);
}
