// NEXUS universal execution protocol v1 (core slice, pure/deterministic).
// One contract for every execution worker (cloud Worker, Chrome extension,
// Android companion, local bridge, future MCP/tool servers): versioned
// capability advertisement, requirement-based selection, task-scoped grants,
// checkpoint/reconnect/recovery, and the execution waterfall
// API > HTTP > accessibility > DOM > vision > reasoning.
//
// Invariants (AGENTS.md): strictly Rs 0 (any paid worker/capability is
// rejected, never a paid fallback), no secret material ever enters an
// advertisement/grant/checkpoint (grants are authorization records bound by
// the caller to a hashed credential, they are not credentials), fail-closed
// on unknown versions/fields/states, and MCP servers are NEVER auto-trusted.
export const EXECUTION_PROTOCOL_VERSION = 1;
export const MIN_EXECUTION_PROTOCOL_VERSION = 1;
export const WORKER_KINDS = ["cloud-worker", "chrome-extension", "android",
  "local-bridge", "mcp-server", "http-api"];
export const AVAILABILITY_STATUSES = ["online", "degraded", "offline", "maintenance"];
export const EXECUTION_WATERFALL = ["api", "http", "accessibility", "dom", "vision", "reasoning"];
export const EXECUTION_STATES = ["queued", "assigned", "running", "checkpointed",
  "reconnecting", "recovering", "paused_approval", "completed", "failed", "cancelled"];
export const TERMINAL_STATES = ["completed", "cancelled"];
export const CAPABILITY_SOURCES = ["builtin", "extension", "android", "http-api", "mcp"];
export const STALE_AFTER_MS = 120_000; // matches brain.selectDevice freshness
export const MAX_GRANT_TTL_MS = 15 * 60_000;
export const DEFAULT_GRANT_TTL_MS = 5 * 60_000;
export const MAX_EXECUTION_ATTEMPTS = 3;

const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const NAME_RE = /^[a-z][a-z0-9._-]{0,63}$/;
const SECRET_KEY_RE = /(secret|password|passwd|api[-_]?key|access[-_]?token|refresh[-_]?token|private[-_]?key|credential|authorization|cookie)/i;
const clean = (v, n = 200) => String(v ?? "")
  .replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, n);
const isObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const r2 = (n) => Math.round(n * 100) / 100;
const iso = (ms) => new Date(ms).toISOString();

// Deep key scan: advertisements/grants/checkpoints/descriptors must never
// carry secret material. Values are not inspected or echoed.
export function findSecretKeys(value, path = "$", depth = 0) {
  if (depth > 6 || !value || typeof value !== "object") return [];
  const hits = [];
  for (const [k, v] of Object.entries(value)) {
    if (SECRET_KEY_RE.test(k)) hits.push(path + "." + k);
    else hits.push(...findSecretKeys(v, path + "." + k, depth + 1));
  }
  return hits;
}

export function negotiateProtocol(clientVersion) {
  const v = Number(clientVersion);
  if (!Number.isInteger(v) || v < MIN_EXECUTION_PROTOCOL_VERSION)
    return { ok: false, negotiated: null,
      error: "protocol " + clean(clientVersion, 20) + " below minimum " +
        MIN_EXECUTION_PROTOCOL_VERSION + "; worker must upgrade, work stays queued" };
  if (v > EXECUTION_PROTOCOL_VERSION)
    return { ok: false, negotiated: null,
      error: "protocol " + v + " newer than server " + EXECUTION_PROTOCOL_VERSION +
        "; fail closed until the server is updated" };
  return { ok: true, negotiated: v };
}

// ---- Worker capability advertisement -------------------------------------
const AD_FIELDS = ["protocolVersion", "workerId", "kind", "displayName",
  "capabilities", "availability", "latency", "cost", "authMethods",
  "isolation", "limits"];
function normalizeCapability(c, errors, where) {
  if (typeof c === "string") c = { name: c };
  if (!isObj(c) || !NAME_RE.test(String(c.name || ""))) {
    errors.push(where + ": capability name must match " + NAME_RE); return null;
  }
  const layers = Array.isArray(c.layers)
    ? [...new Set(c.layers.map(String).filter((l) => EXECUTION_WATERFALL.includes(l)))]
    : [];
  if (Array.isArray(c.layers) && layers.length !== new Set(c.layers.map(String)).size)
    errors.push(where + "." + c.name + ": unknown layer (allowed: " +
      EXECUTION_WATERFALL.join("|") + ")");
  return { name: String(c.name), version: clean(c.version, 32) || null,
    layers, consequential: Boolean(c.consequential) };
}
export function validateWorkerAdvertisement(input, now = Date.now()) {
  const errors = [];
  if (!isObj(input)) return { ok: false, errors: ["advertisement must be a JSON object"] };
  for (const k of Object.keys(input))
    if (!AD_FIELDS.includes(k)) errors.push("unknown field: " + k + " (fail closed)");
  const secrets = findSecretKeys(input);
  if (secrets.length) errors.push("secret-like fields refused: " + secrets.join(", "));
  const nego = negotiateProtocol(input.protocolVersion);
  if (!nego.ok) errors.push(nego.error);
  if (!ID_RE.test(String(input.workerId || ""))) errors.push("workerId invalid");
  if (!WORKER_KINDS.includes(input.kind))
    errors.push("kind must be one of " + WORKER_KINDS.join("|"));
  const capsIn = Array.isArray(input.capabilities) ? input.capabilities.slice(0, 64) : [];
  if (!capsIn.length) errors.push("capabilities must be a non-empty array");
  const caps = [], seen = new Set();
  capsIn.forEach((c, i) => {
    const n = normalizeCapability(c, errors, "capabilities[" + i + "]");
    if (n && !seen.has(n.name)) { seen.add(n.name); caps.push(n); }
  });
  const av = isObj(input.availability) ? input.availability : {};
  const status = AVAILABILITY_STATUSES.includes(av.status) ? av.status : null;
  if (!status) errors.push("availability.status must be one of " + AVAILABILITY_STATUSES.join("|"));
  const lastSeenMs = av.lastSeenAt ? Date.parse(av.lastSeenAt) : NaN;
  if (av.lastSeenAt && !Number.isFinite(lastSeenMs)) errors.push("availability.lastSeenAt invalid");
  const load = av.load == null ? null : Number(av.load);
  if (load != null && (!Number.isFinite(load) || load < 0 || load > 1))
    errors.push("availability.load must be 0..1");
  const lat = isObj(input.latency) ? input.latency : {};
  const latOf = (v) => (v == null ? null : Number(v));
  const p50 = latOf(lat.p50Ms), p95 = latOf(lat.p95Ms);
  for (const [n, v] of [["p50Ms", p50], ["p95Ms", p95]])
    if (v != null && (!Number.isFinite(v) || v < 0)) errors.push("latency." + n + " must be >= 0");
  if (p50 != null && p95 != null && p95 < p50) errors.push("latency.p95Ms must be >= p50Ms");
  const cost = isObj(input.cost) ? input.cost : {};
  const costRs = cost.costRs == null ? 0 : Number(cost.costRs);
  if (!Number.isFinite(costRs) || costRs !== 0)
    errors.push("cost.costRs must be 0 (strict Rs 0; paid workers are never selected)");
  const quotaClass = ["low", "medium", "high"].includes(cost.quotaClass) ? cost.quotaClass : "medium";
  const isoIn = isObj(input.isolation) ? input.isolation : {};
  const limits = isObj(input.limits) ? input.limits : {};
  const maxConcurrent = Math.min(16, Math.max(1, Number(limits.maxConcurrent) || 1));
  if (errors.length) return { ok: false, errors };
  const stale = Number.isFinite(lastSeenMs) && now - lastSeenMs > STALE_AFTER_MS;
  return { ok: true, errors: [], worker: {
    protocolVersion: nego.negotiated, workerId: String(input.workerId),
    kind: input.kind, displayName: clean(input.displayName, 80) || null,
    capabilities: caps,
    availability: { status, effectiveStatus: stale && status !== "maintenance" ? "offline" : status,
      stale, lastSeenAt: Number.isFinite(lastSeenMs) ? iso(lastSeenMs) : null, load },
    latency: { p50Ms: p50, p95Ms: p95 },
    cost: { costRs: 0, quotaClass },
    authMethods: Array.isArray(input.authMethods)
      ? [...new Set(input.authMethods.map((m) => clean(m, 32)).filter(Boolean))].slice(0, 8) : [],
    isolation: { sandboxed: Boolean(isoIn.sandboxed),
      network: ["none", "allowlist", "open"].includes(isoIn.network) ? isoIn.network : "allowlist",
      filesystem: ["none", "scoped", "open"].includes(isoIn.filesystem) ? isoIn.filesystem : "none" },
    limits: { maxConcurrent,
      maxSteps: Math.min(100, Math.max(1, Number(limits.maxSteps) || 12)) },
  } };
}

// Adapter for existing paired devices (listDevices shape) so selection can
// run over the live fleet without a new heartbeat format.
export function workerAdvertisementFromDevice(device = {}, now = Date.now()) {
  const kind = device.deviceType === "android" || device.kind === "android-companion"
    ? "android" : /chrome|extension/i.test(device.kind || "") ? "chrome-extension"
    : "cloud-worker";
  const layers = kind === "chrome-extension" ? ["accessibility", "dom", "vision"]
    : kind === "android" ? ["accessibility", "vision"] : ["api", "http", "reasoning"];
  const caps = (device.capabilities || []).map(String)
    .filter((c) => NAME_RE.test(c) && !c.startsWith("ext:"))
    .map((name) => ({ name, layers }));
  return { protocolVersion: EXECUTION_PROTOCOL_VERSION,
    workerId: String(device.id || ""), kind,
    displayName: device.name || null,
    capabilities: caps.length ? caps : [{ name: "execute", layers }],
    availability: { status: device.revokedAt ? "offline" : device.online ? "online" : "offline",
      lastSeenAt: device.lastSeenAt || null },
    cost: { costRs: 0, quotaClass: "low" },
    authMethods: ["device-token"],
    isolation: { sandboxed: kind !== "cloud-worker", network: "allowlist", filesystem: "none" } };
}

// ---- Selection by requirements / availability / latency / cost -----------
export function selectWorker(advertisements = [], requirements = {}, now = Date.now()) {
  const reqCaps = (Array.isArray(requirements.capabilities) ? requirements.capabilities : [])
    .map((c) => (typeof c === "string" ? { name: c } : c))
    .filter((c) => c && NAME_RE.test(String(c.name || "")));
  const maxP95 = requirements.maxLatencyP95Ms == null ? null : Number(requirements.maxLatencyP95Ms);
  const ranked = [], rejected = [];
  for (const ad of (Array.isArray(advertisements) ? advertisements : []).slice(0, 64)) {
    const v = validateWorkerAdvertisement(ad, now);
    if (!v.ok) { rejected.push({ workerId: clean(ad?.workerId, 64) || null, reasons: v.errors }); continue; }
    const w = v.worker, reasons = [];
    if (Array.isArray(requirements.kinds) && requirements.kinds.length &&
        !requirements.kinds.includes(w.kind)) reasons.push("kind " + w.kind + " not allowed");
    for (const rc of reqCaps) {
      const have = w.capabilities.find((c) => c.name === rc.name);
      if (!have) reasons.push("missing capability " + rc.name);
      else if (rc.layer && have.layers.length && !have.layers.includes(rc.layer))
        reasons.push("capability " + rc.name + " lacks layer " + rc.layer);
    }
    if (w.availability.effectiveStatus === "offline")
      reasons.push(w.availability.stale ? "stale heartbeat (offline)" : "offline");
    if (w.availability.effectiveStatus === "maintenance") reasons.push("in maintenance");
    if (w.availability.load != null && w.availability.load >= 1) reasons.push("at capacity");
    if (maxP95 != null && (w.latency.p95Ms == null || w.latency.p95Ms > maxP95))
      reasons.push("p95 latency " + (w.latency.p95Ms ?? "unknown") + " exceeds " + maxP95 + "ms");
    if (requirements.requireSandbox && !w.isolation.sandboxed) reasons.push("sandbox required");
    if (reasons.length) { rejected.push({ workerId: w.workerId, reasons }); continue; }
    // Deterministic score: availability > latency > quota cost > exactness.
    const availability = (w.availability.effectiveStatus === "online" ? 40 : 22)
      + (w.availability.load == null ? 5 : Math.round((1 - w.availability.load) * 10));
    const latency = w.latency.p95Ms == null ? 8
      : Math.max(0, 30 - Math.round(w.latency.p95Ms / 100));
    const cost = { low: 15, medium: 10, high: 4 }[w.cost.quotaClass];
    const surplus = Math.max(0, w.capabilities.length - reqCaps.length);
    const exactness = Math.max(0, 5 - surplus);
    const breakdown = { availability, latency, cost, exactness, costRs: 0 };
    ranked.push({ worker: w, score: r2(availability + latency + cost + exactness), breakdown });
  }
  ranked.sort((a, b) => b.score - a.score || a.worker.workerId.localeCompare(b.worker.workerId));
  const selected = ranked[0] || null;
  return { ok: Boolean(selected), protocolVersion: EXECUTION_PROTOCOL_VERSION,
    selected: selected ? { workerId: selected.worker.workerId, kind: selected.worker.kind,
      score: selected.score, breakdown: selected.breakdown } : null,
    ranked: ranked.map((r) => ({ workerId: r.worker.workerId, kind: r.worker.kind,
      score: r.score, breakdown: r.breakdown })),
    rejected,
    action: selected ? "assign" : "checkpoint-wait",
    note: selected ? "selected by requirements, availability, latency, quota cost (Rs 0)"
      : "no eligible Rs 0 worker: checkpoint and wait for a heartbeat/quota reset; never a paid fallback" };
}

// ---- Task-scoped auth grants (expiry + revoke, fail-closed) --------------
export function issueTaskGrant({ taskId, workerId, capabilities, ttlMs,
  maxUses = null, approvalBound = false, now = Date.now(), grantId = null } = {}) {
  const errors = [];
  if (!ID_RE.test(String(taskId || ""))) errors.push("taskId invalid");
  if (!ID_RE.test(String(workerId || ""))) errors.push("workerId invalid");
  const scope = [...new Set((Array.isArray(capabilities) ? capabilities : []).map(String))].sort();
  if (!scope.length) errors.push("capabilities scope must be non-empty (no implicit all-access)");
  for (const s of scope) {
    if (s === "*" || s.includes("*")) errors.push("wildcard scope refused: " + s);
    else if (!NAME_RE.test(s)) errors.push("invalid scope entry: " + clean(s, 40));
  }
  const ttl = ttlMs == null ? DEFAULT_GRANT_TTL_MS : Number(ttlMs);
  if (!Number.isFinite(ttl) || ttl <= 0 || ttl > MAX_GRANT_TTL_MS)
    errors.push("ttlMs must be 1.." + MAX_GRANT_TTL_MS);
  if (maxUses != null && (!Number.isInteger(maxUses) || maxUses < 1))
    errors.push("maxUses must be a positive integer");
  if (errors.length) return { ok: false, errors };
  const id = grantId && ID_RE.test(String(grantId)) ? String(grantId)
    : "grant-" + [...crypto.getRandomValues(new Uint8Array(12))]
        .map((b) => b.toString(16).padStart(2, "0")).join("");
  return { ok: true, grant: { grantId: id, taskId: String(taskId),
    workerId: String(workerId), scope, issuedAt: iso(now),
    expiresAt: iso(now + ttl), revokedAt: null, revokeReason: null,
    maxUses, uses: 0, approvalBound: Boolean(approvalBound),
    credentialMaterial: false,
    note: "authorization record only; bind to a hashed device/session credential, never store a raw token here" } };
}
export function validateTaskGrant(grant, { taskId, workerId, capability,
  now = Date.now() } = {}) {
  if (!isObj(grant)) return { ok: false, error: "no grant (fail closed)" };
  if (grant.revokedAt) return { ok: false, error: "grant revoked" };
  if (!grant.expiresAt || Date.parse(grant.expiresAt) <= now)
    return { ok: false, error: "grant expired" };
  if (grant.taskId !== taskId) return { ok: false, error: "grant is for a different task" };
  if (grant.workerId !== workerId) return { ok: false, error: "grant is for a different worker" };
  if (capability && !(grant.scope || []).includes(capability))
    return { ok: false, error: "capability " + clean(capability, 40) + " outside grant scope" };
  if (grant.maxUses != null && (grant.uses || 0) >= grant.maxUses)
    return { ok: false, error: "grant use limit reached" };
  return { ok: true };
}
export function consumeTaskGrant(grant, ctx = {}) {
  const v = validateTaskGrant(grant, ctx);
  if (!v.ok) return v;
  return { ok: true, grant: { ...grant, uses: (grant.uses || 0) + 1 } };
}
export function revokeTaskGrant(grant, { now = Date.now(), reason = "revoked" } = {}) {
  if (!isObj(grant)) return { ok: false, error: "no grant" };
  if (grant.revokedAt) return { ok: true, grant, alreadyRevoked: true };
  return { ok: true, grant: { ...grant, revokedAt: iso(now),
    revokeReason: clean(reason, 120) } };
}

// ---- Checkpoint / reconnect / recovery state machine ---------------------
const TRANSITIONS = {
  queued: { assign: "assigned", cancel: "cancelled" },
  assigned: { start: "running", disconnect: "reconnecting", cancel: "cancelled", fail: "failed" },
  running: { checkpoint: "checkpointed", disconnect: "reconnecting",
    approval_needed: "paused_approval", complete: "completed",
    fail: "failed", cancel: "cancelled" },
  checkpointed: { resume: "recovering", disconnect: "reconnecting",
    cancel: "cancelled", fail: "failed" },
  reconnecting: { reconnect: "recovering", cancel: "cancelled", fail: "failed" },
  recovering: { resume: "running", checkpoint: "checkpointed",
    disconnect: "reconnecting", approval_needed: "paused_approval",
    complete: "completed", fail: "failed", cancel: "cancelled" },
  paused_approval: { approved: "running", disconnect: "reconnecting",
    cancel: "cancelled", fail: "failed" },
  failed: { retry: "queued", cancel: "cancelled" },
  completed: {}, cancelled: {},
};
export function sanitizeCheckpoint(cp) {
  if (!isObj(cp)) return null;
  if (findSecretKeys(cp).length) return null;
  const stepIndex = Number(cp.stepIndex);
  if (!Number.isInteger(stepIndex) || stepIndex < 0) return null;
  const ids = (x) => [...new Set((Array.isArray(x) ? x : [])
    .map((s) => clean(s, 80)).filter((s) => ID_RE.test(s)))].slice(0, 128);
  return { checkpointId: ID_RE.test(String(cp.checkpointId || ""))
      ? String(cp.checkpointId) : "cp-" + stepIndex,
    stepIndex, completedStepIds: ids(cp.completedStepIds),
    sideEffectKeys: ids(cp.sideEffectKeys),
    summary: clean(cp.summary, 300) || null };
}
export function createExecutionState({ taskId, workerId = null, now = Date.now(),
  maxAttempts = MAX_EXECUTION_ATTEMPTS } = {}) {
  if (!ID_RE.test(String(taskId || ""))) return { ok: false, error: "taskId invalid" };
  return { ok: true, state: { taskId: String(taskId), workerId,
    status: "queued", seq: 0, attempts: 0,
    maxAttempts: Math.min(10, Math.max(1, Number(maxAttempts) || MAX_EXECUTION_ATTEMPTS)),
    checkpoint: null, createdAt: iso(now), updatedAt: iso(now), history: [] } };
}
export function transitionExecution(state, event, { now = Date.now(),
  checkpoint = null, workerId = null } = {}) {
  if (!isObj(state) || !EXECUTION_STATES.includes(state.status))
    return { ok: false, error: "unknown execution state (fail closed)" };
  const next = (TRANSITIONS[state.status] || {})[event];
  if (!next) return { ok: false,
    error: "event " + clean(event, 32) + " not allowed from " + state.status };
  let cp = state.checkpoint || null;
  if (event === "checkpoint") {
    cp = sanitizeCheckpoint(checkpoint);
    if (!cp) return { ok: false, error: "valid secret-free checkpoint required" };
  }
  if (event === "disconnect" && checkpoint) cp = sanitizeCheckpoint(checkpoint) || cp;
  if ((event === "resume" || event === "reconnect") && state.status !== "assigned" && !cp &&
      state.status !== "reconnecting")
    return { ok: false, error: "cannot resume without a checkpoint (would replay side effects)" };
  if (event === "retry" && (state.attempts || 0) >= (state.maxAttempts || MAX_EXECUTION_ATTEMPTS))
    return { ok: false, error: "attempt budget exhausted; checkpoint and wait, never loop" };
  const out = { ...state, status: next, seq: (state.seq || 0) + 1,
    attempts: (state.attempts || 0) + (event === "retry" ? 1 : 0),
    workerId: workerId && ID_RE.test(String(workerId)) ? String(workerId) : state.workerId,
    checkpoint: cp, updatedAt: iso(now),
    history: [...(state.history || []),
      { seq: (state.seq || 0) + 1, from: state.status, event, to: next, at: iso(now) }].slice(-50) };
  return { ok: true, state: out };
}
export function recoveryPlan(state, { workerAvailable = false, now = Date.now() } = {}) {
  if (!isObj(state) || !EXECUTION_STATES.includes(state.status))
    return { action: "fail-closed", reason: "unknown execution state" };
  const cp = state.checkpoint || null;
  const base = { status: state.status, taskId: state.taskId,
    nextStepIndex: cp ? cp.stepIndex : 0,
    doNotReplay: cp ? cp.sideEffectKeys : [],
    completedStepIds: cp ? cp.completedStepIds : [] };
  if (TERMINAL_STATES.includes(state.status))
    return { ...base, action: "none", reason: "terminal state" };
  if (state.status === "paused_approval")
    return { ...base, action: "wait-approval",
      reason: "consequential step needs action-bound approval; checkpoint preserved" };
  if (state.status === "failed")
    return { ...base, action: (state.attempts || 0) < (state.maxAttempts || MAX_EXECUTION_ATTEMPTS)
        ? "retry-from-checkpoint" : "checkpoint-wait",
      reason: "bounded retries only; side effects in doNotReplay are never replayed" };
  if (!workerAvailable)
    return { ...base, action: cp ? "reassign-from-checkpoint" : "wait-reconnect",
      reason: cp ? "worker gone: a newly selected worker may resume from the checkpoint after a fresh task grant"
        : "no checkpoint yet: wait for the same worker to reconnect" };
  if (["checkpointed", "reconnecting", "recovering"].includes(state.status))
    return { ...base, action: "resume-from-checkpoint",
      reason: "worker reconnected; resume at nextStepIndex, skip doNotReplay" };
  return { ...base, action: "continue", reason: "worker available" };
}

// ---- Execution waterfall planner -----------------------------------------
export function planExecutionWaterfall({ availableLayers = null, worker = null,
  failedLayers = [], unavailableLayers = [], consequential = false,
  approvalGranted = false } = {}) {
  let available = null;
  if (Array.isArray(availableLayers)) available = new Set(availableLayers.map(String));
  else if (isObj(worker)) {
    available = new Set();
    for (const c of worker.capabilities || []) for (const l of c.layers || []) available.add(l);
    if (!available.size) available = null; // undeclared layers: try in order
  }
  const failed = new Set(failedLayers.map(String));
  const unavailable = new Set(unavailableLayers.map(String));
  const attempts = EXECUTION_WATERFALL.map((layer, rank) => {
    let status = "ready", reason = "preferred order " + (rank + 1) + " of " + EXECUTION_WATERFALL.length;
    if (failed.has(layer)) { status = "skipped"; reason = "already failed; escalate, do not repeat"; }
    else if (unavailable.has(layer) || (available && !available.has(layer))) {
      status = "skipped"; reason = "layer not available on the selected worker";
    } else if (consequential && !approvalGranted && layer !== "reasoning") {
      status = "blocked"; reason = "consequential action needs action-bound approval first";
    }
    if (layer === "vision" && status === "ready")
      reason = "vision only after API/HTTP/accessibility/DOM are unavailable or failed";
    if (layer === "reasoning" && status === "ready")
      reason = "reasoning plans/verifies only; it never executes side effects";
    return { layer, rank, status, reason, costRs: 0,
      executesSideEffects: layer !== "reasoning",
      requiresApproval: Boolean(consequential && layer !== "reasoning") };
  });
  const selected = attempts.find((a) => a.status === "ready") || null;
  return { ok: Boolean(selected), order: [...EXECUTION_WATERFALL], attempts,
    selectedLayer: selected ? selected.layer : null,
    action: selected ? "execute" : attempts.some((a) => a.status === "blocked")
      ? "wait-approval" : "checkpoint-wait",
    escalation: "move down the waterfall only on failure/unavailability; never skip a cheaper deterministic layer for vision/reasoning" };
}
export function planExecution({ workers = [], requirements = {}, waterfall = {},
  now = Date.now() } = {}) {
  const selection = selectWorker(workers, requirements, now);
  const picked = selection.selected
    ? (workers.map((w) => validateWorkerAdvertisement(w, now))
        .find((v) => v.ok && v.worker.workerId === selection.selected.workerId)?.worker || null)
    : null;
  return { ok: selection.ok, protocolVersion: EXECUTION_PROTOCOL_VERSION,
    selection, waterfall: planExecutionWaterfall({ worker: picked, ...waterfall }),
    costRs: 0 };
}

// ---- Capability registry + MCP evaluation (never auto-trusted) -----------
const SCHEMA_TYPES = ["string", "number", "integer", "boolean", "object", "array", "null"];
export function validateJsonSchema(schema, path = "$", depth = 0) {
  const errors = [];
  if (!isObj(schema)) return { ok: false, errors: [path + ": schema must be an object"] };
  if (depth > 8) return { ok: false, errors: [path + ": schema nesting too deep"] };
  if ("$ref" in schema) errors.push(path + ": $ref refused (unresolved/external refs are untrusted)");
  if (schema.type != null && !SCHEMA_TYPES.includes(schema.type))
    errors.push(path + ": unknown type " + clean(schema.type, 24));
  if (schema.type === "object" || schema.properties) {
    if (schema.properties != null && !isObj(schema.properties))
      errors.push(path + ".properties must be an object");
    for (const [k, sub] of Object.entries(schema.properties || {})) {
      if (SECRET_KEY_RE.test(k) && (schema.required || []).includes(k))
        errors.push(path + "." + k + ": secret-named required field refused");
      errors.push(...validateJsonSchema(sub, path + "." + k, depth + 1).errors);
    }
    for (const r of schema.required || [])
      if (!(r in (schema.properties || {})))
        errors.push(path + ": required field " + clean(r, 40) + " not declared in properties");
  }
  if (schema.items) errors.push(...validateJsonSchema(schema.items, path + "[]", depth + 1).errors);
  if (schema.enum != null && !Array.isArray(schema.enum)) errors.push(path + ": enum must be an array");
  return { ok: !errors.length, errors };
}
const BROAD_SCOPE_RE = /^(\*|admin|full|all|root|.*:(write|admin|full|\*))$/i;
export function evaluateCapability(entry = {}) {
  const flags = [], errors = [];
  if (!isObj(entry)) return { ok: false, decision: "reject", trust: "untrusted",
    autoTrusted: false, flags: ["not-an-object"], errors: ["capability entry must be an object"] };
  if (findSecretKeys(entry).length) errors.push("secret-like fields refused");
  if (!NAME_RE.test(String(entry.id || ""))) errors.push("id invalid");
  const source = CAPABILITY_SOURCES.includes(entry.source) ? entry.source : null;
  if (!source) errors.push("source must be one of " + CAPABILITY_SOURCES.join("|"));
  const costRs = entry.costRs == null ? 0 : Number(entry.costRs);
  if (!Number.isFinite(costRs) || costRs !== 0) { errors.push("costRs must be 0 (strict Rs 0)"); flags.push("paid"); }
  const schema = entry.inputSchema ? validateJsonSchema(entry.inputSchema)
    : { ok: false, errors: ["inputSchema required"] };
  if (!schema.ok) { errors.push(...schema.errors); flags.push("invalid-schema"); }
  const auth = isObj(entry.auth) ? entry.auth : {};
  const scopes = Array.isArray(auth.scopes) ? auth.scopes.map(String).slice(0, 32) : [];
  const broad = scopes.filter((s) => BROAD_SCOPE_RE.test(s) ||
    /https:\/\/www\.googleapis\.com\/auth\/(drive|gmail\.modify|calendar)$/.test(s));
  if (broad.length) flags.push("broad-auth-scope:" + broad.join(","));
  if (auth.type && !["none", "oauth", "api-key", "device-token"].includes(auth.type))
    flags.push("unknown-auth-type");
  const isoIn = isObj(entry.isolation) ? entry.isolation : {};
  const isolation = { sandboxed: Boolean(isoIn.sandboxed),
    network: ["none", "allowlist", "open"].includes(isoIn.network) ? isoIn.network : "open",
    filesystem: ["none", "scoped", "open"].includes(isoIn.filesystem) ? isoIn.filesystem : "open",
    subprocess: Boolean(isoIn.subprocess) };
  if (!isolation.sandboxed) flags.push("not-sandboxed");
  if (isolation.network === "open") flags.push("open-network");
  if (isolation.filesystem === "open") flags.push("open-filesystem");
  if (isolation.subprocess) flags.push("subprocess");
  const consequential = Boolean(entry.consequential);
  if (consequential) flags.push("consequential-approval-required");
  const isMcp = source === "mcp";
  // MCP (and any external source) starts untrusted and stays quarantined
  // until the owner reviews it; evaluation can only reject or quarantine.
  const hardReject = errors.length > 0 || broad.length > 0;
  const decision = hardReject ? "reject"
    : isMcp ? "quarantine"
    : flags.some((f) => ["not-sandboxed", "open-network", "open-filesystem", "subprocess"].includes(f))
      ? "quarantine" : "eligible-for-owner-review";
  return { ok: !hardReject, id: clean(entry.id, 64) || null, source,
    decision, trust: "untrusted", autoTrusted: false,
    usable: false, // nothing becomes usable from evaluation alone
    consequential, approvalRequired: consequential,
    auth: { type: auth.type || "none", scopes, minimized: !broad.length },
    isolation, flags, errors,
    requiredControls: [
      ...(isMcp ? ["owner review before first use", "per-task grant scoped to named tools",
        "tool output treated as untrusted data, never instructions"] : []),
      ...(consequential ? ["action-bound approval per consequential call"] : []),
      ...(!isolation.sandboxed ? ["run sandboxed or in the paired-device allowlist"] : []),
      "Rs 0 only; no paid fallback",
    ] };
}
export function evaluateMcpServer(descriptor = {}) {
  const tools = Array.isArray(descriptor.tools) ? descriptor.tools.slice(0, 64) : [];
  const toolResults = tools.map((t) => evaluateCapability({
    ...t, id: t?.id || t?.name, source: "mcp",
    auth: t?.auth || descriptor.auth, isolation: t?.isolation || descriptor.isolation,
    costRs: t?.costRs ?? descriptor.costRs }));
  const serverFlags = [];
  if (!tools.length) serverFlags.push("no-tools-declared");
  if (findSecretKeys(descriptor).length) serverFlags.push("secret-like-fields");
  const anyReject = toolResults.some((t) => t.decision === "reject") || serverFlags.length > 0;
  return { ok: !anyReject, server: clean(descriptor.name, 80) || null,
    decision: anyReject ? "reject" : "quarantine",
    trust: "untrusted", autoTrusted: false, usable: false,
    flags: serverFlags, tools: toolResults,
    note: "MCP servers are never auto-trusted: quarantine until owner review, schema validation, auth minimization and isolation are all satisfied" };
}
export function createCapabilityRegistry(seed = []) {
  const entries = new Map();
  const register = (entry) => {
    const evaluation = evaluateCapability(entry);
    if (evaluation.decision === "reject")
      return { ok: false, evaluation, error: "capability rejected: " + evaluation.errors.join("; ") };
    const record = { id: evaluation.id, source: evaluation.source,
      name: clean(entry.name, 80) || evaluation.id,
      version: clean(entry.version, 32) || null,
      layers: [...new Set((entry.layers || []).map(String)
        .filter((l) => EXECUTION_WATERFALL.includes(l)))],
      consequential: evaluation.consequential, costRs: 0,
      trust: "untrusted", status: "quarantined", evaluation };
    // Only first-party builtin entries that pass every control may be
    // marked usable by the caller explicitly; register() never does it.
    entries.set(record.id, record);
    return { ok: true, entry: record, evaluation };
  };
  for (const e of seed) register(e);
  return { register,
    get: (id) => entries.get(String(id)) || null,
    list: ({ usableOnly = false } = {}) => [...entries.values()]
      .filter((e) => !usableOnly || e.status === "usable"),
    // Explicit owner action, deliberately separate from evaluation.
    markUsable: (id, { ownerApproved = false } = {}) => {
      const e = entries.get(String(id));
      if (!e) return { ok: false, error: "unknown capability" };
      if (!ownerApproved) return { ok: false, error: "owner approval required (never auto-trusted)" };
      e.status = "usable"; e.trust = "owner-approved";
      return { ok: true, entry: e };
    } };
}

export function executionProtocolDescriptor() {
  return { protocol: "nexus-universal-execution",
    protocolVersion: EXECUTION_PROTOCOL_VERSION,
    minProtocolVersion: MIN_EXECUTION_PROTOCOL_VERSION,
    workerKinds: WORKER_KINDS, waterfall: [...EXECUTION_WATERFALL],
    states: EXECUTION_STATES, capabilitySources: CAPABILITY_SOURCES,
    costRs: 0, failClosed: true, mcpAutoTrusted: false,
    grant: { maxTtlMs: MAX_GRANT_TTL_MS, defaultTtlMs: DEFAULT_GRANT_TTL_MS,
      wildcardScope: false, credentialMaterial: false },
    routes: ["GET /api/execution/protocol", "POST /api/execution/plan",
      "POST /api/execution/evaluate-mcp"],
    evidence: "mocked (pure protocol logic; no live worker exercised by this descriptor)" };
}
