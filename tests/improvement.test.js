import test from "node:test";
import assert from "node:assert/strict";
import worker, { rankModels, recordBenchmark } from "../worker-single.js";
import { benchmarkAggregate, routingAdjustment, recurringFailures, learnWorkflows,
  inspectSource, proposalBranch, regressionCheck, deploymentGate, dailyReport } from "../src/improvement.js";

const call = async (path, method = "GET", body, env = {}) => { env = { NEXUS_ADMIN_TOKEN: "test-admin-token-123456", ...env };
  const r = await worker.fetch(new Request("https://nexus.test" + path,
    { method, headers: { "content-type": "application/json", Authorization: "Bearer test-admin-token-123456" }, body: body ? JSON.stringify(body) : undefined }), env);
  return { status: r.status, body: await r.json() };
};

test("benchmarks: verified evidence moves routing, unverified does not", () => {
  const agg = benchmarkAggregate([
    ...Array.from({ length: 10 }, () => ({ provider: "groq", model: "openai/gpt-oss-120b", taskType: "coding", dimension: "coding", score: 5, ok: true, latencyMs: 400, tokensEst: 100, verified: true })),
    { provider: "groq", model: "openai/gpt-oss-20b", taskType: "coding", score: 5, ok: true, verified: false },
  ]);
  const top = agg.find((a) => a.model.endsWith("120b"));
  assert.equal(top.successRate, 1); assert.equal(top.dimensions.coding, 5);
  assert.ok(top.routingWeight > 3);
  assert.equal(agg.find((a) => a.model==="openai/gpt-oss-20b").routingWeight, 0);
  assert.equal(routingAdjustment({ measuredScore: 5, verified: 0 }), 0);
  assert.ok(routingAdjustment({ measuredScore: 0, verified: 10, avgLatencyMs: 30000 }) >= -6);
});

test("measured weight changes rankModels order evidence", async () => {
  const before = rankModels("coding", {}).find((m) => m.model === "openai/gpt-oss-20b").score;
  for (let i = 0; i < 10; i++)
    await recordBenchmark({}, { provider: "groq", model: "openai/gpt-oss-20b", taskType: "coding", dimension: "coding", score: 5, ok: true, latencyMs: 200, verified: true });
  const after = rankModels("coding", {}).find((m) => m.model === "openai/gpt-oss-20b").score;
  assert.ok(after > before, `${after} > ${before}`);
});

test("recurring failures + workflow learning", () => {
  const exp = [
    { kind: "failure", error: "HTTP 404 model not found 123", provider: "gemini", at: "2026-12-30" },
    { kind: "failure", error: "HTTP 404 model not found 456", provider: "gemini", at: "2026-12-30" },
    { kind: "success", task: "research startups", strategy: "http_read then summarize", verified: true },
  ];
  const rec = recurringFailures(exp);
  assert.equal(rec.length, 1); assert.equal(rec[0].count, 2);
  const learned = learnWorkflows([{ id: "t1", goal: "Build report", status: "completed", steps: [{ phase: "plan" }, { phase: "verify" }] }], exp, []);
  assert.equal(learned.length, 2); assert.ok(learned.every((w) => w.validated));
});

test("source inspection, branch, regression, deployment gate", () => {
  const findings = inspectSource([{ path: "a.js", content: "eval(x)\n// TODO fix\nfetch('http://example.com')" }]);
  assert.ok(findings.some((f) => f.severity === "critical"));
  assert.equal(proposalBranch("Fix HTTP 404!"), "nexus/improve-fix-http-404");
  assert.equal(regressionCheck([{ name: "a", pass: true }], { score: 10, latencyMs: 100 }, { score: 10, latencyMs: 105 }).pass, true);
  assert.equal(regressionCheck([{ name: "a", pass: true }], { score: 10 }, { score: 5 }).pass, false);
  const prop = { status: "approved", branch: "nexus/improve-x", securitySensitive: true, regression: { pass: true } };
  assert.equal(deploymentGate({ proposal: prop, approval: { status: "approved", detail: "ok" }, regression: { pass: true } }).allowed, false);
  assert.equal(deploymentGate({ proposal: prop, approval: { status: "approved", detail: "security-ack" }, regression: { pass: true } }).allowed, true);
  assert.equal(deploymentGate({ proposal: prop, approval: null, regression: { pass: true } }).allowed, false);
});

test("daily report structure, zero quota", () => {
  const r = dailyReport({ date: "2026-12-30",
    experiences: [{ kind: "success", detail: "fallback worked", at: "2026-12-30T10:00:00Z" },
      { kind: "failure", task: "chat", error: "404", at: "2026-12-30T11:00:00Z" }],
    before: { successRate: 0.5 }, after: { successRate: 0.8 } });
  assert.deepEqual(r.improved, ["fallback worked"]);
  assert.equal(r.failed[0].why, "404");
  assert.equal(r.performance.successRate.delta, 0.3);
  assert.equal(r.zeroCost, true);
});

test("improve API: experience, benchmark guard, learn, regression, report, deploy gate", async () => {
  let r = await call("/api/improve/experience", "POST", { kind: "failure", task: "chat", error: "HTTP 401 bad key", provider: "cohere", verified: true });
  assert.equal(r.body.ok, true);
  await call("/api/improve/experience", "POST", { kind: "failure", task: "chat", error: "HTTP 401 bad key", provider: "cohere", verified: true });
  r = await call("/api/improve/benchmarks", "POST", { provider: "openrouter", model: "openai/gpt-5", score: 5, verified: true });
  assert.equal(r.status, 400); // paid model refused
  r = await call("/api/improve/benchmarks", "POST", { provider: "groq", model: "openai/gpt-oss-120b", taskType: "general", score: 4, ok: true, verified: true });
  assert.equal(r.body.ok, true);
  r = await call("/api/improve/learn", "POST", {});
  assert.ok(r.body.recurringFailures.length >= 1);
  assert.ok(r.body.proposals.length >= 1);
  const prop = r.body.proposals[0];
  r = await call("/api/improve/deploy-request", "POST", { proposalId: prop.id });
  assert.equal(r.status, 403); // no approval/regression yet
  r = await call("/api/improve/regression", "POST", { proposalId: prop.id });
  assert.equal(r.body.ok, true, JSON.stringify(r.body));
  r = await call("/api/approvals/" + prop.approval.id + "/decide", "POST", { decision: "approved" });
  assert.equal(r.body.status, "approved");
  r = await call("/api/improve/deploy-request", "POST", { proposalId: prop.id, approvalId: prop.approval.id });
  assert.equal(r.body.ok, true, JSON.stringify(r.body));
  r = await call("/api/improve/report");
  assert.equal(r.body.ok, true); assert.ok("proposedNext" in r.body.report);
  r = await call("/api/improve/status");
  assert.equal(r.body.module, "continuous-improvement");
  r = await call("/api/improve/rollback-request", "POST", { version: "abc123" });
  assert.equal(r.status, 403); assert.ok(r.body.approval.id);
});

test("inspect API creates branch proposals only, dashboard panel present", async () => {
  const r = await call("/api/improve/inspect", "POST", { files: [{ path: "x.js", content: "eval(userInput)" }] });
  assert.equal(r.body.ok, true);
  assert.ok(r.body.proposals[0].branch.startsWith("nexus/improve-"));
  assert.equal(r.body.proposals[0].status, "pending_approval");
  const fs = await import("node:fs");
  assert.match(fs.readFileSync(new URL("../legacy.html", import.meta.url), "utf8"), /Continuous Improvement/);
  assert.match(fs.readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8"), /\[triggers\]/);
  assert.match(fs.readFileSync(new URL("../schema.sql", import.meta.url), "utf8"), /model_benchmarks/);
});
