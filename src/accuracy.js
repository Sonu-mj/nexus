// Accuracy engine pure logic: model families, cross-model critic
// selection, 4-dimension rubric, Deep consensus planning, and
// deterministic math/date/JSON pre-checks. No model calls here.
import { deterministicPrechecks, evalMath } from "./verification/deterministic.js";
export { deterministicPrechecks, evalMath };

export function modelFamily(provider, model) {
  const id = String(model || "").toLowerCase();
  if (/gpt-oss/.test(id)) return "gpt-oss";
  if (/gemini/.test(id)) return "gemini";
  if (/gemma/.test(id)) return "gemma";
  if (/llama/.test(id)) return "llama";
  if (/qwen/.test(id)) return "qwen";
  if (/glm/.test(id)) return "glm";
  if (/nemotron/.test(id)) return "nemotron";
  if (/command|north/.test(id)) return "command";
  if (/deepseek/.test(id)) return "deepseek";
  if (/mistral/.test(id)) return "mistral";
  if (/claude/.test(id)) return "claude";
  if (/moondream/.test(id)) return "moondream";
  return String(provider || "unknown");
}

// Critic must differ in provider AND family from the worker when any
// such candidate exists; otherwise different provider; else null
// (honest: no cross-model critic available, deterministic checks only).
export function pickCritic(ranked = [], worker = {}) {
  const wf = modelFamily(worker.provider, worker.model);
  const usable = ranked.filter(e => e.keyConfigured !== false &&
    !(e.provider === worker.provider && e.model === worker.model));
  return usable.find(e => e.provider !== worker.provider &&
      modelFamily(e.provider, e.model) !== wf)
    || usable.find(e => e.provider !== worker.provider)
    || null;
}

export const RUBRIC_DIMS = ["grounding", "constraints",
  "completeness", "style"];
const RUBRIC_ALIASES = { grounding: ["grounding", "accuracy_grounding"],
  constraints: ["constraints", "constraint_compliance"],
  completeness: ["completeness"],
  style: ["style", "style_match"] };
export function rubricPrompt(goal, answer) {
  return "You are an independent critic. Score the answer 1-4 on each " +
    "dimension. Reply ONLY with JSON: {\"grounding\":n," +
    "\"constraints\":n,\"completeness\":n,\"style\":n," +
    "\"faults\":[\"short fault\",...]}. 4=excellent, 1=poor. " +
    "Grounding: no invented facts/results. Constraints: owner rules " +
    "(Rs 0, no filler questions, approvals). Completeness: goal fully " +
    "addressed. Style: matches owner brevity/language.\nGoal: " +
    String(goal || "").slice(0, 1000) + "\nAnswer:\n" +
    String(answer || "").slice(0, 3000);
}
export function parseRubric(text) {
  let obj = null;
  try { obj = JSON.parse(String(text || "")); } catch {
    const m = String(text || "").match(/\{[\s\S]*\}/);
    if (m) try { obj = JSON.parse(m[0]); } catch {}
  }
  if (!obj) return null;
  const scores = {};
  for (const d of RUBRIC_DIMS) {
    const n = Number(RUBRIC_ALIASES[d].map(k => obj[k])
      .find(v => v != null));
    if (!Number.isFinite(n)) return null;
    scores[d] = Math.max(1, Math.min(4, Math.round(n)));
  }
  const faults = (Array.isArray(obj.faults) ? obj.faults : [])
    .map(f => String(f).slice(0, 200)).slice(0, 6);
  const avg = RUBRIC_DIMS.reduce((s, d) => s + scores[d], 0) / 4;
  const unmet = RUBRIC_DIMS.filter(d => scores[d] < 3);
  return { scores, faults, avg: Math.round(avg * 100) / 100, unmet,
    ok: unmet.length === 0 && avg >= 3 };
}

// Deep mode: two distinct-provider workers + third distinct verifier.
// Returns null plan when quotas/candidates are tight (honest fallback
// to single model + critic in the caller).
export function deepPlan(ranked = [], { minProviders = 3,
  taskType = "" } = {}) {
  // APEX preferred pairings: coding glm+gemini, reasoning
  // nemotron+gpt-oss; fall back to ranked distinct families.
  const preferred = taskType === "coding" ? ["glm", "gemini"]
    : ["nemotron", "gpt-oss"];
  const usable = ranked.filter(e => e.keyConfigured !== false &&
    !e.cooldown && !e.weakBlocked)
    .sort((a, b) => {
      const pa = preferred.indexOf(modelFamily(a.provider, a.model));
      const pb = preferred.indexOf(modelFamily(b.provider, b.model));
      return (pa < 0 ? 9 : pa) - (pb < 0 ? 9 : pb);
    });
  const picked = [], providers = new Set(), families = new Set();
  for (const e of usable) {
    const fam = modelFamily(e.provider, e.model);
    if (providers.has(e.provider) || families.has(fam)) continue;
    picked.push(e); providers.add(e.provider); families.add(fam);
    if (picked.length === 3) break;
  }
  if (picked.length < minProviders)
    return { ok: false, reason: "fewer than 3 distinct free providers/families available; single-model + critic fallback",
      workers: picked.slice(0, 1), verifier: null };
  return { ok: true, workers: picked.slice(0, 2), verifier: picked[2] };
}
export function deepSynthesisPrompt(goal, answers = []) {
  return "Two independent free models answered. Produce ONE verified " +
    "final answer: keep only claims both support or that are " +
    "deterministically checkable, drop contradictions, note uncertainty " +
    "honestly, no filler closing question.\nGoal: " +
    String(goal || "").slice(0, 1000) + "\n" + answers.slice(0, 2)
      .map((a, i) => `Answer ${i + 1} (${a.provider}/${a.model}):\n` +
        String(a.text || "").slice(0, 3000)).join("\n---\n");
}
