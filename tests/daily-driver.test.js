import test from "node:test"; import assert from "node:assert";
import { DAILY_DRIVER, freezeCheck, dailyImprovementReport, safeOptimizations,
  routingEvidence, verifiedTaskToSkill, sevenDayEvaluation } from "../src/daily-driver.js";
import worker from "../worker-single.js";
const env = { NEXUS_ADMIN_TOKEN: "test-admin-token-123456", GROQ_API_KEY: "x" };
const req = (p, o={}) => new Request("https://nexus.test"+p,
  { headers: { authorization: "Bearer test-admin-token-123456" }, ...o });

test("freeze: bugfix allowed, provider onboarding deferred, Rs0", () => {
  assert.equal(DAILY_DRIVER.featureFreeze, true); assert.equal(DAILY_DRIVER.costRs, 0);
  assert.equal(freezeCheck("bugfix reliability").allowed, true);
  assert.equal(freezeCheck("new provider onboarding").allowed, false);
});
test("daily report tracks success quality mistakes latency resources feedback", () => {
  const r = dailyImprovementReport([
    {at:"2026-12-31T01:00:00Z",outcome:"completed",quality:4,latencyMs:1000,requests:2,tokensEst:100,feedback:5},
    {at:"2026-12-31T02:00:00Z",outcome:"failed",mistake:"timeout",latencyMs:20000,feedback:2},
    {at:"2027-01-01T01:00:00Z",outcome:"completed",quality:5,latencyMs:500,feedback:4}]);
  assert.equal(r.days.length, 2); assert.equal(r.days[0].successRate, 0.5);
  assert.equal(r.totals.costRs, 0); assert.ok(r.totals.feedback > 3);
  assert.equal(r.days[0].mistakes[0].mistake, "timeout");
});
test("optimizations evidence-only", () => {
  assert.equal(safeOptimizations([{outcome:"completed"}])[0].kind, "none");
  const o = safeOptimizations([{mistake:"x"},{mistake:"x"}]);
  assert.equal(o[0].autoApply, true); assert.equal(o[0].evidence.count, 2);
  const fb = safeOptimizations([{feedback:1},{feedback:2},{feedback:1}]);
  assert.equal(fb[0].autoApply, false);
});
test("routing evidence needs 5 samples, capped", () => {
  assert.equal(routingEvidence([{provider:"a",model:"m",requests:2,success:2}])[0].adjustment, 0);
  const r = routingEvidence([{provider:"a",model:"m",requests:10,success:10,totalLatencyMs:10000},
    {provider:"b",model:"m",requests:10,success:2,totalLatencyMs:200000}]);
  assert.ok(r[0].adjustment > 0 && r[0].adjustment <= 0.25);
  assert.ok(r[1].adjustment < 0 && r[1].adjustment >= -0.25);
});
test("only verified completed task becomes skill", () => {
  assert.equal(verifiedTaskToSkill({status:"completed",goal:"search gmail",result:{}}).skill, null);
  const { skill } = verifiedTaskToSkill({ id:"t1", status:"completed", goal:"search gmail for nexus",
    result:{verified:true,text:"done"}, steps:[{phase:"execute",tool:"device_gmail_search",detail:"search"}] });
  assert.ok(skill.name.startsWith("skill:")); assert.equal(skill.approvalRequired, false);
  assert.equal(skill.estimatedCost.rupees, 0);
  const s2 = verifiedTaskToSkill({ status:"completed", goal:"send email to x",
    result:{verified:true,text:"sent"} }).skill;
  assert.equal(s2.approvalRequired, true);
});
test("7-day evaluation running, not claimed early", () => {
  const e = sevenDayEvaluation([{at:"2026-12-31T00:00:00Z",outcome:"completed",latencyMs:100}],
    "2026-12-31T00:00:00Z", Date.parse("2027-01-02T00:00:00Z"));
  assert.equal(e.complete, false); assert.match(e.status, /running/);
  assert.ok(e.tracks.includes("user feedback")); assert.equal(e.daily.length, 1);
});
test("daily-driver endpoints auth, feedback, freeze-check", async () => {
  const j = await (await worker.fetch(req("/api/daily-driver/status"), env)).json();
  assert.equal(j.dailyDriver.version, "1.0"); assert.equal(j.evaluation.complete, false);
  assert.equal(j.report.totals.costRs, 0);
  const f = await (await worker.fetch(req("/api/daily-driver/freeze-check?change=new%20provider"), env)).json();
  assert.equal(f.allowed, false);
  const fb = await (await worker.fetch(req("/api/daily-driver/feedback",
    { method:"POST", body: JSON.stringify({rating:5}) }), env)).json();
  assert.equal(fb.ok, true);
  const unauth = await worker.fetch(new Request("https://nexus.test/api/daily-driver/status"), env);
  assert.ok([401,403,503].includes(unauth.status));
});
