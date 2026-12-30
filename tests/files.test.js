import test from "node:test"; import assert from "node:assert/strict";
import { classifyArtifact, suggestName, logicalPath, searchFiles, buildTree, versionPlan, archiveSuggestions, projectOverview, duplicateGroups, isSecretName, fileAnalytics } from "../src/files.js";
import worker from "../worker-single.js";
const call=async(path,body,method)=>{ const r=await worker.fetch(new Request("https://x"+path,{method:method||(body?"POST":"GET"),headers:{"Content-Type":"application/json",Authorization:"Bearer test-admin-token-123456"},body:body?JSON.stringify(body):undefined}),{NEXUS_ADMIN_TOKEN:"test-admin-token-123456"}); return {s:r.status,j:await r.json()}; };

test("classification naming paths secrets",()=>{
  assert.equal(classifyArtifact({name:"app.js"}).category,"source");
  assert.equal(classifyArtifact({name:"sales-report.md"}).category,"report");
  assert.equal(classifyArtifact({name:"shot.png",purpose:"screenshot"}).storageClass,"Temporary");
  assert.match(suggestName({name:"My Report.md",project:"Retail IQ",date:"2026-12-30",version:2}),/^retail-iq__my-report_2026-12-30_v2\.md$/);
  assert.equal(logicalPath({project:"Retail IQ",category:"report",name:"a.md"}),"projects/retail-iq/report/a.md");
  assert.equal(logicalPath({category:"shared",name:"logo.png"}),"shared/resources/logo.png");
  assert.ok(isSecretName(".env")); assert.ok(isSecretName("api-key.txt"));
});
test("search tree versions archive overview analytics",()=>{
  const es=[{id:"1",name:"sales-report.md",project:"retail",category:"report",logicalPath:"projects/retail/report/sales-report.md",contentHash:"h",sizeBytes:10,importance:"high",storageClass:"Permanent",location:"d1",createdAt:"2026-12-01",updatedAt:"2026-12-02",contentText:"revenue analysis dashboard"},
            {id:"2",name:"copy.md",project:"retail",category:"report",logicalPath:"projects/retail/report/copy.md",contentHash:"h",sizeBytes:10,storageClass:"Active",location:"d1",createdAt:"2026-12-03",updatedAt:"2026-12-03"}];
  assert.equal(searchFiles(es,{q:"analysis"})[0].id,"1");
  assert.equal(searchFiles(es,{project:"retail",category:"report"}).length,2);
  assert.equal(buildTree(es).files,2);
  assert.equal(versionPlan(es[0],"h").action,"no-copy");
  assert.equal(versionPlan(es[0],"x").version,2);
  assert.equal(duplicateGroups(es)[0].wastedBytes,10);
  assert.equal(archiveSuggestions(es,[{name:"retail",status:"done"}]).length,2);
  assert.equal(projectOverview({name:"retail",objective:"sell"},es).importantFiles.length,1);
  assert.equal(fileAnalytics(es,1000).utilizationPct,2);
});
test("worker files: projects organize search preview version security demo",async()=>{
  let r=await call("/api/files/projects",{name:"Alpha App",objective:"demo objective",nextSteps:"ship"});
  assert.equal(r.j.ok,true);
  r=await call("/api/files/organize",{name:"notes.md",project:"Alpha App",content:"# Revenue analysis\nhello",taskId:"task_1"});
  assert.equal(r.j.ok,true,r.j.error); const id=r.j.entry.id;
  assert.match(r.j.entry.logicalPath,/^projects\/alpha-app\/report\//);
  assert.equal(r.j.entry.taskId,"task_1");
  r=await call("/api/files/organize",{name:"data.csv",project:"Beta",content:"a,b\n1,2"});
  assert.equal(r.j.entry.category,"data");
  r=await call("/api/files/search?q=analysis");
  assert.ok(r.j.results.some(e=>e.id===id));
  r=await call("/api/files/tree"); assert.ok(r.j.tree.files>=2);
  r=await call("/api/files/entries/"+id+"/preview"); assert.match(r.j.preview.preview,/Revenue/);
  r=await call("/api/files/entries/"+id+"/version",{content:"# Revenue analysis\nhello"});
  assert.equal(r.j.plan.action,"no-copy");
  r=await call("/api/files/entries/"+id+"/version",{content:"# Revenue analysis v2"});
  assert.equal(r.j.entry.version,2);
  r=await call("/api/files/entries/"+id+"/versions"); assert.ok(r.j.versions.length>=1);
  r=await call("/api/files/organize",{name:".env",project:"Alpha App",content:"SECRET=x"});
  assert.equal(r.s,403);
  r=await call("/api/files/entries/"+id+"/transfer",{toAccount:"drive-2"});
  assert.equal(r.s,403); assert.ok(r.j.approval);
  r=await call("/api/files/entries/"+id,null,"DELETE"); assert.equal(r.s,403);
  r=await call("/api/files/projects/alpha-app/overview"); assert.equal(r.j.overview.objective,"demo objective");
  r=await call("/api/files/demo",{}); assert.equal(r.j.ok,true); assert.ok(r.j.created>=4);
  r=await call("/api/files/status"); assert.equal(r.j.module,"file-organization"); assert.ok(r.j.analytics.files>=4);
});
