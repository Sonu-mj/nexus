import test from "node:test"; import assert from "node:assert";
import { DAILY_OPERATION, dailyJournal, recurringFailureJournal, timeSavedEstimate, failureSignature }
  from "../src/daily-operation.js";
import worker from "../worker-single.js";
const env = { NEXUS_ADMIN_TOKEN: "test-admin-token-123456", GROQ_API_KEY: "x" };
const req = (p, o={}) => new Request("https://nexus.test"+p,
  { headers: { authorization: "Bearer test-admin-token-123456" }, ...o });
const done = (id, goal, extra={}) => ({ id, goal, status:"completed",
  createdAt:"2026-12-31T01:00:00Z", result:{ verified:true, latencyMs:60000 }, ...extra });

test("daily operation: reliability first, security/spending unchanged, Rs0", () => {
  assert.equal(DAILY_OPERATION.priority[0], "reliability");
  assert.match(DAILY_OPERATION.security, /unchanged/);
  assert.match(DAILY_OPERATION.spending, /Rs 0/);
  assert.ok(DAILY_OPERATION.learnFrom.includes("rejections"));
});
test("journal from conversations tasks corrections approvals rejections, no secrets", () => {
  const j = dailyJournal({
    conversations:[{createdAt:"2026-12-31T00:00:00Z"}],
    messages:[{role:"user",at:"2026-12-31T00:01:00Z"},{role:"assistant",at:"2026-12-31T00:02:00Z"}],
    tasks:[done("t1","search gmail"), {id:"t2",goal:"x",status:"failed",
      createdAt:"2026-12-31T02:00:00Z",result:{error:"timeout 123"}}],
    learnings:[
      {system:"correction",learned:"Never use em dash; token: abc123secret",mistake:"used em dash",createdAt:"2026-12-31T03:00:00Z"},
      {system:"approval",decision:"approved",createdAt:"2026-12-31T03:00:00Z"},
      {system:"approval",decision:"rejected",createdAt:"2026-12-31T03:00:00Z"}],
    approvals:[{status:"rejected",at:"2026-12-31T04:00:00Z"}],
    experience:[{kind:"feedback",detail:"rating=5",at:"2026-12-31T05:00:00Z"}] });
  const d = j.days.find(x=>x.date==="2026-12-31");
  assert.equal(d.conversations,1); assert.equal(d.userMessages,1);
  assert.equal(d.completed,1); assert.equal(d.failed,1);
  assert.equal(d.approvals,1); assert.equal(d.rejections,2); assert.equal(d.feedbackAvg,5);
  assert.ok(!JSON.stringify(j).includes("abc123secret"));
  assert.equal(j.operation.costRs,0);
});
test("recurring failures need repeat, safe verification action", () => {
  const f = recurringFailureJournal({ tasks:[
    {status:"failed",createdAt:"2026-12-31T01:00:00Z",result:{error:"HTTP 429 rate limited id abcdef123456"}},
    {status:"failed",createdAt:"2027-01-01T01:00:00Z",result:{error:"HTTP 503 rate limited id 99999999"}}],
    learnings:[{system:"correction",mistake:"used em dash",createdAt:"2026-12-31T01:00:00Z"}] });
  assert.equal(f.length,1); assert.equal(f[0].count,2); assert.equal(f[0].autoApply,true);
  assert.match(f[0].why,/approval/);
  assert.equal(failureSignature("Error 123"), "error #");
});
test("time saved: verified only, estimate labelled, measured separate", () => {
  const r = timeSavedEstimate([
    done("a","search gmail for nexus"),
    done("b","write report",{ manualMinutes:40, baselineSource:"user-provided" }),
    {id:"c",goal:"build app",status:"completed",result:{verified:false,latencyMs:1000}},
    {id:"d",goal:"build app",status:"failed",result:{verified:true}}]);
  assert.equal(r.tasks.length,2);
  assert.equal(r.tasks[0].confidence,"low"); assert.match(r.tasks[0].evidence,/not measured/);
  assert.equal(r.tasks[1].confidence,"high"); assert.equal(r.measuredSavedMinutes,39);
  assert.ok(r.estimatedSavedMinutes>0); assert.match(r.label,/estimate/);
  assert.equal(r.costRs,0);
});
test("journal endpoints auth, entry, secret refused", async () => {
  const j = await (await worker.fetch(req("/api/daily-driver/journal"), env)).json();
  assert.equal(j.ok,true); assert.equal(j.operation.mode,"daily-operation");
  assert.ok(Array.isArray(j.days)); assert.ok(j.timeSaved.label);
  const st = await (await worker.fetch(req("/api/daily-driver/status"), env)).json();
  assert.equal(st.operation.mode,"daily-operation"); assert.ok(st.journal.timeSaved);
  const e = await (await worker.fetch(req("/api/daily-driver/journal/entry",
    {method:"POST",body:JSON.stringify({kind:"rejected",action:"send-email",detail:"not now"})}), env)).json();
  assert.equal(e.ok,true); assert.match(e.note,/one-time/);
  const bad = await worker.fetch(req("/api/daily-driver/journal/entry",
    {method:"POST",body:JSON.stringify({kind:"correction",message:"my password: hunter2secret"})}), env);
  assert.equal(bad.status,400);
  const unauth = await worker.fetch(new Request("https://nexus.test/api/daily-driver/journal"), env);
  assert.ok([401,403,503].includes(unauth.status));
});
