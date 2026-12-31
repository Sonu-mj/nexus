// Router domain entry: catalog, task weights, pending live-test registry.
// Ranking/fallback execution stays in the Worker entrypoint for now and
// imports these bounded pieces; behaviour is unchanged by the split.
export { PROVIDERS, FREE_EVIDENCE, DISABLED_UNVERIFIED, CATALOG, SPECIALIST_MODELS, PAID_BLOCKLIST } from "./catalog.js";
export const TASK_WEIGHTS = {
  reasoning:    { reasoning: 5, coding: 1, vision: 0, tool: 1, speed: 1 },
  coding:       { reasoning: 2, coding: 5, vision: 0, tool: 1, speed: 1 },
  vision:       { reasoning: 1, coding: 0, vision: 6, tool: 0, speed: 1 },
  tool:         { reasoning: 2, coding: 1, vision: 0, tool: 6, speed: 1 },
  fast:         { reasoning: 0, coding: 0, vision: 0, tool: 0, speed: 6 },
  long_context: { reasoning: 2, coding: 1, vision: 0, tool: 0, speed: 1 },
  general:      { reasoning: 3, coding: 2, vision: 0, tool: 1, speed: 2 },
};

export const PENDING_LIVE_TESTS = [
  { provider: "freemodel", model: "deepseek-v4.1-flash-1017", reason: "post-rotation explicit retest pending" },
  { provider: "nabh", model: "gpt-oss-20b", reason: "post-rotation explicit retest pending" },
  { provider: "meldport", model: "gpt-5.6-luna:free", reason: "post-rotation explicit retest pending" },
  { provider: "dreamprompting", model: "groq/openai/gpt-oss-20b", reason: "disabled after repeated HTTP 429; re-enable only after a successful explicit live test" },
  // Accuracy Engine specialist refresh: pending_live_test, explicit
  // Engine Room Test only, excluded from auto routing until pass.
  { provider: "groq", model: "qwen/qwen3.8-27b", reason: "pending_live_test: specialist catalog refresh" },
  { provider: "cloudflare", model: "@cf/zhipuai/glm-4.7-flash", reason: "pending_live_test: specialist catalog refresh (sibling seed @cf/zai-org/glm-4.7-flash exists)" },
  { provider: "cloudflare", model: "@cf/google/gemma-4-26b-a4b-it", reason: "pending_live_test: owner-listed specialist, click Test to verify" },
  { provider: "cloudflare", model: "@cf/openai/gpt-oss-120b", reason: "pending_live_test: owner-listed specialist, click Test to verify" },
  { provider: "cloudflare", model: "@cf/meta/llama-4-scout-17b-16e-instruct", reason: "pending_live_test: owner-listed specialist, click Test to verify" },
  { provider: "cloudflare", model: "@cf/baai/bge-reranker-base", reason: "pending_live_test: reranker specialist, retrieval falls back to hybrid until verified" },
  { provider: "cloudflare", model: "@cf/moondream/moondream3.1-9B-A2B", reason: "pending_live_test: vision specialist" },
  { provider: "openrouter", model: "nvidia/nemotron-3-ultra:free", reason: "pending_live_test: specialist catalog refresh" },
  { provider: "openrouter", model: "nvidia/nemotron-3.5-super-vl:free", reason: "pending_live_test: specialist catalog refresh" },
  { provider: "openrouter", model: "google/gemma-4-26b-a4b:free", reason: "pending_live_test: specialist catalog refresh (sibling seed google/gemma-4-26b-a4b-it:free exists)" },
  { provider: "openrouter", model: "z-ai/glm-5.3:free", reason: "pending_live_test: owner-listed specialist, click Test to verify" },
  // APEX refresh: pending_live_test until Engine Room Test passes.
  { provider: "gemini", model: "gemini-helium", reason: "pending_live_test: APEX" },
  { provider: "gemini", model: "gemini-4-hydrogen", reason: "pending_live_test: APEX" },
  { provider: "gemini", model: "gemini-3.8-flash", reason: "pending_live_test: APEX owner-listed" },
  { provider: "gemini", model: "gemini-3.5-flash-lite", reason: "pending_live_test: APEX owner-listed" },
  { provider: "openrouter", model: "nvidia/nemotron-3-ultra-550b-a55b:free", reason: "pending_live_test: APEX owner-listed" },
  { provider: "openrouter", model: "prime-intellect/intellect-4:free", reason: "pending_live_test: APEX owner-listed" },
  { provider: "openrouter", model: "google/gemma-4-31b-it:free", reason: "pending_live_test: APEX owner-listed" },
  { provider: "openrouter", model: "google/gemma-4-26b-a4b-it:free", reason: "pending_live_test: APEX owner-listed" },
  { provider: "openrouter", model: "nvidia/nemotron-3.5-lightning:free", reason: "pending_live_test: APEX owner-listed" },
  { provider: "openrouter", model: "scaledown/toolcall:free", reason: "pending_live_test: APEX" },
  { provider: "groq", model: "whisper-large-v3-turbo", reason: "pending_live_test: APEX voice specialist" },
  { provider: "cloudflare", model: "@cf/zai-org/glm-4.7-flash", reason: "pending_live_test: APEX owner-listed" },
  { provider: "cloudflare", model: "@cf/openai/gpt-oss-20b", reason: "pending_live_test: APEX owner-listed" },
  { provider: "cohere", model: "rerank-v3.5", reason: "pending_live_test: optional rerank if key exists" },
];
