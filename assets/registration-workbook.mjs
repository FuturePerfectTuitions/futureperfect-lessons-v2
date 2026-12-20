// Read the supplied FPT .xlsx form locally. No workbook is sent to a third party.
const decoder=new TextDecoder();
function xml(text){if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('Unsupported workbook XML');const d=new DOMParser().parseFromString(text,'application/xml');if(d.querySelector('parsererror'))throw Error('Invalid workbook XML');return d;}
async function unzip(buffer){
 const v=new DataView(buffer),bytes=new Uint8Array(buffer);let end=-1;
 for(let p=bytes.length-22;p>=Math.max(0,bytes.length-65557);p--)if(v.getUint32(p,true)===0x06054b50){end=p;break;}
 if(end<0)throw Error('Choose a valid .xlsx workbook');
 const count=v.getUint16(end+10,true);let p=v.getUint32(end+16,true),total=0;const entries=new Map();
 if(count>200||v.getUint16(end+4,true)!==0)throw Error('Workbook is too large or unsupported');
 for(let i=0;i<count;i++){
  if(v.getUint32(p,true)!==0x02014b50)throw Error('Invalid workbook directory');
  const flags=v.getUint16(p+8,true),method=v.getUint16(p+10,true),compressed=v.getUint32(p+20,true),size=v.getUint32(p+24,true),n=v.getUint16(p+28,true),extra=v.getUint16(p+30,true),comment=v.getUint16(p+32,true),offset=v.getUint32(p+42,true);
  const name=decoder.decode(bytes.slice(p+46,p+46+n));p+=46+n+extra+comment;total+=size;
  if(flags&1||size>2000000||total>8000000||entries.has(name)||name.includes('..'))throw Error('Workbook is too large, encrypted or unsupported');
  if(!/\.xml$|\.rels$/.test(name))continue;
  if(v.getUint32(offset,true)!==0x04034b50)throw Error('Invalid workbook entry');
  const start=offset+30+v.getUint16(offset+26,true)+v.getUint16(offset+28,true);if(start+compressed>buffer.byteLength)throw Error('Incomplete workbook');
  const content=bytes.slice(start,start+compressed);let out;
  if(method===0)out=content;
  else if(method===8){
   const reader=new Blob([content]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();const chunks=[];let length=0;
   while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>size||length>2000000){await reader.cancel();throw Error('Workbook entry exceeds its declared size');}chunks.push(value);}
   out=new Uint8Array(length);let at=0;for(const c of chunks){out.set(c,at);at+=c.length;}
  }else throw Error('Unsupported workbook compression');
  if(out.length!==size)throw Error('Incomplete workbook entry');entries.set(name,decoder.decode(out));
 }
 return entries;
}
function excelDate(value,date1904){
 const text=String(value??'').trim();if(!text)return '';
 if(/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(text))return text.slice(0,10);
 if(/^\d+(?:\.0+)?$/.test(text))return new Date(Date.UTC(date1904?1904:1899,date1904?0:11,date1904?1:30)+Number(text)*86400000).toISOString().slice(0,10);
 const m=text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);if(m)return `${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`;
 throw Error('Please use a real Excel date or DD/MM/YYYY');
}
export async function readRegistrationWorkbook(file){
 if(!/\.xlsx$/i.test(file.name)||file.size>2000000)throw Error('Choose an .xlsx registration form under 2 MB');
 const entries=await unzip(await file.arrayBuffer());
 const workbook=xml(entries.get('xl/workbook.xml')||'');
 const sheet=[...workbook.getElementsByTagName('sheet')].find(s=>s.getAttribute('name')==='Registration Form');
 if(!sheet)throw Error('The workbook must contain a Registration Form sheet');
 const rels=xml(entries.get('xl/_rels/workbook.xml.rels')||'');
 const rel=[...rels.getElementsByTagName('Relationship')].find(r=>r.getAttribute('Id')===sheet.getAttribute('r:id'));
 if(!rel||rel.getAttribute('TargetMode')==='External')throw Error('Unsupported workbook sheet');
 const target=rel.getAttribute('Target').replace(/^\//,'');const path=target.startsWith('xl/')?target:'xl/'+target;
 const shared=entries.has('xl/sharedStrings.xml')?[...xml(entries.get('xl/sharedStrings.xml')).getElementsByTagName('si')].map(x=>x.textContent):[];
 const doc=xml(entries.get(path)||''),rows=[];
 for(const row of doc.getElementsByTagName('row')){
  const values={};for(const cell of row.getElementsByTagName('c')){
   const col=cell.getAttribute('r').replace(/\d/g,'');let val=cell.querySelector('v')?.textContent||'';
   if(cell.getAttribute('t')==='s')val=shared[Number(val)]??'';
   if(cell.getAttribute('t')==='inlineStr')val=cell.querySelector('is')?.textContent||'';
   values[col]={value:val,formula:!!cell.querySelector('f')};
  }rows.push(values);
 }
 const label=s=>String(s).toLowerCase().replace(/[^a-z]/g,'');
 const aliases={date:'registrationDate',firstname:'firstName',lastname:'lastName',yearofschooling:'schoolYear',dateofbirth:'dateOfBirth',english:'english',maths:'maths',school:'school',parentsname:'parentName',parentname:'parentName',relationship:'relationship',mobilenumber:'mobile',address:'address',emailaddress:'parentEmail',specialnotes:'notes'};
 const details={};for(let i=0;i<rows.length-1;i++){
  const labels=Object.values(rows[i]).map(c=>label(c.value));
  if(!labels.includes('firstname')&&!labels.includes('parentsname')&&!labels.includes('parentname'))continue;
  for(const [col,cell] of Object.entries(rows[i])){const key=aliases[label(cell.value)];if(!key)continue;const next=rows[i+1][col];if(next?.formula)throw Error('Registration details must be values, not formulas');details[key]=String(next?.value||'').trim();}
 }
 if(!details.firstName||!details.parentName)throw Error('The form has no completed student and parent details');
 const date1904=workbook.querySelector('workbookPr')?.getAttribute('date1904')==='1';
 details.dateOfBirth=excelDate(details.dateOfBirth,date1904);details.registrationDate=excelDate(details.registrationDate,date1904);
 details.parentGreeting=details.parentName.split(/\s+/)[0];
 return {details,warnings:[...(/^\d{10}$/.test(details.mobile||'')?['The phone number has 10 digits. Check whether Excel removed its leading zero.']:[]),'Check the parent greeting and link the correct portal account. The form date does not set the enrolment start date.']};
}
