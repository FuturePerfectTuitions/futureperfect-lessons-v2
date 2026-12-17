import {equal,valid} from './checkpoint.mjs';
// Only invoked through synthetic RPC; R2 fixture is independent of DO storage.
export async function recover(storage,bucket,key,op,input,interrupt=false){
 try{
 const object=await bucket.get(key);
 const current=await storage.get('recovery-checkpoint');
 const pending=await storage.get('recovery-pending');
 if(op==='seed'){
  if(object||current||pending||!valid(input)||input.revision!==0||input.revoked)return {status:409};
  const put=await bucket.put(key,JSON.stringify(input),{onlyIf:{etagDoesNotMatch:'*'}});
  if(!put)return {status:409};
  await storage.put('recovery-checkpoint',input);return {status:200};
 }
 if(!object||!valid(current))return {status:503};
 let head=await object.json();
 if(!valid(head))return {status:503};
 if(pending){
  if(!equal(current,pending.previous)||!valid(pending.next)||pending.next.revision!==current.revision+1||current.revoked)return {status:503};
  if(equal(head,current)){
   const put=await bucket.put(key,JSON.stringify(pending.next),{onlyIf:{etagMatches:object.etag}});
   if(!put)return {status:409};
   head=pending.next;
  }
  if(!equal(head,pending.next))return {status:503};
  await storage.transaction(async tx=>{await tx.put('recovery-checkpoint',head);await tx.delete('recovery-pending');});
 }else if(!equal(current,head))return {status:503};
 if(op==='read')return {status:200,record:head};
 if(op!=='update'||!valid(input))return {status:409};
 if(equal(head,input))return {status:200,record:head};
 if(head.revoked||input.revision!==head.revision+1||input.previousDigest!==head.digest)return {status:409};
 const next={revision:input.revision,digest:input.digest,revoked:input.revoked};
 await storage.put('recovery-pending',{previous:head,next});
 const latest=await bucket.get(key);
 if(!latest||!equal(await latest.json(),head))return {status:503};
 const put=await bucket.put(key,JSON.stringify(next),{onlyIf:{etagMatches:latest.etag}});
 if(!put)return {status:409};
 if(interrupt)return {status:503};
 await storage.transaction(async tx=>{await tx.put('recovery-checkpoint',next);await tx.delete('recovery-pending');});
 return {status:200,record:next};
 }catch{return {status:503};}
}
