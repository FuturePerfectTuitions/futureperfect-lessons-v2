import os,json,urllib.request,urllib.error,hashlib
base='https://api.cloudflare.com/client/v4/accounts/'+os.environ['CLOUDFLARE_ACCOUNT_ID']
headers={'Authorization':'Bearer '+os.environ['CLOUDFLARE_API_TOKEN']}
name='fpt-year4-lifecycle-history'
p='/r2/buckets/'+name
def req(method,path,body=None,raw=False):
 h=dict(headers)
 if body is not None:h['Content-Type']='application/octet-stream' if isinstance(body,bytes) else 'application/json'
 try:
  with urllib.request.urlopen(urllib.request.Request(base+path,headers=h,method=method,data=body if isinstance(body,bytes) else json.dumps(body).encode() if body is not None else None),timeout=30) as f:
   data=f.read();status=f.status
 except urllib.error.HTTPError as e:return e.code,None
 if raw:return status,data
 j=json.loads(data);assert j['success'];return status,j['result']
def ok(method,path,body=None):
 s,j=req(method,path,body);assert 200<=s<300,(method,path,s);return j
before=ok('GET','/r2/buckets?per_page=100')['buckets']
assert not any(x['name']==name for x in before),'Target already exists; stop'
ok('POST','/r2/buckets',{'name':name})
print('BUCKET_CREATED',flush=True)
rule={'rules':[{'id':'year4-lifecycle-indefinite','enabled':True,'prefix':'','condition':{'type':'Indefinite'}}]}
ok('PUT',p+'/lock',rule)
actual=ok('GET',p+'/lock')
assert any(x.get('enabled') is True and x.get('prefix','')=='' and x.get('condition',{}).get('type')=='Indefinite' for x in actual['rules'])
print('LOCK_VERIFIED',json.dumps(actual),flush=True)
key=p+'/objects/synthetic-retention-test-20261217.json'
original=b'{"synthetic":true,"revision":1}'
s,_=req('PUT',key,original,True);assert 200<=s<300,('synthetic initial write',s)
s,data=req('GET',key,raw=True);assert s==200 and data==original
overwrite,_=req('PUT',key,b'{"synthetic":true,"revision":2}',True)
delete,_=req('DELETE',key,raw=True)
s,data=req('GET',key,raw=True)
print(json.dumps({'overwrite_status':overwrite,'delete_status':delete,'original_preserved':s==200 and data==original,'original_sha256':hashlib.sha256(original).hexdigest()}),flush=True)
assert overwrite in (400,403,409,423) and delete in (400,403,409,423) and s==200 and data==original
