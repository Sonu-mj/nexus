// Instant-chat performance policy (pure, deterministic, Rs 0).
// Grill invariants: only verified-free catalog models are ever ranked
// (pending_live_test entries stay excluded from auto routing in
// rankModels, so qwen3.8-27b / gemini-helium cannot be speed-picked
// until a live test verifies them); TTFT failover only before the
// first token (never duplicate a partial reply); timing is measured,
// never invented.

export const TTFT_NORMAL_MS = 2000;
export const TTFT_HEAVY_MS = 7000;
export const ENRICHMENT_CAP_MS = 450;
export const SPEED_COOLDOWN_MS = 5 * 60 * 1000;

// Verified-free fast lane, fastest first. Pending-live-test models
// (groq qwen/qwen3.8-27b, gemini-helium) are deliberately absent:
// AGENTS.md zero-cost gate + pending exclusion win over speed wishes.
export const FAST_LANE = [
  ["groq", "openai/gpt-oss-20b"],
  ["gemini", "gemini-3.5-flash-lite"],
  ["nabh", "gpt-oss-20b"],
  ["cloudflare", "@cf/openai/gpt-oss-20b"],
  ["groq", "openai/gpt-oss-120b"],
  ["gemini", "gemini-3.6-flash"],
];

// Slow high-IQ routes: APEX / Forge / Research / explicitly complex
// multi-step coding or math only, never normal chat.
export const HEAVY_MODELS = new Set([
  "openrouter:z-ai/glm-5.3:free",
  "openrouter:nvidia/nemotron-3-ultra-550b-a55b:free",
  "openrouter:nvidia/nemotron-3-ultra:free",
  "gemini:gemini-4-hydrogen",
  "cloudflare:@cf/nvidia/nemotron-3-ultra-550b-a55b-fp8-fast",
  "nvidia:nvidia/nemotron-3-ultra-550b-a55b",
]);

export function isHeavyMode({ mode, deep, forge, research } = {}) {
  return deep === true || forge === true || research === true ||
    ["apex", "forge", "research"].includes(String(mode || "").toLowerCase());
}

export function heavyAllowed({ mode, deep, forge, research,
  complexity, taskType, promptText } = {}) {
  if (isHeavyMode({ mode, deep, forge, research })) return true;
  if (complexity !== "complex") return false;
  // Explicitly complex multi-step coding/math only.
  return ["coding", "reasoning"].includes(taskType) &&
    /\b(multi[- ]step|architecture|prove|proof|derive|optimi[sz]e|refactor|debug|algorithm|complexity)\b/i
      .test(String(promptText || ""));
}

export function ttftDeadlineMs(opts = {}) {
  return isHeavyMode(opts) || heavyAllowed(opts)
    ? TTFT_HEAVY_MS : TTFT_NORMAL_MS;
}

// Score adjustment applied inside rankModels. Normal chat: fast lane
// boosted in order, heavy models pushed below every fast option.
// Heavy-allowed turns: no speed distortion (quality ranking stands).
export function speedAdjustment(entry, opts = {}) {
  if (opts.explicitModel) return 0; // owner choice wins
  const key = entry.provider + ":" + entry.model;
  if (heavyAllowed(opts))
    return HEAVY_MODELS.has(key) ? 4 : 0;
  const idx = FAST_LANE.findIndex(([p, m]) =>
    p === entry.provider && m === entry.model);
  if (idx >= 0) return 60 - idx * 8;
  if (HEAVY_MODELS.has(key)) return -80;
  // Capable-model floor: tiny/weak reasoning models sit below every
  // capable verified-free option, so TTFT failover never silently
  // degrades to a contextless robotic small model. Pending-live-test
  // models (qwen3.8-27b/helium/hydrogen) stay excluded by rankModels
  // until verified; the floor uses verified capable models only.
  if ((entry.scores?.reasoning || 0) < 3) return -40;
  // Other verified-free models: mild speed preference only.
  return Math.min(6, Math.max(0, (entry.scores?.speed || 0) - 3) * 3);
}

// Reranker/embedding enrichment is conditional, never every turn.
export function rerankWanted({ candidates = 0, hasFiles = false,
  mode, deep } = {}) {
  if (isHeavyMode({ mode, deep })) return candidates > 1;
  if (hasFiles) return candidates > 1;
  return candidates > 6;
}

// Race optional enrichment against a hard cap; on timeout proceed
// with the fallback instead of stalling the LLM call. The losing
// promise is left to settle (read-only enrichment only).
export async function withCap(promise, ms = ENRICHMENT_CAP_MS,
  fallback = null) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve(promise).catch(() => fallback),
      new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), ms); }),
    ]);
  } finally { clearTimeout(timer); }
}

export function timingSummary(t = {}) {
  const ms = (v) => v == null ? null : Math.max(0, Math.round(v));
  return {
    prefetchMs: ms(t.prefetchMs), groundingMs: ms(t.groundingMs) ?? 0,
    ttftMs: ms(t.ttftMs), streamMs: ms(t.streamMs),
    totalMs: ms(t.totalMs), provider: t.provider || null,
    model: t.model || null,
    fastFailoverCount: t.fastFailoverCount || 0,
    historyTurnsSent: t.historyTurnsSent ?? null,
    fastPathHit: Boolean(t.fastPathHit),
    fallbackReason: t.fallbackReason || null,
  };
}

export function formatTiming(t = {}) {
  const s = timingSummary(t);
  const part = (label, v) => v == null ? null : `${label} ${v}ms`;
  return [part("Prep", s.prefetchMs), part("Grounding", s.groundingMs || null),
    part("First token", s.ttftMs),
    s.totalMs == null ? null
      : `Total ${s.totalMs >= 1000 ? (s.totalMs / 1000).toFixed(1) + "s" : s.totalMs + "ms"}`,
    s.fastFailoverCount ? `Failovers ${s.fastFailoverCount}` : null,
    s.historyTurnsSent != null ? `History ${s.historyTurnsSent} turns` : null,
    s.fastPathHit ? "Fast-path" : null,
    s.fallbackReason ? `Fallback: ${s.fallbackReason}` : null]
    .filter(Boolean).join(" · ");
}

// Normal chat output budget: the 9.5s live turn had Prep 286ms, so
// generation itself dominated. No provider payload carried a max-token
// cap, letting reasoning models think/generate unbounded. Cap by turn
// kind; explicit long-form/code requests and APEX keep headroom.
export function outputBudget({ mode, deep, forge, research, complexity,
  taskType, promptText } = {}) {
  const t = String(promptText || "");
  if (isHeavyMode({ mode, deep, forge, research })) return 4096;
  if (/\b(detailed|in[- ]depth|comprehensive|full|complete|long|essay|report|article|write (a|the) (code|program|script|function|app))\b/i.test(t) ||
      taskType === "coding") return 2048;
  if (complexity === "complex") return 1536;
  if (complexity === "simple") return 512;
  return 1024;
}
export function reasoningEffortFor(opts = {}) {
  return isHeavyMode(opts) || heavyAllowed(opts) ? "medium" : "low";
}
