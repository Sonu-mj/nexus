// Exact usage extraction per provider shape; char/4 estimated only
// when provider omits usage, always labelled.
export function extractUsage(provider, data, { inputText = "",
  outputText = "" } = {}) {
  const u = data?.usage || {};
  let input = null, output = null;
  if (data?.usageMetadata) { // Gemini
    input = data.usageMetadata.promptTokenCount;
    output = data.usageMetadata.candidatesTokenCount;
  } else if (u.prompt_tokens != null || u.completion_tokens != null) {
    input = u.prompt_tokens; output = u.completion_tokens;
  } else if (u.input_tokens != null || u.output_tokens != null) {
    input = u.input_tokens; output = u.output_tokens;
  } else if (data?.usage?.promptTokenCount != null) {
    input = data.usage.promptTokenCount;
    output = data.usage.candidatesTokenCount;
  }
  if (input != null || output != null) {
    const i = Number(input) || 0, o = Number(output) || 0;
    return { inputTokens: i, outputTokens: o,
      totalTokens: Number(u.total_tokens || data?.usageMetadata
        ?.totalTokenCount) || i + o, accuracy: "exact" };
  }
  const i = Math.ceil(String(inputText).length / 4);
  const o = Math.ceil(String(outputText).length / 4);
  return { inputTokens: i, outputTokens: o, totalTokens: i + o,
    accuracy: "estimated" };
}
export function parseRateLimitHeaders(headers = {}) {
  const get = k => headers[k] ?? headers[k.toLowerCase()] ?? null;
  const num = v => v == null || v === "" ? null
    : Number(String(v).replace(/[^0-9.]/g, "")) || null;
  const resetRaw = get("x-ratelimit-reset-requests") ??
    get("x-ratelimit-reset-tokens") ?? get("x-ratelimit-reset");
  let resetAt = null;
  if (resetRaw) {
    const n = Number(resetRaw);
    if (Number.isFinite(n) && n > 1e9)
      resetAt = new Date(n * 1000).toISOString();
    else if (Number.isFinite(n) && n > 0)
      resetAt = new Date(Date.now() + n * 1000).toISOString();
    else { const d = new Date(resetRaw);
      if (!Number.isNaN(d.getTime())) resetAt = d.toISOString(); }
  }
  const retry = num(get("retry-after"));
  if (!resetAt && retry)
    resetAt = new Date(Date.now() + retry * 1000).toISOString();
  return { remainingRequests: num(get("x-ratelimit-remaining-requests")),
    limitRequests: num(get("x-ratelimit-limit-requests")),
    remainingTokens: num(get("x-ratelimit-remaining-tokens")),
    limitTokens: num(get("x-ratelimit-limit-tokens")),
    resetAt, retryAfterSec: retry,
    hasData: [get("x-ratelimit-remaining-requests"),
      get("x-ratelimit-remaining-tokens"), retry].some(v => v != null) };
}
export function usageSummary(rows = [], snapshots = []) {
  const byModel = new Map();
  let totalTokens = 0, requests = 0;
  for (const r of rows) {
    totalTokens += r.total_tokens || r.totalTokens || 0; requests++;
    const k = r.provider + "/" + r.model;
    const a = byModel.get(k) || { provider: r.provider, model: r.model,
      requests: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0,
      exact: 0, estimated: 0 };
    a.requests++; a.inputTokens += r.input_tokens || 0;
    a.outputTokens += r.output_tokens || 0;
    a.totalTokens += r.total_tokens || 0;
    if ((r.source_accuracy || r.accuracy) === "exact") a.exact++;
    else a.estimated++;
    byModel.set(k, a);
  }
  return { totalTokens, requests,
    activeProviders: new Set(rows.map(r => r.provider)).size,
    byModel: [...byModel.values()].sort((a, b) =>
      b.totalTokens - a.totalTokens),
    snapshots };
}
