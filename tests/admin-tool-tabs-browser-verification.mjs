import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const root=process.cwd();
const server=http.createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://localhost');
    const filename=path.resolve(root,'.'+url.pathname);
    if(!filename.startsWith(root+path.sep))throw Error('OUTSIDE_FIXTURE');
    const data=await fs.readFile(filename);
    res.writeHead(200,{'Content-Type':filename.endsWith('.js')?'application/javascript':filename.endsWith('.html')?'text/html; charset=utf-8':'application/octet-stream'});
    res.end(data);
  }catch{res.writeHead(404);res.end()}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
let browser;
try {
  browser=await chromium.launch({headless:true});
  const page=await browser.newPage({viewport:{width:1240,height:900}});
  const external=[];
  await page.route('**/*',route=>{
    if(route.request().url().startsWith(base+'/'))return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  await page.goto(base+'/admin-import.html');
  // Entirely local unauthenticated fixture. Expose the layout container for UI
  // testing only; real authentication, all network calls and writes are excluded.
  await page.waitForSelector('#adminToolTabs',{state:'attached'});
  await page.evaluate(()=>{
    document.getElementById('loginCard').classList.add('hidden');
    document.getElementById('importCard').classList.remove('hidden');
  });
  const expected=['Lesson Release Import','Create Student Login','Transfer Student Batch','Portal Login Details','Create Trial ID','Replace Resource'];
  const tabs=page.getByRole('tab');
  assert.deepEqual(await tabs.allTextContents(),expected);
  assert.equal(await page.locator('.admin-tools-grid').isVisible(),false);
  async function selected(label,id){
    const tab=page.getByRole('tab',{name:label,exact:true});
    assert.equal(await tab.getAttribute('aria-selected'),'true');
    assert.equal(await page.locator('#'+id).isVisible(),true);
    assert.equal(await page.locator('#importCard > [role="tabpanel"]:visible').count(),1);
    assert.equal(await page.locator('#adminToolTabs [aria-selected="true"]').count(),1);
  }
  await selected(expected[0],'lessonReleaseSection');
  const ids=['lessonReleaseSection','studentManagerSection','studentTransferSection','portalLookupSection','trialManagerSection','replaceResourceSection'];
  for(let i=0;i<expected.length;i++){
    await page.getByRole('tab',{name:expected[i],exact:true}).click();
    await selected(expected[i],ids[i]);
  }
  await page.getByRole('tab',{name:'Transfer Student Batch'}).click();
  await page.locator('#transferTargetId').fill('fixturetarget');
  await page.locator('#transferReferenceId').fill('fixturereference');
  await page.getByRole('tab',{name:'Create Student Login'}).click();
  await page.locator('#studentFirstName').fill('Synthetic');
  await page.getByRole('tab',{name:'Transfer Student Batch'}).click();
  assert.equal(await page.locator('#transferTargetId').inputValue(),'fixturetarget');
  assert.equal(await page.locator('#transferReferenceId').inputValue(),'fixturereference');
  await page.getByRole('tab',{name:'Create Student Login'}).click();
  assert.equal(await page.locator('#studentFirstName').inputValue(),'Synthetic');
  await page.getByRole('tab',{name:'Create Student Login'}).focus();
  await page.keyboard.press('ArrowRight');
  await selected('Transfer Student Batch','studentTransferSection');
  await page.keyboard.press('End');
  await selected('Replace Resource','replaceResourceSection');
  await page.keyboard.press('Home');
  await selected('Lesson Release Import','lessonReleaseSection');
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('tab',{name:'Portal Login Details'}).click();
  await selected('Portal Login Details','portalLookupSection');
  assert.equal(external.length,0,'Tab switches must never initiate external requests');
  console.log('ADMIN_SINGLE_PANEL_BROWSER_VERIFICATION_PASS');
}finally{
  if(browser)await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
