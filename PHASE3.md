# Phase 3 - Always-On Orchestration & Single-Origin Security

Plan + grill first, then implementation. Evidence label: **mocked** for all
Workflow/DO/Pages behaviour below (unit tests with mocked step/DO/fetch).
Live Cloudflare behaviour is **unverified** until the owner deploys.

## Grill: Workers Free limits (official Cloudflare docs, checked 2026-12-31)

- Workflows Free: 3,000 steps/day, 100,000 requests/day shared with Workers,
  10ms CPU/step, 1 GB-month state, 100 concurrent instances, 3-day state
  retention. Flaw found: one workflow step per model call with big payloads
  would burn steps/state. Fix: max 13 workflow steps per task (12 agent
  steps + verify), 1 agent step per workflow segment, payload = taskId only,
  approval wait via `waitForEvent` (zero CPU while waiting), 24h timeout.
  Binding absent/quota failure falls back to the existing inline agent;
  D1 task/checkpoint state is always the source of truth.
- SQLite Durable Objects Free: 100,000 requests/day, 13,000 GB-s/day
  duration, 5M row reads/day, 100k row writes/day, 5GB stored. Flaw found:
  per-device DOs or non-hibernating sockets burn duration. Fix: ONE personal
  `NEXUS_BRAIN` object, WebSocket Hibernation API (`acceptWebSocket`),
  auto-response ping/pong, alarm re-armed only when the time changes (each
  `setAlarm` is a row write), sanitized id/status/label events only,
  receive-only sockets, HTTP polling fallback unchanged.
- Alarm + daily cron race could double-run a schedule. Fix: schedules are
  claimed (nextRunAt advanced) before execution.
- `SameSite=Strict` cookies cannot work on the cross-origin GitHub Pages
  rollback surface. Fix: Strict on same-origin (Pages), `SameSite=None` only
  for cross-origin legacy, CSRF header required for cookie mutations either
  way, session token no longer stored in localStorage (flag only), cookie-only
  login omits the token from the response body.
- AI Gateway Unified Billing is paid credits + fee. Fix: gateway off by
  default, refused unless Unified Billing OFF + provider credentials
  required + https `{provider}` base URL; only known slugs (groq,
  openrouter) rewritten, everything else keeps its direct free endpoint.
- Rollback: bindings are additive. Reverting the commit must keep the
  `NexusBrain` class export (DO migration `v1-phase3-brain` cannot be
  un-applied by deleting code; delete the class only via a later migration).
  GitHub Pages + `/legacy.html` untouched; Pages is a separate project.
  No paid bindings, no billing activation, no card anywhere.

## Implemented (mocked evidence)

1. `NexusAgentWorkflow` (`src/orchestration.js` + class in
   `worker-single.js`, binding `NEXUS_AGENT_WORKFLOW`): durable segments,
   per-step retries (limit 2, exponential), `waitForEvent` approval pause,
   HMAC-signed action-bound approval events (detail hash, one-time, 24h
   expiry), reject/forged/expired never execute, pause/resume/cancel and
   emergency stop (durable `orchestration_state`) preserved. Task creation
   returns 202 with workflow instance when bound; inline fallback otherwise.
2. `NexusBrain` DO (binding `NEXUS_BRAIN`, `new_sqlite_classes` migration):
   hibernating WebSockets at authenticated `GET /api/brain/ws`, broadcast
   task/approval/device/schedule events, alarms for exact-minute schedules
   (daily cron remains fallback), `GET /api/brain/status`,
   `GET /api/orchestration` honest bound/free-limit report.
3. Single-origin Pages: `wrangler.pages.toml` + `functions/` service-binding
   proxy for `/api/*`, `/chat`, `/health`, `/models`;
   `scripts/build-pages.mjs` allowlist build to `dist-pages/` including
   `legacy.html`. Frontend uses same-origin API on `*.pages.dev`, cookie-only
   session, brain WebSocket with polling fallback.
4. AI Gateway vars in `wrangler.toml` (off, Unified Billing off, credentials
   required) + guarded endpoint rewrite in provider routing.

## One-time deployment steps (owner, later - not done here)

1. Worker: `npx wrangler deploy` (creates Workflow + SQLite DO migration;
   verify Workers Free plan, do not enable Workers Paid).
2. Pages project: create `nexus` Pages project from this repo, build command
   `node scripts/build-pages.mjs`, output `dist-pages`, config
   `wrangler.pages.toml`; confirm `API_WORKER` service binding -> `nexus-api`.
3. Optional AI Gateway: create gateway in dashboard with "Require provider
   credentials" ON and Unified Billing OFF (no credits, no card), then set
   `AI_GATEWAY_ENABLED=1` + `AI_GATEWAY_BASE_URL=https://gateway.ai.cloudflare.com/v1/<account>/<gateway>/{provider}`
   vars (and `AI_GATEWAY_TOKEN` secret only if gateway auth is enabled).
4. Login once on the Pages origin (new Strict cookie), verify chat, task
   workflow, approval resume, brain WebSocket, schedule alarm; keep GitHub
   Pages as rollback until verified.
