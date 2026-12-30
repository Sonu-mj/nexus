# Architecture
Dashboard (GitHub Pages/Cloudflare Pages) -> Worker API (auth token, secrets server-side) -> Agent loop (plan, layer select, execute, observe, verify, checkpoint) -> Model Router (free-only, 429 cooldown+fallback, demo last) + Tools (HTTP read with injection guard; browser layer gated by approval+provider account) -> Store (JSON local / D1 schema.sql / Supabase option).
Layers: 1 API 2 HTTP read 3 accessibility (browser provider) 4 vision (Gemini + screenshot, needs browser) 5 cloud browser.

## Browser engine (self-hosted, primary)
browser-engine/: Playwright-core + Chromium, persistent profile, accessibility ariaSnapshot first, screenshot on demand, image/media/font blocking, one active browser, crash recovery, resource metrics, token-auth remote API on localhost (expose via Cloudflare Tunnel). Orchestrator/DB independent; engine replaceable via BROWSER_ENGINE_URL. Fallback adapters Cloudflare Browser Run/Browserless/Browserbase free quotas only, self-hosted selected first (src/engine.js selectBrowserProvider).

## Brain / devices / resources (2026-12-31)
src/brain.js: semantic cache (D1, TTL 1h, similarity>=0.92, safe prompts
only), in-flight dedupe, structured validation, deterministic verification,
goal decomposition with dependencies, device selection, resource optimiser
(30% target, conserve/pause, bounded concurrency, adaptive polling).
Chrome extension (MV3) + Android PWA are execution workers: pairing token
hash-only server-side, heartbeat online detection, accessibility snapshot,
user-initiated actions. Offline device -> task checkpoint, resume on
heartbeat. Hybrid layers: API > HTTP/DOM > accessibility > screenshot/vision
> coordinate. LLM output never authorizes consequential actions.
