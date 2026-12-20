from pathlib import Path
from zipfile import ZipFile,ZIP_DEFLATED
from datetime import date
from xml.sax.saxutils import escape
p=Path('tests/fixtures/registration.xlsx');p.parent.mkdir(parents=True,exist_ok=True)
rows={3:['Date','First Name','Last Name','Year of Schooling','Date of Birth','English','Maths','School'],4:[(date(2026,11,1)-date(1899,12,30)).days,'Example','Fixture','Year 5',(date(2017,8,31)-date(1899,12,30)).days,'Yes','Yes','Fixture School'],7:['Parents Name','Relationship','Mobile Number','Address','Email address','','Special Notes'],8:['Parent Fixture','Mother',7123456789,'Synthetic address','parent@example.test','','Synthetic fixture only']}
xml='<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
for row,values in rows.items():
    xml+=f'<row r="{row}">'
    for i,value in enumerate(values):
        ref=f'{chr(65+i)}{row}'
        xml+=f'<c r="{ref}"><v>{value}</v></c>' if isinstance(value,int) else f'<c r="{ref}" t="inlineStr"><is><t>{escape(value)}</t></is></c>'
    xml+='</row>'
xml+='</sheetData></worksheet>'
with ZipFile(p,'w',ZIP_DEFLATED) as z:
    z.writestr('xl/workbook.xml','<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Registration Form" sheetId="1" r:id="rId1"/></sheets></workbook>')
    z.writestr('xl/_rels/workbook.xml.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>')
    z.writestr('xl/worksheets/sheet1.xml',xml)
