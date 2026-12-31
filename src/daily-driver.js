// NEXUS Daily Driver v1.0 (2026-12-31). Feature freeze + evidence-only
// daily improvement. Deterministic, Rs 0, no model calls in this module.
import { evaluation7Day, taskOutcome } from "./reliability.js";

export const DAILY_DRIVER = {
  version: "1.0",
  frozenAt: "2026-12-31",
  featureFreeze: true,
  allowedChanges: ["bugfix", "reliability", "security", "tests", "docs", "ci"],
  deferred: ["new provider onboarding", "new features", "new integrations"],
  costRs: 0,
  rule: "freeze unnecessary features; optimize only from measured evidence; security/permission/consequential changes need approval",
};
export function freezeCheck(changeKind = "") {
  const k = String(changeKind).toLowerCase();
  const allowed = DAILY_DRIVER.allowedChanges.some(a => k.includes(a));
  return { allowed, frozen: true,
    why: allowed ? "within freeze: " + k : "deferred by Daily Driver v1.0 freeze: " + (k || "unspecified") };
}

const dayOf = (at) => String(at || "").slice(0, 10) || "unknown";
const avg = (xs) => xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length * 100) / 100 : null;

// events: {at,outcome,correct,quality(0-5),mistake,latencyMs,requests,tokensEst,
//          failure,recovered,humanIntervention,feedback(1-5)}
export function dailyImprovementReport(events = []) {
  const byDay = {};
  for (const e of events) (byDay[dayOf(e.at)] ||= []).push(e);
  const days = Object.entries(byDay).sort().map(([date, ev]) => {
    const done = ev.filter(e => e.outcome === "completed");
    const mistakes = {};
    for (const e of ev) if (e.mistake) mistakes[e.mistake] = (mistakes[e.mistake] || 0) + 1;
    return { date, tasks: ev.length,
      successRate: ev.length ? Math.round(done.length / ev.length * 100) / 100 : null,
      quality: avg(ev.filter(e => e.quality != null).map(e => e.quality)),
      correctness: done.length ? Math.round(done.filter(e => e.correct !== false).length / done.length * 100) / 100 : null,
      mistakes: Object.entries(mistakes).map(([mistake, count]) => ({ mistake, count })),
      avgLatencyMs: avg(ev.filter(e => e.latencyMs != null).map(e => e.latencyMs)),
      resources: { requests: ev.reduce((s, e) => s + (e.requests || 1), 0),
        tokensEst: ev.reduce((s, e) => s + (e.tokensEst || 0), 0), costRs: 0 },
      feedback: avg(ev.filter(e => e.feedback != null).map(e => e.feedback)),
      humanInterventions: ev.filter(e => e.humanIntervention).length,
      recovered: ev.filter(e => e.recovered).length };
  });
  return { days, totals: { tasks: events.length,
      successRate: events.length ? Math.round(events.filter(e => e.outcome === "completed").length / events.length * 100) / 100 : null,
      quality: avg(events.filter(e => e.quality != null).map(e => e.quality)),
      feedback: avg(events.filter(e => e.feedback != null).map(e => e.feedback)),
      avgLatencyMs: avg(events.filter(e => e.latencyMs != null).map(e => e.latencyMs)),
      requests: events.reduce((s, e) => s + (e.requests || 1), 0),
      tokensEst: events.reduce((s, e) => s + (e.tokensEst || 0), 0), costRs: 0 },
    optimizations: safeOptimizations(events) };
}

// Evidence-only: nothing changes without measured samples.
export function safeOptimizations(events = []) {
  const out = [];
  const mistakes = {};
  for (const e of events) if (e.mistake) mistakes[e.mistake] = (mistakes[e.mistake] || 0) + 1;
  for (const [mistake, count] of Object.entries(mistakes)) if (count >= 2)
    out.push({ kind: "workflow", action: "add deterministic verification step for repeated mistake: " + mistake,
      evidence: { mistake, count }, autoApply: true, risk: "low",
      why: "repeated measured mistake; verification step is safe and reversible" });
  const lat = events.filter(e => e.latencyMs != null);
  if (lat.length >= 5 && avg(lat.map(e => e.latencyMs)) > 15000)
    out.push({ kind: "routing", action: "prefer faster measured providers for simple tasks",
      evidence: { samples: lat.length, avgLatencyMs: avg(lat.map(e => e.latencyMs)) },
      autoApply: true, risk: "low", why: "measured latency over 5+ samples" });
  const fb = events.filter(e => e.feedback != null);
  if (fb.length >= 3 && avg(fb.map(e => e.feedback)) < 3)
    out.push({ kind: "quality", action: "raise verification strictness; review low-feedback tasks before reuse",
      evidence: { samples: fb.length, avgFeedback: avg(fb.map(e => e.feedback)) },
      autoApply: false, risk: "medium", why: "user feedback below 3: human review, not silent change" });
  if (!out.length) out.push({ kind: "none", action: "no change: insufficient evidence",
    evidence: { tasks: events.length }, autoApply: false, risk: "none",
    why: "evidence-only optimization; collect real daily data first" });
  return out;
}

// Routing adjustment from measured usage only; <5 samples = no change.
export function routingEvidence(usageRows = []) {
  return usageRows.map(u => {
    const n = u.requests || 0;
    const successRate = n ? (u.success || 0) / n : null;
    const avgLatencyMs = u.success && u.totalLatencyMs ? Math.round(u.totalLatencyMs / Math.max(1, u.success)) : (u.avgLatencyMs ?? null);
    if (n < 5) return { provider: u.provider, model: u.model, samples: n, adjustment: 0,
      verdict: "insufficient evidence: no routing change" };
    let adj = (successRate - 0.8) * 0.5;                       // capped below
    if (avgLatencyMs != null && avgLatencyMs > 15000) adj -= 0.1;
    if (avgLatencyMs != null && avgLatencyMs < 2000) adj += 0.05;
    adj = Math.max(-0.25, Math.min(0.25, Math.round(adj * 1000) / 1000));
    return { provider: u.provider, model: u.model, samples: n, successRate: Math.round(successRate * 100) / 100,
      avgLatencyMs, adjustment: adj,
      verdict: adj > 0.02 ? "prefer (measured)" : adj < -0.02 ? "deprioritize (measured)" : "keep" };
  });
}

// Verified successful task -> reusable skill. Unverified never converts.
export function verifiedTaskToSkill(task = {}) {
  const outcome = taskOutcome(task);
  const verified = task.result?.verified === true || (task.result?.verification?.score ?? 0) >= 0.8;
  if (outcome.outcome !== "completed" || !verified || !task.goal)
    return { skill: null, why: "only verified completed tasks with evidence become skills" };
  const tools = [...new Set((task.steps || []).map(s => s.tool).filter(Boolean))];
  const terms = String(task.goal).toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/)
    .filter(w => w.length > 2).slice(0, 8);
  const signature = [...new Set(terms)].slice(0, 5).sort().join("-") || "task";
  return { skill: { kind: "skill", name: "skill:" + signature, signature,
      goal: String(task.goal).slice(0, 500), triggerTerms: terms, tools,
      steps: (task.steps || []).map(s => ({ phase: s.phase || "execute",
        detail: String(s.detail || "").slice(0, 200), tool: s.tool || null })).slice(0, 20),
      verification: "re-verify outcome on every reuse; deterministic check before claiming done",
      approvalRequired: /\b(send|post|submit|delete|pay|apply|publish)\b/i.test(task.goal),
      sourceTaskId: task.id || null, provenance: "verified task " + (task.id || "unknown"),
      uses: 0, successes: 1, failures: 0, validated: true, version: 1,
      estimatedCost: { llmRequests: 0, rupees: 0 }, retired: false },
    why: "verified completed task converted; consequential reuse still needs approval" };
}

export function sevenDayEvaluation(events = [], startedAt = null, now = Date.now()) {
  const base = evaluation7Day(events, startedAt, now);
  return { ...base, daily: dailyImprovementReport(events).days,
    status: base.complete ? "complete: report measured metrics only"
      : "running: day " + Math.min(7, Math.floor(base.daysElapsed) + 1) + " of 7, do not claim done",
    tracks: ["task success", "answer quality", "mistakes", "latency", "resource consumption", "user feedback"] };
}
