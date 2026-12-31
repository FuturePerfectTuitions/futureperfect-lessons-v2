import {guard,views,sha,arrayEq,digest,fields,stable,isHash,safeKey,describe,filmHash,vrHash,vr} from './model.mjs';

export const catalogue={
 hw:'core.homeworks.0.homework',
 key:'core.homeworks.0.answerPack',
 ext:'phase11Resources.elevenPlus.homeworks.0.homework',
 extkey:'phase11Resources.elevenPlus.homeworks.0.answerPack',
 ice:'core.homeworks.1.homework'
};
export const roleNames=Object.keys(catalogue);
const isAnswer=r=>r==='key'||r==='extkey';
const isPlus=r=>r==='ext'||r==='extkey';
const at=(obj,path)=>path.split('.').reduce((x,k)=>x?.[k],obj);
const rowType=role=>isAnswer(role)?'answer-pack':'homework';
const rowGroup=role=>isPlus(role)?'elevenplus-homework':'core-homework';
const rowScope=role=>[isPlus(role)?'elevenPlus':'core'];
function checkRow(row,role){
 guard(row&&row.type===rowType(role)&&row.presentationGroup===rowGroup(role)&&
     (isAnswer(role)?row.protected===true:!row.protected)&&arrayEq(row.presentationScopes||['core'],rowScope(role)),'ROLE_SCOPE_'+role);
}
export function assess(spec,before,manifest,drive){
 guard(arrayEq(manifest.map(f=>f.role),roleNames)&&new Set(manifest.map(f=>f.fn)).size===5&&new Set(manifest.map(f=>f.hash)).size===5,'MANIFEST');
 for(const {fn,hash,size,role}of manifest){
  guard(isHash(hash)&&Number.isSafeInteger(size)&&size>500&&size<12000000&&
    fn.endsWith('.pdf')&&fn.includes(spec.codes[0]+' ')&&!/[\\/]/.test(fn)&&
    isAnswer(role)===fn.startsWith('Answer Pack Homework ')&&
    isPlus(role)===fn.includes('11+')&&(role==='ice')===fn.startsWith('ICE '),'ROLE_FILE_'+role);
 }
 guard(before.id===spec.id&&arrayEq(spec.codes,before.codes)&&arrayEq(before.viewIds,views),'SCOPE');
 const {layout,files}=before;
 guard(layout.corePairs.length===1&&layout.plusPairs.length===1&&Number.isSafeInteger(layout.resourceCount)&&layout.resourceCount>=layout.totalRows,'UNEXPECTED_PAIRS');
 guard(layout.totalRows===layout.vrRows+files.length+layout.nonFile.length,'UNCLASSIFIED_ROWS');
 guard(!layout.nonFile.length,'REVIEW_OTHER_RESOURCES');
 const positions={},seen=new Set();
 for(const f of files){
   guard(f.canonical.length===1&&f.rows.length===1&&f.pdf===true&&isHash(f.keyHash)&&isHash(f.sha256),'UNRESOLVED_FILE');
   const {at:loc,fields:template,name}=f.canonical[0],r=f.rows[0];
   guard(r.name===name&&arrayEq(template,['displayName','r2Key']),'STALE_OR_UNRECOGNISED_REFERENCE');
   guard(!seen.has(r.index)&&Number.isSafeInteger(r.index)&&r.index>=0&&r.index<layout.totalRows,'DUPLICATE_POSITION');
   seen.add(r.index);
   const role=roleNames.find(k=>catalogue[k]===loc)||(/^core\.preLessonSheets\.0$/.test(loc)?'pre':null);
   guard(role&&role!=='ice'&&!positions[role],'REVIEW_UNEXPECTED_FILE');
   if(role==='pre')guard(spec.codes[0]==='Y5T1E09'&&r.group==='core-prelesson'&&!r.protected&&/pre[ -]?lesson/i.test(name),'PRELESSON_SCOPE');
   else checkRow({type:r.type,presentationGroup:r.group,presentationScopes:r.scopes,protected:r.protected},role);
   const original=drive.find(d=>d.hash===f.sha256);
   guard(original&&original.fn===name&&!manifest.some(m=>m.hash===f.sha256),'REVIEW_DRIVE_COMPARISON_'+role);
   guard((role==='pre')===/pre[ -]?lesson/i.test(name)&&isAnswer(role)===/answer/i.test(name)&&isPlus(role)===/11\+/.test(name),'REVIEW_ORIGINAL_ROLE_'+role);
   positions[role]={index:r.index,loc,keyHash:f.keyHash,hash:f.sha256};
 }
 guard(positions.hw&&positions.ext&&positions.extkey&&(positions.key||spec.codes[0]==='Y5T1E08'),'INCOMPLETE_STREAM');
 guard(!positions.pre||spec.codes[0]==='Y5T1E09','UNEXPECTED_PRELESSON');
 return positions;
}
function noIdentifier(r){
 guard(fields(r).every(k=>['displayName','objectKey','presentationGroup','presentationScopes','protected','type'].includes(k)),'UNSUPPORTED_NEW_ROW_FIELDS');
}
function changedKey(template,file){
 const name=file.fn.slice(0,-4).replaceAll(' ','-');
 return safeKey(template.slice(0,template.lastIndexOf('/')+1)+name+'__replacement_'+file.hash.slice(0,18)+'.pdf');
}
function cleanProjection(c,p){
 const cc=structuredClone(c),pp=structuredClone(p);
 const standard=cc.core.homeworks[0],plus=cc.phase11Resources.elevenPlus.homeworks[0];
 for(const pair of [standard,plus]){delete pair.homework;delete pair.answerPack;}
 cc.core.homeworks.length=1;
 if(cc.core.preLessonSheets?.length<=1)delete cc.core.preLessonSheets;
 pp.resources=pp.resources.filter(vr);
 delete pp.resourceCount;
 return [cc,pp];
}
export function checkOutput(c,p,manifest){
 const rows=p.resources.filter(r=>!vr(r));
 guard(c.core.homeworks.length===2&&c.phase11Resources.elevenPlus.homeworks.length===1&&!c.core.homeworks[1].answerPack&&!c.core.preLessonSheets?.length,'ICE_PAIR');
 guard(rows.length===5&&rows.filter(r=>r.protected).length===2&&rows.filter(r=>r.displayName.startsWith('ICE ')).length===1&&!rows.some(r=>/Answer Pack ICE |pre[ -]?lesson/i.test(r.displayName)),'RESOURCE_SHAPE');
 const result=describe(c,p);
 guard(result.files.length===5,'FILE_COUNT');
 const keys=[];
 for(const m of manifest){
  const {role,fn,hash}=m;
  const file=at(c,catalogue[role]);
  guard(file?.displayName===fn&&safeKey(file.r2Key).endsWith('__replacement_'+hash.slice(0,18)+'.pdf'),'TARGET_'+role);
  const rowsFor=rows.filter(r=>r.objectKey===file.r2Key||r.displayName===fn);
  guard(rowsFor.length===1&&rowsFor[0].objectKey===file.r2Key&&rowsFor[0].displayName===fn,'AMBIGUOUS_'+role);
  checkRow(rowsFor[0],role);
  const live=result.files.find(f=>f.key===file.r2Key);
  guard(live?.canonical?.length===1&&live.rows.length===1,'REFERENCE_COUNT_'+role);
  keys.push(file.r2Key);
 }
 guard(new Set(keys).size===5,'DUPLICATE_KEY');
 return keys;
}
export function plan(spec,current,before,manifest,positions){
 const {c,p}=current;
 const nextC=structuredClone(c),nextP=structuredClone(p);
 const pair=nextC.core.homeworks[0];
 const original=p.resources,rows=nextP.resources,keys=[],old=[];
 const iceId=spec.id+'-hw-02';
 guard(!stable([c,p]).includes(iceId),'DUPLICATE_ICE_ID');
 const find=role=>original[positions[role].index];
 for(const [role,t] of Object.entries(positions)){
   const f=at(c,t.loc),r=find(role);
   guard(f&&sha(safeKey(f.r2Key))===t.keyHash&&r.objectKey===f.r2Key&&f.displayName===r.displayName,'ROW_POINTER_DRIFT');
   if(role!=='pre')checkRow(r,role);
   old.push({key:f.r2Key,sha256:t.hash});
 }
 const newRows=[];
 for(const m of manifest){
   const {fn,role}=m;
   const previous=positions[role],template=find(previous?role:'hw');
   const key=changedKey(template.objectKey,m);
   guard(!stable([c,p]).includes(key),'COLLISION');
   keys.push(key);
   const file={displayName:fn,r2Key:key};
   let row;
   if(previous){
    row=rows[previous.index];
    noIdentifier(row);
    const parent=isPlus(role)?nextC.phase11Resources.elevenPlus.homeworks[0]:pair;
    parent[isAnswer(role)?'answerPack':'homework']=file;
   }else{
    guard(role==='ice'||(role==='key'&&spec.codes[0]==='Y5T1E08'),'NEW_ROLE');
    noIdentifier(template);
    row=structuredClone(template);
    if(role==='ice'){
      nextC.core.homeworks.push({pairId:iceId,homework:file});
    }else{
      pair.answerPack=file;
      row.protected=true;
      row.type='answer-pack';
    }
    newRows.push(row);
   }
   row.objectKey=key;
   row.displayName=fn;
   checkRow(row,role);
 }
 if(positions.pre){
   guard(nextC.core.preLessonSheets?.length===1,'PREVIOUS_SHEET_COUNT');
   nextC.core.preLessonSheets=[];
   rows.splice(positions.pre.index,1);
 }
 rows.push(...newRows);
 nextP.resourceCount+=rows.length-original.length;
 const state=stable([nextC,nextP]);
 for(const r of old)guard(!state.includes(r.key),'STALE_ACTIVE_OBJECT');
 guard(arrayEq(cleanProjection(c,p),cleanProjection(nextC,nextP))&&filmHash(c,p)===filmHash(nextC,nextP)&&vrHash(c,p)===vrHash(nextC,nextP),'UNRELATED_CHANGE');
 guard(arrayEq(checkOutput(nextC,nextP,manifest),keys),'TARGET_KEYS');
 guard(nextP.resourceCount-nextP.resources.length===p.resourceCount-p.resources.length,'RESOURCE_COUNT');
 const expected={canonical:sha(JSON.stringify(nextC)),prepared:digest(nextP),files:digest(manifest),resources:digest(nextP.resources),resourceCount:nextP.resourceCount,oldFiles:digest(old.map(r=>r.sha256))};
 return {nextC,nextP,keys,old,expected};
}

