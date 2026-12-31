// Architect -> Worker -> Critic perfection loop: pure deterministic logic.
// Architect/critic route to strongest free tier; extraction/format/classify
// route cheap-fast. Critic itself is code, so verification spends no quota.
import { validateStructured } from "./brain.js";
import { validateToolCall } from "./intelligence.js";

export const ROLES = ["plan", "critic", "worker", "extract", "format", "classify"];
export function roleRouting(role) {
  if (role === "plan" || role === "critic")
    return { role, complexity: "complex", taskType: "reasoning", tier: "strongest" };
  if (["extract", "format", "classify"].includes(role))
    return { role, complexity: "simple", taskType: "fast", tier: "cheap-fast" };
  return { role: "worker", complexity: "standard", taskType: "general", tier: "balanced" };
}
export function isComplexTask(goal, complexity) {
  return complexity === "complex" ||
    /\b(architecture|research|compare|strategy|roadmap|refactor|migrate|build|design|debug|analyse|analyze|plan)\b/i
      .test(String(goal || "")) && String(goal || "").length >= 40;
}
// Architect contract: 2-4 concrete, code-verifiable checks, before execution.
export function acceptanceCriteria(goal, opts = {}) {
  const g = String(goal || "");
  const criteria = [
    { id: "nonempty", check: "Final answer is non-empty and not a placeholder" },
    { id: "addresses-goal", check: "Final answer addresses the goal keywords" },
  ];
  if (/source|link|citation/i.test(g))
    criteria.push({ id: "source-url", check: "At least one source URL is cited" });
  if (opts.schema)
    criteria.push({ id: "structured", check: "Output validates against the requested schema" });
  if (/https:\/\//.test(g) || opts.needsObservation)
    criteria.push({ id: "observation", check: "A successful tool observation backs the answer" });
  if (criteria.length < 3)
    criteria.push({ id: "no-fabrication", check: "No invented tool result is claimed" });
  return criteria.slice(0, 4);
}
const STOP = new Set("the a an and or of to in for on with is are be please tell me what how why build make create give".split(" "));
export function goalKeywords(goal) {
  return [...new Set(String(goal || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/).filter(w => w.length > 3 && !STOP.has(w)))].slice(0, 8);
}
// Critic: deterministic verdict per criterion. Never a model opinion.
export function criticCheck(criteria = [], { goal = "", text = "", observations = [], schema = null } = {}) {
  const t = String(text || "").trim();
  const results = criteria.map(c => {
    let pass = false, detail = "";
    if (c.id === "nonempty") { pass = t.length > 0 && !/\b(lorem ipsum|TODO)\b/i.test(t); detail = pass ? "present" : "empty/placeholder"; }
    else if (c.id === "addresses-goal") {
      const kw = goalKeywords(goal);
      const hit = kw.filter(k => t.toLowerCase().includes(k)).length;
      pass = !kw.length || hit >= 1;
      detail = `${hit}/${kw.length} goal keywords present`;
    }
    else if (c.id === "source-url") { pass = /https?:\/\/[^\s)]+/.test(t); detail = pass ? "URL cited" : "no source URL"; }
    else if (c.id === "structured") { const v = validateStructured(t, schema); pass = v.ok; detail = v.ok ? "schema ok" : (v.errors || []).join("; "); }
    else if (c.id === "observation") { pass = observations.some(o => o.ok); detail = pass ? "observation ok" : "no successful observation"; }
    else if (c.id === "no-fabrication") {
      pass = !/\b(i (?:sent|submitted|deployed|purchased|booked) (?:it|the|your))\b/i.test(t) ||
        observations.some(o => o.ok);
      detail = pass ? "no unsupported completion claim" : "completion claimed without observation";
    }
    return { ...c, pass, detail };
  });
  const unmet = results.filter(r => !r.pass);
  return { ok: unmet.length === 0, results, unmet: unmet.map(r => r.id),
    verdict: unmet.length === 0 ? "completed" : t ? "partial" : "blocked" };
}
export function repairPrompt(goal, critic, previousText) {
  return "Goal: " + String(goal).slice(0, 1000) +
    "\nYour previous answer failed these acceptance checks: " +
    critic.results.filter(r => !r.pass).map(r => `${r.id} (${r.detail})`).join(", ") +
    ". Fix only those gaps. Previous answer:\n" + String(previousText || "").slice(0, 2000);
}
// Structured agent action validation before any tool runs.
const DEVICE_SCHEMAS = {
  device_navigate: { required: ["url"], types: { url: "string" } },
  device_gmail_search: { required: ["query"], types: { query: "string" } },
};
export function validateAgentAction(action) {
  if (!action || typeof action !== "object") return { ok: false, errors: ["action not an object"] };
  if (action.action === "final")
    return typeof action.text === "string" && action.text.trim()
      ? { ok: true, kind: "final" } : { ok: false, errors: ["final text empty"] };
  if (action.action !== "tool") return { ok: false, errors: ["action must be tool|final"] };
  const dev = DEVICE_SCHEMAS[action.tool];
  if (dev) {
    const args = action.args || {}, errors = [];
    for (const k of dev.required) if (!args[k]) errors.push("missing " + k);
    if (args.url && !/^https:\/\//.test(args.url)) errors.push("url must be public https");
    if (JSON.stringify(args).length > 4000) errors.push("args too large");
    return { ok: !errors.length, kind: "tool", errors };
  }
  const v = validateToolCall({ name: action.tool, args: action.args || {} });
  return { ok: v.ok, kind: "tool", errors: v.errors || (v.error ? [v.error] : []) };
}
export const MAX_REPAIRS = 2;
