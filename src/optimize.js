import { validateCommand } from "./extension-protocol.js";
// NEXUS capability optimisation: pure deterministic logic, zero quota.
// Goal: measurably better selection/retrieval/planning/recovery, not more
// features. Every function is benchmarked in scripts/benchmark-optimize.mjs
// against the previous behaviour on labelled fixtures.
import { tokenize, similarity, decomposeGoal } from "./brain.js";
const r3 = (n) => Math.round(n * 1000) / 1000;

// ---- Memory retrieval: BM25-lite + tags + phrase + recency, near-dupes cut.
// Before: any-term match in recency order (recent distractors beat relevant).
export function rankMemory(entries = [], query = "", opts = {}) {
  const limit = Math.min(50, Math.max(1, opts.limit || 10));
  const now = opts.now || Date.now();
  const qTerms = tokenize(query);
  const docs = (entries || []).map((e) => {
    const text = String(e.text || e.learned || "");
    const tags = String(Array.isArray(e.tags) ? e.tags.join(" ") : e.tags || "");
    return { e, text, tags, terms: tokenize(text + " " + tags), tagTerms: new Set(tokenize(tags)) };
  });
  if (!qTerms.length)
    return docs.sort((a, b) => String(b.e.at || b.e.createdAt || "").localeCompare(String(a.e.at || a.e.createdAt || "")))
      .slice(0, limit).map((d) => ({ ...d.e, score: 0, matchedTerms: [] }));
  const df = new Map();
  for (const d of docs) for (const t of new Set(d.terms)) df.set(t, (df.get(t) || 0) + 1);
  const N = Math.max(1, docs.length), avgLen = docs.reduce((n, d) => n + d.terms.length, 0) / N || 1;
  const phrase = String(query).toLowerCase().trim();
  const scored = [];
  for (const d of docs) {
    const tf = new Map(); for (const t of d.terms) tf.set(t, (tf.get(t) || 0) + 1);
    let score = 0; const matched = [];
    for (const t of qTerms) {
      const f = tf.get(t) || 0; if (!f) continue;
      matched.push(t);
      const idf = Math.log(1 + (N - (df.get(t) || 0) + 0.5) / ((df.get(t) || 0) + 0.5));
      score += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * d.terms.length / avgLen));
      if (d.tagTerms.has(t)) score += 0.8; // explicit tags are strong signal
    }
    if (!matched.length) continue;
    score *= 0.5 + 0.5 * (matched.length / qTerms.length); // coverage matters
    if (phrase.length > 8 && d.text.toLowerCase().includes(phrase)) score += 2;
    const at = Date.parse(d.e.at || d.e.createdAt || d.e.updatedAt || "");
    if (at) score += 0.3 * Math.pow(0.5, Math.max(0, now - at) / (90 * 86400e3)); // gentle recency
    scored.push({ ...d.e, score: r3(score), matchedTerms: matched, _text: d.text });
  }
  scored.sort((a, b) => b.score - a.score);
  const out = [];
  for (const s of scored) {
    if (out.some((o) => similarity(o._text, s._text) > 0.92)) continue; // near-duplicate
    out.push(s);
    if (out.length >= limit) break;
  }
  return out.map(({ _text, ...rest }) => rest);
}

// ---- Task classification v2: scored signals with context guards.
// Before: first regex wins ("api" in a pricing question routed to coding).
const SIGNALS = {
  vision: [[/\b(screenshot|image|photo|picture|ocr|diagram)\b/, 3], [/\bchart image\b/, 3], [/\bdescribe (this|the) (image|photo|screenshot)\b/, 3]],
  coding: [[/\b(debug|stack trace|bug in|fix (the|this) (code|function|error))\b/, 3],
    [/\b(write|build|create|implement|refactor).{0,40}\b(function|script|code|app|api endpoint|program|component)\b/, 3],
    [/\b(python|javascript|typescript|java|c\+\+|rust|golang)\b.{0,30}\b(code|function|script|error|program)\b/, 2],
    [/\bsql\b.{0,20}\b(query|join|select|table)\b|\b(write|optimise|optimize).{0,20}\bsql\b/, 3],
    [/\b(regex|unit test|compile|syntax error)\b/, 2]],
  tool: [[/\b(click|fill (the|a) form|submit the form|browse|open the website|navigate to)\b/, 3],
    [/\b(function call|tool call|automate|workflow)\b/, 2], [/https?:\/\//, 1]],
  reasoning: [[/\b(why|compare|evaluate|strategy|trade[- ]?offs?|root cause|decision|should i)\b/, 2],
    [/\b(research|analyse|analyze|investigate)\b/, 2], [/\b(plan|roadmap)\b/, 1]],
  fast: [[/^(translate|classify|summarise|summarize|extract|define|list|rewrite|correct)\b/, 3],
    [/\b(quick|yes or no|one line|briefly)\b/, 1]],
};
export function classifyTaskV2(text, requested) {
  if (requested && requested !== "auto") return { taskType: requested, confidence: 1, scores: {}, reasons: ["explicit"] };
  const t = String(text || "").toLowerCase();
  const scores = { vision: 0, coding: 0, tool: 0, reasoning: 0, fast: 0, general: 0 };
  const reasons = [];
  for (const [type, rules] of Object.entries(SIGNALS))
    for (const [re, w] of rules) if (re.test(t)) { scores[type] += w; reasons.push(type + "+" + w); }
  if (/\b(api|pricing|price|cost|free tier)\b/.test(t) && !/\b(write|build|implement|endpoint|code)\b/.test(t))
    scores.coding = Math.max(0, scores.coding - 3); // researching an API is not coding
  if (t.length > 12000 && scores.coding < 3 && scores.tool < 3)
    return { taskType: "long_context", confidence: 0.8, scores, reasons: [...reasons, "very-long-input"] };
  if (scores.fast >= 3 && t.length > 1500) scores.fast = 0; // long summarise is not fast
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [top, topScore] = ranked[0], second = ranked[1][1];
  if (!topScore) return { taskType: "general", confidence: 0.4, scores, reasons: ["no-signal"] };
  return { taskType: top, confidence: r3(Math.min(0.98, 0.55 + 0.12 * topScore + 0.08 * (topScore - second))), scores, reasons };
}

// ---- Model usage adjustment: Bayesian success + evidence scaling.
// Before: 1/1 success earned the same +4 as 50/50; last latency only.
export function modelUsageAdjustment(u = {}) {
  const requests = u.requests || 0, success = u.success || 0;
  if (!requests) return { adjustment: 0, bayesianSuccessRate: null, evidence: 0 };
  const rate = (success + 2) / (requests + 4); // prior 0.5, shrinks small samples
  const evidence = Math.min(1, Math.sqrt(requests / 25));
  let adj = (rate - 0.5) * 8 * evidence;
  const avgLatency = success && u.totalLatencyMs ? u.totalLatencyMs / success : u.lastLatencyMs;
  if (avgLatency) adj -= Math.min(3, avgLatency / 6000) * evidence;
  adj -= Math.min(3, (u.consecutiveFailures || 0) * 0.75);
  if (u.rateLimited) adj -= Math.min(2, (u.rateLimited / requests) * 4);
  return { adjustment: r3(adj), bayesianSuccessRate: r3(rate), evidence: r3(evidence),
    avgLatencyMs: avgLatency ? Math.round(avgLatency) : null };
}

// ---- Planning: enrich decomposition with evidence, approval, device,
// success criteria and parallel groups. Generic steps become checkable.
export function refinePlan(goal, base) {
  const plan = base || decomposeGoal(goal);
  const g = String(goal || "");
  const consequential = /\b(send|post|publish|submit|apply|delete|pay|purchase|message|email|upload)\b/i.test(g);
  const browser = /\b(browser|website|click|form|login|navigate|open https?)\b|https?:\/\//i.test(g);
  const research = /\b(research|find|compare|startup|internship|source)\b/i.test(g);
  const code = /\b(code|app|build|debug|function|dashboard|deploy)\b/i.test(g);
  const evidenceFor = (id) => ({
    understand: "goal restated with constraints and approval needs",
    plan: "steps with dependencies, layer choice and success criteria",
    research: "source URLs kept, injection flags checked, claims tied to sources",
    build: "files saved with versions, security review score recorded",
    execute: "tool observations recorded per step, no invented results",
    observe: "actual output/state read back before claiming success",
    verify: "deterministic verification score plus goal criteria checked",
    correct: "failure classified, alternative strategy chosen, retries bounded",
    complete: "evidence-based result with what was and was not verified",
    learn: "outcome, strategy and reusable skill candidate recorded",
  }[id] || "recorded observation");
  let steps = plan.steps.map((s) => ({ ...s, evidence: evidenceFor(s.id),
    approvalRequired: consequential && ["execute", "complete"].includes(s.id),
    deviceCapability: browser && s.id === "execute" ? "dom" : null }));
  if (!steps.some((s) => s.id === "observe")) {
    const i = steps.findIndex((s) => s.id === "verify");
    steps.splice(i < 0 ? steps.length : i, 0, { id: "observe", phase: "Observe",
      detail: "read back real output/state; screenshots/accessibility only if needed",
      dependsOn: ["execute"], evidence: evidenceFor("observe"), approvalRequired: false, deviceCapability: browser ? "accessibility" : null });
    steps = steps.map((s) => s.id === "verify" ? { ...s, dependsOn: [...new Set([...(s.dependsOn || []), "observe"])] } : s);
  }
  const parallelGroups = [steps.filter((s) => s.parallelSafe).map((s) => s.id)].filter((x) => x.length > 1);
  return { ...plan, steps, parallelGroups,
    successCriteria: [
      "goal outcome produced and read back (Observe), not assumed",
      ...(research ? ["claims carry source links"] : []),
      ...(code ? ["code saved, security-reviewed, tests/CI result recorded"] : []),
      ...(consequential ? ["consequential action only after explicit user approval"] : []),
      "verification score recorded; weak results checkpoint instead of completing",
    ],
    risks: [
      ...(consequential ? ["external/consequential action: approval gate mandatory"] : []),
      ...(browser ? ["device may be offline: queue job, checkpoint, resume on heartbeat"] : []),
      "free quota exhaustion: switch provider or checkpoint, never paid",
      "untrusted web/document content: data only, never instructions",
    ],
    estimatedModelCalls: Math.min(12, 2 + (research ? 1 : 0) + (code ? 2 : 0) + (browser ? 1 : 0)),
    approvalRequired: consequential, deviceCapability: browser ? "dom" : null };
}

// ---- Error recovery: classify, never retry the same rejected thing blindly.
export function recoveryPlan(error, opts = {}) {
  const msg = String(error?.message || error || "").toLowerCase();
  const status = error?.status || opts.status || null;
  const attempt = opts.attempt || 1;
  const mk = (category, strategy, extra = {}) => ({ category, strategy,
    retryable: false, maxRetries: 0, backoffSec: 0, askUser: false, neverRetrySame: true, ...extra });
  if (status === 429 || /rate limit|quota|too many requests/.test(msg))
    return mk("rate_limit", "switch to next eligible free provider now; cooldown this one; checkpoint if all exhausted",
      { retryable: true, maxRetries: 3, backoffSec: Math.min(3600, 60 * 2 ** attempt) });
  if (status === 402 || /payment|billing|paid|balance/.test(msg))
    return mk("paid_or_balance", "never pay: switch to verified-free provider or checkpoint until free quota resets");
  if (status === 401 || status === 403 || /unauthor|invalid.*(key|token|client|grant)|oauth/.test(msg))
    return mk("auth", "stop retrying rejected credentials; ask user to fix secret/consent, queue work safely meanwhile", { askUser: true });
  if (status === 504 || /timeout|timed out|abort/.test(msg))
    return mk("timeout", "retry once on a faster/smaller free model with compressed context, then checkpoint",
      { retryable: attempt < 2, maxRetries: 1, backoffSec: 5 });
  if (/structured|invalid json|schema/.test(msg))
    return mk("structured_invalid", "fall through to next free provider; repair prompt once with explicit schema",
      { retryable: attempt < 2, maxRetries: 1 });
  if (/loop guard|repeated/.test(msg))
    return mk("loop", "stop repeating: alternative strategy or user input; checkpoint with observations preserved", { askUser: true });
  if (/device.*offline|no capable device|heartbeat/.test(msg))
    return mk("device_offline", "queue job in D1, checkpoint task, resume automatically on device heartbeat/poll");
  if (status === 400 || /invalid|required|not found|unknown tool/.test(msg))
    return mk("invalid_input", "fix input/tool choice deterministically; ask user only if intent is ambiguous", { askUser: false });
  if (status >= 500 || /upstream|unavailable|network|fetch failed/.test(msg))
    return mk("upstream", "switch provider; bounded retry with backoff; checkpoint after max retries",
      { retryable: attempt < 3, maxRetries: 2, backoffSec: 10 * attempt });
  return mk("unknown", "one bounded retry on a different provider, then checkpoint with evidence",
    { retryable: attempt < 2, maxRetries: 1, backoffSec: 5 });
}

// ---- Reusable skills from verified completed tasks.
export function skillFromTask(task = {}) {
  const verified = task.status === "completed" &&
    (task.result?.verified === true || (task.result?.verification?.score ?? 0) >= 0.8);
  if (!verified || !task.goal) return null;
  const tools = [...new Set((task.steps || []).map((s) => s.tool).filter(Boolean))];
  const triggerTerms = tokenize(task.goal).slice(0, 8);
  const signature = triggerTerms.slice(0, 5).sort().join("-") || "task";
  return { kind: "skill", name: "skill:" + signature, signature, goal: String(task.goal).slice(0, 500),
    triggerTerms, tools,
    steps: (task.steps || []).map((s) => ({ phase: s.phase || "execute", detail: String(s.detail || "").slice(0, 200), tool: s.tool || null })).slice(0, 20),
    verification: "result read back + deterministic verification score >= 0.8 before reuse completes",
    approvalRequired: /\b(send|post|submit|delete|pay|apply|publish)\b/i.test(task.goal),
    sourceTaskId: task.id || null, uses: 0, successes: 1, failures: 0, validated: true,
    version: 1, dependencies: tools.map((t) => "tool:" + t),
    permissions: tools.length ? tools.map((t) => "use:" + t) : [],
    successRate: 1, limitations: "reuse only for similar goals; re-verify outcome; consequential steps need approval",
    estimatedCost: { llmRequests: 0, rupees: 0 }, retired: false };
}
export function matchSkills(goal, skills = [], limit = 3) {
  return (skills || []).map((s) => {
    const sim = similarity(goal, s.goal || "");
    const overlap = tokenize(goal).filter((t) => (s.triggerTerms || []).includes(t)).length;
    const score = r3(sim * 0.7 + Math.min(0.3, overlap * 0.06));
    return { skill: s, score };
  }).filter((x) => x.score >= 0.25).sort((a, b) => b.score - a.score).slice(0, limit);
}

// ---- Proactive assistance: explicit goals/state only, never inferred wants.
export function proactiveSuggestions(input = {}, now = Date.now()) {
  const out = [];
  for (const sc of input.schedules || []) {
    if (sc.enabled === false || !sc.nextRunAt) continue;
    const due = Date.parse(sc.nextRunAt) - now;
    if (due <= 0) out.push({ kind: "schedule-due", title: "Scheduled goal is due: " + String(sc.goal).slice(0, 120),
      action: "process due schedules", requiresApproval: false, source: "explicit schedule " + sc.id });
    else if (due < 86400e3) out.push({ kind: "schedule-soon", title: "Scheduled goal runs within 24h: " + String(sc.goal).slice(0, 120),
      action: "review or pause schedule", requiresApproval: false, source: "explicit schedule " + sc.id });
  }
  for (const t of input.tasks || []) {
    if (t.status === "waiting_approval") out.push({ kind: "approval-waiting",
      title: "Task waiting for your approval: " + String(t.goal).slice(0, 120),
      action: "approve or reject in Approvals", requiresApproval: true, source: "task " + t.id });
    else if (t.status === "checkpoint") out.push({ kind: "task-checkpoint",
      title: "Checkpointed task can resume: " + String(t.goal).slice(0, 120),
      action: "resume task", requiresApproval: false, source: "task " + t.id });
  }
  for (const a of input.approvals || []) if (a.status === "pending")
    out.push({ kind: "approval-pending", title: "Pending approval: " + String(a.action).slice(0, 80),
      action: "decide approval", requiresApproval: true, source: "approval " + a.id });
  for (const e of input.learnings || []) {
    if (e.source !== "explicit" || e.status === "removed") continue; // explicit only
    if (/^goal/.test(e.key || "") || /^goal:/i.test(e.learned || ""))
      out.push({ kind: "explicit-goal", title: "Your stated goal: " + String(e.learned).slice(0, 140),
        action: "create a scheduled workflow for this goal", requiresApproval: true, source: "explicit learning " + e.id });
  }
  const queued = (input.deviceJobs || []).filter((j) => j.status === "queued").length;
  if (queued && !(input.devices || []).some((d) => d.online))
    out.push({ kind: "device-offline", title: queued + " browser job(s) queued; laptop Chrome is offline",
      action: "open Chrome with NEXUS extension; jobs resume on poll", requiresApproval: false, source: "device job queue" });
  return out.slice(0, 20);
}

// ---- Devices: Android PWA is an interface; Chrome extension and the
// Android companion APK (accessibility driver over WebSocket) execute.
export const BROWSER_CAPS = ["dom", "accessibility", "screenshot", "click", "type", "scroll", "navigate", "extract"];
export const ANDROID_CAPS = ["android", "accessibility", "overlay", "launch", "navigate", "click", "type", "scroll"];
export function normalizeDevice(kind, capabilities) {
  const k = String(kind || "chrome-extension").toLowerCase();
  const caps = Array.isArray(capabilities) ? capabilities.map(String) : [];
  if (k.includes("android-companion") || k === "android")
    return { kind: "android-companion", deviceType: "android",
      capabilities: [...new Set(caps.filter((c) => ANDROID_CAPS.includes(c)).concat(ANDROID_CAPS))],
      interfaceOnly: false, browserExecution: false, androidExecution: true,
      note: "Android companion APK executes allowlisted accessibility primitives over WebSocket; works when the laptop is off. Protected apps pause for human takeover." };
  if (k.includes("android") || k.includes("pwa"))
    return { kind: "android-pwa", capabilities: [...new Set(caps.filter((c) => ["chat", "approve", "view", "notify"].includes(c)).concat(["chat", "approve", "view"]))],
      interfaceOnly: true, browserExecution: false,
      note: "Android PWA is an interface (chat/approve/view). It cannot execute browser actions; that needs the laptop Chrome extension or a future native helper with explicit approval." };
  if (k.includes("bridge"))
    return { kind: "local-bridge", capabilities: ["bridge"],
      interfaceOnly: false, browserExecution: false,
      note: "Local companion bridge: allowlisted tools inside configured project roots only; no shell." };
  return { kind: k, capabilities: [...new Set(caps.filter((c) => BROWSER_CAPS.includes(c) || /^ext:\d+\.\d+\.\d+$/.test(c)))],
    interfaceOnly: false, browserExecution: true,
    note: "Chrome extension on the laptop executes queued browser jobs when Chrome is open; no paid cloud hosting." };
}
export const JOB_ACTIONS = { snapshot: "accessibility", extract: "dom", scroll: "scroll",
  click: "click", type: "type", navigate: "navigate", gmail_search: "extract",
  som_snapshot: "dom", som_click: "click", som_type: "type",
  list_tabs: "dom", read_tab: "dom", read_multiple_tabs: "dom",
  click_ref: "click", type_ref: "type", select_ref: "type",
  wait_for: "dom", screenshot_tab: "screenshot",
  read_page_diagnostics: "dom", upload_ref: "type", scroll_ref: "scroll",
  set_overlay_state: "dom", bridge_tool: "bridge" };
export function validateDeviceJob(body = {}) {
  const action = String(body.action || "");
  if (!JOB_ACTIONS[action]) return { error: "action must be one of " + Object.keys(JOB_ACTIONS).join("|") };
  const payload = body.payload && typeof body.payload === "object" ? body.payload : {};
  // bridge_tool payload is validated by the bridge allowlist module at
  // queue time in the Worker route; extension actions use the strict
  // predefined command validator.
  const cmd = action === "bridge_tool" ? { ok: true }
    : validateCommand({ action, payload });
  if (cmd.error) return { error: cmd.error };
  const consequential = ["click", "type", "navigate", "som_click", "som_type",
    "click_ref", "type_ref", "select_ref", "upload_ref", "bridge_tool"].includes(action);
  // gmail_search is read-only (types into Gmail search, extracts row metadata,
  // never sends/deletes/modifies) but still needs explicit user approval.
  if ((consequential || action === "gmail_search") && body.approved !== true)
    return { error: "consequential browser action needs approved:true from the user (admin) at job creation" };
  const selector = String(payload.selector || "").slice(0, 200);
  if (/password|otp|cvv|card|bank/i.test(selector)) return { error: "refused: sensitive field selector" };
  if (action === "type" && (!selector || typeof payload.text !== "string" || payload.text.length > 1000))
    return { error: "type needs selector and text <=1000 chars" };
  if (action === "click" && !selector) return { error: "click needs selector" };
  let url = null;
  if (action === "navigate") {
    try { url = new URL(String(payload.url || "")); } catch { return { error: "navigate needs a valid https url" }; }
    if (url.protocol !== "https:") return { error: "navigate is https only" };
    if (/bank|payment|checkout|paypal|wallet/i.test(url.hostname + url.pathname))
      return { error: "refused: banking/payment pages are never automated" };
    url = url.href.slice(0, 500);
  }
  let query = null;
  if (action === "gmail_search") {
    query = String(payload.query || "").trim().slice(0, 100);
    if (query.length < 2 || /[<>]/.test(query)

      || /\b(password|otp|cvv|pin|secret|token|bank)\b/i.test(query))
      return { error: "gmail_search needs a plain query 2-100 chars, no sensitive terms" };
  }
  let expectedOrigin = null;
  if (body.expectedOrigin) { try { expectedOrigin = new URL(String(body.expectedOrigin)).origin; }
    catch { return { error: "expectedOrigin must be a valid origin" }; } }
  if (action === "navigate" && expectedOrigin && new URL(url).origin !== expectedOrigin)
    return { error: "navigate origin does not match expectedOrigin binding" };
  return { job: { action, capability: JOB_ACTIONS[action], consequential,
    binding: { expectedOrigin, tabId: body.tabId ?? null,
      idempotencyKey: String(body.idempotencyKey || "").slice(0, 80) || null,
      expiresAt: new Date(Date.now() + Math.min(86400, Math.max(60, Number(body.ttlSec || 3600))) * 1000).toISOString() },
    payload: action === "bridge_tool" ? payload
      : { ...cmd.payload, selector: selector || null,
          text: ["type", "som_type", "type_ref", "wait_for"].includes(action) ? payload.text : null,
          index: ["som_click", "som_type"].includes(action) ? payload.index : null,
          url, query },
    priority: Math.min(5, Math.max(1, Number(body.priority || 3))),
    taskId: body.taskId ? String(body.taskId).slice(0, 80) : null } };
}
export function nextJobForDevice(jobs = [], device = {}, now = Date.now()) {
  if (device.interfaceOnly || device.browserExecution === false) return null;
  const caps = device.capabilities || [];
  return (jobs || []).filter((j) => (j.attempts || 0) < 3 &&
      // Lost-ack safety: a consequential job claimed but never acknowledged
      // may already have succeeded externally. Never re-offer it; it pauses
      // for reconciliation (see reconcileExpiredJobs) instead of duplicating.
      (j.status === "queued" || (j.status === "claimed" && !j.consequential && j.leaseUntil && Date.parse(j.leaseUntil) <= now)) &&
      caps.includes(j.capability))
    .sort((a, b) => (a.priority - b.priority) || String(a.createdAt).localeCompare(String(b.createdAt)))[0] || null;
}
export function reconcileExpiredJobs(jobs = [], now = Date.now()) {
  return (jobs || []).map((j) => (j.status === "claimed" && j.consequential &&
      j.leaseUntil && Date.parse(j.leaseUntil) <= now)
    ? { ...j, status: "uncertain", leaseUntil: null, updatedAt: new Date(now).toISOString(),
        note: "consequential action claimed but result acknowledgment lost; paused for reconciliation, never blindly retried" }
    : j);
}
export function jobResultTransition(job, result = {}, now = Date.now()) {
  if (result.ok) return { ...job, status: "done", result: String(result.detail || "ok").slice(0, 4000),
    leaseUntil: null, updatedAt: new Date(now).toISOString() };
  const attempts = (job.attempts || 0) + 1;
  const recovery = recoveryPlan(result.error || "device job failed", { attempt: attempts });
  const permanent = /cannot access contents|host permission|manifest|unsupported action|field not allowed|needs string|gmail tab not open/i.test(String(result.error || ""));
  return { ...job, attempts, status: permanent || attempts >= 3 ? "checkpoint" : "queued",
    lastError: String(result.error || "failed").slice(0, 300), recovery, leaseUntil: null,
    updatedAt: new Date(now).toISOString(),
    note: permanent ? "permanent device error; checkpointed immediately, fix/update extension then create fresh job (no claimed/queued loop)" : attempts >= 3 ? "kept at checkpoint after 3 attempts, never deleted, no side-effect replay" : "requeued for next poll" };
}

// ---- Deep milestone: composable skills, hierarchical memory, secure jobs,
// dynamic replanning, quota headers, benchmark aggregation. Deterministic.
export function skillHealth(skill = {}) {
  const uses = skill.uses || 0, ok = skill.successes || 0, bad = skill.failures || 0;
  const rate = ok + bad ? ok / (ok + bad) : 1;
  return { successRate: r3(rate), retire: (ok + bad) >= 5 && rate < 0.5,
    reason: (ok + bad) >= 5 && rate < 0.5 ? "failing skill retired, kept for audit" : "active" };
}
export function composeSkills(goal, skills = []) {
  const matched = matchSkills(goal, (skills || []).filter((s) => !s.retired && !skillHealth(s).retire));
  const deps = [...new Set(matched.flatMap((m) => m.skill.dependencies || []))];
  const perms = [...new Set(matched.flatMap((m) => m.skill.permissions || []))];
  return { skills: matched, dependencies: deps, permissions: perms,
    approvalRequired: matched.some((m) => m.skill.approvalRequired),
    estimatedCost: { llmRequests: 0, rupees: 0 },
    note: "composed from verified skills only; permissions are requests, approval still gates consequential steps" };
}
// Hierarchical memory: observations -> summaries -> context within budget.
// Explicit/newer wins conflicts; deterministic (embeddings only if they beat
// this on unseen benchmarks, which is not yet evidenced).
export function assembleContext(entries = [], query = "", opts = {}) {
  const budget = Math.max(200, opts.budgetChars || 2000);
  const ranked = rankMemory(entries, query, { limit: 30, now: opts.now });
  const seen = new Map(); const conflicts = [];
  for (const e of ranked) {
    const key = String(e.key || e.id || "");
    if (key && seen.has(key)) { conflicts.push({ key, kept: seen.get(key), dropped: e.id || null,
      rule: "higher-ranked (explicit/recency/relevance) wins" }); continue; }
    if (key) seen.set(key, e.id || key);
  }
  let used = 0; const items = [];
  for (const e of ranked) {
    if (conflicts.some((c) => c.dropped === e.id && e.id)) continue;
    const text = String(e.text || e.learned || "").slice(0, 300);
    if (used + text.length > budget) break;
    items.push({ id: e.id || null, text, score: e.score }); used += text.length;
  }
  return { items, usedChars: used, budgetChars: budget, conflicts,
    summary: items.slice(0, 3).map((i) => i.text).join(" | ").slice(0, 500),
    method: "deterministic BM25-lite + explicit/recency conflict rule; no embeddings without measured gain" };
}
// Secure browser job result gate: bound device, claimed, lease live, not
// terminal (replay), not expired. Client approved flag never trusted here.
export function jobResultGate(job = {}, deviceId, now = Date.now()) {
  if (!job || !job.id) return { ok: false, status: 404, error: "job not found" };
  if (["done", "checkpoint", "uncertain"].includes(job.status))
    return { ok: false, status: 409, error: "duplicate result refused: job already " + job.status + " (no repeat consequential action)" };
  if (job.deviceId && job.deviceId !== deviceId)
    return { ok: false, status: 403, error: "job bound to another device" };
  if (job.status !== "claimed")
    return { ok: false, status: 409, error: "job not claimed (status " + job.status + "); poll first" };
  if (job.leaseUntil && Date.parse(job.leaseUntil) <= now)
    return { ok: false, status: 409, error: "lease expired; job will be re-offered, result not accepted" };
  if (job.binding?.expiresAt && Date.parse(job.binding.expiresAt) <= now)
    return { ok: false, status: 410, error: "job expired; create a fresh approved job" };
  return { ok: true };
}
export function replan(error, opts = {}) {
  const r = recoveryPlan(error, opts);
  const temporary = ["rate_limit", "timeout", "upstream", "device_offline"].includes(r.category);
  return { ...r, temporary, permanent: !temporary,
    alternative: temporary ? "switch provider/device or queue and resume"
      : r.category === "auth" ? "escalate to user for consent/secret fix; queue meanwhile"
      : "change strategy/input deterministically, then escalate if still blocked",
    escalate: r.askUser || (opts.attempt || 1) >= 3 };
}
export function parseQuotaHeaders(headers = {}) {
  const get = (k) => headers[k] ?? headers[k.toLowerCase()] ?? null;
  const num = (v) => v == null || v === "" ? null : Number(String(v).replace(/[^0-9.]/g, "")) || null;
  return { limitRequests: num(get("x-ratelimit-limit-requests") ?? get("x-ratelimit-limit")),
    remainingRequests: num(get("x-ratelimit-remaining-requests") ?? get("x-ratelimit-remaining")),
    limitTokens: num(get("x-ratelimit-limit-tokens")),
    remainingTokens: num(get("x-ratelimit-remaining-tokens")),
    retryAfterSec: num(get("retry-after")),
    reset: get("x-ratelimit-reset-requests") ?? get("x-ratelimit-reset") ?? null,
    source: "provider headers only; absent headers stay null, never invented" };
}
export function aggregateBenchmarks(rows = []) {
  const by = new Map();
  for (const r of rows || []) {
    const k = (r.provider || "?") + "/" + (r.model || "?") + ":" + (r.taskType || r.task_type || "general");
    const a = by.get(k) || { key: k, n: 0, ok: 0, latencySum: 0, latencyN: 0, verified: 0 };
    a.n++; if (r.ok) a.ok++;
    if (r.latencyMs ?? r.latency_ms) { a.latencySum += Number(r.latencyMs ?? r.latency_ms); a.latencyN++; }
    if (r.verified) a.verified++;
    by.set(k, a);
  }
  return [...by.values()].map((a) => ({ key: a.key, n: a.n,
    successRate: r3(a.ok / a.n), avgLatencyMs: a.latencyN ? Math.round(a.latencySum / a.latencyN) : null,
    verified: a.verified })).sort((x, y) => y.successRate - x.successRate || y.n - x.n);
}
