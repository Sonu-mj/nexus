# NEXUS Browser Engine on Northflank (Free Sandbox)

Checked 30 Dec 2026 against https://northflank.com/pricing

## Free Sandbox facts (verify in your account before deploying)
- Free Sandbox: 2 services, 2 jobs, 1 database, up to **$20/month of resources** on Northflank Cloud, always on, no sleeping.
- A valid payment method is required to prevent abuse. Usage beyond free resources can bill, so stay inside the math below and check usage weekly. Do not upgrade.
- Rates: CPU $0.01667/vCPU/hour, memory $0.00833/GB/hour, billed per second on configured resources.
- Compute plans: 0.5 vCPU/1 GB = $0.01667/h ($12/mo always-on), 1 vCPU/2 GB = $0.03333/h ($24/mo), 2 vCPU/4 GB = $0.06667/h ($48/mo).

## Capacity math for 8 h/day (240 h/month)
| Plan | $/hour | 240 h cost | Always-on 744 h | Verdict |
|---|---|---|---|---|
| 0.5 vCPU / 1 GB | 0.01667 | $4.00 | $12.40 | Fits budget, RAM tight for Chromium heavy sites |
| **1 vCPU / 2 GB (recommended)** | 0.03333 | **$8.00** | $24.80 (over $20) | Fits at 8 h/day, must not run 24/7 |
| 2 vCPU / 4 GB | 0.06667 | $16.00 | $49.60 | Fits at 8 h/day, little headroom for other services |

Important: Northflank bills the configured service while it runs, not only while Chromium is busy. The engine idle-shutdown stops Chromium to save RAM/CPU, but to save allowance you must also pause/scale the Northflank service when not in use, or pick 0.5/1 GB. Recommended: 1 vCPU/2 GB + pause service outside active hours, keep total runtime under ~500 h/month ($16.67) to stay safely under $20 with egress headroom.

Measured locally 30 Dec 2026: Node RSS 124-146 MB, Chromium processes summed RSS ~941 MB (shared pages double-counted, real unique use lower), 41/41 actions in 4.0 s. 2 GB is the safe size.

## Exact Northflank service settings
1. Project name: `nexus`
2. New service -> Combined service (build + deploy) -> GitHub repo `Sonu-mj/nexus`
3. Build: Dockerfile, **Dockerfile path: `browser-engine/Dockerfile`**, build context / root directory: `browser-engine`
4. Port: **8787**, protocol HTTP, expose publicly (this is the authenticated API only; Chromium CDP ports are never opened)
5. Resources: **1 vCPU / 2 GB RAM** (nf-compute-100-2), 1 instance, no autoscaling
6. Health check: HTTP GET `/health` with header `Authorization: Bearer <token>`, or set `HEALTH_PUBLIC=1` for a plain ok check
7. Environment variables (secret group, never commit values):
   - `BROWSER_API_TOKEN` = long random secret, min 16 chars (generate yourself, paste only into Northflank)
   - `BROWSER_IDLE_TIMEOUT_MS=600000` (Chromium auto-stops after 10 min idle, next action restarts it)
   - `BROWSER_MAX_SESSIONS=2`
   - `ALLOW_MEDIA=0` (blocks images/media/fonts to save bandwidth; set 1 only when screenshots need images)
   - `PORT=8787` (only if Northflank does not inject it)
8. No persistent volume needed for v1 (profiles in /tmp, sessions isolated). Add a small volume later only if persistent logins are required; disk costs extra.
9. Do not enable pay-as-you-go upgrade. Set a usage alert if the dashboard offers one.

## API (all need `Authorization: Bearer $BROWSER_API_TOKEN`)
- `GET /health` - ok + metrics
- `GET /metrics` - actions, successes, browserSeconds, idleShutdowns, restarts, RAM, CPU
- `POST /session` `{}` or `{"persistent":true}` -> `{sessionId}`
- `POST /navigate` `{"sessionId","url"}`
- `POST /observe` `{"sessionId"}` -> accessibility tree (use before screenshot)
- `POST /click` `{"sessionId","text"}` or `{"sessionId","selector"}`
- `POST /type` `{"sessionId","selector","value"}` (form submit needs orchestrator approval upstream)
- `POST /scroll` `{"sessionId","direction":"down","amount":600}`
- `POST /extract` `{"sessionId"}` -> page text
- `POST /screenshot` `{"sessionId","includeBase64":true}`
- `POST /session/close` `{"sessionId"}` (closing last session stops Chromium)
- `POST /shutdown` - stop Chromium now, next action auto-restarts

Legacy aliases kept: `/goto`, `/snapshot`, `/fill`, `/text`, `/close`.

## After deploy, verify (public-site test)
```bash
export BROWSER_ENGINE_URL=https://<your-northflank-service-url>
curl -H "Authorization: Bearer $BROWSER_API_TOKEN" $BROWSER_ENGINE_URL/health
curl -X POST -H "Authorization: Bearer $BROWSER_API_TOKEN" -H 'content-type: application/json' \
  -d '{"url":"https://example.com/"}' $BROWSER_ENGINE_URL/navigate
curl -X POST -H "Authorization: Bearer $BROWSER_API_TOKEN" -H 'content-type: application/json' \
  -d '{}' $BROWSER_ENGINE_URL/observe
```
Then set `BROWSER_ENGINE_URL` + `BROWSER_API_TOKEN` in the NEXUS orchestrator env so it selects self-hosted first.

## Security
- Token auth fail-closed, timing-safe compare, min 16 chars.
- CDP/debug ports never bound publicly; Playwright internal transport only.
- Sessions isolated contexts (separate cookies/storage), max 2 by default.
- Web content is untrusted; orchestrator approval still required before send/post/submit.
