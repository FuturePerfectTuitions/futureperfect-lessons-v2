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
test('missing history',async()=>{const s=await fixture();await env.SYNTHETIC_HISTORY.delete(s.id.toString()+'/history/0000000000000000');expect((await call(s,'read')).status).toBe(503);});
test('conflicting revisions',async()=>{const s=await fixture();const results=await Promise.all([call(s,'update',next),call(s,'update',{...next,digest:d(2)})]);expect(results.map(r=>r.status).sort()).toEqual([200,409]);});
test('restoration after revocation',async()=>{const s=await fixture();await call(s,'update',{...next,revoked:true});await runInDurableObject(s,async(o,state)=>{await state.storage.put('recovery-checkpoint',initial);});expect((await call(s,'update',next)).status).toBe(503);});

import {append,enumerate} from '../src/recovery.mjs';
test('existing revision cannot be overwritten through append API',async()=>{const s=await fixture();const key=s.id.toString();await expect(append(env.SYNTHETIC_HISTORY,key,{...initial,digest:d(9)},null)).rejects.toThrow();expect((await enumerate(env.SYNTHETIC_HISTORY,key))[0].digest).toBe(d(0));});
test('protocol rejects deletion operation and preserves objects',async()=>{const s=await fixture();expect((await call(s,'delete',initial)).status).toBe(409);expect((await enumerate(env.SYNTHETIC_HISTORY,s.id.toString())).length).toBe(1);});
test('enumerates sequential canonical records',async()=>{const s=await fixture();await call(s,'update',next);expect((await enumerate(env.SYNTHETIC_HISTORY,s.id.toString())).map(r=>r.revision)).toEqual([0,1]);});
test('tampered canonical checksum rejected',async()=>{const s=await fixture();const key=s.id.toString()+'/history/0000000000000000';const obj=await env.SYNTHETIC_HISTORY.get(key);const r=await obj.json();r.record.digest=d(9);await env.SYNTHETIC_HISTORY.put(key,JSON.stringify(r));expect((await call(s,'read')).status).toBe(503);});
test('missing intermediate revision rejected',async()=>{const s=await fixture();await call(s,'update',next);await env.SYNTHETIC_HISTORY.delete(s.id.toString()+'/history/0000000000000000');expect((await call(s,'read')).status).toBe(503);});
