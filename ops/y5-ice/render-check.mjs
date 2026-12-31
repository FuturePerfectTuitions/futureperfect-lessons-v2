import {chromium,devices} from 'playwright';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
const origin='https://lessons.futureperfect.education';
const html=await (await fetch(origin+'/?iceDisplay='+Date.now())).text();
assert(html.includes('/assets/portal-B-N5NUac.js'));
const src=await (await fetch(origin+'/assets/portal-B-N5NUac.js')).text();
assert.equal(createHash('sha256').update(src).digest('hex'),'a71119e0dfca2cb57d20b95a9870fc4683b8c93bcf94bba39b58429d1b87777f');
const rows=JSON.parse(fs.readFileSync(new URL('fixtures.json',import.meta.url)));
const browser=await chromium.launch({headless:true});
let checked=0;
try{
 for(const device of ['Desktop Chrome','Pixel 7']){
  for(const {viewId,lessonId,displayLessonId,title,resources}of rows){
   const page=await browser.newPage({...devices[device],serviceWorkers:'block'});
   page.setDefaultTimeout(6000);
   const view={viewId,label:'Year 5',subject:'english',group:'current',current:true,openLessonCount:1,lockedLessonCount:0,lockedPreview:false};
   const lesson={lessonId,displayLessonId,title,open:true,locked:false,accessMode:'full',order:1};
   const attempted=[];
   await page.route('**/*',async route=>{
    const {origin:base,pathname:path,searchParams}=new URL(route.request().url());
    if(base!=='https://exercise.invalid')return route.abort();
    const send=data=>route.fulfill({status:200,json:{ok:true,...data}});
    if(path==='/')return route.fulfill({status:200,contentType:'text/html',body:html});
    if(path==='/assets/portal-B-N5NUac.js')return route.fulfill({status:200,contentType:'text/javascript',body:src});
    if(path.startsWith('/assets/')&&/^[a-zA-Z0-9_.-]+\.(css|js|png)$/.test(path.slice(8))){
     const asset=await fetch(origin+path);
     return route.fulfill({status:asset.status,contentType:asset.headers.get('content-type')||'application/octet-stream',body:Buffer.from(await asset.arrayBuffer())});
    }
    if(path==='/api/v2/student/home')return send({account:{firstName:'Sample',status:'active'},views:[view]});
    if(path==='/api/v2/student/views/'+viewId+'/lessons')return send({view,lessons:[lesson]});
    if(path==='/api/v2/student/lessons/'+lessonId&&searchParams.get('viewId')===viewId)return send({view,lesson,resourcesIncluded:true,resources});
    if(path.includes('/resources/'))attempted.push(path);
    return send({eligible:false});
   });
   await page.goto('https://exercise.invalid/');
   await page.locator('[data-subject="english"]').click();
   await page.locator('[data-view="'+viewId+'"]').click();
   await page.locator('[data-lesson="'+lessonId+'"]').click();
   await page.locator('[data-resource-section="core-homework"]').waitFor();
   const ice=page.locator('[data-resource-section="core-ice"]');
   assert.equal(await ice.count(),1);
   assert.equal(await page.locator('[data-resource-section="elevenplus-homework"]').count(),resources.some(r=>r.presentationGroup==='elevenplus-homework')?1:0);
   assert.equal(await page.locator('.resource-row').count(),resources.length);
   for(const section of await page.locator('[data-resource-section]').all()){
    await section.getByRole('button',{name:'View'}).click();
    const label=await section.getAttribute('data-resource-section');
    const expected=resources.filter(r=>/^(Answer Pack )?ICE /.test(r.displayName)?label==='core-ice':label===r.presentationGroup);
    assert.equal(expected.length,label==='core-ice'?1:2);
    assert.equal(await section.locator('.resource-name').count(),expected.length);
    if(label==='core-ice'){
      assert.equal(await section.locator('.eyebrow').textContent(),'During the lesson');
      assert.equal(await section.locator('h2').textContent(),'ICE Sheets (In-Class Exercises)');
      assert.equal(await section.getByText('Complete in class').count(),1);
    }
    for(const row of expected){
      assert.equal(await section.getByText(row.displayName,{exact:true}).count(),1);
      if(row.protected){
       assert.equal(await page.locator('[data-direct-resource="'+row.resourceId+'"]').count(),0);
       await section.locator('[data-answer="'+row.resourceId+'"]').click();
       await page.locator('#answer-password').waitFor();
       await page.locator('[data-close]').click();
      }else{
       assert.equal(await section.locator('a').getAttribute('href'),'/api/v2/student/lessons/'+lessonId+'/resources/'+row.resourceId+'/open?viewId='+viewId);
      }
    }
   }
   assert.equal(attempted.length,0);
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
   await page.close();checked++;
   console.log('PASS '+device+' '+displayLessonId+' rows='+resources.length+' separate homework, protected answers, no account used');
  }
 }
}finally{await browser.close()}
assert.equal(checked,4);

