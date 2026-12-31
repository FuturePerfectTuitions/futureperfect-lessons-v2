import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
export const scope=JSON.parse(readFileSync(new URL('./scope.json',import.meta.url)));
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

export function findRow(p,file,ap=false,plus=false){
 guard(file?.r2Key && file?.displayName,'SOURCE_FILE');
 const rows=p.resources.filter(x=>x.objectKey===file.r2Key || x.displayName===file.displayName);
 const row=rows[0];
 guard(rows.length===1 && row.objectKey===file.r2Key && row.displayName===file.displayName,'UNIQUE_ROW');
 guard(row.type===(ap?'answer-pack':'homework') && (ap?row.protected===true:!row.protected),'PROTECTION');
 guard(row.presentationGroup===(plus?'elevenplus-homework':'core-homework') &&
       stable(row.presentationScopes||['core'])===stable([plus?'elevenPlus':'core']),'SCOPE');
 return row;
}
export function verifyRecords(spec,c,p,releasedHash=null){
 guard(Number.isSafeInteger(p.resourceCount)&&p.resourceCount>=p.resources.length,'RESOURCE_COUNT');
 const existing=spec.original.some(f=>f.name===spec.iceName);
 const core=c.core.homeworks, plus=c.phase11Resources?.elevenPlus?.homeworks||[];
 guard(core.length===(existing||releasedHash?2:1) && plus.length===(spec.original.some(f=>f.name.includes('11+'))?1:0),'PAIR_COUNT');
 const files=[];
 for(const f of spec.original){
  if(releasedHash && f.name.includes('ICE '))continue;
  const extra=f.name.includes('11+'), ap=f.name.startsWith('Answer Pack ');
  const pair=extra?plus[0]:core[f.name.includes('ICE ')?1:0];
  const file=pair[ap?'answerPack':'homework'];
  guard(file?.displayName===f.name,'ORIGINAL_FILE');
  const row=findRow(p,file,ap,extra);
  files.push({key:row.objectKey,hash:f.sha256});
 }
 const activeIce=p.resources.filter(x=>/^(?:Answer Pack )?ICE /i.test(x.displayName));
 if(releasedHash){
   const ice=core[1];
   guard(!ice.answerPack && ice.homework.displayName===spec.iceName && activeIce.length===1,'STANDALONE_ICE');
   const row=findRow(p,ice.homework);
   guard(row.objectKey.endsWith('__replacement_'+releasedHash.slice(0,18)+'.pdf'),'NEW_OBJECT_NAME');
   guard(!stable([c,p]).includes('Answer Pack '+spec.iceName),'STALE_KEY_NAME');
   files.push({key:row.objectKey,hash:releasedHash});
 } else guard(activeIce.length===(existing?2:0),'BEFORE_ICE');
 return files;
}
export function plan(spec,c,p,hash) {
 guard(/^[a-f0-9]{64}$/.test(hash) && !spec.original.some(x=>x.sha256===hash),'NEW_DIGEST');
 verifyRecords(spec,c,p);
 const nextC=structuredClone(c),nextP=structuredClone(p);
 const pairs=nextC.core.homeworks,adding=pairs.length===1;
 const template=pairs[adding?0:1].homework;
 guard(stable(Object.keys(template).sort())==='["displayName","r2Key"]','UNRECOGNISED_TEMPLATE');
 const prior=template.r2Key;
 guard(!prior.startsWith('/')&&prior.includes('/')&&!prior.split('/').some(x=>['.','..',''].includes(x)),'UNSAFE_KEY');
 const key=prior.slice(0,prior.lastIndexOf('/')+1)+spec.iceName.slice(0,-4).replaceAll(' ','-')+'__replacement_'+hash.slice(0,18)+'.pdf';
 guard(!stable([c,p]).includes(key),'EXISTING_TARGET');
 const file={displayName:spec.iceName,r2Key:key};
 const source=findRow(nextP,template);
 const iceRow={...source,displayName:file.displayName,objectKey:key};
 if(adding){
   guard(spec.id==='Y5E20' && !pairs.some(x=>x.pairId===spec.id+'-hw-02'),'UNEXPECTED_ADDITION');
   guard(!Object.keys(source).some(k=>/^(?:id|resourceId|pairId|path|hash|pairIndex)$/.test(k)),'DUPLICATE_ID');
   pairs.push({pairId:spec.id+'-hw-02',homework:file});
   nextP.resources.push(iceRow);
   nextP.resourceCount++;
 }else{
   const archive=pairs[1].answerPack;
   const remove=findRow(nextP,archive,true);
   pairs[1].homework=file;
   delete pairs[1].answerPack;
   nextP.resources=nextP.resources.filter(r=>r!==remove).map(r=>r===source?iceRow:r);
   nextP.resourceCount--;
   const result=stable([nextC,nextP]);
   guard(!result.includes(prior)&&!result.includes(archive.r2Key),'STALE_ICE_RECORD');
 }
 const unchanged=(cc,pp)=>{
   const a=structuredClone(cc),b=structuredClone(pp);
   a.core.homeworks=a.core.homeworks.slice(0,1);
   b.resources=b.resources.filter(r=>!/^(?:Answer Pack )?ICE /.test(r.displayName));
   delete b.resourceCount;
   return stable([a,b]);
 };
 guard(unchanged(c,p)===unchanged(nextC,nextP),'NON_TARGET_EDIT');
 guard((nextP.resourceCount-nextP.resources.length)===(p.resourceCount-p.resources.length),'COUNT_CHANGE');
 verifyRecords(spec,nextC,nextP,hash);
 return {nextC,nextP,key,hash,adding};
}
