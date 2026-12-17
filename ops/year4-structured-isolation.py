import subprocess,json,re,yaml
refs=subprocess.check_output(['git','for-each-ref','--format=%(refname)','refs/remotes/origin'],text=True).splitlines()
seen={}; errors=[]; edges=[]; triggers=[]; privileged=0
for ref in refs:
    for line in subprocess.check_output(['git','ls-tree','-r',ref,'--','.github/workflows'],text=True).splitlines():
        meta,path=line.split('\t',1); blob=meta.split()[2]
        if blob in seen:continue
        seen[blob]=(ref,path)
        try:
            raw=subprocess.check_output(['git','show',blob],text=True)
            obj=yaml.load(raw,Loader=yaml.BaseLoader)
            if not isinstance(obj,dict):raise ValueError()
            on=obj.get('on',{})
            events=set(on if isinstance(on,(dict,list)) else [on])
            jobs=obj.get('jobs',{})
            sensitive=bool(re.search(r'secrets\.|wrangler|cloudflare|id-token\s*:\s*write',raw,re.I))
            privileged+=int(sensitive)
            if events.intersection({'workflow_call','repository_dispatch','pull_request_target','workflow_run','issue_comment','issues','pull_request','workflow_dispatch'}):
                triggers.append({'ref':ref,'path':path,'events':sorted(events),'privileged':sensitive})
            for name,job in jobs.items():
                if not isinstance(job,dict):continue
                if 'uses' in job:edges.append({'ref':ref,'path':path,'job':name,'target':job['uses'],'secrets_inherit':job.get('secrets')=='inherit'})
                for step in job.get('steps',[]):
                    if isinstance(step,dict) and 'uses' in step and (step['uses'].startswith('./') or 'FuturePerfectTuitions/' in step['uses']):edges.append({'ref':ref,'path':path,'job':name,'target':step['uses']})
        except Exception as e:errors.append({'ref':ref,'path':path,'error':type(e).__name__})
print(json.dumps({'refs':len(refs),'unique':len(seen),'privileged':privileged,'parse_errors':errors,'workflow_edges':edges,'externally_relevant_triggers':[x for x in triggers if x['privileged'] and set(x['events']).intersection({'workflow_call','repository_dispatch','pull_request_target','workflow_run','issue_comment','issues','pull_request'})]},sort_keys=True))
