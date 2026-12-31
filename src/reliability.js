// Daily-use reliability (2026-12-31). Deterministic, Rs 0, evidence-first.
// Never claim completion without evidence; never lose a task silently.

export function centralHealth({ providers = [], devices = [], storage = null, schedules = [], tools = [], driveOauthBlocked = false } = {}) {
  const provOk = providers.filter(p => p.keyConfigured && p.health !== "cooldown").length;
  const devOnline = devices.filter(d => d.online && d.browserExecution !== false).length;
  const sections = {
    providers: { status: provOk ? "ok" : "blocked", connected: providers.filter(p => p.keyConfigured).length,
      usableNow: provOk, cooldown: providers.filter(p => p.health === "cooldown").map(p => p.id) },
    devices: { status: devOnline ? "ok" : "degraded", online: devOnline, total: devices.length,
      note: devOnline ? "browser work can run" : "browser work queues in D1, cloud work continues" },
    storage: { status: driveOauthBlocked ? "degraded" : "ok", oauthBlocked: driveOauthBlocked,
      integrityOk: storage?.integrityOk ?? null, missingHash: storage?.missingHash?.length ?? null,
      note: driveOauthBlocked ? "uploads/backups queue safely, zero Google calls" : "drive available" },
    scheduling: { status: "ok", enabled: schedules.filter(s => s.enabled).length, total: schedules.length,
      nextRunAt: schedules.filter(s => s.enabled && s.nextRunAt).map(s => s.nextRunAt).sort()[0] || null },
    tools: { status: tools.length ? "ok" : "blocked", count: tools.length, names: tools },
  };
  const overall = Object.values(sections).some(s => s.status === "blocked") ? "blocked"
    : Object.values(sections).some(s => s.status === "degraded") ? "degraded" : "ok";
  return { overall, sections, checkedAt: new Date().toISOString(),
    autoRecovery: "temporary provider/device failures: cooldown+fallback, checkpoint, queue, resume; consequential uncertain actions never replayed" };
}

export function taskOutcome(task = {}) {
  const evidence = Boolean(task.result?.verified || task.checkpoint?.observations?.length
    || task.result?.text || task.result?.evidence);
  if (task.status === "completed") return evidence
    ? { outcome: "completed", evidence: true }
    : { outcome: "partial", evidence: false, why: "marked completed without evidence - not claimed" };
  if (["checkpoint", "waiting_approval", "paused"].includes(task.status))
    return { outcome: "blocked", evidence, why: task.result?.error || task.checkpoint?.reason || task.status };
  if (task.status === "failed" || task.status === "cancelled")
    return { outcome: "failed", evidence, why: task.result?.error || task.status };
  if (task.checkpoint?.observations?.length) return { outcome: "partial", evidence: true, why: "progress checkpointed, not finished" };
  return { outcome: "running", evidence };
}

export function retryBudget(task = {}, now = Date.now()) {
  const max = task.maxAttempts ?? task.checkpoint?.maxAttempts ?? 3;
  const attempts = task.attempts ?? task.checkpoint?.attempts ?? 0;
  const deadline = task.deadline || task.checkpoint?.deadline || null;
  const overdue = deadline ? Date.parse(deadline) < now : false;
  return { attempts, maxAttempts: max, remaining: Math.max(0, max - attempts), deadline, overdue,
    exhausted: attempts >= max,
    nextAction: attempts >= max ? "blocked: retry budget exhausted, human decision, state preserved"
      : overdue ? "escalate: deadline passed, checkpoint preserved"
      : "retry with backoff, resume from checkpoint" };
}

export function recoveryDecision(error = "", opts = {}) {
  const e = String(error?.message || error);
  if (opts.consequential && /uncertain|unknown|timeout/i.test(e))
    return { action: "approval", auto: false, why: "consequential outcome uncertain: never replay, reconcile with user" };
  if (/429|rate limit|quota|cooldown/i.test(e)) return { action: "fallback", auto: true, why: "provider limit: cooldown + switch free provider, context preserved" };
  if (/timeout|504|503|502|network|fetch failed|offline|device/i.test(e))
    return { action: "checkpoint-queue", auto: true, why: "temporary failure: checkpoint, queue, resume when device/provider returns" };
  if (/401|403|unauthorized|permission|revoked/i.test(e))
    return { action: "blocked", auto: false, why: "auth/permission: user action required, no credential retry loop" };
  if (/400|invalid|not found|404/i.test(e)) return { action: "blocked", auto: false, why: "permanent request error: fix input, state preserved" };
  return { action: "checkpoint", auto: true, why: "unknown: checkpoint and retry within budget" };
}

export const WORKFLOW_TEMPLATES = {
  career: ["find role", "read full JD", "fit-check vs real skills", "tailored resume", "approval", "apply", "record evidence"],
  learning: ["teach simple first", "example", "practice questions", "explain mistakes only", "record progress"],
  software: ["plan", "implement isolated", "test", "debug from errors", "review", "approval before deploy/commit"],
  research: ["official sources first", "verify live", "compare", "cite", "state unknown plainly"],
  files: ["classify", "hash dedupe", "organize authorized only", "approval before delete/transfer"],
  daily: ["priority by deadline", "cloud tasks first when laptop offline", "queue browser tasks", "progress summary"],
};
export function personalizedWorkflow(kind, { preferences = [], corrections = [], approvedWorkflows = [] } = {}) {
  const explicit = preferences.filter(p => p.source === "explicit" || p.explicit);
  return { kind, steps: WORKFLOW_TEMPLATES[kind] || WORKFLOW_TEMPLATES.daily,
    appliedPreferences: explicit.map(p => p.text || p.learned).filter(Boolean),
    appliedCorrections: corrections.map(c => c.text || c.learned).filter(Boolean),
    approvedWorkflow: approvedWorkflows.find(w => w.kind === kind)?.name || null,
    note: "only explicit preferences/corrections/approved workflows personalize; inferred habits never authorize external actions" };
}

export function improvementEvaluation(before = {}, after = {}, change = {}) {
  const delta = (k) => (after[k] ?? 0) - (before[k] ?? 0);
  const score = delta("completionRate") * 2 + delta("correctness") * 2 + delta("recoveryRate")
    - delta("repeatedMistakes") - Math.max(0, delta("latencyMs")) / 10000;
  const verdict = score > 0.01 ? "improved" : score < -0.01 ? "regressed" : "neutral";
  const needsApproval = Boolean(change.security || change.permission || change.consequential);
  return { verdict, score: Math.round(score * 1000) / 1000,
    autoApply: verdict === "improved" && !needsApproval,
    approvalRequired: needsApproval,
    why: needsApproval ? "security/permission/consequential change: user approval always"
      : verdict === "improved" ? "low-risk measured improvement: safe auto-apply"
      : "no measured improvement: keep previous strategy" };
}

export function dailySummary(tasks = [], goals = [], now = Date.now()) {
  const counts = { completed: 0, partial: 0, blocked: 0, failed: 0, running: 0 };
  for (const t of tasks) counts[taskOutcome(t).outcome]++;
  const priorities = goals.filter(g => g.deadline)
    .sort((a, b) => Date.parse(a.deadline) - Date.parse(b.deadline))
    .map(g => ({ goal: g.title || g.goal, deadline: g.deadline, overdue: Date.parse(g.deadline) < now }));
  return { counts, total: tasks.length, priorities,
    rule: "cloud work continues laptop-offline; browser work resumes when device online; external actions need approval" };
}

// 7-day real-use evaluation: instrumentation only until 7 real days elapse.
export function evaluation7Day(events = [], startedAt = null, now = Date.now()) {
  const start = startedAt ? Date.parse(startedAt) : (events[0]?.at ? Date.parse(events[0].at) : now);
  const daysElapsed = Math.max(0, (now - start) / 86400000);
  const done = events.filter(e => e.outcome === "completed");
  const mistakes = {};
  for (const e of events) if (e.mistake) mistakes[e.mistake] = (mistakes[e.mistake] || 0) + 1;
  const lat = events.filter(e => e.latencyMs != null);
  return { startedAt: new Date(start).toISOString(), daysElapsed: Math.round(daysElapsed * 100) / 100,
    complete: daysElapsed >= 7 && events.length > 0,
    claim: daysElapsed >= 7 ? "7-day window elapsed, report metrics as measured" : "in progress: do not claim 7 days done",
    metrics: { tasks: events.length,
      completionRate: events.length ? done.length / events.length : null,
      correctness: done.length ? done.filter(e => e.correct !== false).length / done.length : null,
      repeatedMistakes: Object.entries(mistakes).filter(([, n]) => n > 1).map(([mistake, count]) => ({ mistake, count })),
      recoveryRate: events.filter(e => e.recovered).length / Math.max(1, events.filter(e => e.failure).length),
      avgLatencyMs: lat.length ? Math.round(lat.reduce((s, e) => s + e.latencyMs, 0) / lat.length) : null,
      requests: events.reduce((s, e) => s + (e.requests || 1), 0),
      humanInterventions: events.filter(e => e.humanIntervention).length } };
}
