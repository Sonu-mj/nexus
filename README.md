# NEXUS - Personal Cloud AI Agent
Zero-rupee personal AI agent for Jadhav Srinivas Maruti. Original build, inspired by publicly documented agent architecture. No proprietary code.
## Live demo
GitHub Pages serves `index.html` (static dashboard, browser-local demo until backend connected).
## Run locally (testing only)
`npm start` then open http://localhost:8787 - no keys = DEMO mode, clearly labelled.
`npm test` - 10 tests.
## Deploy free (your accounts, 10 min)
1. Cloudflare free account -> `npx wrangler login` -> `npx wrangler deploy` (Workers Free, do NOT enable Paid).
2. Secrets (never in chat/frontend): `npx wrangler secret put NEXUS_ADMIN_TOKEN`, `GEMINI_API_KEY` (Google AI Studio free), `GROQ_API_KEY` (Groq console free), `OPENROUTER_API_KEY` (only :free models used).
3. Optional D1: `npx wrangler d1 create nexus`, paste id in wrangler.toml, `npx wrangler d1 execute nexus --file=schema.sql`.
4. Open Pages dashboard -> Settings -> paste Worker URL + admin token.
## Honest limits
8h/day browser runtime is NOT possible free. Free browser: Cloudflare Browser Run 10 min/day, Browserbase 1 hr total free plan, Browserless 1000 units/mo (~8h/mo), Steel $30 one-time credit. NEXUS therefore prefers API/HTTP layers and uses browser only with approval.
