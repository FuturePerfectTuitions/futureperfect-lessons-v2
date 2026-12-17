import {equal,valid} from './checkpoint.mjs';
const canonical=r=>JSON.stringify({revision:r.revision,digest:r.digest,revoked:r.revoked,previous:r.previous});
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
const path=(key,n)=>key+'/history/'+String(n).padStart(16,'0');
export async function enumerate(bucket,key){
 // Legacy mutable objects are unexpected evidence, never silently ignored.
 if(await bucket.get(key))throw Error('unexpected mutable history');
 const records=[];let cursor;const seen=new Set();
 do{
 const page=await bucket.list({prefix:key+'/history/',cursor});
 for(const item of page.objects){
 if(seen.has(item.key))throw Error('duplicate listing');seen.add(item.key);
 const object=await bucket.get(item.key);if(!object)throw Error('missing object');
 const raw=await object.text();const r=JSON.parse(raw);
 const rec=r.record;
 if(!valid(rec)||item.key!==path(key,rec.revision)||r.checksum!==await hash(canonical(rec))||raw!==JSON.stringify({record:JSON.parse(canonical(rec)),checksum:r.checksum}))throw Error('invalid history');
 records.push(rec);
 }
 if(page.truncated&&(!page.cursor||page.cursor===cursor))throw Error('invalid pagination');
 cursor=page.truncated?page.cursor:undefined;
 }while(cursor);
 records.sort((a,b)=>a.revision-b.revision);
 for(let i=0;i<records.length;i++){
 const r=records[i],prev=records[i-1];
 if(r.revision!==i||r.previous!==(prev?await hash(canonical(prev)):null)||(prev&&prev.revoked))throw Error('invalid sequence');
 }
 return records;
}
export async function append(bucket,key,record,previous){
 const r={revision:record.revision,digest:record.digest,revoked:record.revoked,previous:previous?await hash(canonical(previous)):null};
 const body=JSON.stringify({record:JSON.parse(canonical(r)),checksum:await hash(canonical(r))});
 const result=await bucket.put(path(key,r.revision),body,{onlyIf:{etagDoesNotMatch:'*'}});
 if(!result)throw Error('existing revision');
 return r;
}
export async function recover(storage,bucket,key,op,input,interrupt=false){
 try{
 let records=await enumerate(bucket,key),head=records.at(-1);
 let current=await storage.get('recovery-checkpoint'),pending=await storage.get('recovery-pending');
 if(op==='seed'){
 if(head||current||pending||!valid(input)||input.revision!==0||input.revoked)return {status:409};
 await append(bucket,key,input,null);await storage.put('recovery-checkpoint',input);return {status:200};
 }
 if(!head||!valid(current))return {status:503};
 if(pending){
 if(!equal(current,pending.previous)||!valid(pending.next)||pending.next.revision!==current.revision+1||current.revoked)return {status:503};
 if(equal(head,current))head=await append(bucket,key,pending.next,head);
 if(!equal(head,pending.next))return {status:503};
 await storage.transaction(async tx=>{await tx.put('recovery-checkpoint',pending.next);await tx.delete('recovery-pending');});
 }else if(!equal(current,head))return {status:503};
 const clean={revision:head.revision,digest:head.digest,revoked:head.revoked};
 if(op==='read')return {status:200,record:clean};
 if(op!=='update'||!valid(input))return {status:409};
 if(equal(head,input))return {status:200,record:clean};
 if(head.revoked||input.revision!==head.revision+1||input.previousDigest!==head.digest)return {status:409};
 const next={revision:input.revision,digest:input.digest,revoked:input.revoked};
 await storage.put('recovery-pending',{previous:clean,next});
 await append(bucket,key,next,head);
 if(interrupt)return {status:503};
 await storage.transaction(async tx=>{await tx.put('recovery-checkpoint',next);await tx.delete('recovery-pending');});
 return {status:200,record:next};
 }catch{return {status:503};}
}
