# Instant Chat Performance (1 Jan 2027)

## Plan
Stage-first SSE, speed-first routing with TTFT watchdog, batched
pre-LLM prefetch with conditional enrichment, zero blocking post-turn
writes, per-reply timing waterfall. Rs 0, fail-closed auth, zero
secrets, zero localStorage chat storage preserved.

## Grill flaws found and fixed
- Pending-live-test models (groq qwen/qwen3.8-27b, gemini-helium)
  cannot be speed-picked: AGENTS.md verified-free gate wins. Fast
  lane = groq openai/gpt-oss-20b -> gemini-3.5-flash-lite -> nabh
  gpt-oss-20b -> cloudflare gpt-oss-20b -> groq 120b -> gemini-3.6-flash.
- TTFT failover only before the first token; a partial reply is never
  duplicated by the next provider.
- Stage event is emitted after auth (fail-closed 401 semantics kept)
  as the first SSE bytes; frontend shows "Thinking..." optimistically
  on send, so perceived stage latency is immediate.
- D1 batch covers known-shape reads; FTS source rows stay dependent.
- Enrichment race loser is read-only; capped at 450ms.
- Critic/consensus only APEX/Forge/explicit; normal chat never pays it.

## Before audit (codebase, live-verified timings where stated)
- Stream opened only after 34 sequential awaits in /chat pre-LLM path
  (schema x2, history, style write, learning write, learnings, fact
  capture, personal context with embedding+reranker every turn,
  status, file list of up to 2000 rows, approved addon, sequential
  grounding reads, skills, registry discovery).
- Cold isolate: refreshRegistry awaited 12 provider model-list
  fetches (6s timeout each) before routing.
- callModelStream supported OpenAI-compatible only; Gemini (a fast
  lane model) fell back to full-reply buffering.
- No TTFT watchdog: a queued provider held the turn up to 30s.
- Done event waited on recordD1 + benchmark + brainNotify awaits.
- Live before: /health 0.33-0.56s, /api/auth/session 401 in 0.65s
  (VM network path, live-verified).

## After (mocked tests; live owner check pending deploy)
- Normal stream chat: stage first, one D1 batch prefetch, personal
  retrieval FTS5-only unless >6 candidates/files/APEX, golden capped
  450ms, grounding parallel + capped and live-data prompts only,
  registry discovery in waitUntil (seed catalog routes immediately),
  attached-file lookup scoped (never 2000-row list on normal turns).
- True delta streaming: OpenAI-compatible, Gemini alt=sse, Workers
  AI, Cohere, Responses; TransformStream to browser, x-accel-buffering no.
- TTFT watchdog 3.5s normal / 7s APEX-heavy, abort + fail over +
  5-minute speed cooldown in ranking.
- Heavy models (glm-5.3:free, nemotron-3-ultra:free, gemini-4-hydrogen)
  demoted on normal chat; APEX/Forge/Research/complex coding-math only.
- Post-turn usage/benchmark/learning/brain writes in waitUntil;
  minimal D1 message save (batched inserts) awaited; Drive sync stays
  queued + waitUntil process, never awaited before done.
- Timing {prefetchMs, groundingMs, ttftMs, streamMs, totalMs,
  provider, model, fastFailoverCount} in done; tappable chip +
  popover (390px-safe) under assistant replies.
- Evidence: tests/instant-chat.test.js 10/10 mocked, including a real
  3.5s TTFT failover Groq->Gemini and stage-first SSE order.
