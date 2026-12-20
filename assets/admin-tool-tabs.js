// Layout only. Keep existing tool elements mounted, their event handlers and
// signed session intact; switching tabs must never initiate an API request.
(() => {
  // Browser sign-out: remove only the existing Admin token. Reload to clear
  // all transient student/credential displays and captured in-memory tokens.
  // Do not clear the saved CSV directory handle or change any server records.
  const TOKEN_KEY='fptAdminImportToken';
  const logout=document.getElementById('adminLogoutBtn');
  function signOut(){
    localStorage.removeItem(TOKEN_KEY);
    window.location.reload();
  }
  logout?.addEventListener('click',signOut);
  window.addEventListener('storage',event=>{
    if(event.key===TOKEN_KEY&&event.newValue===null)window.location.reload();
  });
  window.addEventListener('pageshow',event=>{
    if(event.persisted&&!localStorage.getItem(TOKEN_KEY))window.location.reload();
  });
  const home=document.getElementById('adminToolsHome');
  const card=document.getElementById('importCard');
  const grid=home?.querySelector('.admin-tools-grid');
  if(!home||!card||!grid||document.getElementById('adminToolTabs'))return;
  const order=['lessonReleaseSection','registrationSection','studentManagerSection','studentTransferSection','portalLookupSection','trialManagerSection','replaceResourceSection'];
  const entries=[...grid.querySelectorAll('button[data-admin-target]')].map(button=>{
    const id=button.dataset.adminTarget;
    const panel=document.getElementById(id);
    const label=button.closest('.admin-tool')?.querySelector('h3')?.textContent?.trim()||button.textContent.trim();
    return {id,panel,label};
  });
  const sections=[...card.children].filter(el=>el.matches('.admin-section')&&el!==home);
  // Fail open to the existing layout rather than hiding an unregistered tool.
  if(!entries.length||entries.some(e=>!e.panel||!e.label)||
    new Set(entries.map(e=>e.id)).size!==entries.length||
    sections.some(panel=>!entries.some(e=>e.panel===panel)))return;
  const rank=id=>order.includes(id)?order.indexOf(id):order.length;
  entries.sort((a,b)=>rank(a.id)-rank(b.id));
  const bar=document.createElement('div');
  bar.id='adminToolTabs';
  bar.className='admin-tab-bar';
  bar.setAttribute('role','tablist');
  bar.setAttribute('aria-label','Admin tools');
  const style=document.createElement('style');
  style.id='adminToolTabStyles';
  style.textContent=[
    '#importCard[data-admin-tabbed] #adminToolsHome{padding-bottom:16px;margin-bottom:22px}',
    '#importCard[data-admin-tabbed] #adminToolsHome .admin-tools-grid{display:none!important}',
    '#importCard[data-admin-tabbed]>.admin-section[hidden]{display:none!important}',
    '#importCard[data-admin-tabbed]>.admin-section[role=tabpanel]{padding-bottom:0;margin-bottom:0;border-bottom:0}',
    '.admin-tab-bar{display:flex;flex-wrap:wrap;gap:7px;margin-top:14px}',
    '.admin-tab-bar button{border:1px solid #d5dfeb;color:#26354d;background:#f5f7fb;padding:10px 13px;border-radius:8px;font-size:14px;text-align:left;white-space:normal}',
    '.admin-tab-bar button[aria-selected=true]{background:#1f4fd1;color:white;border-color:#1f4fd1}',
    '.admin-tab-bar button:focus-visible{outline:3px solid #78a4fc;outline-offset:3px}',
    '@media(max-width:600px){.admin-tab-bar button{flex:1 1 calc(50% - 8px)}}'
  ].join('\n');
  document.head.append(style);
  let active='';
  function select(id,focus=false){
    if(!entries.some(e=>e.id===id))return;
    active=id;
    for(const e of entries){
      const selected=e.id===active;
      e.tab.setAttribute('aria-selected',String(selected));
      e.tab.tabIndex=selected?0:-1;
      e.panel.hidden=!selected;
    }
    if(focus)entries.find(e=>e.id===active).tab.focus();
  }
  for(const e of entries){
    const tab=document.createElement('button');
    tab.type='button';
    tab.id='adminTab-'+e.id;
    tab.textContent=e.label;
    tab.setAttribute('role','tab');
    tab.setAttribute('aria-controls',e.id);
    e.panel.setAttribute('role','tabpanel');
    e.panel.setAttribute('aria-labelledby',tab.id);
    e.tab=tab;
    tab.addEventListener('click',()=>select(e.id));
    tab.addEventListener('keydown',event=>{
      const i=entries.indexOf(e),n=entries.length;
      let next;
      if(event.key==='ArrowRight')next=(i+1)%n;
      else if(event.key==='ArrowLeft')next=(i+n-1)%n;
      else if(event.key==='Home')next=0;
      else if(event.key==='End')next=n-1;
      else return;
      event.preventDefault();
      select(entries[next].id,true);
    });
    bar.append(tab);
  }
  home.append(bar);
  grid.hidden=true;
  card.setAttribute('data-admin-tabbed','true');
  select(entries.some(e=>e.id===order[0])?order[0]:entries[0].id);
})();

