# Architecture
Dashboard (GitHub Pages/Cloudflare Pages) -> Worker API (auth token, secrets server-side) -> Agent loop (plan, layer select, execute, observe, verify, checkpoint) -> Model Router (free-only, 429 cooldown+fallback, demo last) + Tools (HTTP read with injection guard; browser layer gated by approval+provider account) -> Store (JSON local / D1 schema.sql / Supabase option).
Layers: 1 API 2 HTTP read 3 accessibility (browser provider) 4 vision (Gemini + screenshot, needs browser) 5 cloud browser.

## Browser engine (self-hosted, primary)
browser-engine/: Playwright-core + Chromium, persistent profile, accessibility ariaSnapshot first, screenshot on demand, image/media/font blocking, one active browser, crash recovery, resource metrics, token-auth remote API on localhost (expose via Cloudflare Tunnel). Orchestrator/DB independent; engine replaceable via BROWSER_ENGINE_URL. Fallback adapters Cloudflare Browser Run/Browserless/Browserbase free quotas only, self-hosted selected first (src/engine.js selectBrowserProvider).
