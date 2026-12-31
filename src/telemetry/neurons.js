// Workers AI neuron estimate + daily guard. Rates are ESTIMATES for
// budgeting (labelled), daily free allocation 10,000 resets 00:00 UTC
// = 05:30 IST. Soft guard 80%, hard skip 95% -> route other free APIs.
export const NEURON_DAILY_LIMIT = 10000;
// Approx neurons per 1k tokens (input+output), size-scaled estimate.
const RATES = [
  [/gpt-oss-120b|nemotron-3-ultra|llama-4-scout/, 90],
  [/gemma-4-26b|qwen3\.8-27b|qwen2\.5-coder-32b/, 55],
  [/glm-4\.7-flash|gpt-oss-20b|mistral-small/, 35],
  [/bge-reranker/, 8],
  [/moondream/, 45],
  [/granite|llama-3\.2/, 18],
];
export function estimateNeurons(model, inputTokens = 0,
  outputTokens = 0) {
  const rate = (RATES.find(([re]) => re.test(String(model || ""))) ||
    [null, 30])[1];
  return Math.round(((inputTokens + outputTokens) / 1000) * rate * 10) / 10;
}
export function neuronGuard(usedToday, limit = NEURON_DAILY_LIMIT) {
  const pct = limit ? usedToday / limit : 1;
  return { used: usedToday, limit, pct: Math.round(pct * 1000) / 10,
    level: pct >= 0.95 ? "hard-skip" : pct >= 0.8 ? "soft-guard" : "ok",
    skipWorkersAI: pct >= 0.95, warn: pct >= 0.8 };
}
export function nextNeuronReset(now = new Date()) {
  const reset = new Date(Date.UTC(now.getUTCFullYear(),
    now.getUTCMonth(), now.getUTCDate() + 1));
  return { resetAtUtc: reset.toISOString(),
    resetAtIst: "05:30 IST",
    countdownMs: reset.getTime() - now.getTime() };
}
