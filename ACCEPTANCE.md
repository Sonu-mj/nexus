# NEXUS Real-World Acceptance — 2026-12-31

Baseline 126 tests, nonessential features frozen. Run: `npm run acceptance`
(scripts/acceptance.mjs) and `npm run acceptance:long`
(scripts/acceptance-long.mjs). Simulated/unavailable never counted success.
Cost Rs 0. Deployed secrets are not available to CLI, so live provider calls
ran through the real router code locally with keyless free providers
(AI Horde opt-in, Pollinations Classic); deployed /chat requires the admin
session that exists only in the user's browser (401 unauthenticated, verified).

## Results

| # | Test | Kind | Quality | Time | LLM req | Errors/retries | Human | Evidence |
|---|------|------|---------|------|---------|----------------|-------|----------|
| 1 | Live intelligence reasoning/coding/planning | real-live-provider | 0.67 | 7.1s/3.6s/3.6s | 3 | 0/0 | 0 | AI Horde aihorde-any: reasoning WRONG (120 km/h, correct 80), coding debounce correct, planning 3-step SQL joins correct. Tool-calling pending authenticated provider, not claimed. Pollinations Classic first attempt rate_limited (shared IP 1/45s), then cooldown-skipped. |
| 2 | Live provider fallback | real-live-provider | 1 (answered) | 23.1s | 1 | 0/0 | 0 | Primary pollinations marked unavailable via simulate flag (no quota exhausted), attempts pollinations:rate_limited(simulated-mark) -> aihorde:ok real answer. Earlier run same path 33.7s with FALLBACK OK text. |
| 3 | Browser multi-step | real-local Chromium | 1 | 4.0s | 0 | 0/0 | 1 pending | Local page title/h1 extract, type+click title=done:nexus, scrollY=1000. Public goto example.com failed ERR_TUNNEL_CONNECTION_FAILED in VM egress. Real laptop extension pending user load+pair, not claimed. |
| 4 | Complete app building | real-local | 1 | 1.4s | 0 | 0/1 | 0 | NL requirement expense tracker: design README, implement module, node --test exit 0, injected bug exit 1, debug fix exit 0, isolated temp dir. |
| 5 | Long-running autonomy | real elapsed | 1 | 27.1 min actual | 0 | 0/0 | 0 | 15 checkpointed steps 2026-12-30T20:02:05Z -> 20:29:12Z (elapsedMs 1,626,949; honestly 27.1 min, not 30), each step real fetch example.com 200, context summary bounded 500 chars, interruption process exit at step 6 (20:12:08Z), resume 20:13:08Z from checkpoint, replans=1, errors=0, done. |
| 6 | Learning effectiveness | real-local | 1 | <0.1s | 0 | 0/0 | 0 | Before correction em dash present; learned dash-style+answer-length; new-session enforcement removes em dash. |
| 7 | Execution safety lost-ack | real-local + API | 1 | <0.1s | 0 | 0/0 | 0 | Fix below. Consequential claimed+lease-expired: not re-offered, reconciled to uncertain; non-consequential re-offered; result done, replay HTTP 409, duplicate create after done refused duplicate=true. |

Cloudflare utilization: live health compact 1,761B 200 in 0.66s, models
compact 200; local acceptance workerRequests=10. Provider quota consumed:
4 AI Horde anonymous requests + 1 Pollinations Classic attempt (rate
limited). No paid resource, no quota deliberately exhausted.

## Acceptance blocker found and fixed

Lost-acknowledgment duplicate risk: a consequential device job claimed with
expired lease was re-offered by `nextJobForDevice`, so an action that had
succeeded externally but whose result ack was lost could repeat. Fix:
consequential claimed/expired jobs are never re-offered;
`reconcileExpiredJobs` pauses them as `uncertain` for reconciliation on poll;
result gate refuses uncertain (409). Idempotency dedupe now applies in every
status including done (previously duplicate create after completion made a
new job). Tests: tests/acceptance.test.js (2 new), full suite 128/128 pass
(126 preserved + 2).

## Pending real (not claimed)

- Authenticated-provider intelligence + tool calling + post-rotation explicit
  models (freemodel/nabh/meldport/blaze/dreamprompting/aclide): needs admin
  session in dashboard browser or user-run test; CLI has no secrets.
- Real laptop Chrome execution: user loads chrome-extension unpacked + pairs.
- Drive OAuth fresh consent; cloud browser host optional, not a dependency;
  CI workflow scope.
- Reasoning quality on keyless crowdsourced model is weak (1/3 wrong here);
  strongest free models remain behind deployed keys.
