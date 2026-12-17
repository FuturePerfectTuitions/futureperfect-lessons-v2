import test from 'node:test';
import assert from 'node:assert/strict';
import {update} from '../src/checkpoint.mjs';
const digest=n=>n.toString(16).padStart(64,'0');
const initial={revision:5,digest:digest(5),revoked:false};
function fixture(){
 let state=structuredClone(initial), head=structuredClone(initial), queue=Promise.resolve();
 const storage={transaction(fn){const run=queue.then(()=>fn({get:async()=>structuredClone(state),put:async(k,v)=>{state=structuredClone(v)}}));queue=run.catch(()=>{});return run;}};
 const history={latest:async()=>structuredClone(head),append:async(old,next)=>{if(JSON.stringify(old)!==JSON.stringify(head))return false;head=structuredClone(next);return true;}};
 return {storage,history,reset:v=>state=v,head:v=>head=v,read:()=>state,run:(n={},auth=true)=>update(storage,history,auth,{revision:6,digest:digest(6),previousDigest:digest(5),revoked:false,...n})};
}
test('valid authenticated update',async()=>assert.equal(await fixture().run(),200));
test('unauthorised',async()=>assert.equal(await fixture().run({},false),403));
test('stale revision',async()=>assert.equal(await fixture().run({revision:5}),409));
test('rollback',async()=>assert.equal(await fixture().run({revision:4}),409));
test('invalid previous digest',async()=>assert.equal(await fixture().run({previousDigest:digest(1)}),409));
test('missing history',async()=>{const f=fixture();f.head(undefined);assert.equal(await f.run(),503)});
test('history mismatch',async()=>{const f=fixture();f.head({...initial,digest:digest(1)});assert.equal(await f.run(),503)});
test('concurrent conflicting updates',async()=>{const f=fixture();assert.deepEqual((await Promise.all([f.run(),f.run({digest:digest(7)})])).sort(),[200,409])});
test('reset rejected',async()=>{const f=fixture();f.reset(undefined);assert.equal(await f.run(),503)});
test('permanent revocation',async()=>{const f=fixture();assert.equal(await f.run({revoked:true}),200);assert.equal(await f.run({revision:7,previousDigest:digest(6)}),409)});
test('restoration after revocation',async()=>{const f=fixture();await f.run({revoked:true});f.reset(initial);assert.equal(await f.run(),503)});
test('infrastructure rollback',async()=>{const f=fixture();await f.run();f.reset(initial);assert.equal(await f.run(),503)});
test('storage unavailable',async()=>{const f=fixture();f.storage.transaction=async()=>{throw Error('unavailable')};assert.equal(await f.run(),503)});
test('persistent readback (synthetic adapter)',async()=>{const f=fixture();await f.run();assert.deepEqual(f.read(),{revision:6,digest:digest(6),revoked:false});assert.deepEqual(await f.history.latest(),f.read())});
