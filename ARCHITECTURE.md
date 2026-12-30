# Architecture
Dashboard (GitHub Pages/Cloudflare Pages) -> Worker API (auth token, secrets server-side) -> Agent loop (plan, layer select, execute, observe, verify, checkpoint) -> Model Router (free-only, 429 cooldown+fallback, demo last) + Tools (HTTP read with injection guard; browser layer gated by approval+provider account) -> Store (JSON local / D1 schema.sql / Supabase option).
Layers: 1 API 2 HTTP read 3 accessibility (browser provider) 4 vision (Gemini + screenshot, needs browser) 5 cloud browser.
