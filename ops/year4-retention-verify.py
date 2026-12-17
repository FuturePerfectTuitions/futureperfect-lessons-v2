import os,json,urllib.request,urllib.error,hashlib
base='https://api.cloudflare.com/client/v4/accounts/'+os.environ['CLOUDFLARE_ACCOUNT_ID']
p='/r2/buckets/fpt-year4-lifecycle-history'
key='synthetic-retention-test-20261217.json'
expected='2c958178bb0cd89145b0bf499ef05aaea9bdb6771f68f8f4c2ed991f70030ed9'
def req(method,path,body=None):
 h={'Authorization':'Bearer '+os.environ['CLOUDFLARE_API_TOKEN']}
 if body is not None:h['Content-Type']='application/json'
 try:
  with urllib.request.urlopen(urllib.request.Request(base+path,headers=h,method=method,data=json.dumps(body).encode() if body is not None else None),timeout=30) as f:return f.status,f.read()
 except urllib.error.HTTPError as e:return e.code,e.read()
def lock():
 s,d=req('GET',p+'/lock');j=json.loads(d);assert s==200 and j['success']
 rules=j['result']['rules'];assert any(x['id']=='year4-lifecycle-indefinite' and x['enabled'] is True and x.get('prefix','')=='' and x['condition']['type']=='Indefinite' for x in rules)
 return rules
def check():
 s,d=req('GET',p+'/objects/'+key);assert s==200
 digest=hashlib.sha256(d).hexdigest();assert digest==expected
 return digest
before=lock();digest=check()
s,d=req('DELETE',p+'/objects/'+key);single=json.loads(d)
print(json.dumps({'single_status':s,'single_body':single}),flush=True)
assert check()==digest
s,d=req('DELETE',p+'/objects',[key]);bulk=json.loads(d)
print(json.dumps({'bulk_status':s,'bulk_body':bulk}),flush=True)
after=check();rules=lock()
assert before==rules
assert s==200 and bulk['success'] is False and bulk['result'] is None and len(bulk['errors'])==1
print(json.dumps({'retention_verification':'PASS','before_sha256':digest,'after_sha256':after,'rules':rules,'synthetic_only':True}),flush=True)
