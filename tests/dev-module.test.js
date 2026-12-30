import test from "node:test"; import assert from "node:assert/strict";
import worker, { sanitizeDevPath, securityReview, architecturePlan, ciWorkflowYaml } from "../worker-single.js";
const base="https://nexus-api.crazzyjadu.workers.dev";
async function call(path,method="GET",body,env={}){env={NEXUS_ADMIN_TOKEN:"test-admin-token-123456",...env};const r=await worker.fetch(new Request(base+path,{method,headers:{"Content-Type":"application/json",Authorization:"Bearer test-admin-token-123456"},body:body?JSON.stringify(body):undefined}),env);return{status:r.status,body:await r.json()};}
test("dev status, path guard, security review, plan, CI yaml",async()=>{
 const s=await call("/api/dev/status"); assert.equal(s.body.ok,true); assert.equal(s.body.zeroCost,true);
 assert.ok(s.body.codingModels.length>0); assert.match(s.body.ci.isolation,/never permanent/);
 assert.equal(sanitizeDevPath("../etc/passwd"),null); assert.equal(sanitizeDevPath(".env"),null);
 assert.equal(sanitizeDevPath("src/app.js"),"src/app.js");
 const bad=securityReview([{path:"a.js",content:"eval(x); el.innerHTML=y; const k='sk-12345678901234567890'"}]);
 assert.equal(bad.verdict,"block"); assert.ok(bad.findings.some(f=>f.rule==="hardcoded-secret"));
 assert.equal(securityReview([{path:"a.js",content:"export const x=1;"}]).score,100);
 assert.match(architecturePlan("x","y").stack.ci,/GitHub Actions/);
 assert.match(ciWorkflowYaml(),/contents: read/); assert.match(ciWorkflowYaml(),/timeout-minutes: 10/);});
test("project workspace files versions rollback review",async()=>{
 const p=await call("/api/dev/projects","POST",{name:"demo-test",description:"test app"}); assert.equal(p.body.ok,true);
 const id=p.body.project.id; assert.ok(p.body.plan.layers.length>=4);
 const f1=await call(`/api/dev/projects/${id}/files`,"POST",{path:"index.html",content:"<h1>v1</h1>"}); assert.equal(f1.body.file.version,1);
 const f2=await call(`/api/dev/projects/${id}/files`,"POST",{path:"index.html",content:"<h1>v2</h1>"}); assert.equal(f2.body.file.version,2);
 const secret=await call(`/api/dev/projects/${id}/files`,"POST",{path:".env",content:"KEY=1"}); assert.equal(secret.status,400);
 const vers=await call(`/api/dev/projects/${id}/versions`); assert.ok(vers.body.versions.length>=2);
 const v1=vers.body.versions.find(v=>v.version===1);
 const rb=await call(`/api/dev/projects/${id}/rollback`,"POST",{versionId:v1.id}); assert.equal(rb.body.ok,true);
 const files=await call(`/api/dev/projects/${id}/files`); assert.match(files.body.files[0].content,/v1/);
 const rev=await call(`/api/dev/projects/${id}/review`,"POST",{}); assert.equal(rev.body.review.verdict,"pass");});
test("generate via coding router simulated fallback + deploy/github approval gates",async()=>{
 const p=await call("/api/dev/projects","POST",{name:"gen-test"}); const id=p.body.project.id;
 const env={GEMINI_API_KEY:"x",GROQ_API_KEY:"x",OPENROUTER_API_KEY:"x",COHERE_API_KEY:"x",ZAI_API_KEY:"x"};
 const orig=globalThis.fetch;
 globalThis.fetch=async(url)=>{ if(String(url).includes("groq")) return new Response(JSON.stringify({model:"openai/gpt-oss-120b",choices:[{message:{content:"export const add=(a,b)=>a+b;"}}],usage:{total_tokens:20}}),{status:200,headers:{"content-type":"application/json"}});
   if(String(url).includes("generativelanguage")) return new Response("{}",{status:404});
   return orig(url); };
 try{ const g=await call(`/api/dev/projects/${id}/generate`,"POST",{prompt:"write add function",path:"src/add.js"},env);
   assert.equal(g.body.ok,true); assert.equal(g.body.provider,"groq"); assert.match(g.body.code,/add/); assert.equal(g.body.saved.file.path,"src/add.js");
 } finally { globalThis.fetch=orig; }
 const dep=await call(`/api/dev/projects/${id}/deploy-request`,"POST",{target:"preview"});
 assert.equal(dep.status,403); assert.equal(dep.body.needsApproval,true);
 await call(`/api/approvals/${dep.body.approval.id}/decide`,"POST",{decision:"approved"});
 const dep2=await call(`/api/dev/projects/${id}/deploy-request`,"POST",{target:"preview",approvalId:dep.body.approval.id});
 assert.equal(dep2.body.ok,true); assert.match(dep2.body.deploy.cost,/Rs 0/);
 const gh=await call(`/api/dev/projects/${id}/github-commit`,"POST",{path:"src/add.js"});
 assert.equal(gh.status,403);});
test("demo app backend CRUD",async()=>{
 const h=await call("/api/demo/health"); assert.equal(h.body.ok,true);
 const a=await call("/api/demo/items","POST",{title:"Learn SQL joins"}); assert.equal(a.body.ok,true);
 const list=await call("/api/demo/items"); assert.ok(list.body.items.some(i=>i.title==="Learn SQL joins"));
 const t=await call("/api/demo/items/"+a.body.item.id,"POST",{}); assert.equal(t.body.item.done,true);});
