// Synthetic-only checkpoint protocol. No production history adapter is enabled.
export const valid = r => r && Number.isSafeInteger(r.revision) && r.revision >= 0 && /^[a-f0-9]{64}$/.test(r.digest) && typeof r.revoked === 'boolean';
export const equal = (a,b) => valid(a)&&valid(b)&&a.revision===b.revision&&a.digest===b.digest&&a.revoked===b.revoked;
export async function update(storage, history, authorised, next) {
 if(authorised!==true) return 403;
 try {
  return await storage.transaction(async tx=>{
   const current=await tx.get('checkpoint');
   const latest=await history.latest();
   if(!equal(current,latest)) return 503;
   if(current.revoked || !valid(next) || next.revision!==current.revision+1 || next.previousDigest!==current.digest) return 409;
   // Synthetic adapter must implement atomic compare-and-append; no real adapter is provided.
   const record={revision:next.revision,digest:next.digest,revoked:next.revoked};
   if(await history.append(current,record)!==true) return 409;
   await tx.put('checkpoint',record);
   return 200;
  });
 } catch {return 503;}
}
