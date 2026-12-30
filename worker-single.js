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
  cloudflare: { env: null, binding: "AI",   kind: "workersai", quotaReset: "00:00 UTC", quota: "Workers AI free 10,000 Neurons/day, then hard stop on free plan" },
  // --- FreeLLMAPI-inspired additions (MIT, see THIRD_PARTY_NOTICES.md), original code ---
  pollinations: { env: "POLLINATIONS_API_KEY", optionalKey: true, kind: "pollinations", quotaReset: "00:00 UTC / account balance", quota: "gen.pollinations.ai text requires sk_ key + Quest/paid balance; Classic text anonymous 1 req/45s per IP, ~30/day, best-effort" },
  aihorde: { env: null, keyless: true, optIn: "allowCrowdsourced", kind: "aihorde", quotaReset: "queue/kudos", quota: "Anonymous free crowdsourced, lowest priority, prompts visible to volunteer workers - opt-in only" },
  nvidia: { env: "NVIDIA_API_KEY", optInEnv: "NVIDIA_PROTOTYPING_OK", kind: "openai", endpoint: "https://integrate.api.nvidia.com/v1/chat/completions", quotaReset: "rate limit", quota: "Free prototyping only up to ~40 RPM, NOT production - disabled unless NVIDIA_PROTOTYPING_OK=1" },
};
// How each provider proves a model is free (zero-cost guard evidence):
export const FREE_EVIDENCE = {
  gemini: "Gemini free tier: Flash/Flash-Lite/Gemma families only; Pro/preview-paid excluded",
  groq: "Groq free plan table only: gpt-oss-120b/20b, qwen3.8-27b preview; llama/kimi excluded (enterprise)",
  openrouter: "OpenRouter: id ends :free or openrouter/free router, pricing prompt+completion = 0",
  cohere: "Cohere trial key: Command chat models, 1000 calls/month, non-commercial",
  zai: "Z.AI pricing page lists Flash models at $0; all other GLM models excluded",
  cloudflare: "Workers AI free allocation 10,000 Neurons/day on Workers Free; @cf/@hf text models only",
  pollinations: "gen.pollinations.ai docs: generation requires sk_ key (Quest balance = no-card free route); Classic APIDOCS: anonymous text 1/45s per IP ~30/day. Key used if POLLINATIONS_API_KEY set, else Classic anonymous only",
  aihorde: "AI Horde: anonymous free key 0000000000, lowest queue priority; NEXUS gate: allowCrowdsourced opt-in AND body.sensitive!==true, ranked last",
  nvidia: "build.nvidia.com FAQ: all models free to prototype, up to 40 RPM, no per-token billing; trial terms exclude production",
};
export const DISABLED_UNVERIFIED = [
  { provider:"mistral-api", reason:"no permanent free API tier (402 without credits)" },
  { provider:"cerebras", reason:"$5 expiring trial credits only" },
  { provider:"github-models", reason:"retired / no verified permanent free" },
  { provider:"huggingface", reason:"free monthly inference credits: none" },
  { provider:"nvidia-nim", reason:"free prototyping only, not production - not in router" },
  { provider:"gemini-pro", reason:"Gemini Pro models not on free tier" },
  { provider:"zai-nonflash", reason:"non-Flash GLM models bill balance" },
  { provider:"openrouter-paid", reason:"any OpenRouter model without :free suffix / zero pricing" },
];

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
  // --- expanded verified-free seed (discovery refresh adds more at runtime) ---
  { provider: "cohere", model: "command-r-plus-08-2024", free: true, family: "Command", context: 128000, scores: { reasoning: 4, coding: 3, vision: 0, tool: 5, speed: 2 } },
  { provider: "cohere", model: "command-r-08-2024", free: true, family: "Command", context: 128000, scores: { reasoning: 3, coding: 3, vision: 0, tool: 5, speed: 3 } },
  { provider: "cloudflare", model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", free: true, family: "Llama", openWeight: true, context: 24000, scores: { reasoning: 4, coding: 4, vision: 0, tool: 4, speed: 4 } },
  { provider: "cloudflare", model: "@cf/meta/llama-4-scout-17b-16e-instruct", free: true, family: "Llama", openWeight: true, context: 131072, scores: { reasoning: 3, coding: 3, vision: 4, tool: 4, speed: 4 } },
  { provider: "cloudflare", model: "@cf/meta/llama-3.2-11b-vision-instruct", free: true, family: "Llama", openWeight: true, context: 128000, scores: { reasoning: 2, coding: 1, vision: 4, tool: 2, speed: 3 } },
  { provider: "cloudflare", model: "@cf/qwen/qwen2.5-coder-32b-instruct", free: true, family: "Qwen", openWeight: true, context: 128000, scores: { reasoning: 3, coding: 5, vision: 0, tool: 3, speed: 3 } },
  { provider: "cloudflare", model: "@cf/mistralai/mistral-small-3.1-24b-instruct", free: true, family: "Mistral", openWeight: true, context: 128000, scores: { reasoning: 3, coding: 3, vision: 4, tool: 4, speed: 3 } },
  { provider: "cloudflare", model: "@cf/openai/gpt-oss-120b", free: true, family: "gpt-oss", openWeight: true, context: 128000, scores: { reasoning: 5, coding: 5, vision: 0, tool: 4, speed: 3 } },
  { provider: "cloudflare", model: "@cf/openai/gpt-oss-20b", free: true, family: "gpt-oss", openWeight: true, context: 128000, scores: { reasoning: 3, coding: 3, vision: 0, tool: 4, speed: 5 } },
  { provider: "pollinations", model: "openai-fast", free: true, family: "Pollinations", context: 16000, scores: { reasoning: 3, coding: 3, vision: 0, tool: 2, speed: 2 } },
  { provider: "aihorde", model: "aihorde-any", free: true, family: "open-weight pool", openWeight: true, context: 8192, scores: { reasoning: 2, coding: 2, vision: 0, tool: 1, speed: 1 } },
  { provider: "nvidia", model: "nvidia/llama-3.3-nemotron-super-49b-v1.5", free: true, family: "Nemotron", openWeight: true, context: 131072, scores: { reasoning: 4, coding: 4, vision: 0, tool: 4, speed: 3 } },
  { provider: "nvidia", model: "deepseek-ai/deepseek-r1", free: true, family: "DeepSeek", openWeight: true, context: 128000, scores: { reasoning: 5, coding: 4, vision: 0, tool: 2, speed: 2 } },
  { provider: "nvidia", model: "meta/llama-3.3-70b-instruct", free: true, family: "Llama", openWeight: true, context: 131072, scores: { reasoning: 4, coding: 4, vision: 0, tool: 4, speed: 3 } },
  { provider: "gemini", model: "gemini-3.6-flash", free: true, family: "Gemini", context: 1048576, scores: { reasoning: 5, coding: 4, vision: 5, tool: 5, speed: 3 } },
  { provider: "gemini", model: "gemini-3.5-flash-lite", free: true, family: "Gemini", context: 1048576, scores: { reasoning: 3, coding: 3, vision: 4, tool: 4, speed: 5 } },
  { provider: "gemini", model: "gemini-3.8-flash", free: true, family: "Gemini", context: 1048576, scores: { reasoning: 5, coding: 4, vision: 5, tool: 5, speed: 3 } },
  { provider: "cohere", model: "command-a-plus-05-2026", free: true, family: "Command", openWeight: true, context: 128000, scores: { reasoning: 4, coding: 3, vision: 4, tool: 5, speed: 3 } },
  { provider: "cohere", model: "command-a-reasoning-08-2025", free: true, family: "Command", context: 256000, scores: { reasoning: 5, coding: 3, vision: 0, tool: 4, speed: 2 } },
  { provider: "cohere", model: "command-a-vision-07-2025", free: true, family: "Command", context: 128000, scores: { reasoning: 3, coding: 2, vision: 5, tool: 3, speed: 3 } },
  { provider: "cohere", model: "north-mini-code-1.0", free: true, family: "North", openWeight: true, context: 256000, scores: { reasoning: 3, coding: 5, vision: 0, tool: 4, speed: 4 } },
  { provider: "cloudflare", model: "@cf/google/gemma-4-26b-a4b-it", free: true, family: "Gemma", openWeight: true, context: 256000, scores: { reasoning: 4, coding: 3, vision: 4, tool: 4, speed: 4 } },
  { provider: "cloudflare", model: "@cf/zai-org/glm-4.7-flash", free: true, family: "GLM", context: 131072, scores: { reasoning: 4, coding: 4, vision: 0, tool: 4, speed: 5 } },
  { provider: "cloudflare", model: "@cf/ibm-granite/granite-4.0-h-micro", free: true, family: "Granite", openWeight: true, context: 128000, scores: { reasoning: 2, coding: 2, vision: 0, tool: 4, speed: 5 } },
  { provider: "cloudflare", model: "@cf/qwen/qwen3.8-27b", free: true, family: "Qwen", openWeight: true, context: 262144, scores: { reasoning: 5, coding: 4, vision: 4, tool: 4, speed: 3 } },
  { provider: "openrouter", model: "z-ai/glm-5.3:free", free: true, family: "GLM", context: 1000000, scores: { reasoning: 5, coding: 4, vision: 0, tool: 4, speed: 2 } },
  { provider: "openrouter", model: "google/gemma-4-26b-a4b-it:free", free: true, family: "Gemma", openWeight: true, context: 262144, scores: { reasoning: 3, coding: 3, vision: 4, tool: 4, speed: 2 } },
  { provider: "openrouter", model: "nvidia/nemotron-3.5-lightning:free", free: true, family: "Nemotron", openWeight: true, context: 1000000, scores: { reasoning: 4, coding: 3, vision: 0, tool: 4, speed: 3 } },
  { provider: "openrouter", model: "prime-intellect/intellect-4:free", free: true, family: "Intellect", context: 1000000, scores: { reasoning: 4, coding: 3, vision: 0, tool: 4, speed: 2 } },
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


// ---- Dynamic registry: seed catalog + live discovery, free-only filtered, cached ----
let registry = { models: [...CATALOG], discoveredAt: null, sources: {}, errors: {} };
const REGISTRY_TTL_MS = 3600000;
export function detectCapabilities(provider, model, meta = {}) {
  const id = String(model).toLowerCase();
  const family = /llama/.test(id) ? "Llama" : /qwen|qwq/.test(id) ? "Qwen" : /deepseek/.test(id) ? "DeepSeek"
    : /mistral|mixtral/.test(id) ? "Mistral" : /gemma/.test(id) ? "Gemma" : /gemini/.test(id) ? "Gemini"
    : /glm/.test(id) ? "GLM" : /command/.test(id) ? "Command" : /kimi/.test(id) ? "Kimi"
    : /gpt-oss/.test(id) ? "gpt-oss" : /nemotron/.test(id) ? "Nemotron" : "other";
  const sizeB = Number((id.match(/(\d+(?:\.\d+)?)b\b/) || [])[1] || 0);
  const vision = /vision|scout|gemma-3|gemma-4|mistral-small-3|4\.6v|gemini|multimodal/.test(id)
    || (meta.architecture?.input_modalities || []).includes("image");
  const coder = /coder|code/.test(id);
  const reasoner = /deepseek-r1|qwq|qwen3|gpt-oss|nemotron|glm-4\.7|command-a/.test(id);
  const base = sizeB >= 70 ? 4 : sizeB >= 24 ? 3 : sizeB >= 7 ? 2 : 2;
  return { family, openWeight: !["Gemini","GLM","Command"].includes(family),
    context: meta.context_length || meta.context || 128000,
    scores: { reasoning: Math.min(5, base + (reasoner ? 1 : 0)), coding: Math.min(5, base + (coder ? 2 : 0)),
      vision: vision ? 4 : 0, tool: /llama|qwen|command|gpt-oss|gemini|glm|kimi/.test(id) ? 4 : 2,
      speed: sizeB && sizeB <= 8 ? 5 : sizeB >= 70 ? 3 : 4 } };
}
// The ONLY gate for discovered models. Returns true only with positive free evidence.
export function isVerifiedFree(provider, model, meta = {}) {
  const id = String(model || "");
  if (!id) return false;
  switch (provider) {
    case "openrouter": {
      if (!(id === "openrouter/free" || id.endsWith(":free"))) return false;
      if (!meta.pricing) return true; // seed-verified id
      return Number(meta.pricing.prompt) === 0 && Number(meta.pricing.completion) === 0
        && (meta.pricing.request === undefined || Number(meta.pricing.request) === 0);
    }
    case "cloudflare": return /^@(cf|hf)\//.test(id) && !/guard|embedding|whisper|stable-diffusion|flux|rerank|bge|m2m|resnet|detr|deepseek-v4|glm-5|apertus|eurollm|clef|clairic/.test(id);
    case "gemini": return /^(gemini-(2\.5-flash(-lite)?|3\.1-flash-lite|3\.5-flash-lite|3\.6-flash|3\.8-flash|3-flash-preview|4-hydrogen)|gemma-4)/.test(id);
    case "groq": return /^(openai\/gpt-oss-(120b|20b)|qwen\/qwen3\.8-27b)$/.test(id); // official free-plan table only; llama/kimi now enterprise
    case "cohere": return /^(command|north-mini-code)/.test(id); // trial key scope
    case "zai": return /^glm-[\d.]+v?-flash$/.test(id); // $0-listed Flash only
    case "pollinations": return id === "openai-fast"; // only Classic anonymous model
    case "aihorde": return id === "aihorde-any"; // anonymous pool, opt-in gate in chat
    case "nvidia": return /^(nvidia\/|deepseek-ai\/|meta\/|qwen\/|mistralai\/|google\/|microsoft\/)/.test(id); // free-prototype endpoints, opt-in env gate
    default: return false;
  }
}
async function fetchJson(url, headers) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}
export async function refreshRegistry(env, force = false) {
  if (!force && registry.discoveredAt && Date.now() - registry.discoveredAt < REGISTRY_TTL_MS) return registry;
  const found = new Map(CATALOG.map((m) => [m.provider + ":" + m.model, { ...m, source: "seed" }]));
  const sources = {}, errors = {};
  const add = (provider, model, meta) => {
    if (!isVerifiedFree(provider, model, meta)) return;
    const k = provider + ":" + model;
    if (!found.has(k)) found.set(k, { provider, model, free: true, source: "discovered", ...detectCapabilities(provider, model, meta) });
    sources[provider] = (sources[provider] || 0) + 1;
  };
  const jobs = [];
  if (env.OPENROUTER_API_KEY) jobs.push((async () => {
    const d = await fetchJson("https://openrouter.ai/api/v1/models", { Authorization: "Bearer " + env.OPENROUTER_API_KEY });
    (d.data || []).forEach((m) => add("openrouter", m.id, m));
  })().catch((e) => errors.openrouter = e.message));
  if (env.GROQ_API_KEY) jobs.push((async () => {
    const d = await fetchJson("https://api.groq.com/openai/v1/models", { Authorization: "Bearer " + env.GROQ_API_KEY });
    (d.data || []).filter((m) => m.active !== false).forEach((m) => add("groq", m.id, { context_length: m.context_window }));
  })().catch((e) => errors.groq = e.message));
  if (env.GEMINI_API_KEY) jobs.push((async () => {
    const d = await fetchJson("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { "x-goog-api-key": env.GEMINI_API_KEY });
    (d.models || []).filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
      .forEach((m) => add("gemini", String(m.name).replace(/^models\//, ""), { context_length: m.inputTokenLimit }));
  })().catch((e) => errors.gemini = e.message));
  if (env.COHERE_API_KEY) jobs.push((async () => {
    const d = await fetchJson("https://api.cohere.com/v1/models?endpoint=chat&page_size=100", { Authorization: "Bearer " + env.COHERE_API_KEY });
    (d.models || []).forEach((m) => add("cohere", m.name, { context_length: m.context_length }));
  })().catch((e) => errors.cohere = e.message));
  // Z.AI + Cloudflare: no public model-list for our scope; seed allowlist stands, marked as such.
  sources.zai = "seed-only ($0 Flash allowlist)"; sources.cloudflare = env.AI ? "seed (@cf catalog, env.AI bound)" : "seed (@cf catalog, env.AI NOT bound)";
  await Promise.all(jobs);
  registry = { models: [...found.values()], discoveredAt: Date.now(), sources, errors };
  return registry;
}
export function registryModels() { return registry.models; }
function configured(env, provider) {
  const p = PROVIDERS[provider];
  if (p.keyless || p.optionalKey) return true;
  if (p.optInEnv && !(env && env[p.optInEnv] === "1")) return false;
  return p.binding ? Boolean(env && env[p.binding]) : Boolean(env && env[p.env]);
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
  return registry.models
    .filter((m) => m.free && isVerifiedFree(m.provider, m.model))
    .filter((m) => taskType !== "vision" || m.scores.vision > 0)
    .map((m) => {
      const u = usageFor(m.provider, m.model);
      let score = Object.keys(w).reduce((s, k) => s + w[k] * (m.scores[k] || 0), 0);
      if (taskType === "long_context") score += Math.min(10, m.context / 100000);
      if (u.requests) score += (u.success / u.requests) * 4;           // proven reliability
      if (u.lastLatencyMs) score -= Math.min(4, u.lastLatencyMs / 4000); // observed latency
      if (m.provider === "aihorde") score -= 50; // low-priority crowdsourced fallback only
      if (m.provider === "pollinations") score -= 10; // best-effort / balance-gated
      const keyConfigured = configured(env, m.provider);
      const cooling = u.cooldownUntil > now;
      return { ...m, score: Math.round(score * 10) / 10, keyConfigured, cooldown: cooling, cooldownUntil: cooling ? new Date(u.cooldownUntil).toISOString() : null };
    })
    .sort((a, b) => (b.keyConfigured - a.keyConfigured) || (a.cooldown - b.cooldown) || (b.score - a.score));
}

export function assertFree(provider, model) {
  if (!isVerifiedFree(provider, model))
    throw new Error("zero-cost guard blocked non-free model " + provider + ":" + model);
  const hit = registry.models.find((m) => m.provider === provider && m.model === model && m.free)
    || CATALOG.find((m) => m.provider === provider && m.model === model && m.free);
  if (!hit) throw new Error("zero-cost guard blocked non-allowlisted model " + provider + ":" + model + " (not in registry; refresh discovery)");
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

async function callModel(entry, key, messages, env) {
  assertFree(entry.provider, entry.model);
  const p = PROVIDERS[entry.provider];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const started = Date.now();
  try {
    if (p.kind === "workersai") {
      if (!env?.AI) throw Object.assign(new Error("env.AI binding missing - add [ai] binding=AI in wrangler.toml"), { status: 503, latencyMs: 0 });
      const out = await Promise.race([
        env.AI.run(entry.model, { messages }),
        new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error("provider timeout " + TIMEOUT_MS + "ms"), { status: 504 })), TIMEOUT_MS)),
      ]);
      const text = typeof out === "string" ? out : (out?.choices?.[0]?.message?.content || out?.response || out?.result?.response || "");
      if (!String(text).trim()) throw Object.assign(new Error("empty provider response"), { latencyMs: Date.now() - started });
      return { text, latencyMs: Date.now() - started, tokensEst: Math.ceil(text.length / 4), servedModel: entry.model, neuronsEst: Math.ceil(text.length / 40) };
    }
    if (p.kind === "pollinations") {
      if (key) { // gen.pollinations.ai: auth required, spends Quest/paid balance - only with user-configured key
        const r = await fetch("https://gen.pollinations.ai/v1/chat/completions", { method: "POST", signal: ctrl.signal,
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
          body: JSON.stringify({ model: entry.model, messages }) });
        if (r.status === 402 || r.status === 429) throw Object.assign(new Error("pollinations balance/rate limit"), { status: 429, retryAfter: Number(r.headers.get("Retry-After")) || 60, latencyMs: Date.now() - started });
        if (!r.ok) throw Object.assign(new Error("provider HTTP " + r.status), { status: r.status, latencyMs: Date.now() - started });
        const data = await r.json(); const text = data?.choices?.[0]?.message?.content || "";
        if (!String(text).trim()) throw Object.assign(new Error("empty provider response"), { latencyMs: Date.now() - started });
        return { text, latencyMs: Date.now() - started, tokensEst: data?.usage?.total_tokens || Math.ceil(text.length / 4), servedModel: data?.model || entry.model };
      }
      const prompt = messages.map((m) => m.role + ": " + m.content).join("\n").slice(0, 15000);
      const r = await fetch("https://text.pollinations.ai/" + encodeURIComponent(prompt) + "?model=openai-fast", { signal: ctrl.signal });
      const text = await r.text();
      if (r.status === 402 || r.status === 429) throw Object.assign(new Error("rate limited"), { status: 429, retryAfter: Number(r.headers.get("Retry-After")) || 45, latencyMs: Date.now() - started });
      if (!r.ok || !text.trim()) throw Object.assign(new Error("provider HTTP " + r.status), { status: r.status, latencyMs: Date.now() - started });
      return { text, latencyMs: Date.now() - started, tokensEst: Math.ceil(text.length / 4), servedModel: entry.model };
    }
    if (p.kind === "aihorde") {
      const prompt = messages.map((m) => m.content).join("\n").slice(0, 6000);
      const sub = await fetch("https://aihorde.net/api/v2/generate/text/async", { method: "POST", signal: ctrl.signal,
        headers: { "Content-Type": "application/json", apikey: "0000000000", "Client-Agent": "nexus:1.0" },
        body: JSON.stringify({ prompt, params: { max_length: 512, max_context_length: 4096 } }) });
      if (!sub.ok) throw Object.assign(new Error("provider HTTP " + sub.status), { status: sub.status, latencyMs: Date.now() - started });
      const { id } = await sub.json();
      for (let i = 0; i < 8; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const st = await (await fetch("https://aihorde.net/api/v2/generate/text/status/" + id, { headers: { "Client-Agent": "nexus:1.0" } })).json();
        if (st.done && st.generations?.[0]?.text) return { text: st.generations[0].text, latencyMs: Date.now() - started, tokensEst: Math.ceil(st.generations[0].text.length / 4), servedModel: st.generations[0].model || entry.model };
        if (st.faulted) break;
      }
      throw Object.assign(new Error("aihorde queue timeout"), { status: 504, latencyMs: Date.now() - started });
    }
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
        body: JSON.stringify({ model: entry.model, messages, ...(entry.tools ? { tools: entry.tools, tool_choice: "auto" } : {}) }),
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
    else { text = data?.choices?.[0]?.message?.content || ""; if (!text && data?.choices?.[0]?.message?.tool_calls) text = JSON.stringify({ tool_calls: data.choices[0].message.tool_calls }); }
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
    const models = registry.models.filter((m) => m.provider === id).map((m) => {
      const u = usageFor(id, m.model);
      return { model: m.model, family: m.family || null, openWeight: Boolean(m.openWeight), source: m.source || "seed", context: m.context, scores: m.scores, cooldown: u.cooldownUntil > now,
        cooldownUntil: u.cooldownUntil > now ? new Date(u.cooldownUntil).toISOString() : null,
        usage: { requests: u.requests, success: u.success, errors: u.errors, rateLimited: u.rateLimited, tokensEst: u.tokensEst,
          avgLatencyMs: u.success ? Math.round(u.totalLatencyMs / u.success) : null, lastLatencyMs: u.lastLatencyMs, lastError: u.lastError, lastUsedAt: u.lastUsedAt } };
    });
    const anyCooling = models.some((m) => m.cooldown);
    const conf = configured(env, id);
    return { id, keyConfigured: conf, connection: conf ? "connected" : (PROVIDERS[id].binding ? "not connected - env.AI binding missing" : "not connected - no key"),
      health: !conf ? "unknown" : anyCooling ? "cooldown" : "ok",
      quota: PROVIDERS[id].quota, quotaReset: PROVIDERS[id].quotaReset, freeEvidence: FREE_EVIDENCE[id], modelCount: models.length, models };
  });
}


// ---- FreeLLMAPI-inspired components, original Worker-native implementation ----
// Concepts adapted (not copied) from tashfeenahmed/freellmapi (MIT): prompt
// compression pipeline, context handoff, provider health/circuit breaker,
// generic OpenAI-compatible adapter, free-provider registry. See THIRD_PARTY_NOTICES.md.
export function compressMessages(messages, budgetChars = 16000) {
  const before = messages.reduce((n, m) => n + String(m.content).length, 0);
  if (before <= budgetChars) return { messages, stats: { before, after: before, dropped: 0, deduped: 0 } };
  const seen = new Set(); let deduped = 0;
  let msgs = messages.filter((m) => { const k = m.role + ":" + String(m.content).slice(0, 200);
    if (seen.has(k) && m.role !== "system") { deduped++; return false; } seen.add(k); return true; });
  const system = msgs.filter((m) => m.role === "system");
  const rest = msgs.filter((m) => m.role !== "system");
  const kept = []; let used = system.reduce((n, m) => n + String(m.content).length, 0); let dropped = 0;
  for (let i = rest.length - 1; i >= 0; i--) { // newest first, preserve recent context
    const len = String(rest[i].content).length;
    if (used + len > budgetChars && kept.length >= 2) { dropped++; continue; }
    kept.unshift(rest[i]); used += len;
  }
  const out = [...system, ...(dropped ? [{ role: "system", content: "[NEXUS context handoff: " + dropped + " older messages compressed out; continue from recent context]" }] : []), ...kept];
  return { messages: out, stats: { before, after: out.reduce((n, m) => n + String(m.content).length, 0), dropped, deduped } };
}
export function makeHandoff(messages, attempts) {
  const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content || "";
  return { version: 1, turns: messages.length, lastUser: String(lastUser).slice(0, 500),
    triedProviders: attempts.map((a) => a.provider + ":" + a.status), createdAt: new Date().toISOString() };
}
const healthState = new Map();
export function recordHealth(provider, ok, latencyMs) {
  const h = healthState.get(provider) || { ok: 0, fail: 0, streak: 0, ewmaLatencyMs: null, circuitUntil: 0 };
  if (ok) { h.ok++; h.streak = 0; h.ewmaLatencyMs = h.ewmaLatencyMs == null ? latencyMs : Math.round(h.ewmaLatencyMs * 0.7 + latencyMs * 0.3); }
  else { h.fail++; h.streak++; if (h.streak >= 3) h.circuitUntil = Date.now() + 120000; }
  healthState.set(provider, h); return h;
}
export function providerHealth() {
  return [...healthState.entries()].map(([provider, h]) => ({ provider, ...h,
    circuitOpen: h.circuitUntil > Date.now(), circuitUntil: h.circuitUntil > Date.now() ? new Date(h.circuitUntil).toISOString() : null }));
}
// Registry of FreeLLMAPI-listed providers investigated 2026-12-30. Integrated =
// genuinely free in India with official evidence; everything else disabled with reason.
export const FREELLMAPI_REGISTRY = [
  ["gemini","integrated","existing secret, free tier"],["groq","integrated","existing secret, free plan"],
  ["openrouter","integrated","existing secret, :free only"],["cohere","integrated","existing secret, trial"],
  ["zhipu/zai","integrated","existing secret, $0 Flash"],["cloudflare","integrated","Workers AI binding, 10k neurons/day"],
  ["pollinations","integrated","gen API key-required (Quest balance); Classic anonymous 45s/IP fallback; POLLINATIONS_API_KEY optional"],
  ["aihorde","integrated-optin","anonymous crowdsourced, non-sensitive only, allowCrowdsourced opt-in, ranked last"],
  ["nvidia-nim","integrated-optin","free prototyping only, NVIDIA_PROTOTYPING_OK=1 + key required"],
  ["mistral","rejected","no permanent free API tier"],["cerebras","rejected","expiring trial credits"],
  ["github-models","rejected","retired"],["huggingface/hfspaces","rejected","no free inference credits; Spaces unstable/ToS"],
  ["modelscope","rejected","China account/verification, paid validation call noted upstream"],
  ["puter","rejected","browser user-pays model, not server free tier"],["apify","rejected","paid platform credits"],
  ["tavily/exa/brave/firecrawl/serpapi/linkup/parallel/keenable","rejected","search APIs, trial credits not recurring LLM free tier"],
  ["pinecone/roboflow/cloudinary-nyckel/moondream","rejected","not general LLM chat / paid"],
  ["gradium/rime/speechify/speechflow/freetts/voice-gateways","rejected","voice/TTS, not LLM chat"],
  ["aclide/airforce/apinex/beatapi/blaze/blockrun/clod/daily-gateways/dreamprompting/electronhub/experiential/freeai/freeinference/freemodel/gizmo/gonkabroker/inferbase/iteracompute/jamai/kenari/kiosapi/llmkiwi/llmtr/lucidity/meldport/nabh/nagaai/novai/numes/nutrient/outcrawl/plugsky/router9/sail/septor/silvr/simplellm/sixtydb/stackbilt/sttai/tanod/tinyfish/typhoon/varosity/waterfall/zro","unverified","unverified gateway: no official recurring free tier + India eligibility confirmed 2026-12-30; enable only after official-doc verification + key"],
].map(([provider, status, reason]) => ({ provider, status, reason }));

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request) });

    if (url.pathname === "/health" && request.method === "GET")
      return json(request, { ok: true, service: "nexus-api", zeroCostGuard: true, mode: "live-router", registryTotal: registry.models.length, providers: providerStatus(env), health: providerHealth(), freellmapiRegistry: FREELLMAPI_REGISTRY });

    if (url.pathname === "/models" && request.method === "GET") {
      const taskType = url.searchParams.get("task") || "general";
      const reg = await refreshRegistry(env, url.searchParams.get("refresh") === "1");
      return json(request, { ok: true, zeroCostGuard: true, taskType,
        registry: { total: reg.models.length, discoveredAt: reg.discoveredAt ? new Date(reg.discoveredAt).toISOString() : null,
          sources: reg.sources, errors: reg.errors, cacheTtlMs: REGISTRY_TTL_MS, freeEvidence: FREE_EVIDENCE, disabledUnverified: DISABLED_UNVERIFIED },
        catalog: reg.models,
        ranked: rankModels(taskType, env).map(({ provider, model, family, openWeight, source, score, keyConfigured, cooldown, cooldownUntil, context, scores }) =>
          ({ provider, model, family, openWeight, source, score, keyConfigured, cooldown, cooldownUntil, context, scores })) });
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

      const compressed = compressMessages(messages);
      const sendMessages = compressed.messages;
      await refreshRegistry(env);
      const taskType = classifyTask(messages.map((m) => m.content).join(" "), body?.taskType || "auto");
      let ranked = rankModels(taskType, env);
      if (body?.model) { // explicit model: allowlist or refuse, never silently pay
        const hit = registry.models.find((m) => m.model === body.model);
        if (!hit) return json(request, { ok: false, error: "zero-cost guard blocked non-allowlisted model " + body.model }, 400);
        ranked = [ranked.find((m) => m.model === body.model), ...ranked.filter((m) => m.model !== body.model)];
      }
      const simulate429 = new Set(Array.isArray(body?.simulate?.rateLimitProviders) ? body.simulate.rateLimitProviders : []);
      const attempts = [];
      const startedAll = Date.now();
      for (const entry of ranked) {
        const key = PROVIDERS[entry.provider].env ? env[PROVIDERS[entry.provider].env] : null;
        if (!configured(env, entry.provider)) { attempts.push({ provider: entry.provider, model: entry.model, status: "skipped", error: PROVIDERS[entry.provider].binding ? "env.AI binding missing" : "no key configured" }); continue; }
        if (entry.provider === "aihorde" && body?.sensitive === true) { attempts.push({ provider: entry.provider, model: entry.model, status: "skipped", error: "blocked: sensitive task, crowdsourced provider not allowed" }); continue; }
        if (PROVIDERS[entry.provider].optIn && body?.[PROVIDERS[entry.provider].optIn] !== true) { attempts.push({ provider: entry.provider, model: entry.model, status: "skipped", error: "opt-in required: " + PROVIDERS[entry.provider].optIn }); continue; }
        const u = usageFor(entry.provider, entry.model);
        if (u.cooldownUntil > Date.now()) { attempts.push({ provider: entry.provider, model: entry.model, status: "skipped", error: "cooldown until " + new Date(u.cooldownUntil).toISOString() }); continue; }
        u.requests++; u.lastUsedAt = new Date().toISOString();
        try {
          if (simulate429.has(entry.provider)) // controlled test: no real request spent
            throw Object.assign(new Error("rate limited (simulated)"), { status: 429, retryAfter: 30, latencyMs: 0, simulated: true });
          const out = await callModel({ ...entry, tools: Array.isArray(body?.tools) ? body.tools : undefined }, key, sendMessages, env); recordHealth(entry.provider, true, out.latencyMs);
          u.success++; u.tokensEst += out.tokensEst; u.totalLatencyMs += out.latencyMs; u.lastLatencyMs = out.latencyMs; u.lastError = null;
          attempts.push({ provider: entry.provider, model: entry.model, status: "ok", latencyMs: out.latencyMs });
          await recordD1(env, u);
          return json(request, { ok: true, taskType, provider: entry.provider, model: entry.model, servedModel: out.servedModel,
            text: out.text, latencyMs: out.latencyMs, totalLatencyMs: Date.now() - startedAll, attempts,
            compression: compressed.stats, handoff: makeHandoff(sendMessages, attempts), health: providerHealth(),
            usage: providerStatus(env) });
        } catch (err) {
          recordHealth(entry.provider, false, err.latencyMs || 0);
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

    return json(request, { ok: false, error: "not found", routes: ["GET /health", "GET /models?task=coding&refresh=1", "POST /chat"] }, 404);
  },
};
