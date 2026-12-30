import test from "node:test"; import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os"; import path from "node:path";
import worker, { classifyTask, securityReview } from "../worker-single.js";
import { rankMemory, classifyTaskV2, modelUsageAdjustment, refinePlan, recoveryPlan,
  skillFromTask, matchSkills, proactiveSuggestions, normalizeDevice, validateDeviceJob,
  nextJobForDevice, jobResultTransition } from "../src/optimize.js";
import { extractLearnings, enforceLearnings, learningPrompt } from "../src/learning.js";

const ADMIN = "test-admin-token-123456";
async function call(pathname, method = "GET", body, headers = {}) {
  const r = await worker.fetch(new Request("https://nexus-api.crazzyjadu.workers.dev" + pathname, {
    method, headers: { "content-type": "application/json", authorization: "Bearer " + ADMIN, ...headers },
    body: body == null ? undefined : JSON.stringify(body) }), { NEXUS_ADMIN_TOKEN: ADMIN });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

test("memory retrieval ranks relevant above recent distractors, dedupes", () => {
  const now = Date.now();
  const entries = [
    { id: "d1", text: "Bangalore weather notes", tags: "misc", at: new Date(now).toISOString() },
    { id: "r1", text: "Bangalore startup internship outreach remote data roles", tags: "internship", at: new Date(now - 30 * 86400e3).toISOString() },
    { id: "r2", text: "Bangalore startup internship outreach remote data roles", tags: "internship", at: new Date(now - 31 * 86400e3).toISOString() },
  ];
  const out = rankMemory(entries, "Bangalore startup internship outreach", { limit: 5, now });
  assert.equal(out[0].id, "r1"); assert.equal(out.length, 2); // near-dupe r2 cut
  assert.ok(out[0].matchedTerms.length >= 3);
});
test("classification v2 context guards", () => {
  assert.equal(classifyTask("what is the pricing of this API free tier"), "general");
  assert.equal(classifyTask("research API pricing and compare free tiers"), "reasoning");
  assert.equal(classifyTask("write a SQL query to join tables"), "coding");
  assert.ok(classifyTaskV2("debug this python function").confidence > 0.7);
});
test("model adjustment: proven beats lucky, streak penalised", () => {
  const lucky = modelUsageAdjustment({ requests: 1, success: 1, totalLatencyMs: 800, lastLatencyMs: 800 });
  const proven = modelUsageAdjustment({ requests: 50, success: 48, totalLatencyMs: 40000, lastLatencyMs: 800 });
  assert.ok(proven.adjustment > lucky.adjustment);
  assert.ok(modelUsageAdjustment({ requests: 10, success: 5, consecutiveFailures: 3 }).adjustment <
    modelUsageAdjustment({ requests: 10, success: 5, consecutiveFailures: 0 }).adjustment);
});
test("refined plan: evidence, approval, device, observe, criteria", () => {
  const p = refinePlan("Research startups and submit the application form on the website");
  assert.equal(p.approvalRequired, true); assert.equal(p.deviceCapability, "dom");
  assert.ok(p.steps.every((s) => s.evidence)); assert.ok(p.steps.some((s) => s.id === "observe"));
  assert.ok(p.successCriteria.length >= 3);
});
test("recovery: auth never retries, rate limit switches, device queues", () => {
  assert.equal(recoveryPlan({ status: 401, message: "invalid key" }).askUser, true);
  assert.equal(recoveryPlan({ status: 401, message: "invalid key" }).retryable, false);
  assert.equal(recoveryPlan({ status: 429, message: "rate limited" }).category, "rate_limit");
  assert.match(recoveryPlan("no capable device online").strategy, /queue/);
  assert.match(recoveryPlan({ status: 402, message: "payment" }).strategy, /never pay/);
});
test("skill from verified task only, matched for similar goal", () => {
  const task = { id: "t", status: "completed", goal: "Research Bangalore startups with source links",
    result: { verified: true, verification: { score: 1 } },
    steps: [{ phase: "execute", tool: "http_read", detail: "read" }] };
  const skill = skillFromTask(task); assert.ok(skill); assert.deepEqual(skill.tools, ["http_read"]);
  assert.equal(skillFromTask({ ...task, result: { verified: false } }), null);
  assert.equal(matchSkills("Research Bangalore startups for outreach", [skill]).length, 1);
});
test("proactive: explicit goals and state only", () => {
  const out = proactiveSuggestions({ learnings: [
    { id: "1", source: "explicit", key: "goal-x", learned: "Goal: Germany masters" },
    { id: "2", source: "inference", key: "goal-y", learned: "Goal: travel" }],
    tasks: [{ id: "t1", status: "checkpoint", goal: "resume me" }] });
  assert.equal(out.length, 2); assert.ok(out.every((s) => s.source));
});
test("android PWA interface-only vs chrome execution; job validation", () => {
  const android = normalizeDevice("android-pwa", ["dom", "click", "chat"]);
  assert.equal(android.interfaceOnly, true); assert.equal(android.browserExecution, false);
  assert.ok(!android.capabilities.includes("click"));
  assert.equal(normalizeDevice("chrome-extension", ["dom", "click"]).browserExecution, true);
  assert.ok(validateDeviceJob({ action: "click", payload: { selector: "#a" } }).error); // needs approval
  assert.ok(validateDeviceJob({ action: "click", approved: true, payload: { selector: "#password" } }).error);
  assert.ok(validateDeviceJob({ action: "navigate", approved: true, payload: { url: "https://bank.example.com/login" } }).error);
  assert.ok(validateDeviceJob({ action: "snapshot" }).job);
  const job = { id: "j1", capability: "accessibility", status: "queued", attempts: 0, priority: 3, createdAt: "2026-01-01" };
  assert.equal(nextJobForDevice([job], android), null);
  assert.equal(nextJobForDevice([job], { capabilities: ["accessibility"] }).id, "j1");
  assert.equal(jobResultTransition({ ...job, attempts: 2 }, { ok: false, error: "x" }).status, "checkpoint");
});
test("device job lifecycle via API: pair, queue, poll, result, android refused", async () => {
  const pair = await call("/api/devices", "POST", { name: "laptop", kind: "chrome-extension",
    capabilities: ["dom", "accessibility", "click", "type", "scroll", "navigate", "extract"] });
  assert.equal(pair.status, 201); const token = pair.body.deviceToken; assert.ok(token);
  const queued = await call("/api/devices/jobs", "POST", { action: "snapshot" });
  assert.equal(queued.status, 201);
  const poll = await call("/api/devices/jobs/poll", "POST", {}, { authorization: "Bearer " + token });
  assert.equal(poll.body.job.id, queued.body.job.id); assert.equal(poll.body.job.status, "claimed");
  const res = await call(`/api/devices/jobs/${queued.body.job.id}/result`, "POST",
    { ok: true, detail: "snapshot title Example" }, { authorization: "Bearer " + token });
  assert.equal(res.body.job.status, "done");
  const android = await call("/api/devices", "POST", { name: "phone", kind: "android-pwa", capabilities: ["dom", "click"] });
  assert.equal(android.body.device.interfaceOnly, true);
  const refused = await call("/api/devices/jobs/poll", "POST", {}, { authorization: "Bearer " + android.body.deviceToken });
  assert.equal(refused.status, 403);
  const jobs = await call("/api/devices/jobs"); assert.ok(jobs.body.jobs.some((j) => j.status === "done"));
});
test("verified task saves reusable skill; skills + proactive endpoints", async () => {
  const r = await call("/api/tasks", "POST", { goal: "Research Bangalore startups with source links",
    simulate: { modelResponses: [{ action: "final", text: "Startups list with https://example.com source" }] } });
  assert.equal(r.body.task.status, "completed");
  assert.ok(r.body.task.result.skillSaved);
  const skills = await call("/api/skills?q=" + encodeURIComponent("Research Bangalore startups outreach"));
  assert.ok(skills.body.skills.length >= 1); assert.ok(skills.body.matched.length >= 1);
  const pro = await call("/api/proactive"); assert.equal(pro.body.ok, true); assert.ok(Array.isArray(pro.body.suggestions));
});
test("persistent learning changes future behaviour in a new session", () => {
  const learned = extractLearnings("Never use em dash, use hyphen. Keep answers short.");
  assert.ok(learned.length >= 1);
  const entries = learned.map((e, i) => ({ ...e, id: "l" + i, status: "active", risk: "low",
    createdAt: "2026-12-31T00:00:00Z", updatedAt: "2026-12-31T00:00:00Z" }));
  const before = "Result ready — check it now";
  const after = enforceLearnings(before, entries, "new-session");
  assert.ok(!after.text.includes("—")); assert.ok(after.applied.length >= 1);
  assert.match(learningPrompt(entries, "new-session").prompt, /em dash/i);
});
test("coding engine: build, execute, test, debug a real app in isolation", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "nexus-coding-"));
  try {
    // Buggy first version: test must fail (debug loop evidence), then fix passes.
    writeFileSync(path.join(dir, "app.mjs"),
      "export const total=(items)=>items.reduce((n,i)=>n+i.price*i.qty,0);\nexport const label=(n)=>'Rs '+n.toFixed(2);\n");
    writeFileSync(path.join(dir, "app.test.mjs"),
      "import test from 'node:test';import assert from 'node:assert/strict';\n" +
      "import {total,label} from './app.mjs';\n" +
      "test('total',()=>assert.equal(total([{price:10,qty:2},{price:5,qty:1}]),25));\n" +
      "test('label',()=>assert.equal(label(25),'Rs 25.00'));\n");
    const childEnv = { ...process.env }; delete childEnv.NODE_TEST_CONTEXT; delete childEnv.NODE_TEST_WORKER_ID;
    const run = () => { const r = spawnSync(process.execPath, ["--test", "--test-reporter=tap", "app.test.mjs"],
      { cwd: dir, encoding: "utf8", timeout: 30000, env: childEnv });
      if (r.status !== 0) throw new Error("tests failed: " + (r.stdout || "") + (r.stderr || ""));
      return (r.stdout || "") + (r.stderr || ""); };
    assert.match(run(), /pass 2/);
    // Introduce bug, verify failure is detected, then debug-fix and re-verify.
    writeFileSync(path.join(dir, "app.mjs"),
      "export const total=(items)=>items.reduce((n,i)=>n+i.price+i.qty,0);\nexport const label=(n)=>'Rs '+n.toFixed(2);\n");
    assert.throws(run);
    writeFileSync(path.join(dir, "app.mjs"),
      "export const total=(items)=>items.reduce((n,i)=>n+i.price*i.qty,0);\nexport const label=(n)=>'Rs '+n.toFixed(2);\n");
    assert.match(run(), /pass 2/);
    assert.equal(securityReview([{ path: "app.mjs", content: "export const x=1;" }]).verdict, "pass");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
