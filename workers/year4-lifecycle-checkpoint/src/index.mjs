import {recover} from './recovery.mjs';
import {equal,valid} from './checkpoint.mjs';
export const workerName='fpt-year4-lifecycle-checkpoint';
export class Year4MonotonicCheckpoint {
 constructor(ctx,env){this.ctx=ctx;this.env=env;}
 async fetch(){return new Response('External access disabled',{status:503});}
 async recovery(op,input,interrupt=false){if(this.env.SYNTHETIC_TEST_ONLY!=='true')return {status:503};return this.ctx.blockConcurrencyWhile(()=>recover(this.ctx.storage,this.env.SYNTHETIC_HISTORY,this.ctx.id.toString(),op,input,interrupt));}
 async synthetic(operation,record){
  if(this.env.SYNTHETIC_TEST_ONLY!=='true') return {status:503};
  try{return await this.ctx.storage.transaction(async tx=>{
   const current=await tx.get('checkpoint');
   const history=await tx.get('synthetic-history');
   if(operation==='seed'){
    if(current!==undefined||history!==undefined||!valid(record)||record.revision!==0||record.revoked) return {status:409};
    await tx.put('checkpoint',record);await tx.put('synthetic-history',record);return {status:200};
   }
   if(!equal(current,history))return {status:503};
   if(operation==='read')return {status:200,record:current};
   if(operation!=='update'||current.revoked||!valid(record)||record.revision!==current.revision+1||record.previousDigest!==current.digest)return {status:409};
   const next={revision:record.revision,digest:record.digest,revoked:record.revoked};
   await tx.put('checkpoint',next);await tx.put('synthetic-history',next);
   return {status:200,record:next};
  });}catch{return {status:503};}
 }
}
export default {async fetch(){return new Response('External access disabled',{status:503});}};
