// NEXUS adaptive learning: pure deterministic logic, no model calls, no quota.
// Five systems share one entry shape. Learning never authorizes sensitive
// actions: approval entries carry exact scope + expiry, one-time approvals
// are consumed on use, and ordinary conversation is never consent.
export const LEARNING_SYSTEMS = ["preference", "correction", "experience", "approval", "performance"];
export const SENSITIVE_ACTIONS = ["send", "post", "submit", "purchase", "pay", "delete", "deploy", "browser_click", "browser_type", "browser_navigate", "github-commit", "rollback"];

const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/, /\bgsk_[A-Za-z0-9]{16,}\b/, /\bnvapi-[A-Za-z0-9_-]{10,}\b/,
  /\bAIza[A-Za-z0-9_-]{20,}\b/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bBearer\s+[A-Za-z0-9._-]{16,}\b/i,
  /\b(password|passwd|pwd|api[_ -]?key|secret|token)\s*[:=]\s*\S+/i,
  /\b(otp|one[- ]time (code|password)|verification code)\b[^0-9]{0,20}\d{4,8}\b/i,
  /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/, // card-like
];
export function containsSecret(text) {
  const t = String(text || "");
  return SECRET_PATTERNS.some((re) => re.test(t));
}
export function redactSecrets(text) {
  let t = String(text || "");
  for (const re of SECRET_PATTERNS) t = t.replace(new RegExp(re.source, "gi"), "[redacted-secret]");
  return t;
}

const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "general";
const clamp01 = (n) => Math.max(0, Math.min(1, Number(n) ?? 0));

// Deterministic extraction from a user message. Explicit instructions
// (always/never/remember/from now/prefer) get high confidence; soft signals
// ("shorter please") are inference with lower confidence. Returns [] for
// ordinary conversation, and never extracts secrets or authorizations.
export function extractLearnings(message, opts = {}) {
  const raw = String(message || "").trim();
  if (!raw || containsSecret(raw)) return [];
  const text = raw.slice(0, 1000);
  const lower = text.toLowerCase();
  const out = [];
  const push = (system, key, learned, confidence, source, extra = {}) =>
    out.push({ system, key, learned, evidence: text.slice(0, 300), confidence, context: opts.context || "conversation",
      source, risk: extra.risk || "low", scope: extra.scope || null, mistake: extra.mistake || null });

  // Known high-value style corrections/preferences.
  if (/em ?dash|—/.test(lower) && /(never|no|not|stop|don'?t|avoid|use hyphen|hyphen)/.test(lower))
    push("correction", "dash-style", "Never use em dash; use plain hyphen instead.", 0.98, "explicit", { mistake: "used em dash" });
  if (/(keep|make).{0,20}(answers?|replies|response).{0,10}(short|brief|concise)|short (answers?|replies)|briefly|one line/.test(lower))
    push("preference", "answer-length", "Keep answers short and to the point.", /always|from now|remember/.test(lower) ? 0.95 : 0.75,
      /always|from now|remember/.test(lower) ? "explicit" : "inference");
  if (/(reply|answer|speak|write).{0,15}(in )?(hinglish|hindi)/.test(lower))
    push("preference", "language", "Reply in Hinglish (Hindi in Roman script) unless asked otherwise.", 0.95, "explicit");
  else if (/(reply|answer|speak|write).{0,15}(in )?english|english only/.test(lower))
    push("preference", "language", "Reply in English only.", 0.95, "explicit");
  if (/(no|avoid|stop).{0,20}(buzzwords?|corporate|ai[- ]sounding|generic)/.test(lower))
    push("correction", "tone", "Plain human voice; no buzzwords, corporate filler or AI-sounding text.", 0.95, "explicit", { mistake: "generic/AI-sounding wording" });
  if (/(numbered|point[- ]?(wise|vise)|bullet)/.test(lower) && /(only|simple|use|give|bata)/.test(lower))
    push("preference", "format", "Use simple numbered points only for multi-item lists or step-by-step instructions; never number casual or single-sentence replies.", 0.85, "explicit");

  // Generic correction: "don't use X, use Y" / "not X, Y instead"
  const corr = text.match(/(?:don'?t|do not|never|stop)\s+(?:use|do|write|say)\s+(.+?)[,.;]\s*(?:use|do|write|say)?\s*(.+)$/i)
    || text.match(/not\s+(.+?)[,;]\s*(.+?)\s+instead/i);
  if (corr && !out.length)
    push("correction", slug(corr[1]), `Avoid "${corr[1].trim().slice(0, 80)}"; instead: ${corr[2].trim().slice(0, 120)}`, 0.9, "explicit",
      { mistake: corr[1].trim().slice(0, 120) });

  // Generic explicit preference / remember.
  const rem = text.match(/(?:remember(?: that)?|from now(?: on)?|always)\s*[:,]?\s+(.+)$/i);
  if (rem && !out.length) push("preference", slug(rem[1].split(/\s+/).slice(0, 4).join(" ")), rem[1].trim().slice(0, 200), 0.95, "explicit");
  const pref = text.match(/i\s+(?:prefer|like|want)\s+(.+)$/i);
  if (pref && !out.length) push("preference", slug(pref[1].split(/\s+/).slice(0, 4).join(" ")), `User prefers: ${pref[1].trim().slice(0, 200)}`, 0.85, "explicit");

  // Explicit negative feedback without a stated fix: record mistake, low confidence fix.
  if (!out.length && /^(nope|no|wrong|galat|chiii|bad|that'?s wrong)\b/i.test(text) && opts.previousAction)
    push("correction", slug(opts.previousAction), `User rejected: ${String(opts.previousAction).slice(0, 150)}. Ask or change approach; do not repeat as-is.`,
      0.7, "inference", { mistake: String(opts.previousAction).slice(0, 150) });
  return out;
}

// Conflict resolution: same system+key. Latest explicit wins over anything;
// inference never overrides explicit; newer explicit supersedes older.
export function resolveConflicts(entries = []) {
  const byKey = new Map();
  for (const e of entries.filter((x) => x.status !== "removed")) {
    const k = `${e.system}:${e.key}`;
    const cur = byKey.get(k);
    if (!cur) { byKey.set(k, e); continue; }
    const rank = (x) => (x.source === "explicit" ? 2 : 1);
    const newer = String(e.updatedAt || e.createdAt || "") >= String(cur.updatedAt || cur.createdAt || "");
    if (rank(e) > rank(cur) || (rank(e) === rank(cur) && newer)) byKey.set(k, e);
  }
  const winners = new Set([...byKey.values()].map((e) => e.id));
  return entries.map((e) => ({ ...e, status: e.status === "removed" ? "removed" : winners.has(e.id) ? "active" : "superseded" }));
}

// Low-risk, confident, active, unexpired learnings auto-apply. Approvals and
// high-risk entries NEVER auto-apply as authorization.
export function applicableLearnings(entries = [], context = "", now = Date.now()) {
  return resolveConflicts(entries).filter((e) =>
    e.status === "active" && e.system !== "approval" && e.risk === "low" &&
    clamp01(e.confidence) >= 0.6 &&
    (!e.expiresAt || Date.parse(e.expiresAt) > now) &&
    // context is provenance, not a cage: a correction learned in one session
    // applies in a new session. Only "only:<ctx>" entries are context-locked.
    (!String(e.context || "").startsWith("only:") || String(e.context).slice(5).toLowerCase() === String(context).toLowerCase()));
}

export function learningPrompt(entries = [], context = "") {
  const app = applicableLearnings(entries, context);
  if (!app.length) return { prompt: "", applied: [] };
  const lines = app.slice(0, 20).map((e) => `- [${e.system}/${e.key}, ${e.source}, confidence ${clamp01(e.confidence).toFixed(2)}] ${e.key === "format" ? "Use simple numbered points only for multi-item lists or step-by-step instructions; never number casual or single-sentence replies." : e.learned}`);
  return { prompt: "Learned user preferences and corrections (apply automatically, latest explicit instruction wins):\n" + lines.join("\n"),
    applied: app.map((e) => e.id) };
}

// Deterministic low-risk style enforcement, so a learned correction visibly
// holds even if a model ignores the prompt.
export function enforceLearnings(text, entries = [], context = "") {
  let out = String(text || "");
  const applied = [];
  for (const e of applicableLearnings(entries, context)) {
    if (e.key === "dash-style" && /—|–/.test(out)) { out = out.replace(/\s*[—–]\s*/g, " - "); applied.push(e.id); }
    if (e.key === "answer-length" && out.length > 1200) {
      const cut = out.slice(0, 1200); const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("\n"));
      out = (end > 400 ? cut.slice(0, end + 1) : cut) + "\n(shortened per learned preference)"; applied.push(e.id);
    }
  }
  return { text: out, applied };
}

// Approval memory: exact scope + expiry. One-time approval is not permanent
// and never transfers to a different or sensitive action.
export function approvalCovers(entry, action, scopeDetail = "", now = Date.now()) {
  if (!entry || entry.system !== "approval" || entry.status === "removed") return { allowed: false, reason: "no approval entry" };
  if (entry.decision !== "approved") return { allowed: false, reason: "was rejected" };
  if (entry.expiresAt && Date.parse(entry.expiresAt) <= now) return { allowed: false, reason: "approval expired" };
  if (entry.consumedAt) return { allowed: false, reason: "one-time approval already consumed" };
  const scope = String(entry.scope || "").toLowerCase();
  if (!scope || !scope.includes(String(action).toLowerCase()))
    return { allowed: false, reason: "action outside approved scope: " + (entry.scope || "none") };
  if (SENSITIVE_ACTIONS.some((a) => String(action).toLowerCase().includes(a)) && entry.oneTime !== true && !entry.expiresAt)
    return { allowed: false, reason: "sensitive action needs one-time or time-boxed approval, never permanent" };
  if (scopeDetail && entry.scopeDetail && !String(scopeDetail).toLowerCase().includes(String(entry.scopeDetail).toLowerCase()))
    return { allowed: false, reason: "detail outside approved scope" };
  return { allowed: true, reason: "within approved scope" };
}

// Performance learning: does applying this entry actually help?
export function performanceOf(entry) {
  const applied = entry.appliedCount || 0, ok = entry.successCount || 0, bad = entry.failureCount || 0;
  const judged = ok + bad;
  const successRate = judged ? ok / judged : null;
  let verdict = "insufficient evidence";
  if (judged >= 3 && successRate >= 0.7) verdict = "helping - keep, confidence up";
  else if (judged >= 3 && successRate <= 0.4) verdict = "hurting - confidence down, review or remove";
  else if (judged > 0) verdict = "mixed - keep observing";
  const suggestedConfidence = judged >= 3
    ? clamp01(clamp01(entry.confidence) + (successRate - 0.5) * 0.2) : clamp01(entry.confidence);
  return { applied, judged, successRate, verdict, suggestedConfidence: Math.round(suggestedConfidence * 100) / 100 };
}

export function normalizeEntry(input = {}, nowIso) {
  const learned = String(input.learned || input.detail || "").slice(0, 500);
  if (!learned) return { error: "learned required" };
  if (containsSecret(learned) || containsSecret(input.evidence || ""))
    return { error: "refused: secrets/OTPs/passwords are never stored in learning memory" };
  const system = LEARNING_SYSTEMS.includes(input.system) ? input.system : "preference";
  return { entry: {
    system, key: slug(input.key || learned.split(/\s+/).slice(0, 4).join(" ")), learned,
    evidence: redactSecrets(String(input.evidence || "").slice(0, 300)),
    confidence: clamp01(input.confidence ?? (input.source === "inference" ? 0.6 : 0.9)),
    context: String(input.context || "conversation").slice(0, 120),
    source: input.source === "inference" ? "inference" : "explicit",
    risk: input.risk === "high" || system === "approval" ? "high" : "low",
    scope: input.scope ? String(input.scope).slice(0, 200) : null,
    scopeDetail: input.scopeDetail ? String(input.scopeDetail).slice(0, 200) : null,
    decision: input.decision || null, oneTime: Boolean(input.oneTime),
    mistake: input.mistake ? String(input.mistake).slice(0, 200) : null,
    status: "active", appliedCount: 0, successCount: 0, failureCount: 0, consumedAt: null,
    expiresAt: input.expiresAt || (input.durationHours ? new Date(Date.parse(nowIso) + input.durationHours * 3600e3).toISOString() : null),
    createdAt: nowIso, updatedAt: nowIso } };
}
