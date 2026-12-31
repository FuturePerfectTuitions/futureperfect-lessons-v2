import {createHash} from 'node:crypto';
export const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const sort=x=>Array.isArray(x)?x.map(sort):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sort(x[k])])):x;
export const stable=x=>JSON.stringify(sort(x));
export function guard(ok,code){if(!ok)throw new Error(code)}
export const views=['english-year5','english-year5-11plus'];

export function checkIdentity(spec,c,p,global){
 guard(c.active && c.subject==='english' && c.lessonId===spec.id && p.lessonId===spec.id &&
       c.title.toLowerCase()===spec.title.toLowerCase(),'WRONG_LESSON');
 guard(stable(global.lessonToViews[spec.id].slice().sort())===stable(views.slice().sort()),'VIEW_SET');
 for(let i=0;i<2;i++){
  const v=views[i],code=spec.codes[i];
  const rows=global.catalogues[v].lessons.filter(r=>r.lessonId===spec.id || r.displayLessonId===code);
  guard(c.displayIds[v]===code && rows.length===1 && rows[0].lessonId===spec.id && (!rows[0].displayLessonId || rows[0].displayLessonId===code),'DISPLAY_MAP');
 }
}


export const digest=x=>sha(stable(x));
export const arrayEq=(a,b)=>stable(a)===stable(b);
export const isHash=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
export const fields=x=>Object.keys(x??{}).sort();
export const vr=r=>/^vr(?:-|$)/i.test(r?.presentationGroup)||/^vr(?:-|$)/i.test(r?.type);
export function safeKey(key){
 guard(typeof key==='string' && key.includes('/')&&!/[\\\0-\x1f]/.test(key)&&!key.split('/').some(s=>['','.','..'].includes(s)),'UNSAFE_FILE_KEY');
 return key;
}
export function matches(spec,global){
 return views.map((v,i)=>{
   const rows=global.catalogues?.[v]?.lessons;
   guard(Array.isArray(rows),'CATALOGUE');
   const hits=rows.filter(r=>r.displayLessonId===spec.codes[i]);
   // Legacy catalogue rows may omit the display code. Candidate selection is never proof.
   const fallback=rows.filter(r=>!r.displayLessonId&&r.title?.trim().toLowerCase()===spec.driveTopic.toLowerCase());
   const selected=hits.length?hits:fallback;
   const found=selected.length===1&&/^Y5E[0-9]+$/.test(selected[0].lessonId);
   return {view:v,code:spec.codes[i],count:selected.length,by:hits.length?'display':'title-only',id:found?selected[0].lessonId:null,fields:fields(rows[0])};
 });
}
function screenPalIds(value,path='root',out=[]){
  if(value==null) return out;
  if(typeof value==='string'){
    const patterns=[
      /screenpal\.com\/content\/video\/([A-Za-z0-9]+)/g,
      /go\.screenpal\.com\/player\/([A-Za-z0-9]+)/g,
      /go\.screenpal\.com\/watch\/([A-Za-z0-9]+)/g
    ];
    for(const re of patterns){ let mm; while((mm=re.exec(value))) out.push({path,id:mm[1]}); }
    if(/screenpal/i.test(path)&&/^[A-Za-z0-9]+$/.test(value)) out.push({path,id:value});
    return out;
  }
  if(Array.isArray(value)){ value.forEach((v,i)=>screenPalIds(v,`${path}[${i}]`,out)); return out; }
  if(typeof value==='object'){ for(const [k,v] of Object.entries(value)) screenPalIds(v,`${path}.${k}`,out); }
  return out;
}
export function videoInfo(c,p){
 const hashes=x=>[...new Set(screenPalIds(x).map(r=>sha(r.id)))].sort();
 const v=p.videoVariants||{};
 return {canonical:hashes(c),prepared:hashes(p),variantKeys:fields(v),
  normal:hashes(v.normal),elevenPlus:hashes(v.elevenPlus),canonicalKeys:fields(c.core?.video),
  flags:{hasQuiz:/(?:quiz|bridge)/i.test(stable([c.core?.video??null,v])),hasExtraVideo:p.resources.some(r=>/video/i.test(r.type))}};
}
export function describe(c,p){
 const files=[],seen=new Set();
 function walk(x,path){
   if(!x || typeof x!=='object')return;
   if(Object.hasOwn(x,'r2Key')){
      const key=safeKey(x.r2Key);
      const record=files.find(f=>f.key===key);
      const ref={at:path,fields:fields(x),name:x.displayName||null};
      if(record)record.canonical.push(ref);
      else files.push({key,canonical:[ref],rows:[]});
   }
   for(const [k,val]of Object.entries(x)){
     if(/^vr($|[A-Z_-])/.test(k)||/^verbalReasoning/i.test(k))continue;
     guard(/^[A-Za-z0-9_.-]{1,90}$/.test(k),'UNEXPECTED_FIELD');
     walk(val,path?path+'.'+k:k);
   }
 }
 walk(c,'');
 for(const [index,row]of p.resources.entries()){
   if(vr(row)||!row.objectKey)continue;
   const key=safeKey(row.objectKey);
   const f=files.find(r=>r.key===key)||{key,canonical:[],rows:[]};
   if(!files.includes(f))files.push(f);
   f.rows.push({index,name:row.displayName??null,type:row.type,protected:row.protected??null,
    group:row.presentationGroup,scopes:row.presentationScopes??null,fields:fields(row)});
 }
 const pairs=x=>(x||[]).map(r=>({fields:fields(r),pairId:/^[a-zA-Z0-9_-]{1,70}$/.test(r.pairId||'')?r.pairId:null}));
 return {files,layout:{core:fields(c.core),phase11:fields(c.phase11Resources),elevenPlus:fields(c.phase11Resources?.elevenPlus),
  corePairs:pairs(c.core?.homeworks),plusPairs:pairs(c.phase11Resources?.elevenPlus?.homeworks),
  nonFile:p.resources.filter(r=>!vr(r)&&!r.objectKey).map(r=>({type:r.type,fields:fields(r),group:r.presentationGroup})),
  resourceCount:p.resourceCount,totalRows:p.resources.length,vrRows:p.resources.filter(vr).length}};
}
export function vrHash(c,p){
 return digest([c.vr??null,c.phase11Resources?.vr??null,p.resources.filter(vr)]);
}
export const filmHash=(c,p)=>digest([c.video??null,c.core?.video??null,p.videoVariants??null,p.resources.filter(r=>/video/i.test(r.type))]);

