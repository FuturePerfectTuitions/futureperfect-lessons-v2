import subprocess,yaml,re,json
refs=subprocess.check_output(['git','for-each-ref','--format=%(refname)','refs/remotes/origin'],text=True).splitlines()
seen=set(); rows=[]; bad=[]
for ref in refs:
 for line in subprocess.check_output(['git','ls-tree','-r',ref,'--','.github/workflows'],text=True).splitlines():
  meta,path=line.split('\t',1);blob=meta.split()[2]
  if blob in seen:continue
  seen.add(blob);raw=subprocess.check_output(['git','show',blob],text=True)
  try: obj=yaml.load(raw,Loader=yaml.BaseLoader)
  except yaml.YAMLError as e:
   bad.append({'path':path,'blob':blob,'line':e.problem_mark.line+1,'column':e.problem_mark.column+1});continue
  if not isinstance(obj,dict):continue
  on=obj.get('on',{});events=set(on if isinstance(on,(dict,list)) else [on])
  if 'pull_request' not in events:continue
  if not re.search(r'\$\{\{\s*secrets\.',raw):continue
  jobs=obj.get('jobs',{})
  rows.append({'path':path,'ref':ref,'blob':blob,'jobs':[{'name':n,'condition':j.get('if',''),'checkout_untrusted':any('checkout' in str(s.get('uses','')) and 'pull_request.head' in str(s.get('with',{})) for s in j.get('steps',[]) if isinstance(s,dict)),'local_execution':any('run' in s or str(s.get('uses','')).startswith('./') for s in j.get('steps',[]) if isinstance(s,dict))} for n,j in jobs.items() if isinstance(j,dict)]})
print(json.dumps({'malformed':bad,'secret_bearing_pr_count':len(rows),'secret_bearing_pr_paths':rows}))
