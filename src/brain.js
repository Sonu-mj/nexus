// NEXUS brain helpers: semantic cache, dedupe, structured validation,
// deterministic verification, execution decomposition, device selection and
// zero-cost resource optimisation. Pure/deterministic, no model quota spent.
const STOP = new Set("the a an and or of to in for on with is are be please tell me what how why".split(" "));
export const tokenize = (s) => [...new Set(String(s || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/)
  .filter((w) => w.length > 2 && !STOP.has(w)))];
export function similarity(a, b) {
  const A = new Set(tokenize(a)), B = new Set(tokenize(b));
  if (!A.size || !B.size) return 0;
  let hit = 0; for (const w of A) if (B.has(w)) hit++;
  return hit / (A.size + B.size - hit); // Jaccard
}
export const normalizePrompt = (s) => tokenize(s).sort().join(" ");
// Cache only safe, repeatable prompts: single-turn, no tools, not sensitive,
// no time-sensitive wording, no secrets (caller checks containsSecret too).
export function cacheable(messages, opts = {}) {
  if (opts.cache === false || opts.tools?.length || opts.sensitive) return { ok: false, reason: "disabled/tools/sensitive" };
  const users = (messages || []).filter((m) => m.role === "user");
  if (users.length !== 1 || messages.length > 2) return { ok: false, reason: "multi-turn context" };
  const t = users[0].content || "";
  if (t.length < 12 || t.length > 2000) return { ok: false, reason: "length" };
  if (/\b(today|now|latest|current|price|weather|news|score|remember|my |i am|password|otp)\b/i.test(t))
    return { ok: false, reason: "time-sensitive or personal" };
  return { ok: true, key: normalizePrompt(t) };
}
export function cacheLookup(entries, prompt, now = Date.now(), threshold = 0.92) {
  let best = null;
  for (const e of entries || []) {
    if (e.expiresAt && Date.parse(e.expiresAt) <= now) continue;
    const sim = e.key === normalizePrompt(prompt) ? 1 : similarity(prompt, e.prompt || e.key);
    if (sim >= threshold && (!best || sim > best.similarity)) best = { entry: e, similarity: sim };
  }
  return best;
}
// In-flight duplicate prevention: identical concurrent requests share one call.
export class Dedupe {
  constructor() { this.map = new Map(); }
  async run(key, fn) {
    if (this.map.has(key)) return { value: await this.map.get(key), deduped: true };
    const p = Promise.resolve().then(fn);
    this.map.set(key, p);
    try { return { value: await p, deduped: false }; }
    finally { if (this.map.get(key) === p) this.map.delete(key); }
  }
}
// Minimal JSON-schema subset: type, required, properties, items, enum, minLength.
export function validateStructured(text, schema) {
  if (!schema) return { ok: true, skipped: true };
  let v; try { const m = String(text).match(/\{[\s\S]*\}|\[[\s\S]*\]/); v = JSON.parse(m ? m[0] : text); }
  catch { return { ok: false, errors: ["not valid JSON"] }; }
  const errors = [];
  const check = (val, sch, path) => {
    if (!sch) return;
    if (sch.enum && !sch.enum.includes(val)) errors.push(path + " not in enum");
    const t = Array.isArray(val) ? "array" : val === null ? "null" : typeof val;
    if (sch.type && t !== sch.type) { errors.push(path + " expected " + sch.type + " got " + t); return; }
    if (sch.type === "string" && sch.minLength && val.length < sch.minLength) errors.push(path + " too short");
    if (sch.type === "object") {
      for (const r of sch.required || []) if (!(r in val)) errors.push(path + "." + r + " required");
      for (const [k, s] of Object.entries(sch.properties || {})) if (k in val) check(val[k], s, path + "." + k);
    }
    if (sch.type === "array" && sch.items) val.forEach((x, i) => check(x, sch.items, path + "[" + i + "]"));
  };
  check(v, schema, "$");
  return { ok: !errors.length, errors, value: v };
}
// Deterministic response verification (no extra model call by default).
export function verifyResponse(prompt, text, opts = {}) {
  const t = String(text || "").trim(); const checks = [];
  checks.push({ name: "non-empty", pass: t.length > 0 });
  checks.push({ name: "no-placeholder", pass: !/\b(lorem ipsum|TODO|as an ai language model)\b/i.test(t) });
  if (/\b(source|link|citation|research)\b/i.test(prompt || ""))
    checks.push({ name: "has-source-url", pass: /https?:\/\//.test(t) });
  if (opts.schema) checks.push({ name: "structured-valid", pass: validateStructured(t, opts.schema).ok });
  if ((opts.observations || []).length)
    checks.push({ name: "grounded-in-observations", pass: opts.observations.some((o) => o.ok) });
  const score = t.length ? checks.filter((c) => c.pass).length / checks.length : 0;
  return { score: Math.round(score * 100) / 100, checks, verdict: score >= 0.8 ? "verified" : score >= 0.5 ? "review" : "weak" };
}
// Execution lifecycle decomposition with dependencies + parallel-safe groups.
export function decomposeGoal(goal) {
  const g = String(goal || "");
  const needsWeb = /https?:\/\/|research|website|search|find|startup|internship/i.test(g);
  const needsCode = /code|app|build|debug|function|website|dashboard/i.test(g);
  const steps = [
    { id: "understand", phase: "Understand", detail: "parse goal, constraints, approval needs", dependsOn: [] },
    { id: "plan", phase: "Plan", detail: "decompose, choose layer: API > HTTP > DOM > accessibility > vision > coordinate", dependsOn: ["understand"] },
    ...(needsWeb ? [{ id: "research", phase: "Execute", detail: "read sources, flag injection, keep links as evidence", dependsOn: ["plan"], parallelSafe: true }] : []),
    ...(needsCode ? [{ id: "build", phase: "Execute", detail: "generate/edit in isolated workspace, security review", dependsOn: ["plan"], parallelSafe: true }] : []),
    { id: "execute", phase: "Execute", detail: "bounded steps, checkpoint each, approval for consequential actions",
      dependsOn: ["plan", ...(needsWeb ? ["research"] : []), ...(needsCode ? ["build"] : [])] },
    { id: "verify", phase: "Verify", detail: "evidence-based completion, structured validation", dependsOn: ["execute"] },
    { id: "correct", phase: "Correct", detail: "on failure: alternative strategy, max retries, never loop", dependsOn: ["verify"] },
    { id: "learn", phase: "Learn", detail: "record outcome, strategy, reusable workflow candidate", dependsOn: ["correct"] },
  ];
  return { goal: g.slice(0, 500), lifecycle: ["Understand","Plan","Execute","Observe","Verify","Correct","Complete","Learn"],
    steps, maxRetries: 3, loopGuard: "same tool+args twice without new observation stops the task at checkpoint" };
}
export function selectDevice(devices, need = {}, now = Date.now()) {
  const online = (devices || []).filter((d) => !d.revokedAt && d.lastSeenAt && now - Date.parse(d.lastSeenAt) < 120_000);
  const capable = online.filter((d) => !need.capability || (d.capabilities || []).includes(need.capability));
  const pick = capable.sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt))[0] || null;
  return { device: pick, online: online.length,
    note: pick ? "device online and capable" : "no capable device online: preserve task state, resume when a device heartbeats" };
}
// Zero-cost resource optimiser: target ~30% normal utilisation, pause/switch
// before any free limit, never paid. Inputs are measured counters only.
export function resourceReport(m = {}) {
  const pct = (used, limit) => limit ? Math.round(1000 * (used || 0) / limit) / 10 : null;
  const resources = {
    workerRequests: { used: m.workerRequests || 0, freeLimitPerDay: 100000, pct: pct(m.workerRequests, 100000) },
    d1Storage: { usedBytes: m.d1StorageBytes || 0, freeLimitBytes: 5e9, pct: pct(m.d1StorageBytes, 5e9) },
    providerCalls: { used: m.providerCalls || 0, tokensEst: m.tokensEst || 0, rateLimited: m.rateLimited || 0 },
    storage: { usedBytes: m.storageUsedBytes || 0, verifiedAvailableBytes: m.verifiedAvailableBytes || 0,
      pct: pct(m.storageUsedBytes, m.verifiedAvailableBytes), targetPct: 30 },
    devices: { online: m.devicesOnline || 0, total: m.devicesTotal || 0 },
    cache: { entries: m.cacheEntries || 0, hits: m.cacheHits || 0 },
  };
  const worst = Math.max(resources.workerRequests.pct || 0, resources.d1Storage.pct || 0, resources.storage.pct || 0);
  const mode = worst >= 90 ? "pause-nonessential" : worst >= 50 ? "conserve" : worst >= 30 ? "normal-target-reached" : "normal";
  return { ok: true, costRs: 0, targetUtilisationPct: 30, worstPct: worst, mode, resources,
    policy: { boundedConcurrency: mode === "normal" ? 3 : 1,
      adaptivePollingSec: mode === "normal" ? 60 : mode === "conserve" ? 300 : 900,
      caching: "semantic cache TTL 1h, dedupe identical in-flight requests",
      contextCompression: "system + recent preserved, older dropped with handoff marker",
      onLimit: "switch eligible free provider, reduce nonessential work, or checkpoint-pause; never paid, never bypass" },
    recommendations: [
      ...(resources.storage.pct > 30 ? ["storage above 30% target: justification or approval required for new large files"] : []),
      ...(resources.providerCalls.rateLimited > 0 ? ["rate limits seen: cooldown + fallback active, prefer cheap-fast models for simple tasks"] : []),
      ...(resources.devices.online === 0 ? ["no execution device online: browser tasks checkpoint until Chrome extension/Android heartbeats"] : []),
    ] };
}
export const BENCHMARKS = [
  { id: "research-startups", kind: "real", goal: "Research Bangalore startups with source links", measure: ["completion","source links present","latency","manual interventions"] },
  { id: "build-app", kind: "real", goal: "Build and debug a functional web app (demo-app)", measure: ["tests pass","security review","deploy verified"] },
  { id: "browser-form", kind: "real-pending-device", goal: "Navigate website and complete a test form via Chrome extension", measure: ["completion","approvals used","screenshots"] },
  { id: "research-doc", kind: "real", goal: "Generate organised research document in file index", measure: ["indexed","searchable","versioned"] },
  { id: "learn-preference", kind: "real", goal: "Learn a correction and apply it in a new session", measure: ["applied","confidence","source recorded"] },
  { id: "recover-task", kind: "mocked+real", goal: "Recover interrupted task from checkpoint without replaying side effects", measure: ["state preserved","no duplicate side effect"] },
  { id: "provider-fallback", kind: "mocked", goal: "Switch providers after simulated 429", measure: ["context preserved","cooldown set","no paid fallback"] },
  { id: "backup-restore", kind: "mocked-pending-oauth", goal: "Restore backed-up data in isolated environment", measure: ["decrypt ok","checksum","production untouched"] },
];
