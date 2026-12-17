import os,json,urllib.request,urllib.error,urllib.parse
base='https://api.cloudflare.com/client/v4/accounts/'+os.environ['CLOUDFLARE_ACCOUNT_ID']
headers={'Authorization':'Bearer '+os.environ['CLOUDFLARE_API_TOKEN']}
def get(path):
    try:
        with urllib.request.urlopen(urllib.request.Request(base+path,headers=headers),timeout=30) as f:j=json.load(f)
    except urllib.error.HTTPError as e:return None,'HTTP_'+str(e.code)
    if not j.get('success'):return None,'API_FAILURE'
    return j,None
def emit(section,result):print(json.dumps({'section':section,**result},sort_keys=True),flush=True)
j,e=get('/r2/buckets?per_page=100')
if e:emit('r2_inventory',{'error':e})
else:
    buckets=j['result'].get('buckets',[]); info=j.get('result_info') or {}
    emit('r2_inventory',{'count':len(buckets),'names':[x['name'] for x in buckets],'pagination':{'truncated':bool(info.get('cursor') or info.get('is_truncated') or info.get('total_count',len(buckets))>len(buckets))}})
    for b in buckets:
        name=b['name']; k,err=get('/r2/buckets/'+urllib.parse.quote(name,safe='')+'/lock')
        if err:emit('r2_lock',{'bucket':name,'error':err})
        else:
            rules=k['result'].get('rules',[]) if isinstance(k['result'],dict) else k['result']
            emit('r2_lock',{'bucket':name,'rules':[{'enabled':x.get('enabled'),'prefix':x.get('prefix'),'condition':x.get('condition')} for x in rules]})
j,e=get('/workers/durable_objects/namespaces?per_page=100')
if e:emit('durable_objects',{'error':e})
else:
    rows=j['result'];info=j.get('result_info') or {}
    emit('durable_objects',{'count':len(rows),'namespaces':[{'name':x.get('name'),'script':x.get('script'),'class':x.get('class')} for x in rows],'pagination':{'truncated':bool(info.get('cursor') or info.get('total_count',len(rows))>len(rows))}})
