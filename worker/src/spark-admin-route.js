// Isolated reporting proxy. Student session cookies are never forwarded to SPARK.
const PREFIX="/api/v1/admin/spark";
const json=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
function route(path,method){
 const suffix=path.slice(PREFIX.length);
 if(method==="GET"&&["/runs","/roster"].includes(suffix))return "/admin"+suffix;
 if(method==="GET"&&/^\/runs\/[A-Za-z0-9_-]{1,100}\/reports(?:\/[a-f0-9]{64})?$/.test(suffix))return "/admin"+suffix;
 if(method==="POST"&&["/names","/preview"].includes(suffix))return "/admin"+suffix;
 return null;
}
export async function sparkAdmin(request,env,ctx,delegate){
 const url=new URL(request.url);
 if(url.pathname!==PREFIX&&!url.pathname.startsWith(PREFIX+"/"))return null;
 const target=route(url.pathname,request.method);
 if(!target)return json({error:"NOT_FOUND"},404);
 const origin=request.headers.get("Origin");
 // Restrict all mutations to the same origin, not student or cross-origin scripts.
 if(request.method==="POST"&&origin!==url.origin)return json({error:"ORIGIN_NOT_ALLOWED"},403);
 if(origin&&origin!==url.origin)return json({error:"ORIGIN_NOT_ALLOWED"},403);
 const sessionURL=new URL("/api/v1/student/session",url);
 const session=await delegate.fetch(new Request(sessionURL,{method:"GET",headers:request.headers}),env,ctx);
 const body=await session.json().catch(()=>null);
 // Reuse the production session guard and superuser policy. No user supplied role
 // or identity header is trusted.
 const configured=String(env.ADMIN_SUPERUSER_IDS||"admin").split(",").map(s=>s.trim().toLowerCase()).filter(Boolean);
 const id=String(body?.portalUserId||body?.student?.portalUserId||"").trim().toLowerCase();
 if(!session.ok||!body?.ok||body.accountLocked||!configured.includes(id)||!(body.superuser===true||body.student?.superuser===true))return json({error:"NOT_FOUND"},404);
 if(!env.SPARK||!env.SPARK_ADMIN_TOKEN||String(env.SPARK_ADMIN_TOKEN).length<32)return json({error:"SPARK_NOT_CONFIGURED"},503);
 const headers=new Headers({"Authorization":"Bearer "+env.SPARK_ADMIN_TOKEN});
 let data;
 if(request.method==="POST"){
  if(!request.headers.get("Content-Type")?.startsWith("application/json"))return json({error:"INVALID_BODY"},415);
  data=await request.text();if(data.length>4096)return json({error:"BODY_TOO_LARGE"},413);
  headers.set("Content-Type","application/json");
 }
 const result=await env.SPARK.fetch(new Request("https://spark.internal"+target,{method:request.method,headers,body:data}));
 const out=new Headers();
 out.set("Content-Type",result.headers.get("Content-Type")||"application/json");
 const disposition=result.headers.get("Content-Disposition");if(disposition)out.set("Content-Disposition",disposition);
 out.set("Cache-Control","private,no-store");out.set("X-Content-Type-Options","nosniff");
 return new Response(result.body,{status:result.status,headers:out});
}
