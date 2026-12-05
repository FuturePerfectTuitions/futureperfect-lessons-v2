// Mount from an authenticated same-origin Portal admin view; no credentials
// are stored in the page. Do not publish without the service binding and guard.
export async function mountSparkAdmin(root){
 const api="/api/v1/admin/spark";
 const make=(tag,text)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;return e;};
 async function get(path,options={}){const r=await fetch(api+path,{credentials:"same-origin",...options});if(!r.ok)throw Error("SPARK request failed ("+r.status+")");return r.json();}
 const button=(label,action)=>{const b=make("button",label);b.type="button";b.onclick=async()=>{b.disabled=true;try{await action();}catch(e){status.textContent=e.message;}finally{b.disabled=false;}};return b;};
 root.replaceChildren(make("h2","SPARK Reports"));
 const status=make("p","Loading confidential reports…");root.append(status);
 const rosterArea=make("section"),runsArea=make("section");root.append(rosterArea,runsArea);
 async function refresh(){
  const [roster,runs]=await Promise.all([get("/roster"),get("/runs")]);
  rosterArea.replaceChildren(make("h3","Year 5 11+ roster"));
  for(const s of roster){
   const line=make("div");line.append(make("span",(s.firstName||"Name unknown")+" · "+s.delivery.join(", ")+" "));
   const input=make("input");input.value=s.fullName||"";input.placeholder="Confirm full name";input.maxLength=120;input.setAttribute("aria-label","Confirmed full name");
   line.append(input,button("Confirm name",async()=>{await get("/names",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({studentId:s.id,fullName:input.value})});await refresh();}));rosterArea.append(line);
  }
  runsArea.replaceChildren(make("h3","Report history"),button("Refresh",refresh),button("Generate owner preview",async()=>{await get("/preview",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});status.textContent="Preview requested. Refresh to see its status.";}));
  for(const run of runs){
   const entry=make("div");entry.append(make("p",run.week_end+" · "+run.status+" · "+run.ready_count+"/"+run.roster_count+" ready"));
   entry.append(button("View reports",async()=>{
    const list=await get("/runs/"+encodeURIComponent(run.run_id)+"/reports"),items=make("ul");
    for(const item of list){const li=make("li",item.display_name+" · "+item.status+" ");if(item.page_count){const a=make("a","Download PDF");a.href=api+"/runs/"+encodeURIComponent(run.run_id)+"/reports/"+encodeURIComponent(item.student_key);a.download="FPT-SPARK.pdf";li.append(a);}items.append(li);}entry.append(items);
   }));runsArea.append(entry);
  }
  status.textContent=roster.length+" children in the current reporting roster.";
 }
 try{await refresh();}catch(e){status.textContent=e.message;}
}
