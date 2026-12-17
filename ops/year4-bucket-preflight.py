import os,json,urllib.request,urllib.error
base='https://api.cloudflare.com/client/v4/accounts/'+os.environ['CLOUDFLARE_ACCOUNT_ID']
headers={'Authorization':'Bearer '+os.environ['CLOUDFLARE_API_TOKEN'],'Content-Type':'application/json'}
name='fpt-year4-lifecycle-history'
def api(method,path,body=None):
    try:
        with urllib.request.urlopen(urllib.request.Request(base+path,headers=headers,method=method,data=None if body is None else json.dumps(body).encode()),timeout=30) as f:j=json.load(f)
    except urllib.error.HTTPError as e:raise RuntimeError(method+' '+path+' HTTP_'+str(e.code)) from None
    if not j.get('success'):raise RuntimeError(method+' '+path+' API_FAILURE')
    return j['result']
# Do not touch an existing bucket, even if it has the proposed name.
existing=api('GET','/r2/buckets?per_page=100')['buckets']
if any(x['name']==name for x in existing):raise RuntimeError('TARGET_ALREADY_EXISTS_STOP')
# This token's scope and other account principals cannot be established by
# bucket inventory. Do not provision until owner-only administration is proven.
print(json.dumps({'target_absent':True,'owner_only_admin':'UNVERIFIED','status':'HOLD_OWNER_ONLY_ADMIN_EVIDENCE_REQUIRED'}))
