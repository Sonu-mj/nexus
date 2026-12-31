// Router domain: verified-free provider catalog. Zero-cost allowlist only;
// anything not listed here is refused. Secrets are named, never valued.
export const PROVIDERS = {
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
  freemodel: { env: "FREEMODEL_API_KEY", kind: "openai", endpoint: "https://freemodel.in/v1/chat/completions", quotaReset: "30-day cycle (manual Claim)", quota: "Free plan 1,000,000 tokens/30 days, 30 RPM, 400K TPM, no card; Telegram verification required" },
  nabh: { env: "NABH_API_KEY", kind: "openai", endpoint: "https://api.nabh.cloud/v1/chat/completions", quotaReset: "monthly", quota: "Free plan 50 credits on signup + 50/month, 5 RPM, 500/day, no card; GPT-OSS 20B only" },
  meldport: { env: "MELDPORT_API_KEY", kind: "openai", endpoint: "https://api.meldport.com/v1/chat/completions", quotaReset: "00:00 UTC on 1st of month", quota: "Eligible accounts 3,000,000 free tokens/month shared across :free models; wallet fallback MUST stay off on account and key" },
  jamai: { env: "JAMAI_API_KEY", kind: "openai", endpoint: "https://api.jamaibase.com/api/v1/chat/completions", quotaReset: "monthly", quota: "Free plan ELLM-hosted chat tokens/month shared per organization (3M reported), no card; PAT + X-PROJECT-ID required" },
  dreamprompting: { env: "DREAMPROMPTING_API_KEY", kind: "openai", disabled: true, disabledReason: "temporarily disabled 2026-12-31 after repeated HTTP 429 retests; secret kept, registry pending live test", endpoint: "https://dreamprompting.com/api/v1/chat/completions", quotaReset: "rolling 24h", quota: "Free account 5,000 requests + 500,000 tokens/24h, 100 req/min/IP, Google sign-in, no card" },
  waterfall: { env: "WATERFALL_API_KEY", kind: "openai", endpoint: "https://api.getwaterfall.org/v1/chat/completions", quotaReset: "community rate limits", quota: "Free Smart route, no card, no daily cap stated, 20 req/min, $0 credits; never switches to paid" },
  aclide: { env: "ACLIDE_API_KEY", kind: "responses", endpoint: "https://aclide.com/v1/responses", quotaReset: "5-hour session / week / month meters", quota: "Free EUR 0, no card, 1 API key, 20 RPM, API quota per 5h/week/month, max answer 8192 tokens, 3 images/request; at limit requests refused, nothing billed" },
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
  freemodel: "freemodel.in/docs/free-plan: 1M free tokens/30-day cycle, no card, only the six named free-plan models; premium models return upgrade_required on free accounts",
  nabh: "nabh.cloud/free-llm-api-india: Free Rs 0/mo, 50 credits signup + 50/month, no card, GPT-OSS 20B only on free plan; every other model blocked",
  meldport: "meldport.com/free-models: eligible accounts 3M free tokens/month shared across :free aliases, resets 00:00 UTC 1st; wallet fallback can bill if enabled on account+key, so NEXUS allows :free ids only and requires fallback off",
  jamai: "jamaibase.com/pricing: free plan ELLM-hosted model tokens/month, third-party models bill credits; NEXUS allows ellm/* chat ids only, PAT Bearer + X-PROJECT-ID (JAMAI_PROJECT_ID var)",
  dreamprompting: "dreamprompting.com/api-docs: base https://dreamprompting.com/api/v1, free key Google sign-in no card, 5000 req + 500K tokens/24h; NEXUS pins only documented free upstream ids, auto routing excluded (trial-credit routes in chain)",
  waterfall: "getwaterfall.org/pricing+dashboard 2026-12-31: Free Smart no card, 20 req/min, no daily cap stated, $0 credits, never switches to paid; NEXUS allows only waterfall/free-smart, bare auto and all paid ids blocked",
  aclide: "aclide.com/en/pricing+documentation: Free EUR 0 no card, 20 RPM, quota meters 5h/week/month, at limit refused nothing billed; API is Responses POST /v1/responses or Anthropic Messages POST /v1/messages (no Chat Completions), model name must stay exactly aclide (403/404 otherwise); NEXUS allows only model aclide via Responses",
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
  // gemini-2.5-flash(-lite) retired for this account: live 404 on 2026-12-30, removed from seed+gate.
  { provider: "gemini", model: "gemini-3.5-flash-lite", free: true, context: 1048576, scores: { reasoning: 3, coding: 3, vision: 4, tool: 4, speed: 5 } },
  { provider: "gemini", model: "gemini-3.6-flash", free: true, context: 1048576, scores: { reasoning: 5, coding: 4, vision: 5, tool: 5, speed: 3 } },
  { provider: "groq", model: "openai/gpt-oss-120b", free: true, context: 131072, scores: { reasoning: 5, coding: 5, vision: 0, tool: 4, speed: 4 } },
  { provider: "groq", model: "openai/gpt-oss-20b", free: true, context: 131072, reasoningEffort: "low", scores: { reasoning: 3, coding: 3, vision: 0, tool: 4, speed: 5 } },
  { provider: "groq", model: "qwen/qwen3.8-27b", free: true, pendingLiveTest: true, family: "Qwen", context: 131072, scores: { reasoning: 4, coding: 4, vision: 0, tool: 4, speed: 4 } },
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
  { provider: "cloudflare", model: "@cf/nvidia/nemotron-3-ultra-550b-a55b-fp8-fast", free: true, family: "Llama", openWeight: true, context: 24000, scores: { reasoning: 4, coding: 4, vision: 0, tool: 4, speed: 4 } },
  { provider: "cloudflare", model: "@cf/meta/llama-4-scout-17b-16e-instruct", free: true, family: "Llama", openWeight: true, context: 131072, scores: { reasoning: 3, coding: 3, vision: 4, tool: 4, speed: 4 } },
  { provider: "cloudflare", model: "@cf/meta/llama-3.2-11b-vision-instruct", free: true, family: "Llama", openWeight: true, context: 128000, scores: { reasoning: 2, coding: 1, vision: 4, tool: 2, speed: 3 } },
  { provider: "cloudflare", model: "@cf/qwen/qwen2.5-coder-32b-instruct", free: true, family: "Qwen", openWeight: true, context: 128000, scores: { reasoning: 3, coding: 5, vision: 0, tool: 3, speed: 3 } },
  { provider: "cloudflare", model: "@cf/mistralai/mistral-small-3.1-24b-instruct", free: true, family: "Mistral", openWeight: true, context: 128000, scores: { reasoning: 3, coding: 3, vision: 4, tool: 4, speed: 3 } },
  { provider: "cloudflare", model: "@cf/openai/gpt-oss-120b", free: true, family: "gpt-oss", openWeight: true, context: 128000, scores: { reasoning: 5, coding: 5, vision: 0, tool: 4, speed: 3 } },
  { provider: "cloudflare", model: "@cf/openai/gpt-oss-20b", free: true, family: "gpt-oss", openWeight: true, context: 128000, scores: { reasoning: 3, coding: 3, vision: 0, tool: 4, speed: 5 } },
  { provider: "pollinations", model: "openai-fast", free: true, family: "Pollinations", context: 16000, scores: { reasoning: 3, coding: 3, vision: 0, tool: 2, speed: 2 } },
  { provider: "aihorde", model: "aihorde-any", free: true, family: "open-weight pool", openWeight: true, context: 8192, scores: { reasoning: 2, coding: 2, vision: 0, tool: 1, speed: 1 } },
  { provider: "nvidia", model: "nvidia/nemotron-3.5-lightning-30b-a3b", free: true, family: "Nemotron", openWeight: true, context: 131072, scores: { reasoning: 4, coding: 4, vision: 0, tool: 4, speed: 3 } },
  { provider: "nvidia", model: "qwen/qwen4-35b-a3b", free: true, family: "DeepSeek", openWeight: true, context: 128000, scores: { reasoning: 5, coding: 4, vision: 0, tool: 2, speed: 2 } },
  { provider: "nvidia", model: "nvidia/nemotron-3-ultra-550b-a55b", free: true, family: "Llama", openWeight: true, context: 131072, scores: { reasoning: 4, coding: 4, vision: 0, tool: 4, speed: 3 } },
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
  // FreeModel free-plan seeds: only ids confirmed in official docs; discovery adds the rest of the six.
  { provider: "freemodel", model: "deepseek-v4.1-flash-1017", free: true, family: "DeepSeek", context: 1000000, scores: { reasoning: 4, coding: 4, vision: 4, tool: 4, speed: 4 } },
  { provider: "freemodel", model: "claude-haiku-5.5", free: true, family: "Claude", context: 1000000, scores: { reasoning: 3, coding: 4, vision: 4, tool: 4, speed: 5 } },
  // nabh free plan: GPT-OSS 20B is the only free-plan model; gate allows exactly this id.
  { provider: "nabh", model: "gpt-oss-20b", free: true, family: "gpt-oss", openWeight: true, context: 131072, scores: { reasoning: 3, coding: 3, vision: 0, tool: 4, speed: 5 } },
  // Meldport :free aliases only; discovery adds current eligible :free ids, paid ids blocked.
  { provider: "meldport", model: "mistral-medium-3.5:free", free: true, family: "Mistral", context: 262144, scores: { reasoning: 4, coding: 4, vision: 0, tool: 4, speed: 3 } },
  { provider: "meldport", model: "gpt-5.6-luna:free", free: true, family: "GPT", context: 272000, scores: { reasoning: 4, coding: 4, vision: 0, tool: 4, speed: 4 } },
  { provider: "meldport", model: "gpt-6-luna:free", free: true, family: "GPT", context: 262144, scores: { reasoning: 4, coding: 4, vision: 0, tool: 4, speed: 4 } },
  // DreamPrompting seeds removed while temporarily disabled (repeated 429); free gate + registry evidence kept for re-enable.
  { provider: "jamai", model: "ellm/Qwen/Qwen3.6-35B-A3B", free: true, family: "Qwen", openWeight: true, context: 262144, scores: { reasoning: 4, coding: 4, vision: 4, tool: 4, speed: 3 } },
  // ACLIDE: single routed model id "aclide" only (docs: keep name as-is); context unpublished, 128k seed estimate.
  // Waterfall: only free-smart route; context unpublished, 128k seed estimate, tool/vision unverified.
  { provider: "waterfall", model: "waterfall/free-smart", free: true, family: "Waterfall", context: 128000, scores: { reasoning: 3, coding: 3, vision: 0, tool: 2, speed: 3 } },
  { provider: "aclide", model: "aclide", free: true, family: "ACLIDE", context: 128000, scores: { reasoning: 4, coding: 4, vision: 3, tool: 4, speed: 3 } },
  // Accuracy Engine specialist refresh (owner-authorized, connected
  // providers only). pendingLiveTest: explicit Engine Room Test only,
  // excluded from auto routing until a live test passes. Exact owner IDs
  // kept even where a sibling seed id exists (zai-org vs zhipuai etc).
  { provider: "cloudflare", model: "@cf/zhipuai/glm-4.7-flash", free: true, pendingLiveTest: true, family: "GLM", context: 131072, scores: { reasoning: 4, coding: 4, vision: 0, tool: 4, speed: 5 } },
  { provider: "openrouter", model: "nvidia/nemotron-3-ultra:free", free: true, pendingLiveTest: true, family: "Nemotron", context: 1000000, scores: { reasoning: 5, coding: 4, vision: 0, tool: 4, speed: 2 } },
  { provider: "openrouter", model: "nvidia/nemotron-3.5-super-vl:free", free: true, pendingLiveTest: true, family: "Nemotron", context: 262144, scores: { reasoning: 4, coding: 3, vision: 5, tool: 3, speed: 2 } },
  { provider: "openrouter", model: "google/gemma-4-26b-a4b:free", free: true, pendingLiveTest: true, family: "Gemma", openWeight: true, context: 262144, scores: { reasoning: 4, coding: 3, vision: 4, tool: 4, speed: 3 } },
  // APEX refresh: connected providers only, pending_live_test.
  { provider: "gemini", model: "gemini-helium", free: true, pendingLiveTest: true, family: "Gemini", context: 1048576, scores: { reasoning: 4, coding: 4, vision: 4, tool: 4, speed: 4 } },
  { provider: "gemini", model: "gemini-4-hydrogen", free: true, pendingLiveTest: true, family: "Gemini", context: 1048576, scores: { reasoning: 5, coding: 5, vision: 5, tool: 5, speed: 3 } },
  { provider: "openrouter", model: "scaledown/toolcall:free", free: true, pendingLiveTest: true, family: "Scaledown", context: 128000, scores: { reasoning: 3, coding: 3, vision: 0, tool: 5, speed: 4 } },
];

// Non-chat specialists: never in CATALOG/rankModels. Reranker is called
// only by two-stage retrieval; Moondream only by explicit vision test
// until live-verified. Both pending_live_test, Rs 0 Workers AI pool.
export const SPECIALIST_MODELS = [
  { provider: "cloudflare", model: "@cf/baai/bge-reranker-base", free: true, pendingLiveTest: true, kind: "reranker", family: "BGE" },
  { provider: "cloudflare", model: "@cf/moondream/moondream3.1-9B-A2B", free: true, pendingLiveTest: true, kind: "vision", family: "Moondream", scores: { reasoning: 2, coding: 1, vision: 5, tool: 1, speed: 3 } },
  { provider: "groq", model: "whisper-large-v3-turbo", free: true, pendingLiveTest: true, kind: "voice", family: "Whisper" },
  { provider: "cohere", model: "rerank-v3.5", free: true, pendingLiveTest: true, kind: "reranker", family: "Cohere" },
];

// HARD-BLOCKED paid models: never callable, even if discovered.
export const PAID_BLOCKLIST = [
  "gemini-4-carbon", "gemini-4-neon", "gemini-4-argon",
  "gemini-3.1-pro", "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
];
