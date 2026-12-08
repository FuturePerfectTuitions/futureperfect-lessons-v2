import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const root=process.cwd();
const profile=await fs.mkdtemp(path.join(os.tmpdir(),'fpt-admin-browser-'));
const server=http.createServer(async(req,res)=>{
  try {
    const url=new URL(req.url,'http://localhost');
    const filename=path.resolve(root,'.'+url.pathname);
    if(!filename.startsWith(root+path.sep))throw Error('OUTSIDE_FIXTURE');
    const data=await fs.readFile(filename);
    res.writeHead(200,{'Content-Type':filename.endsWith('.js')?'application/javascript':filename.endsWith('.html')?'text/html; charset=utf-8':'application/octet-stream','Cache-Control':'no-store'});
    res.end(data);
  } catch { res.writeHead(404);res.end() }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const chrome=spawn(process.env.CHROME_BIN||'google-chrome',[
  '--headless','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking',
  '--disable-extensions','--no-first-run','--remote-debugging-port=0',
  '--user-data-dir='+profile,'about:blank'
],{stdio:['ignore','ignore','ignore']});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(f,message) {
  for(let n=0;n<100;n++){try{const v=await f();if(v)return v}catch{}await sleep(100)}
  throw Error(message);
}
let socket;
try {
  const port=await until(async()=>Number((await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]),'CHROME_NOT_READY');
  const tabs=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  socket=new WebSocket(tabs.find(x=>x.type==='page').webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true})});
  let seq=0;const requests=new Map();
  socket.addEventListener('message',event=>{
    const message=JSON.parse(event.data);
    if(!requests.has(message.id))return;
    const {resolve,reject}=requests.get(message.id);requests.delete(message.id);
    if(message.error)reject(Error(JSON.stringify(message.error)));else resolve(message.result);
  });
  function call(method,params={}) {
    const id=++seq;
    return new Promise((resolve,reject)=>{requests.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}))});
  }
  async function evaluate(expression) {
    const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||'PAGE_SCRIPT_ERROR');
    return result.result.value;
  }
  await call('Page.enable');
  await call('Network.enable');
  // No live API traffic is permitted in the browser fixture.
  await call('Network.setBlockedURLs',{urls:['https://*','http://fpt-*']});
  await call('Page.navigate',{url:base+'/admin-import.html'});
  await until(()=>evaluate("document.readyState==='complete'&&!!document.getElementById('adminToolTabs')"),'TABS_NOT_MOUNTED');
  const tested=await evaluate("("+(()=>{
    const $=id=>document.getElementById(id);
    const check=(value,reason)=>{if(!value)throw Error(reason)};
    const visible=el=>!!el&&getComputedStyle(el).display!=='none'&&el.getClientRects().length>0;
    check(visible($('loginCard'))&&!visible($('importCard')),'UNAUTHENTICATED_GATE');
    // Synthetic layout exposure only; no authenticated production requests.
    $('loginCard').classList.add('hidden');$('importCard').classList.remove('hidden');
    const tabs=[...document.querySelectorAll('#adminToolTabs [role=tab]')];
    const expected=['Lesson Release Import','Create Student Login','Transfer Student Batch','Portal Login Details','Create Trial ID','Replace Resource'];
    check(JSON.stringify(tabs.map(t=>t.textContent))===JSON.stringify(expected),'TAB_LABELS');
    check(!visible(document.querySelector('.admin-tools-grid')),'OLD_CARDS_VISIBLE');
    const selected=id=>{
      const panels=[...document.querySelectorAll('#importCard > [role=tabpanel]')].filter(visible);
      check(panels.length===1&&panels[0].id===id,'EXACTLY_ONE_PANEL:'+id);
      check(document.querySelectorAll('#adminToolTabs [aria-selected=true]').length===1,'ARIA_SELECTION');
    };
    selected('lessonReleaseSection');
    for(const tab of tabs){tab.click();selected(tab.getAttribute('aria-controls'))}
    tabs[1].click();$('studentFirstName').value='Synthetic';
    tabs[2].click();tabs[1].click();
    check($('studentFirstName').value==='Synthetic','FORM_STATE_LOST');
    tabs[1].dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
    selected('studentTransferSection');
    $('transferTargetId').value='fixturetarget';
    $('transferReferenceId').value='fixturereference';
    tabs[3].click();tabs[2].click();
    check($('transferTargetId').value==='fixturetarget'&&$('transferReferenceId').value==='fixturereference','TRANSFER_FORM_STATE_LOST');
    check(visible($('adminLogoutBtn')),'LOGOUT_NOT_VISIBLE');
    return true;
  }).toString()+")()");
  assert.equal(tested,true);
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  assert.equal(await evaluate("document.querySelectorAll('#importCard > [role=tabpanel]:not([hidden])').length"),1);
  await call('Page.addScriptToEvaluateOnNewDocument',{source:"window.__adminFixtureReloaded=true"});
  await evaluate("localStorage.setItem('fptAdminImportToken','synthetic-test-token');localStorage.setItem('fixtureUnrelatedPreference','preserve');document.getElementById('adminLogoutBtn').click();true");
  await until(()=>evaluate("window.__adminFixtureReloaded===true&&document.readyState==='complete'"),'LOGOUT_DID_NOT_RELOAD');
  const after=await evaluate("({token:localStorage.getItem('fptAdminImportToken'),preference:localStorage.getItem('fixtureUnrelatedPreference'),loginVisible:!document.getElementById('loginCard').classList.contains('hidden'),toolsHidden:document.getElementById('importCard').classList.contains('hidden'),clearedInput:document.getElementById('studentFirstName').value})");
  assert.deepEqual(after,{token:null,preference:'preserve',loginVisible:true,toolsHidden:true,clearedInput:''});
  console.log('ADMIN_TRANSFER_TABS_LOGOUT_BROWSER_PASS');
} finally {
  socket?.close();chrome.kill();await new Promise(resolve=>server.close(resolve));
  await fs.rm(profile,{recursive:true,force:true}).catch(()=>{});
}
