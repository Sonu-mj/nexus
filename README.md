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

## Browser engine deploy (240h/month target)
Azure student VM: create Ubuntu B2s (2vCPU/4GB) in nearest region, auto-shutdown schedule, budget alert at $5, never upgrade PAYG. Or Oracle Always Free A1 2OCPU/12GB home region.
On VM: install Docker, clone repo, `cd browser-engine && BROWSER_ENGINE_TOKEN=<long-random> docker compose up -d --build`, expose 127.0.0.1:8787 via Cloudflare Tunnel (free), set Worker secrets BROWSER_ENGINE_URL + BROWSER_ENGINE_TOKEN.
Check Azure credits safely: portal.azure.com -> Cost Management + Billing -> credit balance/expiry. Never click Upgrade.

<!-- Workers Builds deploy trigger: nexus-api -->
