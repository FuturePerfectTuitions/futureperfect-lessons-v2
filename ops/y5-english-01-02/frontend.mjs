import {createHash} from 'node:crypto';
const domain='https://lessons.futureperfect.education';
const hash=b=>createHash('sha256').update(b).digest('hex');
const headers={'Cache-Control':'no-cache'};
const landing=await fetch(domain+'/',{headers,redirect:'manual'});
if(!landing.ok) throw Error('INDEX_'+landing.status);
const html=await landing.text();
const scripts=[...html.matchAll(/<script[^>]+src=['"]([^'"]+)['"]/gi)].map(x=>new URL(x[1],domain)).filter(url=>url.origin===domain);
const ids=/Y5T1EE?0[12]\b|Y5E[23]\b|Cogston|Gull Harbour|Larkspur Station|Figures of Speech and comprehension|Descriptive Writing Settings and Atmosphere/i;
let main=false;
for(const path of scripts){
 const res=await fetch(path,{headers,redirect:'manual'});
 if(!res.ok)throw Error('SCRIPT_'+res.status);
 const js=await res.text();
 const key=js.includes('resource-name')&&js.includes('Protected Answer Pack')&&js.includes('lesson-heading');
 if(key)main=true;
 const info={main:key,sha:hash(js),lessonSpecificReference:ids.test(js),titleDirect:/<h1>\$\{\w+\(\w+\.title\)\}/.test(js),resourceDirect:/resource-name">\$\{\w+\(\w+\.displayName\|\|/.test(js),answerProtection:js.includes('data-answer='),sameOriginVideo:js.includes('/resources/')&&js.includes('/open?viewId=')};
 console.log('BUNDLE '+JSON.stringify(info));
}
if(!main)throw Error('FRONTEND_UNCONFIRMED');
const api='https://api.cloudflare.com/client/v4/accounts/'+process.env.CLOUDFLARE_ACCOUNT_ID;
const auth={Authorization:'Bearer '+process.env.CLOUDFLARE_API_TOKEN};
const worker=await fetch(api+'/workers/scripts/fpt-portal-v2-rebuild-student-prod',{headers:auth,redirect:'manual'});
if(!worker.ok)throw Error('STUDENT_WORKER_'+worker.status);
const source=await worker.text();
const data={lessonSpecificReference:ids.test(source),displayNameUsed:source.includes('displayName'),scopesUsed:source.includes('presentationScopes'),variantsUsed:source.includes('videoVariants'),prepared:source.includes('READ_MODELS_KV'),material:source.includes('MATERIALS_R2'),looksLikeOverride:/displayNameOverride|resourceNameOverride|lessonTitleOverride/i.test(source)};
console.log('SERVICE '+JSON.stringify(data));
