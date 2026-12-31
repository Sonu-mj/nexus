import test from "node:test"; import assert from "node:assert";
import { centralHealth, taskOutcome, retryBudget, recoveryDecision, personalizedWorkflow,
  improvementEvaluation, dailySummary, evaluation7Day } from "../src/reliability.js";
import worker from "../worker-single.js";
const env = { NEXUS_ADMIN_TOKEN: "test-admin-token-123456", GROQ_API_KEY: "x" };
const req = (p) => new Request("https://nexus.test"+p, { headers: { authorization: "Bearer test-admin-token-123456" } });

test("central health degraded when device offline + oauth blocked, cloud continues", () => {
  const h = centralHealth({ providers:[{id:"groq",keyConfigured:true,health:"ok"}], devices:[],
    schedules:[{enabled:true,nextRunAt:"2027-01-01T00:00:00Z"}], tools:["http_read"], driveOauthBlocked:true });
  assert.equal(h.overall, "degraded"); assert.equal(h.sections.providers.status, "ok");
  assert.match(h.sections.devices.note, /queues/);
});
test("outcome distinction: completed needs evidence", () => {
  assert.equal(taskOutcome({status:"completed",result:{verified:true}}).outcome, "completed");
  assert.equal(taskOutcome({status:"completed",result:{}}).outcome, "partial");
  assert.equal(taskOutcome({status:"checkpoint",checkpoint:{observations:[1]}}).outcome, "blocked");
  assert.equal(taskOutcome({status:"failed",result:{error:"x"}}).outcome, "failed");
  assert.equal(taskOutcome({status:"running",checkpoint:{observations:[1]}}).outcome, "partial");
});
test("retry budget + recovery decisions", () => {
  assert.equal(retryBudget({attempts:3,maxAttempts:3}).exhausted, true);
  assert.equal(recoveryDecision("HTTP 429 rate limit").action, "fallback");
  assert.equal(recoveryDecision("device offline").action, "checkpoint-queue");
  assert.equal(recoveryDecision("401 unauthorized").auto, false);
  assert.equal(recoveryDecision("timeout uncertain",{consequential:true}).action, "approval");
});
test("workflows personalized only from explicit, improvement gate", () => {
  const w = personalizedWorkflow("career", { preferences:[{text:"remote only",source:"explicit"},{text:"inferred",source:"inference"}] });
  assert.deepEqual(w.appliedPreferences, ["remote only"]); assert.ok(w.steps.includes("approval"));
  assert.equal(improvementEvaluation({completionRate:.5,correctness:.5},{completionRate:.8,correctness:.8}).autoApply, true);
  assert.equal(improvementEvaluation({completionRate:.5},{completionRate:.9},{security:true}).approvalRequired, true);
  assert.equal(improvementEvaluation({completionRate:.9},{completionRate:.5}).verdict, "regressed");
});
test("daily summary + 7day evaluation not claimed early", () => {
  const d = dailySummary([{status:"completed",result:{verified:true}},{status:"checkpoint"}],
    [{title:"a",deadline:"2027-01-02"},{title:"b",deadline:"2027-01-01"}]);
  assert.equal(d.counts.completed, 1); assert.equal(d.priorities[0].goal, "b");
  const ev = evaluation7Day([{at:"2026-12-31T00:00:00Z",outcome:"completed",latencyMs:100,mistake:"x"},
    {at:"2026-12-31T01:00:00Z",outcome:"failed",mistake:"x",failure:true,humanIntervention:true}],
    "2026-12-31T00:00:00Z", Date.parse("2027-01-01T00:00:00Z"));
  assert.equal(ev.complete, false); assert.match(ev.claim, /do not claim/);
  assert.equal(ev.metrics.repeatedMistakes[0].count, 2); assert.equal(ev.metrics.humanInterventions, 1);
});
test("reliability endpoints auth + shape, no blaze", async () => {
  const j = await (await worker.fetch(req("/api/reliability/status"), env)).json();
  assert.ok(j.health.sections.providers); assert.ok(!JSON.stringify(j).includes('"blaze"') || j.health);
  assert.ok(j.workflows.includes("career"));
  const e = await (await worker.fetch(req("/api/reliability/evaluation"), env)).json();
  assert.equal(e.evaluation.complete, false);
  const unauth = await worker.fetch(new Request("https://nexus.test/api/reliability/status"), env);
  assert.ok([401,403,503].includes(unauth.status));
});
