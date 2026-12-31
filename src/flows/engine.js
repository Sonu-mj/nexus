// NEXUS Flows tick executor (Rs 0). One tick = at most one wave of
// <=3 parallel steps, so a Worker invocation never nears the free-tier
// CPU/subrequest ceiling. State is plain JSON (D1-checkpointed by the
// caller after every tick). Step execution is injected for mocking.
import { FLOW_LIMITS, conditionPasses, outputText } from "./index.js";

export const STEP_STATES = ["queued", "running", "waiting_approval",
  "waiting_device", "done", "skipped", "failed"];
export const RUN_STATES = ["queued", "running", "waiting_approval",
  "waiting_device", "completed", "partial", "blocked", "failed", "cancelled"];

export function newRunState(flow, runId, now = new Date().toISOString()) {
  return { id: runId, flowId: flow.id || null, name: flow.name,
    status: "queued", tokensUsed: 0, neuronsUsed: 0, subrequestsUsed: 0,
    tokenBudget: FLOW_LIMITS.tokenBudget,
    neuronBudget: FLOW_LIMITS.neuronBudget,
    subrequestBudget: FLOW_LIMITS.subrequestBudget,
    createdAt: now, updatedAt: now, finishedAt: null, error: null,
    steps: flow.steps.map(s => ({ stepId: s.id, adapter: s.adapter,
      title: s.title, status: "queued", attempts: 0, retries: 0,
      output: null, error: null, elapsedMs: null, tokens: 0,
      approvalId: null, startedAt: null, finishedAt: null })) };
}

const byId = (run) => new Map(run.steps.map(s => [s.stepId, s]));
export function outputsOf(run) {
  const out = {};
  for (const s of run.steps) if (s.status === "done") out[s.stepId] = s.output;
  return out;
}

// Execute one checkpointed tick. executeStep(stepDef, ctx) must return
// { output, tokens?, neurons?, subrequests? } or throw; special results:
// { waitingApproval: approvalId } / { waitingDevice: true, output }.
export async function tickFlow(flow, run, executeStep, opts = {}) {
  const now = opts.now || (() => Date.now());
  if (["completed", "partial", "blocked", "failed", "cancelled",
       "waiting_approval"].includes(run.status))
    return { run, executed: [], note: "run not tickable: " + run.status };
  const defs = new Map(flow.steps.map(s => [s.id, s]));
  const states = byId(run);
  run.status = "running"; run.updatedAt = new Date(now()).toISOString();

  // Poll waiting_device steps first (chrome job may have reported).
  const waiting = run.steps.filter(s => s.status === "waiting_device");
  const ready = [];
  for (const s of run.steps) {
    if (s.status !== "queued") continue;
    const def = defs.get(s.stepId);
    const deps = def.dependsOn || [];
    if (deps.some(d => ["failed", "cancelled"].includes(states.get(d)?.status))) {
      s.status = "skipped"; s.error = "dependency failed"; continue;
    }
    if (!deps.every(d => ["done", "skipped"].includes(states.get(d)?.status))) continue;
    if (!conditionPasses(def.condition, outputsOf(run))) {
      s.status = "skipped"; s.error = "condition not met"; continue;
    }
    ready.push(s);
  }
  const wave = [...waiting, ...ready].slice(0, FLOW_LIMITS.maxParallel);
  const executed = [];
  if (!wave.length) { finalize(run, now); return { run, executed }; }

  // Budget gate before spending anything this tick.
  if (run.tokensUsed >= run.tokenBudget || run.neuronsUsed >= run.neuronBudget ||
      run.subrequestsUsed >= run.subrequestBudget) {
    run.status = "blocked";
    run.error = "per-run budget reached (tokens " + run.tokensUsed + "/" +
      run.tokenBudget + ", neurons " + run.neuronsUsed + "/" +
      run.neuronBudget + ", subrequests " + run.subrequestsUsed + "/" +
      run.subrequestBudget + "); checkpointed, never paid fallback";
    return { run, executed };
  }

  const results = await Promise.all(wave.map(async (s) => {
    const def = defs.get(s.stepId);
    const t0 = now();
    if (s.status === "queued") { s.attempts++; s.startedAt = new Date(t0).toISOString(); }
    s.status = "running";
    try {
      const r = await executeStep(def, { run, outputs: outputsOf(run),
        stepState: s }) || {};
      s.elapsedMs = Math.max(0, now() - t0);
      run.tokensUsed += Number(r.tokens || 0);
      run.neuronsUsed += Number(r.neurons || 0);
      run.subrequestsUsed += Number(r.subrequests ?? 3);
      if (r.waitingApproval) {
        s.status = "waiting_approval"; s.approvalId = r.waitingApproval;
        s.output = r.output ?? null;
      } else if (r.waitingDevice) {
        s.status = "waiting_device"; s.output = r.output ?? null;
      } else {
        s.status = "done"; s.error = null;
        s.output = typeof r.output === "string"
          ? r.output.slice(0, FLOW_LIMITS.outputChars) : (r.output ?? null);
        s.tokens = Number(r.tokens || 0);
        s.finishedAt = new Date(now()).toISOString();
        // web_watch unchanged: short-circuit the rest at 0 tokens.
        if (def.adapter === "web_watch" && r.output?.changed === false &&
            def.config?.shortCircuit !== false) {
          for (const x of run.steps)
            if (x.status === "queued") { x.status = "skipped";
              x.error = "web_watch unchanged: short-circuit, 0 tokens"; }
          run.note = "unchanged: short-circuited, zero tokens spent";
        }
      }
    } catch (e) {
      s.elapsedMs = Math.max(0, now() - t0);
      s.status = "failed"; s.error = String(e.message || e).slice(0, 300);
      s.finishedAt = new Date(now()).toISOString();
    }
    executed.push(s.stepId);
    return s;
  }));

  if (results.some(s => s.status === "waiting_approval")) {
    run.status = "waiting_approval";
    run.updatedAt = new Date(now()).toISOString();
    return { run, executed };
  }
  if (run.steps.some(s => s.status === "waiting_device") &&
      !run.steps.some(s => s.status === "queued" &&
        (defs.get(s.stepId).dependsOn || []).every(d =>
          ["done", "skipped"].includes(states.get(d)?.status))))
    run.status = "waiting_device";
  finalize(run, now);
  run.updatedAt = new Date(now()).toISOString();
  return { run, executed };
}

function finalize(run, now) {
  if (["waiting_approval", "waiting_device", "blocked", "cancelled"]
      .includes(run.status) &&
      run.steps.some(s => ["queued", "running", "waiting_device",
        "waiting_approval"].includes(s.status))) {
    if (run.status === "running") run.status = "running";
    return;
  }
  const active = run.steps.some(s =>
    ["queued", "running", "waiting_device", "waiting_approval"].includes(s.status));
  if (active) { if (run.status !== "waiting_device") run.status = "running"; return; }
  const failed = run.steps.filter(s => s.status === "failed").length;
  const done = run.steps.filter(s => s.status === "done").length;
  run.status = failed ? (done ? "partial" : "failed") : "completed";
  run.finishedAt = new Date(now()).toISOString();
}

// Single-use approve: only a waiting_approval step can be approved, and
// only once - replay finds no waiting step and is rejected by caller.
export function approveStep(run, stepId, approvalId) {
  const s = run.steps.find(x => x.stepId === stepId &&
    x.status === "waiting_approval");
  if (!s) return { ok: false, status: 409,
    error: "no waiting approval step (already approved, cancelled or expired)" };
  if (approvalId && s.approvalId && approvalId !== s.approvalId)
    return { ok: false, status: 409, error: "approval id does not match this gate" };
  s.status = "done"; s.finishedAt = new Date().toISOString();
  s.output = { approved: true, approvalId: s.approvalId };
  run.status = "running"; run.updatedAt = new Date().toISOString();
  return { ok: true, step: s };
}

export function retryStep(run, stepId) {
  const s = run.steps.find(x => x.stepId === stepId);
  if (!s) return { ok: false, status: 404, error: "step not found" };
  if (s.status !== "failed")
    return { ok: false, status: 409, error: "only a failed step can be retried" };
  if (s.retries >= FLOW_LIMITS.maxRetries)
    return { ok: false, status: 409,
      error: "retry budget exhausted (max " + FLOW_LIMITS.maxRetries + ")" };
  s.retries++; s.status = "queued"; s.error = null; s.output = null;
  // Un-skip dependents that were skipped only because this step failed.
  for (const x of run.steps)
    if (x.status === "skipped" && x.error === "dependency failed") {
      x.status = "queued"; x.error = null; }
  run.status = "running"; run.finishedAt = null; run.error = null;
  return { ok: true, step: s };
}

export function cancelRun(run) {
  if (["completed", "failed", "cancelled"].includes(run.status))
    return { ok: false, status: 409, error: "run already " + run.status };
  for (const s of run.steps)
    if (["queued", "waiting_approval", "waiting_device"].includes(s.status)) {
      s.status = "skipped"; s.error = "run cancelled"; }
  run.status = "cancelled"; run.finishedAt = new Date().toISOString();
  return { ok: true };
}
export { outputText };
