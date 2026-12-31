// Intent-aware 5-tier routing + quality-weighted Bayesian ranking.
// Pure/deterministic. Tiers: instant, everyday, coding_agent,
// deep_reasoning, multimodal_docs.
export const TIERS = ["instant", "everyday", "coding_agent",
  "deep_reasoning", "multimodal_docs"];

export function classifyTier(text, opts = {}) {
  if (TIERS.includes(opts.tier)) return { tier: opts.tier, reason: "explicit" };
  const t = String(text || "");
  if (opts.taskType === "vision" || opts.hasFiles || opts.pdf || opts.image ||
      /\b(pdf|document|docx|xlsx|pptx|spreadsheet|image|screenshot|zip)\b/i.test(t) &&
      /\b(read|analyse|analyze|summari|extract|check|review)\b/i.test(t))
    return { tier: "multimodal_docs", reason: "document/multimodal intent" };
  if (opts.taskType === "coding" ||
      /\b(code|debug|refactor|function|bug|api endpoint|sql query|python|javascript|typescript)\b/i.test(t))
    return { tier: "coding_agent", reason: "coding intent" };
  if (opts.complexity === "complex" || opts.deep ||
      /\b(architecture|strategy|research|prove|trade-?offs?|root cause|in-depth|compare .* vs)\b/i.test(t))
    return { tier: "deep_reasoning", reason: "complex reasoning intent" };
  if (opts.complexity === "simple" || t.trim().length <= 40)
    return { tier: "instant", reason: "short/simple intent" };
  return { tier: "everyday", reason: "default" };
}

export function tierAdjustment(cap, tier) {
  switch (tier) {
    case "instant":
      return cap.speed * 2.5 + (cap.tier === "cheap-fast" ? 6 : 0)
        - Math.max(0, cap.quality - 3.7) * 3;
    case "coding_agent":
      return cap.coding * 3 + cap.toolCalling * 1.5 + cap.quality * 2
        + (cap.tier === "strongest" ? 5 : 0) - (cap.coding < 3.5 ? 10 : 0);
    case "deep_reasoning":
      return cap.reasoning * 3 + cap.quality * 3
        + (cap.tier === "strongest" ? 6 : 0) - (cap.quality < 3.8 ? 10 : 0);
    case "multimodal_docs":
      return cap.vision * 2 + cap.quality * 2
        + Math.min(5, (cap.contextWindow || 0) / 200000);
    default: // everyday
      return cap.quality * 1.5 + cap.speed * 0.8;
  }
}

// Quality-weighted Bayesian adjustment from observed evidence:
// success rate (Beta prior), latency, critic rubric, regenerate
// (negative) and ideal/teach (positive) feedback. Capped, evidence-
// scaled: few samples move routing only slightly.
export function bayesianAdjustment({ success = 0, errors = 0,
  avgLatencyMs = null, criticAvg = null, regenerate = 0,
  ideal = 0 } = {}) {
  const n = success + errors;
  const postMean = (success + 2) / (n + 4); // Beta(2,2) prior
  const evidence = Math.min(1, n / 20);
  let adj = (postMean - 0.5) * 12 * evidence;
  if (avgLatencyMs != null)
    adj += avgLatencyMs < 1500 ? 1.5 : avgLatencyMs > 8000 ? -2 : 0;
  if (criticAvg != null) adj += (criticAvg - 2.5) * 2;
  adj -= Math.min(4, regenerate * 1.5);
  adj += Math.min(4, ideal * 1.5);
  return Math.round(Math.max(-8, Math.min(8, adj)) * 100) / 100;
}
