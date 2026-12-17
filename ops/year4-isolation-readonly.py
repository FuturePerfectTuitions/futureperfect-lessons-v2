import os,json,urllib.request,hashlib,re,subprocess
from email.parser import BytesParser
from email.policy import default
base='https://api.cloudflare.com/client/v4/accounts/'+os.environ['CLOUDFLARE_ACCOUNT_ID']
headers={'Authorization':'Bearer '+os.environ['CLOUDFLARE_API_TOKEN']}
p='/workers/scripts/fpt-vr-review-staging-originality'
def get(path,raw=False):
    with urllib.request.urlopen(urllib.request.Request(base+path,headers=headers),timeout=30) as f:
        if raw:return f.headers['Content-Type'],f.read()
        j=json.load(f)
    assert j['success'];return j['result']
v=get(p+'/deployments')['deployments'][0]['versions']
assert v==[{'version_id':'027cf0c9-13aa-402c-87c2-f3d0cf420669','percentage':100}]
mime,data=get(p,True)
m=BytesParser(policy=default).parsebytes(('Content-Type: '+mime+'\r\nMIME-Version: 1.0\r\n\r\n').encode()+data)
parts=[x.get_payload(decode=True) for x in m.walk() if not x.is_multipart() and ((x.get_filename() or x.get_param('name',header='content-disposition') or '').endswith(('.js','.mjs')) or 'javascript' in x.get_content_type())]
if not parts and not m.is_multipart():parts=[data]
assert parts
src=b'\n'.join(parts).decode()
markers=['https://token.actions.githubusercontent.com','fpt-vr-review-staging-originality','owner-review-bridge.yml','refs/heads/main','1488122270','1492291285','RS256','/snapshot','/reserve','/commit']
s=get(p+'/settings')
print(json.dumps({'section':'oidc','version':v,'module_sha256':[hashlib.sha256(x).hexdigest() for x in parts],'markers':{x:x in src for x in markers},'bindings':[{'name':x['name'],'type':x['type']} for x in s['bindings']],'version_stable':get(p+'/deployments')['deployments'][0]['versions']==v}))
# Inspect tracked workflows on all fetched branch heads, without executing them.
refs=subprocess.check_output(['git','for-each-ref','--format=%(refname)','refs/remotes/origin'],text=True).splitlines()
seen=set(); hits=[]
for ref in refs:
    paths=subprocess.check_output(['git','ls-tree','-r','--name-only',ref,'--','.github/workflows'],text=True).splitlines()
    for path in paths:
        blob=subprocess.check_output(['git','rev-parse',ref+':'+path],text=True).strip()
        if blob in seen:continue
        seen.add(blob)
        body=subprocess.check_output(['git','show',blob],text=True)
        if re.search(r'(?m)^\s*(repository_dispatch|workflow_call|pull_request_target|workflow_run)\s*:',body) and re.search(r'secrets\.|wrangler|cloudflare',body,re.I):
            hits.append({'ref':ref,'path':path,'blob':blob,'triggers':re.findall(r'(?m)^\s*(repository_dispatch|workflow_call|pull_request_target|workflow_run)\s*:',body)})
print(json.dumps({'section':'portal_entrypoints','refs':len(refs),'unique_workflows':len(seen),'candidate_paths':hits}))
