// Agent Optimization Engine pure logic: fast-path, parallel
// prefetch, tool pruning/masking, anti-loop, memoization, budgets.
// Zero LLM calls here; Workers Free CPU/subrequest aware.
export const FRUSTRATED_FOLLOWUP_RE =
  /\b(galat|wrong|fix kar|same (issue|again|problem)|kya kar raha|nai ho raha|nahi ho raha|phir se|dobara|bakwas|bekar|useless|broken|bug|error|fail|issue|problem|upset|angry|frustrat\w*)\b/i;
// Fast-path is ONLY a pure pleasantry with no active context. Short
// length alone never qualifies: "fix kar" / "same again" are real
// directives in an ongoing thread, not trivia.
export function complexityGate(text, context = {}) {
  const t = String(text || "").trim();
  const hasContext = Boolean(context.hasHistory ||
    context.historyTurns > 0 || context.troubleshooting ||
    context.activeQuestion);
  const pleasantry =
    /^(hi|hello|hey|thanks|thank you|ok|okay|bye)[.!,\s]*$/i.test(t);
  if (pleasantry && !hasContext && !FRUSTRATED_FOLLOWUP_RE.test(t))
    return { fastPath: true, reason: "pure-pleasantry-no-context",
      skip: ["reranker", "skills", "golden", "tools"],
      prefer: ["openai/gpt-oss-20b", "gemini-3.5-flash-lite"],
      historyKeep: 6 };
  return { fastPath: false,
    reason: FRUSTRATED_FOLLOWUP_RE.test(t) ? "frustrated-followup"
      : hasContext ? "active-context" : "non-trivial",
    skip: [], historyKeep: 10 };
}
export async function parallelPrefetch(tasks, timeoutMs = 600) {
  const started = Date.now();
  const wrapped = Object.entries(tasks).map(async ([k, fn]) => {
    try {
      const v = await Promise.race([fn(),
        new Promise((_, rej) => setTimeout(() =>
          rej(new Error("prefetch timeout")), timeoutMs))]);
      return [k, { ok: true, value: v }];
    } catch (e) { return [k, { ok: false, error: e.message }]; }
  });
  const settled = await Promise.allSettled(wrapped);
  const out = {};
  for (const s of settled)
    if (s.status === "fulfilled") out[s.value[0]] = s.value[1];
  return { results: out, latencyMs: Date.now() - started };
}
const TOOL_INTENTS = [
  [/gmail|email|mail/i, ["gmail_draft_create", "device_gmail_search"]],
  [/calendar|schedule|meeting/i, ["google_calendar_read",
    "schedule_create", "schedule_status"]],
  [/drive|file|document|doc/i, ["google_docs_read", "memory_search"]],
  [/browser|website|open|click/i, ["browser_navigate",
    "browser_observe", "browser_click", "http_read"]],
  [/forge|build app|code|repo/i, ["http_read", "memory_search"]],
  [/memory|remember/i, ["memory_search", "memory_add"]],
  [/profile|who am i|my name/i, ["owner_profile_read", "owner_profile_write",
    "entities_read", "entities_write"]],
  [/device|extension|bridge|heartbeat|laptop/i, ["device_heartbeat_status"]],
  [/system|subsystem|status/i, ["system_v2_status", "schedule_status"]],
];
export function pruneTools(tools = [], text) {
  const t = String(text || "");
  if (/^(hi|hello|hey|thanks|thank you|ok|okay|bye)[.!,\s]*$/i.test(t.trim()))
    return { tools: [], pruned: tools.length };
  const wanted = new Set();
  for (const [re, names] of TOOL_INTENTS)
    if (re.test(t)) names.forEach(n => wanted.add(n));
  if (!wanted.size)
    // No tool intent: send zero tool schemas. Defaulting to 3 tools on
    // every casual turn taxed TTFT and invited tool deliberation.
    return { tools: [], pruned: tools.length };
  const picked = tools.filter(x => wanted.has(x.name)).slice(0, 10);
  return { tools: picked, pruned: tools.length - picked.length };
}
export function maskObservation(text, maxChars = 4000) {
  const s = String(text || "");
  if (s.length <= maxChars) return s;
  const errors = s.split("\n").filter(l =>
    /error|fail|exception|traceback/i.test(l)).slice(0, 10).join("\n");
  const head = s.slice(0, maxChars / 2), tail = s.slice(-maxChars / 2);
  return head + "\n...[masked " + (s.length - maxChars) +
    " chars; error lines: " + errors.slice(0, 1000) + "]...\n" + tail;
}
export const toolCallHash = (tool, args) => tool + ":" +
  JSON.stringify(args || {}, Object.keys(args || {}).sort());
export class AntiLoop {
  constructor() { this.seen = new Map(); this.fails = new Map(); }
  check(tool, args) {
    const h = toolCallHash(tool, args);
    if (this.seen.has(h))
      return { blocked: true, hint: "duplicate tool call blocked; " +
        "change arguments or answer with evidence so far" };
    if ((this.fails.get(tool) || 0) >= 2)
      return { blocked: true, hint: tool +
        " failed twice; stop retrying, report partial honestly" };
    this.seen.set(h, Date.now());
    return { blocked: false };
  }
  record(tool, ok) {
    if (!ok) this.fails.set(tool, (this.fails.get(tool) || 0) + 1);
    else this.fails.delete(tool);
  }
}
export class MemoCache {
  constructor(ttlMs = 600000) { this.map = new Map(); this.ttl = ttlMs;
    this.hits = 0; this.misses = 0; }
  get(key) {
    const e = this.map.get(key);
    if (e && Date.now() - e.at < this.ttl) { this.hits++; return e.value; }
    this.misses++; return null;
  }
  set(key, value) { this.map.set(key, { value, at: Date.now() }); }
  invalidateWrites() { this.map.clear(); }
  get hitPct() { const n = this.hits + this.misses;
    return n ? Math.round(this.hits / n * 1000) / 10 : 0; }
}
export const READ_ONLY_TOOLS = ["http_read", "memory_search",
  "repo_tree", "fs_read"];
export function subrequestBudget(used, limit = 50) {
  return { used, limit, remaining: limit - used,
    ok: used < 45, reserve: Math.max(0, 45 - used),
    level: used >= 45 ? "stop-nonessential" : used >= 35 ? "tight" : "ok" };
}
export function cooldownMs(status, failures = 1) {
  if (status === 429) return Math.min(300000, 30000 * failures);
  if (status >= 500) return Math.min(120000, 10000 * failures);
  return 0;
}
export function percentile(values = [], p = 50) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1,
    Math.floor(p / 100 * sorted.length))];
}
