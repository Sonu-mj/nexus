// Phase 3 orchestration: Cloudflare Workflows + NEXUS_BRAIN Durable Object
// helpers. Pure/bounded logic, Rs 0. Free-plan grill (official CF docs,
// checked 2026-12-31):
// - Workflows Free: 3,000 steps/day, 100k requests/day shared with Workers,
//   10ms CPU/step, 1 GB-month state, 100 concurrent, 3-day state retention.
//   => one agent task = at most 13 workflow steps (12 agent steps + verify),
//   payloads carry IDs only, never goals/secrets/private content.
// - SQLite DO Free: 100k requests/day, 13,000 GB-s/day duration (hibernation
//   avoids idle duration), 5M row reads/day, 100k row writes/day, 5GB total.
//   => ONE personal DO, hibernating WebSockets, alarm re-armed only when the
//   next time changes (each setAlarm = 1 row write), HTTP polling fallback.
// - AI Gateway core is free with own provider keys; Unified Billing is paid
//   credits + fee and must stay OFF. Gateway routing is opt-in and refused
//   unless provider credentials are required.
export const WORKFLOW_FREE = { stepsPerDay: 3000, requestsPerDay: 100000,
  cpuMsPerStep: 10, stateGbMonth: 1, concurrent: 100, retentionDays: 3 };
export const DO_FREE = { requestsPerDay: 100000, durationGbSecPerDay: 13000,
  rowReadsPerDay: 5000000, rowWritesPerDay: 100000, storedGb: 5 };
export const MAX_WORKFLOW_SEGMENTS = 13;
export const APPROVAL_WAIT_TIMEOUT = "24 hours";

const enc = new TextEncoder();
export const approvalEventType = (approvalId) =>
  "approval-" + String(approvalId || "").replace(/[^a-zA-Z0-9-_]/g, "").slice(0, 64);

async function hmacHex(secret, text) {
  const key = await crypto.subtle.importKey("raw", enc.encode(String(secret)),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(text));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("");
}
export async function sha256Hex(text) {
  const h = await crypto.subtle.digest("SHA-256", enc.encode(String(text)));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, "0")).join("");
}
// Action-bound approval: detail hash + one-time + expiry. The event sent to a
// waiting Workflow is HMAC-signed with the admin secret (Worker secret only),
// so a forged sendEvent payload cannot authorize a consequential action.
export async function approvalDetailHash(taskId, action, detail) {
  return sha256Hex([taskId || "", action || "", String(detail || "")].join("\n"));
}
export async function signApprovalEvent(env, a) {
  const payload = { approvalId: a.id, taskId: a.task_id || a.taskId || null,
    decision: a.decision, detailHash: a.detail_hash || a.detailHash,
    expiresAt: a.expires_at || a.expiresAt };
  payload.signature = await hmacHex(env.NEXUS_ADMIN_TOKEN || "",
    JSON.stringify([payload.approvalId, payload.taskId, payload.decision,
      payload.detailHash, payload.expiresAt]));
  return payload;
}
export async function verifyApprovalEvent(env, payload, expected) {
  if (!payload || !expected) return { ok: false, error: "missing approval event" };
  if (payload.approvalId !== expected.id)
    return { ok: false, error: "approval id mismatch" };
  if ((payload.detailHash || "") !== (expected.detail_hash || expected.detailHash || ""))
    return { ok: false, error: "approval detail hash mismatch" };
  if (!["approved", "rejected"].includes(payload.decision))
    return { ok: false, error: "invalid approval decision" };
  const exp = Date.parse(payload.expiresAt || expected.expires_at || "");
  if (!exp || exp <= Date.now()) return { ok: false, error: "approval expired" };
  const want = await hmacHex(env.NEXUS_ADMIN_TOKEN || "",
    JSON.stringify([payload.approvalId, payload.taskId, payload.decision,
      payload.detailHash, payload.expiresAt]));
  let d = want.length ^ String(payload.signature || "").length;
  for (let i = 0; i < want.length; i++)
    d |= want.charCodeAt(i) ^ String(payload.signature || "").charCodeAt(i);
  return d === 0 ? { ok: true, decision: payload.decision }
    : { ok: false, error: "approval signature invalid" };
}

// Durable agent loop. deps.runSegment(taskId, {approvalId}) executes ONE
// bounded agent step and returns a task snapshot; deps.loadApproval(id)
// returns the approval row; deps.finish(taskId, status, result) persists a
// terminal honest state. Payload carries taskId only (IDs, no private text).
export async function runAgentWorkflow(event, step, deps) {
  const taskId = String(event?.payload?.taskId || "");
  if (!taskId) return { ok: false, error: "taskId required" };
  let approvalId = null;
  for (let segment = 1; segment <= MAX_WORKFLOW_SEGMENTS; segment++) {
    const snap = await step.do("agent-segment-" + segment,
      { retries: { limit: 2, delay: "5 seconds", backoff: "exponential" },
        timeout: "10 minutes" },
      async () => deps.runSegment(taskId, { approvalId }));
    approvalId = null;
    if (!snap) return { ok: false, taskId, error: "task not found" };
    if (["completed", "partial", "blocked", "cancelled", "paused"].includes(snap.status))
      return { ok: snap.status === "completed", taskId, status: snap.status, segments: segment };
    if (snap.status === "waiting_approval" && snap.approval?.id) {
      const approval = snap.approval;
      let evt = null;
      try {
        evt = await step.waitForEvent("wait-approval-" + segment,
          { type: approvalEventType(approval.id), timeout: APPROVAL_WAIT_TIMEOUT });
      } catch { // timeout = expiry: cancel cleanly, never execute
        await step.do("approval-expired-" + segment, async () =>
          deps.finish(taskId, "blocked",
            { error: "approval expired after 24h; action not executed", approvalId: approval.id }));
        return { ok: false, taskId, status: "blocked", reason: "approval-expired" };
      }
      const payload = evt?.payload || evt;
      const check = await step.do("verify-approval-" + segment, async () =>
        deps.verifyApproval(payload, approval));
      if (!check.ok || check.decision !== "approved") {
        await step.do("approval-rejected-" + segment, async () =>
          deps.finish(taskId, "cancelled",
            { error: check.ok ? "owner rejected the action; not executed"
              : "approval event refused: " + check.error, approvalId: approval.id }));
        return { ok: false, taskId, status: "cancelled", reason: check.error || "rejected" };
      }
      approvalId = approval.id; // exact approved action resumes next segment
      continue;
    }
    // checkpoint (provider quota, device pending, step limit handled by
    // segment loop): only a pure step-limit checkpoint continues durably.
    if (snap.status === "checkpoint" && snap.continueWorkflow) continue;
    return { ok: false, taskId, status: snap.status, segments: segment };
  }
  await step.do("segment-limit", async () => deps.finish(taskId, "checkpoint",
    { error: "workflow segment limit " + MAX_WORKFLOW_SEGMENTS + " reached, resume to continue" }));
  return { ok: false, taskId, status: "checkpoint", reason: "segment-limit" };
}

// ---- NEXUS_BRAIN helpers ----
export function nextAlarmAt(schedules, now = Date.now()) {
  let best = null;
  for (const s of schedules || []) {
    if (s.enabled === false || !s.nextRunAt) continue;
    const t = Date.parse(s.nextRunAt);
    if (Number.isFinite(t) && (best === null || t < best)) best = t;
  }
  return best === null ? null : Math.max(best, now + 1000);
}
// Broadcast payloads: ids/status/short labels only. No goals, email content,
// memory text or secrets ever enter the DO or a WebSocket frame.
export function sanitizeBrainEvent(e = {}) {
  const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").slice(0, n);
  const type = ["task", "approval", "device", "schedule", "system", "thread"].includes(e.type)
    ? e.type : "system";
  return { type, id: clean(e.id, 80), status: clean(e.status, 40),
    label: clean(e.label, 120), at: new Date().toISOString() };
}
export function validateBrainClientMessage(raw) {
  // Browser/extension sockets are receive-only plus ping. Commands over WS
  // are refused: mutations stay on authenticated HTTP with CSRF + approvals.
  let msg; try { msg = JSON.parse(String(raw)); } catch { return { ok: false }; }
  if (msg?.type === "ping") return { ok: true, reply: { type: "pong", at: new Date().toISOString() } };
  if (msg?.type === "subscribe") return { ok: true, reply: { type: "subscribed" } };
  return { ok: false, reply: { type: "error", error: "websocket is receive-only; use authenticated HTTP for actions" } };
}

// ---- AI Gateway guard (Rs 0) ----
// Enabled only when explicitly on, Unified Billing OFF, provider credentials
// required, base URL is https with a {provider} placeholder and no embedded
// credentials/query. Only providers with a known gateway slug are rewritten;
// anything else keeps its direct free endpoint. Misconfig = direct, never paid.
export const AI_GATEWAY_SLUGS = { groq: "groq", openrouter: "openrouter" };
export function aiGatewayConfig(env = {}) {
  const enabled = env.AI_GATEWAY_ENABLED === "1";
  const unifiedBilling = env.AI_GATEWAY_UNIFIED_BILLING === "1";
  const requireCreds = env.AI_GATEWAY_REQUIRE_PROVIDER_CREDENTIALS !== "0";
  const base = String(env.AI_GATEWAY_BASE_URL || "").trim();
  let valid = false, reason = "disabled";
  if (enabled && unifiedBilling) reason = "refused: Unified Billing must stay OFF (Rs 0)";
  else if (enabled && !requireCreds) reason = "refused: provider credentials must be required";
  else if (enabled) {
    try {
      const u = new URL(base.replace("{provider}", "groq"));
      valid = u.protocol === "https:" && !u.username && !u.password && !u.search
        && base.includes("{provider}");
      reason = valid ? "enabled with own provider keys, Unified Billing OFF"
        : "refused: base URL must be https with {provider} placeholder, no credentials/query";
    } catch { reason = "refused: invalid AI_GATEWAY_BASE_URL"; }
  }
  return { enabled: enabled && valid, unifiedBilling: false, requireProviderCredentials: true,
    baseUrl: valid ? base : "", reason };
}
export function gatewayEndpoint(provider, originalEndpoint, env = {}) {
  const cfg = aiGatewayConfig(env);
  const slug = AI_GATEWAY_SLUGS[provider];
  if (!cfg.enabled || !slug || !originalEndpoint) return originalEndpoint;
  try {
    const orig = new URL(originalEndpoint);
    const base = cfg.baseUrl.replace("{provider}", slug).replace(/\/+$/, "");
    // Keep only the API path tail (e.g. /chat/completions) after the slug.
    const tail = orig.pathname.replace(/^.*\/v1(?=\/)/, "");
    return base + tail;
  } catch { return originalEndpoint; }
}
