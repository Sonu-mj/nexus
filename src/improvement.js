// NEXUS Continuous Improvement Engine: pure, deterministic logic.
// No model calls, no quota spend, no production mutation. The Worker layer
// persists results in D1 (or memory) and gates every deploy behind approval.
export const EXPERIENCE_KINDS = ["success", "failure", "solution", "strategy", "preference", "feedback"];
export const BENCH_DIMENSIONS = ["reasoning", "coding", "vision", "tool", "latency", "token_efficiency", "quality"];
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Number(n) || 0));
const round2 = (n) => Math.round(n * 100) / 100;

export function failureSignature(e) {
  const raw = String(e?.error || e?.detail || e?.outcome || e?.task || "unknown").toLowerCase();
  return raw.replace(/\d+/g, "#").replace(/https?:\/\/\S+/g, "url").replace(/[^a-z# ]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "unknown";
}

export function recurringFailures(experiences = [], minCount = 2) {
  const groups = new Map();
  for (const e of experiences.filter((x) => x.kind === "failure")) {
    const sig = failureSignature(e);
    const g = groups.get(sig) || { signature: sig, count: 0, providers: new Set(), lastAt: null, example: String(e.detail || e.error || e.task || "").slice(0, 200) };
    g.count++; if (e.provider) g.providers.add(e.provider);
    if (!g.lastAt || String(e.at || "") > g.lastAt) g.lastAt = e.at || null;
    groups.set(sig, g);
  }
  return [...groups.values()].filter((g) => g.count >= minCount)
    .map((g) => ({ ...g, providers: [...g.providers] })).sort((a, b) => b.count - a.count);
}

// Aggregate measured samples per provider:model:task. Only verified samples
// (real outcome or explicit verified feedback) move routing; unverified
// opinions are recorded but weighted at zero.
export function benchmarkAggregate(samples = []) {
  const groups = new Map();
  for (const s of samples) {
    if (!s.provider || !s.model) continue;
    const task = s.taskType || "general";
    const k = `${s.provider}:${s.model}:${task}`;
    const g = groups.get(k) || { provider: s.provider, model: s.model, taskType: task, samples: 0, verified: 0,
      success: 0, failures: 0, scoreSum: 0, scoreN: 0, latencySum: 0, latencyN: 0, tokensSum: 0, dimensions: {} };
    g.samples++;
    if (s.verified) {
      g.verified++;
      if (s.ok === true) g.success++; else if (s.ok === false) g.failures++;
      if (s.score != null) { g.scoreSum += clamp(s.score, 0, 5); g.scoreN++; }
      if (s.dimension && s.score != null) {
        const d = g.dimensions[s.dimension] || { sum: 0, n: 0 };
        d.sum += clamp(s.score, 0, 5); d.n++; g.dimensions[s.dimension] = d;
      }
    }
    if (s.latencyMs != null) { g.latencySum += Math.max(0, s.latencyMs); g.latencyN++; }
    if (s.tokensEst != null) g.tokensSum += Math.max(0, s.tokensEst);
    groups.set(k, g);
  }
  return [...groups.values()].map((g) => {
    const outcomes = g.success + g.failures;
    const successRate = outcomes ? g.success / outcomes : null;
    const avgScore = g.scoreN ? g.scoreSum / g.scoreN : null;
    const avgLatencyMs = g.latencyN ? Math.round(g.latencySum / g.latencyN) : null;
    const avgTokens = g.samples ? Math.round(g.tokensSum / g.samples) : 0;
    // Measured quality 0..5: verified score first, success rate as evidence.
    const measured = avgScore != null && successRate != null ? avgScore * 0.7 + successRate * 5 * 0.3
      : avgScore != null ? avgScore : successRate != null ? successRate * 5 : null;
    const dims = {};
    for (const [d, v] of Object.entries(g.dimensions)) dims[d] = round2(v.sum / v.n);
    return { provider: g.provider, model: g.model, taskType: g.taskType, samples: g.samples, verified: g.verified,
      success: g.success, failures: g.failures, successRate: successRate == null ? null : round2(successRate),
      avgScore: avgScore == null ? null : round2(avgScore), dimensions: dims, avgLatencyMs, avgTokens,
      measuredScore: measured == null ? null : round2(measured),
      routingWeight: routingAdjustment({ measuredScore: measured, verified: g.verified, avgLatencyMs }) };
  }).sort((a, b) => (b.routingWeight - a.routingWeight) || (b.verified - a.verified));
}

// Capped, evidence-scaled adjustment so a few samples cannot hijack routing
// and measured performance can never override the zero-cost/cooldown gates.
export function routingAdjustment({ measuredScore, verified = 0, avgLatencyMs } = {}) {
  if (measuredScore == null || !verified) return 0;
  const confidence = Math.min(1, verified / 10); // full weight at 10 verified samples
  let adj = (clamp(measuredScore, 0, 5) - 2.5) * 2 * confidence; // -5..+5
  if (avgLatencyMs != null) adj -= Math.min(2, avgLatencyMs / 15000) * confidence;
  return round2(clamp(adj, -6, 6));
}

export function learnWorkflows(tasks = [], experiences = [], existingNames = []) {
  const have = new Set(existingNames.map((n) => String(n).toLowerCase()));
  const out = [];
  for (const t of tasks.filter((x) => x.status === "completed" && x.goal)) {
    const name = String(t.goal).slice(0, 60);
    if (have.has(name.toLowerCase())) continue;
    const steps = (t.steps || []).map((s) => typeof s === "string" ? s : (s.phase || s.tool || s.detail || "")).filter(Boolean);
    out.push({ name, goal: t.goal, steps: steps.length ? steps : ["plan", "execute", "verify"], validated: true, source: "completed-task", taskId: t.id || null });
    have.add(name.toLowerCase());
  }
  for (const e of experiences.filter((x) => x.kind === "success" && x.verified && x.strategy)) {
    const name = String(e.task || e.strategy).slice(0, 60);
    if (have.has(name.toLowerCase())) continue;
    out.push({ name, goal: e.task || name, steps: [String(e.strategy).slice(0, 300)], validated: true, source: "verified-experience", taskId: e.taskId || null });
    have.add(name.toLowerCase());
  }
  return out;
}

const SOURCE_RULES = [
  { id: "todo", severity: "low", re: /\b(TODO|FIXME|XXX)\b/, title: "Unfinished marker in source" },
  { id: "eval", severity: "critical", re: /\beval\s*\(|new Function\s*\(/, title: "Dynamic code execution" },
  { id: "secret", severity: "critical", re: /(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16})/, title: "Possible hardcoded secret" },
  { id: "http", severity: "medium", re: /http:\/\/(?!localhost)/, title: "Plain http endpoint" },
  { id: "empty-catch", severity: "low", re: /catch\s*\{\s*\}/, title: "Empty catch swallows errors" },
  { id: "console-secret", severity: "high", re: /console\.(log|error)\([^)]*(key|token|secret|password)/i, title: "Possible secret in logs" },
];
export function inspectSource(files = []) {
  const findings = [];
  for (const f of files.slice(0, 50)) {
    const content = String(f.content || "").slice(0, 200000);
    content.split("\n").forEach((line, i) => {
      for (const r of SOURCE_RULES) if (r.re.test(line))
        findings.push({ rule: r.id, severity: r.severity, title: r.title, path: String(f.path || "unknown").slice(0, 200), line: i + 1 });
    });
    if (content.split("\n").length > 1500) findings.push({ rule: "large-file", severity: "low", title: "File over 1500 lines, split candidate", path: String(f.path || "unknown"), line: null });
  }
  return findings.slice(0, 100);
}

export function proposalBranch(title) {
  const slug = String(title || "improvement").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "improvement";
  return "nexus/improve-" + slug;
}

// Deterministic regression gate: every check must pass, and no measured
// metric may regress beyond tolerance versus the supplied baseline.
export function regressionCheck(checks = [], baseline = {}, current = {}) {
  const results = checks.map((c) => ({ name: c.name, pass: Boolean(c.pass), detail: c.detail || "" }));
  const regressions = [];
  for (const [metric, base] of Object.entries(baseline || {})) {
    const cur = current?.[metric];
    if (typeof base !== "number" || typeof cur !== "number") continue;
    const higherBetter = !/latency|error|failure|token/i.test(metric);
    const tolerance = Math.abs(base) * 0.1 + 0.001;
    if (higherBetter ? cur < base - tolerance : cur > base + tolerance)
      regressions.push({ metric, baseline: base, current: cur });
  }
  return { pass: results.every((r) => r.pass) && regressions.length === 0, checks: results, regressions };
}

// Safe deployment gate. Never deploy blind: approval + regression pass are
// both mandatory; security-sensitive changes additionally need explicit flag
// acknowledgement from the approver (recorded on the approval detail).
export function deploymentGate({ proposal, approval, regression } = {}) {
  const reasons = [];
  if (!proposal) reasons.push("proposal not found");
  if (proposal && proposal.status !== "approved") reasons.push("proposal not approved (status: " + proposal.status + ")");
  if (!approval || approval.status !== "approved") reasons.push("user approval required");
  if (!regression || regression.pass !== true) reasons.push("regression tests must pass first");
  if (proposal?.securitySensitive && !String(approval?.detail || "").includes("security-ack"))
    reasons.push("security-sensitive change needs security-ack in approval");
  return { allowed: reasons.length === 0, reasons, branch: proposal?.branch || null,
    note: "Gate only records intent; merge/deploy executes via GitHub/Cloudflare after approval, never directly from model output." };
}

export function dailyReport({ date, experiences = [], benchmarks = [], proposals = [], discoveries = [], before = {}, after = {} } = {}) {
  const day = date || new Date().toISOString().slice(0, 10);
  const todays = experiences.filter((e) => String(e.at || "").startsWith(day));
  const improved = todays.filter((e) => ["success", "solution"].includes(e.kind)).map((e) => String(e.detail || e.task || "").slice(0, 200));
  const failed = todays.filter((e) => e.kind === "failure");
  const recurring = recurringFailures(experiences);
  const next = [
    ...recurring.slice(0, 3).map((r) => `Fix recurring failure (${r.count}x): ${r.signature}`),
    ...proposals.filter((p) => p.status === "pending_approval").slice(0, 3).map((p) => `Review proposal on ${p.branch}: ${p.title}`),
    ...discoveries.filter((d) => d.status === "candidate").slice(0, 3).map((d) => `Verify candidate provider/model before enabling: ${d.provider}/${d.model}`),
  ];
  const perf = {};
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)]))
    perf[k] = { before: before[k] ?? null, after: after[k] ?? null,
      delta: typeof before[k] === "number" && typeof after[k] === "number" ? round2(after[k] - before[k]) : null };
  return { date: day, improved, failed: failed.map((e) => ({ task: e.task || null, provider: e.provider || null,
      why: String(e.error || e.detail || "unknown").slice(0, 200) })),
    recurringFailures: recurring, benchmarks: benchmarks.slice(0, 10), performance: perf,
    proposedNext: next.length ? next : ["Collect more verified task outcomes to improve routing evidence"],
    zeroCost: true, quotaNote: "Report generation is deterministic; no model quota spent." };
}
