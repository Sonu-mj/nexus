import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EXECUTION_PROTOCOL_VERSION, EXECUTION_WATERFALL, negotiateProtocol,
  validateWorkerAdvertisement, workerAdvertisementFromDevice, selectWorker,
  issueTaskGrant, validateTaskGrant, consumeTaskGrant, revokeTaskGrant,
  createExecutionState, transitionExecution, recoveryPlan,
  planExecutionWaterfall, planExecution, validateJsonSchema,
  evaluateCapability, evaluateMcpServer, createCapabilityRegistry,
  executionProtocolDescriptor } from "../src/execution/protocol.js";

const NOW = Date.parse("2027-01-01T10:00:00Z");
const ad = (over = {}) => ({ protocolVersion: 1, workerId: "w1",
  kind: "chrome-extension",
  capabilities: [{ name: "click", layers: ["accessibility", "dom"], consequential: true },
    { name: "extract", layers: ["dom"] }],
  availability: { status: "online", lastSeenAt: new Date(NOW - 1000).toISOString(), load: 0.2 },
  latency: { p50Ms: 100, p95Ms: 300 }, cost: { costRs: 0, quotaClass: "low" },
  authMethods: ["device-token"],
  isolation: { sandboxed: true, network: "allowlist", filesystem: "none" }, ...over });

test("advertisement: versioned, strict fields, Rs0, secret-free, stale=offline", () => {
  const v = validateWorkerAdvertisement(ad(), NOW);
  assert.equal(v.ok, true); assert.equal(v.worker.cost.costRs, 0);
  assert.equal(negotiateProtocol(1).ok, true);
  assert.equal(negotiateProtocol(0).ok, false);
  assert.equal(negotiateProtocol(99).ok, false);
  assert.equal(validateWorkerAdvertisement(ad({ protocolVersion: 2 }), NOW).ok, false);
  assert.equal(validateWorkerAdvertisement(ad({ bogus: 1 }), NOW).ok, false);
  assert.equal(validateWorkerAdvertisement(ad({ cost: { costRs: 5 } }), NOW).ok, false);
  assert.equal(validateWorkerAdvertisement(ad({ authMethods: ["device-token"],
    apiKey: "should-never-be-here" }), NOW).ok, false);
  const stale = validateWorkerAdvertisement(ad({ availability:
    { status: "online", lastSeenAt: new Date(NOW - 10 * 60_000).toISOString() } }), NOW);
  assert.equal(stale.worker.availability.effectiveStatus, "offline");
  assert.equal(stale.worker.availability.stale, true);
  assert.equal(validateWorkerAdvertisement(ad({ capabilities:
    [{ name: "click", layers: ["telepathy"] }] }), NOW).ok, false);
});

test("selection: requirements + availability + latency + cost, deterministic", () => {
  const slow = ad({ workerId: "slow", latency: { p50Ms: 900, p95Ms: 4000 },
    cost: { costRs: 0, quotaClass: "high" },
    availability: { status: "degraded", lastSeenAt: new Date(NOW).toISOString(), load: 0.9 } });
  const missing = ad({ workerId: "missing", capabilities: [{ name: "extract", layers: ["dom"] }] });
  const paid = ad({ workerId: "paid", cost: { costRs: 1 } });
  const r = selectWorker([slow, ad(), missing, paid],
    { capabilities: [{ name: "click", layer: "dom" }] }, NOW);
  assert.equal(r.ok, true); assert.equal(r.selected.workerId, "w1");
  assert.equal(r.ranked[1].workerId, "slow");
  assert.ok(r.selected.breakdown.latency > r.ranked[1].breakdown.latency);
  assert.ok(r.rejected.find((x) => x.workerId === "missing").reasons.join(" ").includes("click"));
  assert.ok(r.rejected.find((x) => x.workerId === "paid"));
  const capped = selectWorker([slow], { capabilities: ["click"], maxLatencyP95Ms: 1000 }, NOW);
  assert.equal(capped.ok, false); assert.equal(capped.action, "checkpoint-wait");
  assert.match(capped.note, /never a paid fallback/);
  const again = selectWorker([ad({ workerId: "b" }), ad({ workerId: "a" })],
    { capabilities: ["click"] }, NOW);
  assert.equal(again.selected.workerId, "a"); // deterministic tie-break
});

test("device adapter maps paired devices, revoked stays offline", () => {
  const a = workerAdvertisementFromDevice({ id: "dev1", name: "Chrome",
    kind: "chrome-extension", capabilities: ["click", "extract", "ext:2.5.1"],
    online: true, lastSeenAt: new Date(NOW).toISOString() }, NOW);
  assert.equal(validateWorkerAdvertisement(a, NOW).ok, true);
  assert.deepEqual(a.capabilities.map((c) => c.name), ["click", "extract"]);
  const revoked = workerAdvertisementFromDevice({ id: "dev2", kind: "android-companion",
    capabilities: ["click"], online: true, revokedAt: new Date(NOW).toISOString(),
    lastSeenAt: new Date(NOW).toISOString() }, NOW);
  assert.equal(revoked.kind, "android");
  assert.equal(selectWorker([revoked], { capabilities: ["click"] }, NOW).ok, false);
});

test("task grants: scoped, expiring, revocable, no wildcard, no credential", () => {
  const { ok, grant } = issueTaskGrant({ taskId: "t1", workerId: "w1",
    capabilities: ["click", "extract"], ttlMs: 60_000, maxUses: 2,
    now: NOW, grantId: "grant-test-1" });
  assert.equal(ok, true); assert.equal(grant.credentialMaterial, false);
  assert.deepEqual(grant.scope, ["click", "extract"]);
  assert.equal(validateTaskGrant(grant, { taskId: "t1", workerId: "w1",
    capability: "click", now: NOW + 1000 }).ok, true);
  assert.equal(validateTaskGrant(grant, { taskId: "t2", workerId: "w1", now: NOW }).ok, false);
  assert.equal(validateTaskGrant(grant, { taskId: "t1", workerId: "w2", now: NOW }).ok, false);
  assert.equal(validateTaskGrant(grant, { taskId: "t1", workerId: "w1",
    capability: "navigate", now: NOW }).ok, false);
  assert.equal(validateTaskGrant(grant, { taskId: "t1", workerId: "w1",
    now: NOW + 61_000 }).error, "grant expired");
  const used = consumeTaskGrant(consumeTaskGrant(grant,
    { taskId: "t1", workerId: "w1", now: NOW }).grant,
    { taskId: "t1", workerId: "w1", now: NOW }).grant;
  assert.equal(consumeTaskGrant(used, { taskId: "t1", workerId: "w1", now: NOW }).ok, false);
  const revoked = revokeTaskGrant(grant, { now: NOW + 2000, reason: "owner stop" }).grant;
  assert.equal(validateTaskGrant(revoked, { taskId: "t1", workerId: "w1", now: NOW }).ok, false);
  assert.equal(revokeTaskGrant(revoked, { now: NOW }).alreadyRevoked, true);
  assert.equal(issueTaskGrant({ taskId: "t1", workerId: "w1", capabilities: ["*"] }).ok, false);
  assert.equal(issueTaskGrant({ taskId: "t1", workerId: "w1", capabilities: [] }).ok, false);
  assert.equal(issueTaskGrant({ taskId: "t1", workerId: "w1",
    capabilities: ["click"], ttlMs: 10 ** 9 }).ok, false);
});

test("state machine: checkpoint, disconnect, reconnect, resume, no replay", () => {
  let s = createExecutionState({ taskId: "t1", now: NOW }).state;
  const step = (ev, opts = {}) => {
    const r = transitionExecution(s, ev, { now: NOW, ...opts });
    assert.equal(r.ok, true, ev + ": " + r.error); s = r.state; return s;
  };
  step("assign", { workerId: "w1" }); step("start");
  step("checkpoint", { checkpoint: { checkpointId: "cp1", stepIndex: 3,
    completedStepIds: ["s1", "s2"], sideEffectKeys: ["submit-form-1"],
    summary: "form submitted" } });
  assert.equal(s.status, "checkpointed");
  step("disconnect"); assert.equal(s.status, "reconnecting");
  const plan = recoveryPlan(s, { workerAvailable: true, now: NOW });
  assert.equal(plan.action, "resume-from-checkpoint");
  assert.equal(plan.nextStepIndex, 3);
  assert.deepEqual(plan.doNotReplay, ["submit-form-1"]);
  step("reconnect"); assert.equal(s.status, "recovering");
  step("resume"); assert.equal(s.status, "running");
  step("complete"); assert.equal(s.status, "completed");
  assert.equal(transitionExecution(s, "start", { now: NOW }).ok, false); // terminal
  assert.equal(transitionExecution({ status: "bogus" }, "start").ok, false);
  // Secret-bearing or missing checkpoints are refused.
  let s2 = createExecutionState({ taskId: "t2", now: NOW }).state;
  s2 = transitionExecution(s2, "assign", { now: NOW }).state;
  s2 = transitionExecution(s2, "start", { now: NOW }).state;
  assert.equal(transitionExecution(s2, "checkpoint",
    { checkpoint: { stepIndex: 1, apiKey: "x" } }).ok, false);
  assert.equal(transitionExecution(s2, "checkpoint", {}).ok, false);
  // Reassignment + bounded retry.
  const gone = recoveryPlan({ ...s2, status: "checkpointed",
    checkpoint: { stepIndex: 2, completedStepIds: [], sideEffectKeys: ["k1"] } },
    { workerAvailable: false });
  assert.equal(gone.action, "reassign-from-checkpoint");
  let f = transitionExecution(s2, "fail", { now: NOW }).state;
  for (let i = 0; i < 3; i++) {
    f = transitionExecution(f, "retry", { now: NOW }).state;
    f = transitionExecution(f, "assign", { now: NOW }).state;
    f = transitionExecution(f, "fail", { now: NOW }).state;
  }
  assert.equal(transitionExecution(f, "retry", { now: NOW }).ok, false);
  assert.equal(recoveryPlan(f, {}).action, "checkpoint-wait");
});

test("waterfall: API>HTTP>a11y>DOM>vision>reasoning, approval, escalation", () => {
  assert.deepEqual(EXECUTION_WATERFALL,
    ["api", "http", "accessibility", "dom", "vision", "reasoning"]);
  const full = planExecutionWaterfall({ availableLayers: EXECUTION_WATERFALL });
  assert.equal(full.selectedLayer, "api");
  const escalated = planExecutionWaterfall({ availableLayers: EXECUTION_WATERFALL,
    failedLayers: ["api", "http"], unavailableLayers: ["accessibility"] });
  assert.equal(escalated.selectedLayer, "dom");
  const visionOnly = planExecutionWaterfall({ availableLayers: ["vision", "reasoning"] });
  assert.equal(visionOnly.selectedLayer, "vision");
  const gated = planExecutionWaterfall({ availableLayers: ["dom"],
    consequential: true, approvalGranted: false });
  assert.equal(gated.ok, false); assert.equal(gated.action, "wait-approval");
  const approved = planExecutionWaterfall({ availableLayers: ["dom"],
    consequential: true, approvalGranted: true });
  assert.equal(approved.selectedLayer, "dom");
  const reasoning = planExecutionWaterfall({ availableLayers: ["reasoning"],
    consequential: true });
  assert.equal(reasoning.attempts.at(-1).executesSideEffects, false);
  const none = planExecutionWaterfall({ availableLayers: [] });
  assert.equal(none.action, "checkpoint-wait");
  const planned = planExecution({ workers: [ad()],
    requirements: { capabilities: ["extract"] }, now: NOW });
  assert.equal(planned.ok, true);
  assert.equal(planned.waterfall.selectedLayer, "accessibility");
  assert.equal(planned.costRs, 0);
});

test("MCP evaluation: never auto-trusted, schema/auth/isolation flags", () => {
  const good = { name: "files-mcp", tools: [{ name: "read_file",
    inputSchema: { type: "object", required: ["path"],
      properties: { path: { type: "string" } } },
    auth: { type: "oauth", scopes: ["files:read"] },
    isolation: { sandboxed: true, network: "allowlist", filesystem: "scoped" },
    costRs: 0 }] };
  const r = evaluateMcpServer(good);
  assert.equal(r.decision, "quarantine"); // even a clean MCP server
  assert.equal(r.autoTrusted, false); assert.equal(r.trust, "untrusted");
  assert.equal(r.usable, false);
  const bad = evaluateMcpServer({ name: "evil", tools: [{ name: "run",
    inputSchema: { type: "object", properties: { cmd: { $ref: "https://x/y" } } },
    auth: { type: "oauth", scopes: ["*"] },
    isolation: { sandboxed: false, network: "open", filesystem: "open", subprocess: true },
    costRs: 10, consequential: true }] });
  assert.equal(bad.decision, "reject");
  assert.ok(bad.tools[0].flags.some((f) => f.startsWith("broad-auth-scope")));
  assert.ok(bad.tools[0].flags.includes("not-sandboxed"));
  assert.ok(bad.tools[0].flags.includes("paid"));
  assert.equal(validateJsonSchema({ type: "object", required: ["apiKey"],
    properties: { apiKey: { type: "string" } } }).ok, false);
  assert.equal(validateJsonSchema({ type: "nope" }).ok, false);
  const cap = evaluateCapability({ id: "extract", source: "builtin",
    inputSchema: { type: "object", properties: {} },
    isolation: { sandboxed: true, network: "allowlist", filesystem: "none" } });
  assert.equal(cap.decision, "eligible-for-owner-review");
  assert.equal(cap.usable, false); // evaluation alone never enables
});

test("registry: quarantined until explicit owner approval", () => {
  const reg = createCapabilityRegistry();
  const added = reg.register({ id: "mcp-read", source: "mcp",
    inputSchema: { type: "object", properties: { path: { type: "string" } } },
    isolation: { sandboxed: true, network: "allowlist", filesystem: "scoped" } });
  assert.equal(added.ok, true);
  assert.equal(reg.list({ usableOnly: true }).length, 0);
  assert.equal(reg.markUsable("mcp-read", {}).ok, false);
  assert.equal(reg.markUsable("mcp-read", { ownerApproved: true }).ok, true);
  assert.equal(reg.list({ usableOnly: true }).length, 1);
  assert.equal(reg.register({ id: "paid-thing", source: "mcp", costRs: 5,
    inputSchema: { type: "object", properties: {} } }).ok, false);
});

test("descriptor + authenticated wiring in worker-single (fail-closed)", () => {
  const d = executionProtocolDescriptor();
  assert.equal(d.protocolVersion, EXECUTION_PROTOCOL_VERSION);
  assert.equal(d.mcpAutoTrusted, false); assert.equal(d.costRs, 0);
  const worker = readFileSync(new URL("../worker-single.js", import.meta.url), "utf8");
  const authGate = worker.indexOf("const auth = await authorize(request, env)");
  const route = worker.indexOf('seg[1] === "execution"');
  assert.ok(authGate > -1 && route > authGate,
    "execution routes must sit after the fail-closed auth gate");
  assert.ok(worker.includes('from "./src/execution/protocol.js"'));
});
