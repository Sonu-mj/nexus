// NEXUS API - single-file Cloudflare Worker, intelligent multi-model router.
// Secrets (Worker Settings > Variables and secrets, type Secret): GEMINI_API_KEY, GROQ_API_KEY,
// OPENROUTER_API_KEY, COHERE_API_KEY, ZAI_API_KEY. Keys are never returned to clients or logged.
// Zero-cost guard: ONLY the verified-free models in CATALOG are callable. No paid fallback, ever.
// Catalog checked 2026-12-30 against provider free-tier docs (see FREE_TIER_LIMITS.md).
// Optional D1: bind env.DB (see schema.sql provider_usage) for durable usage; in-memory otherwise.

const PROVIDERS = {
  gemini:     { env: "GEMINI_API_KEY",     kind: "gemini", quotaReset: "midnight Pacific", quota: "free tier per-project RPM/RPD (AI Studio console)" },
  groq:       { env: "GROQ_API_KEY",       kind: "openai", endpoint: "https://api.groq.com/openai/v1/chat/completions", quotaReset: "daily (UTC)", quota: "free plan ~30 RPM / 1K RPD main models" },
  openrouter: { env: "OPENROUTER_API_KEY", kind: "openai", endpoint: "https://openrouter.ai/api/v1/chat/completions", quotaReset: "midnight UTC", quota: ":free models 20 RPM / 50 req/day at $0" },
  cohere:     { env: "COHERE_API_KEY",     kind: "cohere", endpoint: "https://api.cohere.com/v2/chat", quotaReset: "monthly", quota: "trial key 20 req/min/model, 1000 calls/month, non-commercial" },
  zai:        { env: "ZAI_API_KEY",        kind: "openai", endpoint: "https://api.z.ai/api/paas/v4/chat/completions", quotaReset: "console only", quota: "Flash models listed $0, limits console-only" },
};

// scores 0-5. free:true is the zero-cost allowlist; anything not listed is refused.
export const CATALOG = [
  { provider: "gemini", model: "gemini-2.5-flash", free: true, context: 1048576, scores: { reasoning: 5, coding: 4, vision: 5, tool: 5, speed: 3 } },
  { provider: "gemini", model: "gemini-2.5-flash-lite", free: true, context: 1048576, scores: { reasoning: 3, coding: 3, vision: 4, tool: 4, speed: 5 } },
  { provider: "groq", model: "openai/gpt-oss-120b", free: true, context: 131072, scores: { reasoning: 5, coding: 5, vision: 0, tool: 4, speed: 4 } },
  { provider: "groq", model: "openai/gpt-oss-20b", free: true, context: 131072, scores: { reasoning: 3, coding: 3, vision: 0, tool: 4, speed: 5 } },
  { provider: "openrouter", model: "openrouter/free", free: true, context: 200000, scores: { reasoning: 3, coding: 3, vision: 3, tool: 4, speed: 2 } },
  { provider: "openrouter", model: "nvidia/nemotron-3-ultra-550b-a55b:free", free: true, context: 1000000, scores: { reasoning: 4, coding: 4, vision: 0, tool: 4, speed: 2 } },
  { provider: "openrouter", model: "google/gemma-4-31b-it:free", free: true, context: 262144, scores: { reasoning: 3, coding: 3, vision: 4, tool: 3, speed: 2 } },
  { provider: "cohere", model: "command-a-03-2025", free: true, context: 256000, scores: { reasoning: 4, coding: 3, vision: 0, tool: 5, speed: 3 } },
  { provider: "cohere", model: "command-r7b-12-2024", free: true, context: 128000, scores: { reasoning: 2, coding: 3, vision: 0, tool: 4, speed: 5 } },
  { provider: "zai", model: "glm-4.7-flash", free: true, context: 200000, scores: { reasoning: 4, coding: 4, vision: 0, tool: 4, speed: 4 } },
  { provider: "zai", model: "glm-4.5-flash", free: true, context: 128000, scores: { reasoning: 3, coding: 3, vision: 0, tool: 4, speed: 4 } },
  { provider: "zai", model: "glm-4.6v-flash", free: true, context: 128000, scores: { reasoning: 3, coding: 2, vision: 5, tool: 2, speed: 3 } },
];

const MAX_PROMPT_CHARS = 24000;
const TIMEOUT_MS = 30000;
// usage keyed provider:model, per-isolate best effort; D1 binding makes it durable.
const usage = new Map();
function usageFor(provider, model) {
  const k = provider + ":" + model;
  if (!usage.has(k)) usage.set(k, { provider, model, requests: 0, success: 0, errors: 0, rateLimited: 0, tokensEst: 0, totalLatencyMs: 0, lastLatencyMs: null, lastError: null, cooldownUntil: 0, lastUsedAt: null });
  return usage.get(k);
}

export function classifyTask(text, requested) {
  if (requested && requested !== "auto") return requested;
  const t = String(text || "").toLowerCase();
  if (/\b(image|screenshot|photo|picture|vision|ocr|chart image|diagram)\b/.test(t)) return "vision";
  if (/\b(code|debug|function|bug|python|javascript|typescript|sql|api|script|program|regex|stack trace)\b/.test(t)) return "coding";
  if (/\b(tool|function call|agent|workflow|automate|browse|click|form)\b/.test(t)) return "tool";
  if (t.length > 8000) return "long_context";
  if (/\b(why|analyse|analyze|reason|plan|strategy|compare|evaluate|prove|logic|research|decision)\b/.test(t)) return "reasoning";
  if (t.length < 240 && /\b(classify|summarise|summarize|translate|extract|list|yes or no|quick)\b/.test(t)) return "fast";
  return "general";
}

const WEIGHTS = {
  reasoning:    { reasoning: 5, coding: 1, vision: 0, tool: 1, speed: 1 },
  coding:       { reasoning: 2, coding: 5, vision: 0, tool: 1, speed: 1 },
  vision:       { reasoning: 1, coding: 0, vision: 6, tool: 0, speed: 1 },
  tool:         { reasoning: 2, coding: 1, vision: 0, tool: 6, speed: 1 },
  fast:         { reasoning: 0, coding: 0, vision: 0, tool: 0, speed: 6 },
  long_context: { reasoning: 2, coding: 1, vision: 0, tool: 0, speed: 1 },
  general:      { reasoning: 3, coding: 2, vision: 0, tool: 1, speed: 2 },
};

export function rankModels(taskType, env, now = Date.now()) {
  const w = WEIGHTS[taskType] || WEIGHTS.general;
  return CATALOG
    .filter((m) => m.free)
    .filter((m) => taskType !== "vision" || m.scores.vision > 0)
    .map((m) => {
      const u = usageFor(m.provider, m.model);
      let score = Object.keys(w).reduce((s, k) => s + w[k] * (m.scores[k] || 0), 0);
      if (taskType === "long_context") score += Math.min(10, m.context / 100000);
      if (u.requests) score += (u.success / u.requests) * 4;           // proven reliability
      if (u.lastLatencyMs) score -= Math.min(4, u.lastLatencyMs / 4000); // observed latency
      const keyConfigured = Boolean(env && env[PROVIDERS[m.provider].env]);
      const cooling = u.cooldownUntil > now;
      return { ...m, score: Math.round(score * 10) / 10, keyConfigured, cooldown: cooling, cooldownUntil: cooling ? new Date(u.cooldownUntil).toISOString() : null };
    })
    .sort((a, b) => (b.keyConfigured - a.keyConfigured) || (a.cooldown - b.cooldown) || (b.score - a.score));
}

export function assertFree(provider, model) {
  const hit = CATALOG.find((m) => m.provider === provider && m.model === model && m.free);
  if (!hit) throw new Error("zero-cost guard blocked non-allowlisted model " + provider + ":" + model);
  if (provider === "openrouter" && model !== "openrouter/free" && !model.endsWith(":free"))
    throw new Error("zero-cost guard: OpenRouter free models only");
  return hit;
}

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const allowed = origin === "https://sonu-mj.github.io" || origin.startsWith("http://localhost") || origin.startsWith("http://127.0.0.1");
  return {
    "Access-Control-Allow-Origin": allowed ? origin : "https://sonu-mj.github.io",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Vary": "Origin",
  };
}
function json(request, body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...corsHeaders(request) } });
}

async function recordD1(env, u) {
  if (!env.DB) return;
  try {
    await env.DB.prepare(
      "INSERT INTO provider_usage (provider,model,requests,success,errors,rate_limited,tokens_est,total_latency_ms,last_error,cooldown_until,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?) " +
      "ON CONFLICT(provider,model) DO UPDATE SET requests=excluded.requests,success=excluded.success,errors=excluded.errors,rate_limited=excluded.rate_limited,tokens_est=excluded.tokens_est,total_latency_ms=excluded.total_latency_ms,last_error=excluded.last_error,cooldown_until=excluded.cooldown_until,updated_at=excluded.updated_at"
    ).bind(u.provider, u.model, u.requests, u.success, u.errors, u.rateLimited, u.tokensEst, u.totalLatencyMs, u.lastError, u.cooldownUntil, new Date().toISOString()).run();
  } catch { /* D1 optional; in-memory usage still reported */ }
}

async function callModel(entry, key, messages) {
  assertFree(entry.provider, entry.model);
  const p = PROVIDERS[entry.provider];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const started = Date.now();
  try {
    let res;
    if (p.kind === "gemini") {
      const text = messages.map((m) => m.role + ": " + m.content).join("\n\n");
      res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + entry.model + ":generateContent", {
        method: "POST", signal: ctrl.signal,
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({ contents: [{ parts: [{ text }] }] }),
      });
    } else {
      res = await fetch(p.endpoint, {
        method: "POST", signal: ctrl.signal,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
        body: JSON.stringify({ model: entry.model, messages }),
      });
    }
    const latencyMs = Date.now() - started;
    if (res.status === 429) {
      const retryAfter = Number(res.headers.get("Retry-After")) || 60;
      throw Object.assign(new Error("rate limited"), { status: 429, retryAfter, latencyMs });
    }
    if (!res.ok) throw Object.assign(new Error("provider HTTP " + res.status), { status: res.status, latencyMs });
    const data = await res.json();
    let text = "";
    if (p.kind === "gemini") text = data?.candidates?.[0]?.content?.parts?.map((x) => x.text || "").join("") || "";
    else if (p.kind === "cohere") text = data?.message?.content?.map((c) => c.text || "").join("") || "";
    else text = data?.choices?.[0]?.message?.content || "";
    if (!String(text).trim()) throw Object.assign(new Error("empty provider response"), { latencyMs });
    const tokensEst = data?.usage?.total_tokens || Math.ceil((messages.map((m) => m.content).join(" ").length + text.length) / 4);
    return { text, latencyMs, tokensEst, servedModel: data?.model || entry.model };
  } catch (err) {
    if (err.name === "AbortError") throw Object.assign(new Error("provider timeout " + TIMEOUT_MS + "ms"), { status: 504, latencyMs: Date.now() - started });
    if (!err.latencyMs) err.latencyMs = Date.now() - started;
    throw err;
  } finally { clearTimeout(timer); }
}

function providerStatus(env) {
  const now = Date.now();
  return Object.keys(PROVIDERS).map((id) => {
    const models = CATALOG.filter((m) => m.provider === id).map((m) => {
      const u = usageFor(id, m.model);
      return { model: m.model, context: m.context, scores: m.scores, cooldown: u.cooldownUntil > now,
        cooldownUntil: u.cooldownUntil > now ? new Date(u.cooldownUntil).toISOString() : null,
        usage: { requests: u.requests, success: u.success, errors: u.errors, rateLimited: u.rateLimited, tokensEst: u.tokensEst,
          avgLatencyMs: u.success ? Math.round(u.totalLatencyMs / u.success) : null, lastLatencyMs: u.lastLatencyMs, lastError: u.lastError, lastUsedAt: u.lastUsedAt } };
    });
    const anyCooling = models.some((m) => m.cooldown);
    return { id, keyConfigured: Boolean(env[PROVIDERS[id].env]), connection: env[PROVIDERS[id].env] ? "connected" : "not connected - no key",
      health: !env[PROVIDERS[id].env] ? "unknown" : anyCooling ? "cooldown" : "ok",
      quota: PROVIDERS[id].quota, quotaReset: PROVIDERS[id].quotaReset, models };
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request) });

    if (url.pathname === "/health" && request.method === "GET")
      return json(request, { ok: true, service: "nexus-api", zeroCostGuard: true, mode: "live-router", providers: providerStatus(env) });

    if (url.pathname === "/models" && request.method === "GET") {
      const taskType = classifyTask("", url.searchParams.get("task") || "auto") === "general" && !url.searchParams.get("task") ? "general" : (url.searchParams.get("task") || "general");
      return json(request, { ok: true, zeroCostGuard: true, taskType, catalog: CATALOG,
        ranked: rankModels(taskType, env).map(({ provider, model, score, keyConfigured, cooldown, cooldownUntil, context, scores }) =>
          ({ provider, model, score, keyConfigured, cooldown, cooldownUntil, context, scores })) });
    }

    if (url.pathname === "/chat" && request.method === "POST") {
      let body;
      try { body = await request.json(); } catch { return json(request, { ok: false, error: "invalid JSON" }, 400); }
      const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : (typeof body?.message === "string" ? body.message.trim() : "");
      // Full conversation is preserved verbatim across provider switches.
      const messages = Array.isArray(body?.messages) && body.messages.length
        ? body.messages.filter((m) => m && typeof m.content === "string")
            .map((m) => ({ role: m.role === "assistant" ? "assistant" : m.role === "system" ? "system" : "user", content: m.content.slice(0, MAX_PROMPT_CHARS) }))
        : prompt ? [{ role: "user", content: prompt.slice(0, MAX_PROMPT_CHARS) }] : [];
      if (!messages.length) return json(request, { ok: false, error: "prompt or messages required" }, 400);

      const taskType = classifyTask(messages.map((m) => m.content).join(" "), body?.taskType || "auto");
      let ranked = rankModels(taskType, env);
      if (body?.model) { // explicit model: allowlist or refuse, never silently pay
        const hit = CATALOG.find((m) => m.model === body.model);
        if (!hit) return json(request, { ok: false, error: "zero-cost guard blocked non-allowlisted model " + body.model }, 400);
        ranked = [ranked.find((m) => m.model === body.model), ...ranked.filter((m) => m.model !== body.model)];
      }
      const simulate429 = new Set(Array.isArray(body?.simulate?.rateLimitProviders) ? body.simulate.rateLimitProviders : []);
      const attempts = [];
      const startedAll = Date.now();
      for (const entry of ranked) {
        const key = env[PROVIDERS[entry.provider].env];
        if (!key) { attempts.push({ provider: entry.provider, model: entry.model, status: "skipped", error: "no key configured" }); continue; }
        const u = usageFor(entry.provider, entry.model);
        if (u.cooldownUntil > Date.now()) { attempts.push({ provider: entry.provider, model: entry.model, status: "skipped", error: "cooldown until " + new Date(u.cooldownUntil).toISOString() }); continue; }
        u.requests++; u.lastUsedAt = new Date().toISOString();
        try {
          if (simulate429.has(entry.provider)) // controlled test: no real request spent
            throw Object.assign(new Error("rate limited (simulated)"), { status: 429, retryAfter: 30, latencyMs: 0, simulated: true });
          const out = await callModel(entry, key, messages);
          u.success++; u.tokensEst += out.tokensEst; u.totalLatencyMs += out.latencyMs; u.lastLatencyMs = out.latencyMs; u.lastError = null;
          attempts.push({ provider: entry.provider, model: entry.model, status: "ok", latencyMs: out.latencyMs });
          await recordD1(env, u);
          return json(request, { ok: true, taskType, provider: entry.provider, model: entry.model, servedModel: out.servedModel,
            text: out.text, latencyMs: out.latencyMs, totalLatencyMs: Date.now() - startedAll, attempts,
            usage: providerStatus(env) });
        } catch (err) {
          u.errors++; u.lastLatencyMs = err.latencyMs ?? null; u.lastError = String(err?.message || err).slice(0, 160);
          if (err.status === 429) { u.rateLimited++; u.cooldownUntil = Date.now() + (err.retryAfter || 60) * 1000; }
          attempts.push({ provider: entry.provider, model: entry.model, status: err.status === 429 ? "rate_limited" : "error",
            latencyMs: err.latencyMs ?? null, error: u.lastError, simulated: Boolean(err.simulated),
            cooldownUntil: err.status === 429 ? new Date(u.cooldownUntil).toISOString() : null });
          await recordD1(env, u);
          // fall through to next ranked free model with same messages/context
        }
      }
      return json(request, { ok: false, taskType, error: "all free providers unavailable - checkpoint and retry after quota reset",
        attempts, usage: providerStatus(env) }, 503);
    }

    return json(request, { ok: false, error: "not found", routes: ["GET /health", "GET /models?task=coding", "POST /chat"] }, 404);
  },
};
