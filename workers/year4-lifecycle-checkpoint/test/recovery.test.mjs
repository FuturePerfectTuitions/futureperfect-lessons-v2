import {env,runInDurableObject} from 'cloudflare:test';
import {test,expect} from 'vitest';
const d=n=>n.toString(16).padStart(64,'0');
const initial={revision:0,digest:d(0),revoked:false};
const next={revision:1,digest:d(1),previousDigest:d(0),revoked:false};
const call=(s,op,r,interrupt=false)=>runInDurableObject(s,o=>o.recovery(op,r,interrupt));
async function fixture(){const s=env.CHECKPOINT.get(env.CHECKPOINT.newUniqueId());expect((await call(s,'seed',initial)).status).toBe(200);return s;}
test('interrupted append recovers',async()=>{const s=await fixture();expect((await call(s,'update',next,true)).status).toBe(503);expect((await call(s,'read')).record.digest).toBe(d(1));});
test('idempotent replay',async()=>{const s=await fixture();await call(s,'update',next,true);expect((await call(s,'update',next)).status).toBe(200);expect((await call(s,'read')).record.revision).toBe(1);});
test('digest mismatch',async()=>{const s=await fixture();await env.SYNTHETIC_HISTORY.put(s.id.toString(),JSON.stringify({...initial,digest:d(9)}));expect((await call(s,'read')).status).toBe(503);});
test('missing history',async()=>{const s=await fixture();await env.SYNTHETIC_HISTORY.delete(s.id.toString());expect((await call(s,'read')).status).toBe(503);});
test('conflicting revisions',async()=>{const s=await fixture();const results=await Promise.all([call(s,'update',next),call(s,'update',{...next,digest:d(2)})]);expect(results.map(r=>r.status).sort()).toEqual([200,409]);});
test('restoration after revocation',async()=>{const s=await fixture();await call(s,'update',{...next,revoked:true});await runInDurableObject(s,async(o,state)=>{await state.storage.put('recovery-checkpoint',initial);});expect((await call(s,'update',next)).status).toBe(503);});
