import os,json,urllib.request,urllib.error,datetime,re
base='https://api.cloudflare.com/client/v4/accounts/'+os.environ['CLOUDFLARE_ACCOUNT_ID']
token=os.environ['CLOUDFLARE_API_TOKEN']
def api(path,sql=None,params=None):
    if sql is not None and not re.match(r'^SELECT\s',sql,re.I): raise RuntimeError('nonselect')
    req=urllib.request.Request(base+path,headers={'Authorization':'Bearer '+token,'Content-Type':'application/json'},data=None if sql is None else json.dumps({'sql':sql,'params':params or []}).encode(),method='GET' if sql is None else 'POST')
    try:
        with urllib.request.urlopen(req,timeout=30) as f: j=json.load(f)
    except urllib.error.HTTPError as e: raise RuntimeError('HTTP_'+str(e.code)) from None
    if not j.get('success'): raise RuntimeError('API_FAILURE')
    return j
def pages(path):
    out=[]
    for p in range(1,101):
        j=api(path+('? ' if False else '?')+'page='+str(p)+'&per_page=100')
        rows=j['result'];out+=rows
        info=j.get('result_info') or {}
        if info.get('total_pages') is not None and p>=info['total_pages']: return out
        if len(rows)<100:return out
    raise RuntimeError('pagination_limit')
def emit(label,fn):
    try: print(json.dumps({'section':label,'result':fn()},sort_keys=True),flush=True)
    except Exception as e:
        print(json.dumps({'section':label,'error':str(e) if isinstance(e,RuntimeError) else type(e).__name__}),flush=True)
        failures.append(label)
failures=[]
def workers():
    rows=pages('/workers/workers')
    out=[]
    for w in rows:
        name=w['name']; d=api('/workers/scripts/'+name+'/deployments')['result']['deployments']
        s=api('/workers/scripts/'+name+'/settings')['result']
        flags={x['name']:x.get('text') for x in s.get('bindings',[]) if x.get('type')=='plain_text' and re.search(r'RELEASE|BANK_SHA',x['name']) and (x.get('text') in ('true','false') or re.fullmatch(r'[a-f0-9]{40}',x.get('text','')))}
        out.append({'name':name,'active':{'id':d[0]['id'],'versions':d[0]['versions']} if d else None,'flags':flags,'year4_binding_names':[x['name'] for x in s.get('bindings',[]) if re.search(r'YEAR.?4|FOUNDATION|Y4_',x['name'],re.I)]})
    return out
def projects():
    return [{'name':x['name'],'production_deployment_id':(x.get('canonical_deployment') or {}).get('id'),'latest_deployment_id':(x.get('latest_deployment') or {}).get('id')} for x in pages('/pages/projects')]
def portal():
    name='fpt-portal-v2-rebuild-student-prod'
    s=api('/workers/scripts/'+name+'/settings')['result']
    d=api('/workers/scripts/'+name+'/deployments')['result']['deployments'][0]
    b={x['name']:x for x in s['bindings']}
    db=b['DB'].get('database_id') or b['DB'].get('id')
    day=datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    sql="SELECT COUNT(DISTINCT a.portal_user_id_norm) AS active_year4_english_11plus_assignments FROM student_batch_assignments a JOIN batch_definitions b ON b.batch_key=a.batch_key WHERE lower(b.subject)='english' AND lower(b.stream)='11plus' AND b.school_year=4 AND a.effective_from<=? AND (a.effective_to IS NULL OR ?<a.effective_to) AND (b.active_from IS NULL OR b.active_from<=?) AND (b.active_to IS NULL OR ?<b.active_to)"
    rows=api('/d1/database/'+db+'/query',sql,[day]*4)['result'][0]['results']
    schema=api('/d1/database/'+db+'/query',"SELECT name FROM sqlite_master WHERE type='table' AND (lower(name) LIKE '%vr%' OR lower(name) LIKE '%entitle%' OR lower(name) LIKE '%year4%')")['result'][0]['results']
    return {'active_version':d['versions'],'release_flags':{k:v.get('text') for k,v in b.items() if 'RELEASE' in k and v.get('type')=='plain_text' and v.get('text') in ('true','false')},'year4_binding_names':[k for k in b if re.search(r'YEAR.?4|FOUNDATION|Y4_',k,re.I)],'assignment_counts':rows,'candidate_entitlement_tables':schema,'actual_year4_entitlement_count':'UNKNOWN_PENDING_SOURCE_RECONCILIATION'}
emit('workers',workers)
emit('pages',projects)
emit('portal',portal)
if failures: raise SystemExit(1)
