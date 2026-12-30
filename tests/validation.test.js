import test from "node:test"; import assert from "node:assert/strict";
import worker from "../worker-single.js";
import { skillFromTask, skillHealth, composeSkills, assembleContext, jobResultGate,
  replan, parseQuotaHeaders, aggregateBenchmarks, validateDeviceJob } from "../src/optimize.js";
const ADMIN = "test-admin-token-123456";
async function call(p, method = "GET", body, headers = {}) {
  const r = await worker.fetch(new Request("https://nexus-api.crazzyjadu.workers.dev" + p,
    { method, headers: { "content-type": "application/json", authorization: "Bearer " + ADMIN, ...headers },
      body: body == null ? undefined : JSON.stringify(body) }), { NEXUS_ADMIN_TOKEN: ADMIN });
  const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch {}
  return { status: r.status, body: j, bytes: t.length };
}
test("compact health/models payloads much smaller, routing preserved", async () => {
  const full = await call("/models?prompt=research%20API%20pricing%20compare");
  const compact = await call("/models?prompt=research%20API%20pricing%20compare&compact=1");
  assert.equal(compact.body.taskType, "reasoning");
  assert.ok(compact.bytes < full.bytes * 0.6, compact.bytes + " vs " + full.bytes);
  assert.equal(compact.body.catalog.length, 0); assert.ok(compact.body.ranked.length <= 25);
  const h = await call("/health?compact=1"); assert.equal(h.body.ok, true); assert.ok(h.bytes < 20000);
});
test("device job replay/lease/device binding refused", async () => {
  assert.equal(jobResultGate({ id: "j", status: "done", deviceId: "d1" }, "d1").status, 409);
  assert.equal(jobResultGate({ id: "j", status: "claimed", deviceId: "d1",
    leaseUntil: new Date(Date.now() - 1000).toISOString() }, "d1").status, 409);
  assert.equal(jobResultGate({ id: "j", status: "claimed", deviceId: "d1",
    leaseUntil: new Date(Date.now() + 60000).toISOString() }, "d2").status, 403);
  const d = await call("/api/devices", "POST", { name: "val", kind: "chrome-extension" });
  const j1 = await call("/api/devices/jobs", "POST", { action: "snapshot", idempotencyKey: "val-key-1" });
  const j2 = await call("/api/devices/jobs", "POST", { action: "snapshot", idempotencyKey: "val-key-1" });
  assert.equal(j2.body.duplicate, true); assert.equal(j1.body.job.id, j2.body.job.id);
  const poll = await call("/api/devices/jobs/poll", "POST", {}, { authorization: "Bearer " + d.body.deviceToken });
  const id = poll.body.job.id;
  const ok = await call("/api/devices/jobs/" + id + "/result", "POST", { ok: true, detail: "x" },
    { authorization: "Bearer " + d.body.deviceToken });
  assert.equal(ok.body.job.status, "done");
  const replay = await call("/api/devices/jobs/" + id + "/result", "POST", { ok: true, detail: "y" },
    { authorization: "Bearer " + d.body.deviceToken });
  assert.equal(replay.status, 409);
});
test("job binding origin mismatch refused", () => {
  assert.ok(validateDeviceJob({ action: "navigate", approved: true,
    expectedOrigin: "https://example.com", payload: { url: "https://other.example.org/" } }).error);
  assert.ok(validateDeviceJob({ action: "navigate", approved: true,
    expectedOrigin: "https://example.com", payload: { url: "https://example.com/a" } }).job.binding);
});
test("versioned composable skills, retire failing", () => {
  const s = skillFromTask({ id: "t", status: "completed", goal: "Research Bangalore startups with links",
    result: { verified: true }, steps: [{ tool: "http_read", phase: "execute", detail: "read" }] });
  assert.equal(s.version, 1); assert.ok(s.dependencies.length); assert.equal(s.estimatedCost.rupees, 0);
  assert.equal(skillHealth({ successes: 1, failures: 6 }).retire, true);
  const c = composeSkills("Research Bangalore startups for outreach", [s]);
  assert.equal(c.skills.length, 1); assert.ok(c.permissions.includes("use:http_read"));
});
test("hierarchical context budget + conflict, deterministic", () => {
  const out = assembleContext([
    { id: "a", key: "style", text: "keep answers short and plain", tags: "style" },
    { id: "b", key: "style", text: "keep answers short", tags: "style" },
    { id: "c", text: "unrelated weather notes", tags: "misc" }], "keep answers short", { budgetChars: 500 });
  assert.ok(out.usedChars <= 500); assert.ok(out.items.length >= 1); assert.match(out.method, /deterministic/);
});
test("replan temporary vs permanent, quota headers, benchmark aggregation", () => {
  assert.equal(replan({ status: 429 }).temporary, true);
  assert.equal(replan({ status: 401 }).permanent, true);
  assert.equal(replan({ status: 401 }).escalate, true);
  const q = parseQuotaHeaders({ "x-ratelimit-remaining-requests": "42", "retry-after": "30" });
  assert.equal(q.remainingRequests, 42); assert.equal(q.retryAfterSec, 30); assert.equal(q.limitTokens, null);
  const agg = aggregateBenchmarks([
    { provider: "g", model: "m", taskType: "coding", ok: true, latencyMs: 100, verified: true },
    { provider: "g", model: "m", taskType: "coding", ok: false, latencyMs: 300, verified: true }]);
  assert.equal(agg[0].successRate, 0.5); assert.equal(agg[0].avgLatencyMs, 200);
});
