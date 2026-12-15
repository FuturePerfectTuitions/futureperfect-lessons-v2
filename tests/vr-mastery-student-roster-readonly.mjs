import {createVrMasteryAdapters} from '../rebuild/student/src/lib/vr-mastery-runtime.mjs';
import {activeYear5English11plus} from '../rebuild/student/src/lib/vr-mastery-bridge.mjs';
const api='https://api.cloudflare.com/client/v4/accounts/'+process.env.CLOUDFLARE_ACCOUNT_ID;
const headers={Authorization:'Bearer '+process.env.CLOUDFLARE_API_TOKEN};
async function fetchJson(path,options={}){
 const r=await fetch(api+path,{...options,headers:{...headers,...options.headers}});if(!r.ok)throw Error('READONLY_API_'+r.status);
 const j=await r.json();if(!j.success)throw Error('READONLY_API_FAILED');return j.result;
}
const settings=await fetchJson('/workers/scripts/fpt-portal-v2-rebuild-student-prod/settings');
const dep=await fetchJson('/workers/scripts/fpt-portal-v2-rebuild-student-prod/deployments');
if(dep.deployments[0].versions[0].version_id!=='14dd8e3f-1a18-4359-930b-8719f8a2dea9')throw Error('STUDENT_VERSION_DRIFT');
const bindings=Object.fromEntries(settings.bindings.map(x=>[x.name,x]));
if(bindings.DB.database_id!=='97250a54-fa91-45ad-a002-3c4566b1fc38'||bindings.STUDENTS_KV.namespace_id!=='c9723c8806334e4ea54d1b456d31b794'||bindings.READ_MODELS_KV.namespace_id!=='77b35165c8694087bc1b0515c35a7e89')throw Error('BINDING_DRIFT');
const kv=n=>({async get(k,o){const r=await fetch(api+'/storage/kv/namespaces/'+bindings[n].namespace_id+'/values/'+encodeURIComponent(k),{headers});if(r.status===404)return null;if(!r.ok)throw Error('READONLY_KV_'+r.status);const s=await r.text();return o?.type==='json'?JSON.parse(s):s;}});
const db={prepare(sql){
 if(!/^\s*SELECT\b/i.test(sql))throw Error('ONLY_SELECT_ALLOWED');
 let params=[];return {bind(...p){params=p;return this},async all(){const r=await fetchJson('/d1/database/'+bindings.DB.database_id+'/query',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sql,params})});if(!r[0]?.success)throw Error('READONLY_D1_QUERY');return {results:r[0].results||[]};},async first(){return (await this.all()).results[0]||null;}};
}};
const store=kv('READ_MODELS_KV'),env={DB:db,READ_MODELS_KV:store,STUDENTS_KV:kv('STUDENTS_KV'),ACCESS_SCOPE_SECRET:await store.get('meta:scope-salt')};
if(!env.ACCESS_SCOPE_SECRET)throw Error('READONLY_SCOPE_SALT_UNAVAILABLE');
const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const r=await db.prepare("SELECT DISTINCT a.portal_user_id_norm FROM student_batch_assignments a JOIN batch_definitions b ON b.batch_key=a.batch_key WHERE lower(b.subject)='english' AND lower(b.stream)='11plus' AND b.school_year=5 AND a.effective_from<=? AND (a.effective_to IS NULL OR ?<a.effective_to) AND (b.active_from IS NULL OR b.active_from<=?) AND (b.active_to IS NULL OR ?<b.active_to)").bind(day,day,day,day).all();
const a=createVrMasteryAdapters();let eligible=0,denied=0,unavailable=0;
for(const row of r.results){try{const id=row.portal_user_id_norm;if(await a.loadCurrentProfile(env,id)&&await activeYear5English11plus(db,id,day))eligible++;else denied++;}catch{unavailable++;}}
console.log(JSON.stringify({marker:'VR_CANONICAL_PREPARED_ROSTER_READONLY',currentAssignedDistinct:r.results.length,eligible,denied,unavailable}));
if(!r.results.length||unavailable)process.exitCode=1;
