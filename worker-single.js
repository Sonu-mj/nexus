// NEXUS API - single-file Cloudflare Worker. Paste into nexus-api Worker editor and Deploy.
// Secrets (Worker Settings > Variables and secrets, type Secret): GEMINI_API_KEY, GROQ_API_KEY,
// OPENROUTER_API_KEY, COHERE_API_KEY, ZAI_API_KEY. Keys are never returned to clients.
// Zero-cost guard: only free-tier providers/models below are callable. No paid fallback, ever.

const PROVIDERS = [
  { id: "gemini", env: "GEMINI_API_KEY", model: "gemini-2.5-flash-lite", kind: "gemini",
    endpoint: "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent" },
  { id: "groq", env: "GROQ_API_KEY", model: "openai/gpt-oss-120b", kind: "openai",
    endpoint: "https://api.groq.com/openai/v1/chat/completions" },
  { id: "openrouter", env: "OPENROUTER_API_KEY", model: "openrouter/free", kind: "openai",
    endpoint: "https://openrouter.ai/api/v1/chat/completions" },
  { id: "cohere", env: "COHERE_API_KEY", model: "command-r7b-12-2024", kind: "cohere",
    endpoint: "https://api.cohere.com/v2/chat" },
  { id: "zai", env: "ZAI_API_KEY", model: "glm-4.5-flash", kind: "openai",
    endpoint: "https://api.z.ai/api/paas/v4/chat/completions" },
];

const FREE_MODELS = new Set(PROVIDERS.map((p) => p.id + ":" + p.model));
const cooldownUntil = new Map(); // per-isolate, best effort
const MAX_PROMPT_CHARS = 12000;
const TIMEOUT_MS = 30000;

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const allowed = origin === "https://sonu-mj.github.io" || origin.startsWith("http://localhost");
  return {
    "Access-Control-Allow-Origin": allowed ? origin : "https://sonu-mj.github.io",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Vary": "Origin",
  };
}

function json(request, body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(request) },
  });
}

function guard(provider) {
  if (!FREE_MODELS.has(provider.id + ":" + provider.model)) {
    throw new Error("zero-cost guard blocked model " + provider.model);
  }
  if (provider.id === "openrouter" && provider.model !== "openrouter/free" && !provider.model.endsWith(":free")) {
    throw new Error("zero-cost guard: OpenRouter free models only");
  }
}

async function callProvider(provider, key, messages) {
  guard(provider);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    let res;
    if (provider.kind === "gemini") {
      const text = messages.map((m) => m.role + ": " + m.content).join("\n\n");
      res = await fetch(provider.endpoint, {
        method: "POST", signal: ctrl.signal,
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({ contents: [{ parts: [{ text }] }] }),
      });
    } else {
      res = await fetch(provider.endpoint, {
        method: "POST", signal: ctrl.signal,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
        body: JSON.stringify({ model: provider.model, messages }),
      });
    }
    if (res.status === 429) {
      const retryAfter = Number(res.headers.get("Retry-After")) || 60;
      cooldownUntil.set(provider.id, Date.now() + retryAfter * 1000);
      throw Object.assign(new Error("rate limited"), { status: 429 });
    }
    if (!res.ok) throw Object.assign(new Error("provider HTTP " + res.status), { status: res.status });
    const data = await res.json();
    let text = "";
    if (provider.kind === "gemini") {
      text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
    } else if (provider.kind === "cohere") {
      text = data?.message?.content?.map((c) => c.text || "").join("") || "";
    } else {
      text = data?.choices?.[0]?.message?.content || "";
    }
    if (!text.trim()) throw new Error("empty provider response");
    return text;
  } finally {
    clearTimeout(timer);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request) });

    if (url.pathname === "/health" && request.method === "GET") {
      return json(request, {
        ok: true, service: "nexus-api", zeroCostGuard: true,
        providers: PROVIDERS.map((p) => ({
          id: p.id, model: p.model, keyConfigured: Boolean(env[p.env]),
          cooldown: (cooldownUntil.get(p.id) || 0) > Date.now(),
        })),
      });
    }

    if (url.pathname === "/chat" && request.method === "POST") {
      let body;
      try { body = await request.json(); } catch { return json(request, { ok: false, error: "invalid JSON" }, 400); }
      const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
      const messages = Array.isArray(body?.messages) && body.messages.length
        ? body.messages.filter((m) => m && typeof m.content === "string")
            .map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content.slice(0, MAX_PROMPT_CHARS) }))
        : prompt ? [{ role: "user", content: prompt.slice(0, MAX_PROMPT_CHARS) }] : [];
      if (!messages.length) return json(request, { ok: false, error: "prompt or messages required" }, 400);

      const attempts = [];
      for (const provider of PROVIDERS) {
        const key = env[provider.env];
        if (!key) { attempts.push({ provider: provider.id, skipped: "no key configured" }); continue; }
        if ((cooldownUntil.get(provider.id) || 0) > Date.now()) {
          attempts.push({ provider: provider.id, skipped: "cooldown" }); continue;
        }
        try {
          const text = await callProvider(provider, key, messages);
          return json(request, { ok: true, provider: provider.id, model: provider.model, text, attempts });
        } catch (err) {
          attempts.push({ provider: provider.id, error: String(err?.message || err).slice(0, 160) });
        }
      }
      return json(request, {
        ok: false, error: "all free providers unavailable - checkpoint and retry after quota reset",
        attempts,
      }, 503);
    }

    return json(request, { ok: false, error: "not found", routes: ["GET /health", "POST /chat"] }, 404);
  },
};
