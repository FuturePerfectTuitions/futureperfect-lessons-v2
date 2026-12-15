// Guarded forward-only VR Student hidden release. Never print binding values or secrets.
// Node 22; invoked by dedicated release workflow with Cloudflare API credentials.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const worker='fpt-portal-v2-rebuild-student-prod',browser='fpt-portal-v2-rebuild-browser-prod',shared='fpt-portal-v2-worker',host='lessons.futureperfect.education';
const account=process.env.CLOUDFLARE_ACCOUNT_ID,token=process.env.CLOUDFLARE_API_TOKEN;
if(!account||!token)throw Error('CLOUDFLARE_CREDENTIALS_REQUIRED');
const api='https://api.cloudflare.com/client/v4',base='/accounts/'+account,headers={Authorization:'Bearer '+token};
const DB='97250a54-fa91-45ad-a002-3c4566b1fc38';
const originalHash='aa5b276eca783c5d29bc13383f3fcea1a6e287af04be9ba0fc4f6180203fad5e';
const tmp='/tmp/vr-student-hidden';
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
d=pathlib.Path('/tmp/vr-student-hidden')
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
 const route=routes.filter(r=>String(r.pattern||'').toLowerCase().includes(host));
 assert(route.length===1&&route[0].pattern===host+'/*'&&route[0].script===browser,'PUBLIC_ROUTE_DRIFT');
 const services=bs.bindings.filter(b=>b.type==='service');assert(services.length===1&&services[0].name==='STAGING_API'&&services[0].service===worker&&services[0].environment==='production','SERVICE_BINDING_DRIFT');
 assert(settings.compatibility_date==='2026-08-20','COMPATIBILITY_DATE_DRIFT');
 assert(settings.bindings.every(b=>origTypes[b.name]===b.type||extraTypes[b.name]===b.type),'UNEXPECTED_BINDING');
 const bindings=bindingSort(settings.bindings);assert(new Set(bindings.map(b=>b.name)).size===bindings.length,'DUPLICATE_BINDING');
 const map=Object.fromEntries(bindings.map(b=>[b.name,b]));
 for(const [n,t] of Object.entries(origTypes))assert(map[n]?.type===t,'MISSING_ORIGINAL_BINDING_'+n);
 for(const n of ['VR_BRIDGE_SECRET','VR_SPARK_SECRET'])assert(map[n]?.type==='secret_text','REQUIRED_SECRET_BINDING_'+n);
 assert(['false','true'].includes(map.VR_STUDENT_RELEASE?.text),'VR_FLAG_MISSING');
 assert(['vraccept-458d2aaeb44aa26cca299c550a172f2e',''].includes(map.VR_ACCEPTANCE_USER?.text),'ACCEPTANCE_SCOPE_DRIFT');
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
const objects=['vr_launch_grants','vr_portal_logout_revocations','vr_launch_grant_user','vr_launch_grant_session'];
const expectedTables={'vr_launch_grants':['code_hash','user_id','portal_session_hash','created_at','code_expiry','session_expiry','grant_hash','redeemed_at','revoked_at'],'vr_portal_logout_revocations':['session_hash','expires_at','revoked_at']};
async function schema(required=false){
 const rows=await d1("SELECT name,type,tbl_name,sql FROM sqlite_master WHERE name IN ('vr_launch_grants','vr_portal_logout_revocations','vr_launch_grant_user','vr_launch_grant_session')");
 if(required)assert(rows.length===objects.length,'VR_SCHEMA_INCOMPLETE');
 const map=Object.fromEntries(rows.map(row=>[row.name,row]));
 for(const [name,columns] of Object.entries(expectedTables)){
  if(!map[name])continue;
  assert(map[name].type==='table','VR_TABLE_TYPE_DRIFT');
  let actual=await d1('PRAGMA table_info('+name+')');
  assert(same(actual.map(x=>x.name),columns),'VR_COLUMNS_DRIFT');
  assert(Number(actual[0].pk)===1,'VR_PRIMARY_KEY_DRIFT');
  const expectedTypes=name==='vr_launch_grants'?['TEXT','TEXT','TEXT','INTEGER','INTEGER','INTEGER','TEXT','INTEGER','INTEGER']:['TEXT','INTEGER','INTEGER'];
  assert(same(actual.map(x=>x.type),expectedTypes),'VR_COLUMN_TYPE_DRIFT');
  const required=name==='vr_launch_grants'?[0,1,1,1,1,1,0,0,0]:[0,1,1];
  assert(same(actual.map(x=>Number(x.notnull)),required),'VR_NULLABILITY_DRIFT');
  const count=await d1('SELECT COUNT(*) AS c FROM '+name);assert(Number(count[0]?.c)===0,'VR_PREEXISTING_SESSION_ROWS');
 }
 if(map.vr_launch_grants){
  const indexes=await d1('PRAGMA index_list(vr_launch_grants)');
  let grantUnique=false;
  for(const ix of indexes.filter(x=>Number(x.unique)===1)){
   // sqlite-generated names constrained to safe identifiers.
   assert(/^[A-Za-z0-9_]+$/.test(ix.name),'UNSAFE_INDEX_NAME');
   const columns=await d1('PRAGMA index_info('+ix.name+')');
   if(columns.length===1&&columns[0].name==='grant_hash')grantUnique=true;
  }
  assert(grantUnique,'VR_GRANT_UNIQUE_INDEX_MISSING');
 }
 for(const [idx,idxColumns] of Object.entries({vr_launch_grant_user:['user_id','session_expiry'],vr_launch_grant_session:['portal_session_hash','session_expiry']})){
  if(!map[idx])continue;assert(map[idx].type==='index'&&map[idx].tbl_name==='vr_launch_grants','VR_INDEX_DRIFT');
  assert(same((await d1('PRAGMA index_info('+idx+')')).map(x=>x.name),idxColumns),'VR_INDEX_COLUMN_DRIFT');
 }
 return rows.length;
}
const beforeFile=tmp+'/before.json';
const mode=process.argv[2];
if(mode==='preflight'){
 const before=await topology();assert(before.hash===originalHash,'LIVE_MODULE_NOT_EXACT_BASE');
 const flags=Object.fromEntries(before.bindings.map(x=>[x.name,x]));assert(flags.VR_STUDENT_RELEASE.text==='false'&&flags.VR_ACCEPTANCE_USER.text==='vraccept-458d2aaeb44aa26cca299c550a172f2e','PORTAL_GATE_DRIFT');
 const vb=Object.fromEntries((await cf(base+'/workers/scripts/fpt-vr-mastery/settings')).bindings.map(x=>[x.name,x]));assert(vb.STUDENT_RELEASE.text==='true'&&vb.VR_ACCEPTANCE_USER.text===''&&vb.TUTOR_EMAIL.destination_address==='sej@futureperfect.education','VR_RELEASE_NOT_VERIFIED');
 assert(await moduleHash()===originalHash,'LIVE_MODULE_UNSTABLE');
 // Secret provisioning may create a new deployment version without changing the module.
 await schema(false);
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
 for(const b of before.bindings.filter(b=>b.type==='plain_text'&&b.name!=='VR_STUDENT_RELEASE'&&b.name!=='VR_ACCEPTANCE_USER'))toml+=b.name+' = '+q(b.text)+'\n';
 toml+='VR_STUDENT_RELEASE = "true"\nVR_ACCEPTANCE_USER = ""\n';
 for(const b of before.bindings.filter(b=>b.type==='kv_namespace'))toml+='\n[[kv_namespaces]]\nbinding = '+q(b.name)+'\nid = '+q(b.namespace_id)+'\n';
 for(const b of before.bindings.filter(b=>b.type==='r2_bucket'))toml+='\n[[r2_buckets]]\nbinding = '+q(b.name)+'\nbucket_name = '+q(b.bucket_name)+'\n';
 const db=await cf(base+'/d1/database/'+DB);
 toml+='\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = '+q(db.name)+'\ndatabase_id = '+q(DB)+'\n';
 fs.writeFileSync('rebuild/student/wrangler.vr-hidden-prod.toml',toml,{mode:0o600});
 console.log('VR_HIDDEN_PREFLIGHT_PASS version='+before.sv+' module='+before.hash+' originalBindings=11 secretNamesPresent=2');
}else if(mode==='recheck'){
 const before=JSON.parse(fs.readFileSync(beforeFile,'utf8')),current=await topology();
 assert(same(before,current),'LIVE_STATE_CHANGED_SINCE_PREFLIGHT');
 console.log('VR_HIDDEN_PREDEPLOY_RECHECK_PASS');
}else if(mode==='schema'){
 await schema(true);console.log('VR_ADDITIVE_SCHEMA_READBACK_PASS');
}else if(mode==='post'){
 const before=JSON.parse(fs.readFileSync(beforeFile,'utf8')),after=await topology();
 const expected=before.bindings.filter(b=>b.name!=='VR_STUDENT_RELEASE'&&b.name!=='VR_ACCEPTANCE_USER').concat([{name:'VR_STUDENT_RELEASE',type:'plain_text',text:'true'},{name:'VR_ACCEPTANCE_USER',type:'plain_text',text:''}]).sort((a,b)=>a.name.localeCompare(b.name));
 assert(same(expected,after.bindings),'BINDING_PRESERVATION_FAILED');
 assert(before.sv!==after.sv&&before.bv===after.bv&&before.shv===after.shv&&same(before.route,after.route)&&same(before.service,after.service)&&same(before.runtime,after.runtime),'TOPOLOGY_OR_RUNTIME_DRIFT');
 const dryHash=fs.readFileSync(tmp+'/dryhash','utf8').trim();assert(after.hash===dryHash&&dryHash===originalHash,'DEPLOYED_MODULE_MISMATCH');
 console.log('VR_PORTAL_LIVE_DEPLOY_READBACK_PASS version='+after.sv+' module='+after.hash+' originalBindings=11 secretsPreserved=2 studentsEnabled=true');
}else throw Error('UNKNOWN_MODE');
