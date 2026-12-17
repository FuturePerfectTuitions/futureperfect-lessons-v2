import os,json,urllib.request,urllib.error,hashlib,re,datetime
from email.parser import BytesParser
from email.policy import default
base='https://api.cloudflare.com/client/v4/accounts/'+os.environ['CLOUDFLARE_ACCOUNT_ID']
headers={'Authorization':'Bearer '+os.environ['CLOUDFLARE_API_TOKEN'],'Content-Type':'application/json'}
def get(path,sql=None,params=None,raw=False):
    if sql is not None and not sql.startswith('SELECT '):raise RuntimeError('NONSELECT')
    try:
        with urllib.request.urlopen(urllib.request.Request(base+path,headers=headers,data=None if sql is None else json.dumps({'sql':sql,'params':params or []}).encode()),timeout=30) as f:
            if raw:return f.headers.get('Content-Type'),f.read()
            j=json.load(f)
    except urllib.error.HTTPError as e:raise RuntimeError('HTTP_'+str(e.code)) from None
    if not j.get('success'):raise RuntimeError('API_FAILURE')
    return j['result']
p='/workers/scripts/fpt-portal-v2-rebuild-student-prod'
def version():return get(p+'/deployments')['deployments'][0]['versions']
v=version()
assert len(v)==1 and v[0]['percentage']==100
mime,data=get(p,raw=True)
m=BytesParser(policy=default).parsebytes(('Content-Type: '+mime+'\r\nMIME-Version: 1.0\r\n\r\n').encode()+data)
parts=[x.get_payload(decode=True) for x in m.iter_parts() if (x.get_filename() or x.get_param('name',header='content-disposition'))=='index.js']
assert len(parts)==1
src=parts[0].decode()
# Emit only structural matches, never source or secret values.
patterns={'year5_profile':r'\.year\s*===\s*5','year5_assignment':r'b\.school_year\s*=\s*5','year5_context':r'year\s*:\s*5','year4_assignment':r'b\.school_year\s*=\s*4','year4_vr_markers':r'(?i)(?:year4|year_4|y4)[_-]?(?:vr|foundation)|(?:vr|foundation)[_-]?(?:year4|year_4|y4)','vr_eligibility_route':r'/api/v2/student/vr/eligibility','vr_launch_route':r'/api/v2/student/vr/launch'}
matches={k:len(re.findall(x,src)) for k,x in patterns.items()}
s=get(p+'/settings');b={x['name']:x for x in s['bindings']};db=b['DB'].get('database_id') or b['DB'].get('id')
def q(sql,params=[]):return get('/d1/database/'+db+'/query',sql,params)[0]['results']
day=datetime.datetime.now(datetime.timezone.utc).date().isoformat()
cte="WITH y4 AS (SELECT DISTINCT a.portal_user_id_norm AS uid FROM student_batch_assignments a JOIN batch_definitions b ON b.batch_key=a.batch_key WHERE lower(b.subject)='english' AND lower(b.stream)='11plus' AND b.school_year=4 AND a.effective_from<=? AND (a.effective_to IS NULL OR ?<a.effective_to) AND (b.active_from IS NULL OR b.active_from<=?) AND (b.active_to IS NULL OR ?<b.active_to)) "
# SELECT-only guard accepts the query by using a subquery rather than CTE.
sub=cte.split(' AS (',1)[1][:-2]
counts=q("SELECT COUNT(*) AS year4_assignments, SUM(CASE WHEN EXISTS (SELECT 1 FROM student_batch_assignments a JOIN batch_definitions b ON b.batch_key=a.batch_key WHERE a.portal_user_id_norm=y.uid AND lower(b.subject)='english' AND lower(b.stream)='11plus' AND b.school_year=5 AND a.effective_from<=? AND (a.effective_to IS NULL OR ?<a.effective_to) AND (b.active_from IS NULL OR ?<b.active_from) AND (b.active_to IS NULL OR ?<b.active_to)) THEN 1 ELSE 0 END) AS also_year5_assignment FROM ("+sub+") y",[day]*8)
grants=q("SELECT COUNT(DISTINCT g.user_id) AS year4_assignees_with_unrevoked_unexpired_vr_grants FROM vr_launch_grants g JOIN ("+sub+") y ON y.uid=g.user_id WHERE g.revoked_at IS NULL AND g.session_expiry>?",[day]*4+[int(datetime.datetime.now(datetime.timezone.utc).timestamp()*1000)])
schema=q("SELECT name FROM sqlite_master WHERE type='table' AND (lower(name) LIKE '%vr%' OR lower(name) LIKE '%entitle%' OR lower(name) LIKE '%year4%')")
assert version()==v,'VERSION_DRIFT'
print(json.dumps({'portal_version':v,'module_sha256':hashlib.sha256(parts[0]).hexdigest(),'source_markers':matches,'aggregate_assignments':counts,'aggregate_grants':grants,'entitlement_tables':schema,'year4_binding_names':[k for k in b if re.search(r'YEAR.?4|FOUNDATION|Y4_',k,re.I)],'vr_release':b['VR_STUDENT_RELEASE'].get('text'),'effective_year4_entitlement':'requires source review; grants are not entitlement'},sort_keys=True))
