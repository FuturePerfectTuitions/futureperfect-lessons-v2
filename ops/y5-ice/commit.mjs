// Publish canonical state followed by the prepared pointer. Restore only our own writes.
import {guard} from './model.mjs';
export async function commitWithRecovery(rows,read,write,retry,verify){
 const attempted=[];
 try{
  for(const r of rows){
   guard(await read(r)===r.before,'RECORD_DRIFT');
   attempted.push(r);
   await write(r,r.after);
   await retry(async()=>await read(r)===r.after,'READBACK_FAILED');
  }
  await verify();
 }catch(err){
  console.error('RECOVERY_STARTED');
  let failures=0;
  for(const r of attempted.reverse()){
   try{
    const live=await read(r);
    if(live!==r.before){
     guard(live===r.after,'UNRELATED_EDIT');
     await write(r,r.before);
    }
    await retry(async()=>await read(r)===r.before,'RESTORE_READBACK');
   }catch{failures++}
  }
  guard(!failures,'CHECK_INCOMPLETE_RESTORE');
  console.error('RECOVERY_VERIFIED');
  throw err;
 }
}
