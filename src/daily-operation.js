// NEXUS Daily Operation Mode (2026-12-31). Learn from actual use only.
// Deterministic, no model calls, Rs 0. Security/spending rules unchanged:
// approvals stay one-time scoped, secrets never journalled, no paid fallback.
import { taskOutcome } from "./reliability.js";
import { dailyImprovementReport } from "./daily-driver.js";

export const DAILY_OPERATION = {
  mode: "daily-operation", enteredAt: "2026-12-31", costRs: 0,
  priority: ["reliability", "useful outcomes", "additional features"],
  learnFrom: ["conversations", "tasks", "corrections", "approvals", "rejections", "feedback"],
  security: "unchanged: auth fail-closed, approvals one-time scoped, secrets never stored/journalled, consequential actions need approval",
  spending: "unchanged: strictly Rs 0, verified-free only, never paid fallback",
  rule: "journal actual evidence; label every estimate; insufficient evidence means no change",
};

const dayOf = (at) => String(at || "").slice(0, 10) || "unknown";
const clean = (s, n = 160) => String(s || "")
  .replace(/\b(sk|api[_-]?key|token|password|otp|secret)\b\s*[:=]?\s*\S+/gi, "$1 [redacted]")
  .replace(/\s+/g, " ").trim().slice(0, n);
export const failureSignature = (s) => clean(s, 120).toLowerCase()
  .replace(/[0-9a-f]{8,}/g, "#").replace(/\d+/g, "#").replace(/[^a-z# ]/g, " ")
  .replace(/\s+/g, " ").trim() || "unknown failure";

// Recurring failures from tasks + experience + correction learnings.
export function recurringFailureJournal({ tasks = [], experience = [], learnings = [] } = {}) {
  const hits = new Map();
  const add = (sig, at, source) => {
    if (!sig) return;
    const h = hits.get(sig) || { signature: sig, count: 0, sources: {}, firstAt: at || null, lastAt: at || null };
    h.count++; h.sources[source] = (h.sources[source] || 0) + 1;
    if (at && (!h.firstAt || at < h.firstAt)) h.firstAt = at;
    if (at && (!h.lastAt || at > h.lastAt)) h.lastAt = at;
    hits.set(sig, h);
  };
  for (const t of tasks) {
    const o = taskOutcome(t).outcome;
    if (o === "failed" || o === "blocked")
      add(failureSignature(t.result?.error || t.error || o + " " + (t.goal || "")), t.createdAt, "task");
  }
  for (const e of experience)
    if (e.kind === "failure" || e.error) add(failureSignature(e.error || e.detail), e.at, "experience");
  for (const l of learnings)
    if (l.system === "correction" && l.mistake) add(failureSignature(l.mistake), l.createdAt || l.updatedAt, "correction");
  return [...hits.values()].filter(h => h.count >= 2)
    .sort((a, b) => b.count - a.count)
    .map(h => ({ ...h, recurring: true,
      safeAction: "add deterministic verification/checkpoint before claiming done for: " + h.signature,
      autoApply: true, risk: "low",
      why: "repeated in actual use (" + h.count + "x); verification step is safe and reversible; security/permission changes still need approval" }));
}

// Time saved: measured only with a real baseline; otherwise a labelled
// low-confidence category estimate. Unverified/incomplete tasks save 0.
const BASELINE_MIN = [ [/gmail|email|inbox|search/, 10], [/research|compare|find|list/, 30],
  [/code|build|app|debug|fix/, 60], [/report|document|resume|write|draft/, 45],
  [/dashboard|data|analy|sheet/, 30] ];
export function timeSavedEstimate(tasks = []) {
  const rows = [];
  for (const t of tasks) {
    const verified = t.result?.verified === true || (t.result?.verification?.score ?? 0) >= 0.8;
    if (taskOutcome(t).outcome !== "completed" || !verified) continue;
    const goal = String(t.goal || "").toLowerCase();
    const provided = Number(t.manualMinutes ?? t.result?.manualMinutes);
    const measured = provided > 0 && ["measured", "user-provided"].includes(t.baselineSource || t.result?.baselineSource);
    const baseline = provided > 0 ? provided
      : (BASELINE_MIN.find(([re]) => re.test(goal))?.[1] ?? 15);
    const spentMin = Math.max(0, (t.result?.latencyMs || 0) / 60000)
      + (t.status === "waiting_approval" || t.humanIntervention ? 2 : 0);
    const saved = Math.max(0, Math.round((baseline - spentMin) * 10) / 10);
    rows.push({ taskId: t.id || null, goal: clean(t.goal, 100), baselineMinutes: baseline,
      spentMinutes: Math.round(spentMin * 10) / 10, savedMinutes: saved,
      evidence: measured ? "measured baseline (" + (t.baselineSource || t.result.baselineSource) + ")"
        : provided > 0 ? "user estimate, not measured"
        : "category estimate, not measured",
      confidence: measured ? "high" : "low" });
  }
  const measuredMin = rows.filter(r => r.confidence === "high").reduce((s, r) => s + r.savedMinutes, 0);
  const estimatedMin = rows.filter(r => r.confidence !== "high").reduce((s, r) => s + r.savedMinutes, 0);
  return { tasks: rows, measuredSavedMinutes: Math.round(measuredMin * 10) / 10,
    estimatedSavedMinutes: Math.round(estimatedMin * 10) / 10,
    totalSavedMinutes: Math.round((measuredMin + estimatedMin) * 10) / 10,
    label: estimatedMin > 0
      ? "estimate: category baselines are not measured; only verified completed tasks count"
      : "measured baselines only; only verified completed tasks count",
    costRs: 0 };
}

// Daily improvement journal from actual records. No raw conversation bodies:
// counts + short redacted summaries only.
export function dailyJournal({ conversations = [], messages = [], tasks = [],
  learnings = [], approvals = [], experience = [], date = null } = {}) {
  const events = tasks.map(t => ({ at: t.createdAt, outcome: taskOutcome(t).outcome,
    correct: t.result?.verified !== false,
    quality: t.result?.verification?.score != null ? t.result.verification.score * 5 : null,
    mistake: t.result?.error ? failureSignature(t.result.error) : null,
    latencyMs: t.result?.latencyMs ?? null, requests: t.result?.requests || 1,
    tokensEst: t.result?.tokensEst || 0, failure: taskOutcome(t).outcome === "failed",
    recovered: Boolean(t.checkpoint?.recovered), humanIntervention: t.status === "waiting_approval" }))
    .concat(experience.filter(e => e.kind === "feedback").map(e => ({ at: e.at, outcome: "feedback",
      feedback: Number((String(e.detail).match(/rating=(\d)/) || [])[1]) || null, requests: 0 })));
  const report = dailyImprovementReport(events);
  const byDay = new Map();
  const day = (at) => { const d = dayOf(at);
    if (!byDay.has(d)) byDay.set(d, { date: d, conversations: 0, userMessages: 0, tasks: 0,
      completed: 0, failed: 0, blocked: 0, corrections: [], approvals: 0, rejections: 0, feedback: [] });
    return byDay.get(d); };
  for (const c of conversations) day(c.createdAt || c.created_at).conversations++;
  for (const m of messages) if (m.role === "user") day(m.at || m.created_at).userMessages++;
  for (const t of tasks) { const d = day(t.createdAt); d.tasks++;
    const o = taskOutcome(t).outcome; if (d[o] != null) d[o]++; }
  for (const l of learnings) {
    if (l.system === "correction") day(l.createdAt || l.updatedAt).corrections.push(clean(l.learned));
    if (l.system === "approval" && l.decision === "approved") day(l.createdAt || l.updatedAt).approvals++;
    if (l.system === "approval" && l.decision === "rejected") day(l.createdAt || l.updatedAt).rejections++;
  }
  for (const a of approvals) {
    if (a.status === "approved" || a.status === "consumed") day(a.at || a.created_at).approvals++;
    if (a.status === "rejected") day(a.at || a.created_at).rejections++;
  }
  for (const e of experience) if (e.kind === "feedback") {
    const r = Number((String(e.detail).match(/rating=(\d)/) || [])[1]);
    if (r) day(e.at).feedback.push(r);
  }
  let days = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date))
    .map(d => ({ ...d, corrections: d.corrections.slice(0, 10),
      feedbackAvg: d.feedback.length
        ? Math.round(d.feedback.reduce((s, x) => s + x, 0) / d.feedback.length * 100) / 100 : null,
      metrics: report.days.find(r => r.date === d.date) || null }));
  if (date) days = days.filter(d => d.date === date);
  const failures = recurringFailureJournal({ tasks, experience, learnings });
  return { operation: DAILY_OPERATION, days,
    recurringFailures: failures,
    timeSaved: timeSavedEstimate(tasks),
    report,
    nextPriorities: failures.length
      ? failures.slice(0, 3).map(f => "reliability: " + f.safeAction)
      : ["reliability: keep collecting real daily evidence; no change without measured samples"],
    note: "journal from actual conversations/tasks/corrections/approvals/rejections; counts + redacted summaries, no raw bodies, no secrets; Rs 0" };
}
