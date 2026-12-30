# NEXUS Capability Optimisation (2026-12-31)

Baseline: commit `11a0ada`, 108/108 tests. Direction: capability
optimisation, production reliability and measurable intelligence. Working
modules were not rebuilt; `src/optimize.js` adds pure deterministic logic
(zero quota) wired into the existing router/agent/devices.

## Before / after measurements

Reproduce: `npm run benchmark` (`scripts/benchmark-optimize.mjs`).
Labelled fixtures, deterministic, no provider calls. "Before" replicates
the previous production logic exactly; fixture scores measure
ranking/classification quality, not live provider quality.

| Measure | Before | After |
|---|---|---|
| Memory retrieval precision@5 (30 entries, recent distractors) | 0.00 | 1.00 |
| Task classification accuracy (20 labelled cases) | 0.75 | 1.00 |
| Proven model (48/50) beats lucky model (1/1, same latency) | 0 | 1 |
| Plan completeness (evidence/approval/device/observe/criteria/risks) | 0.00 | 1.00 |
| Error-recovery category accuracy (10 cases) | 0.00 | 1.00 |
| Verified task becomes matched reusable skill | 0 | 1 |
| Proactive suggestion from explicit goal only, not inference | 0 | 1 |

Live evidence of weakness #2 before this deploy:
`GET /models?prompt=research API pricing compare` returned
`taskType:"coding"` (first-regex `api` match). After deploy the same
prompt classifies `reasoning` (scored signals + context guard).
Live baseline health/dashboard both HTTP 200 (~0.30s / ~0.45s).

Tests: 108 preserved + 12 production tests in `tests/optimize.test.js`
(incl. coding-engine build/execute/test/debug of a real app in an isolated
temp dir, learning changing future behaviour in a new session, full device
job lifecycle via API). New tests caught and fixed two real bugs (#10, #11).

## 20 highest-impact weaknesses

Severity: P0 = correctness/safety/core capability, P1 = quality/reliability,
P2 = efficiency/maintainability.

| # | Sev | Weakness (evidence) | Status |
|---|---|---|---|
| 1 | P0 | Memory search: any-term match, recency order; precision@5 = 0.00 on fixture | Fixed: BM25-lite + tag/phrase/coverage + recency decay + near-dupe cut (`rankMemory`) |
| 2 | P0 | Task classification first-regex wins; live `research API pricing` -> coding | Fixed: scored signals + context guards + confidence (`classifyTaskV2`) |
| 3 | P1 | Model ranking: 1/1 success = same bonus as 50/50, last-latency only | Fixed: Bayesian success, evidence scaling, avg latency, streak/rate-limit penalties |
| 4 | P1 | Plans generic: no evidence, approval, device, observe step or success criteria | Fixed: `refinePlan` enriches every task decomposition |
| 5 | P0 | No error taxonomy; auth/paid/loop failures could be retried blindly | Fixed: `recoveryPlan` (auth/paid never retry, rate-limit switches, device queues) |
| 6 | P1 | Successful tasks not reusable; workflows manual only | Fixed: verified completion auto-saves deduped skill; `GET /api/skills?q=` matches |
| 7 | P2 | No proactive help; inference-based suggestions would be unsafe | Fixed: `GET /api/proactive` from explicit goals/schedules/state only |
| 8 | P0 | Chrome device heartbeat only; no task dispatch to laptop | Fixed: D1 device job queue, poll + lease 120s + result, 3 failures -> checkpoint |
| 9 | P1 | Android PWA conflated with browser execution | Fixed: `normalizeDevice` interface-only (chat/approve/view), poll refused 403; dashboard/docs/API state it |
| 10 | P0 | `deviceByToken` JSON.parse on array capabilities crashed memory-fallback auth | Fixed; caught by new production test |
| 11 | P1 | `GET /api/devices/jobs` shadowed by `GET /api/devices` route order | Fixed; caught by new production test |
| 12 | P2 | `worker-single.js` ~2,200-line monolith; change risk | Open: extract modules gradually (brain/optimize pattern), no big-bang rewrite |
| 13 | P2 | Full test suite ~45s; slow tests hide regressions | Open: profile slowest suites; new optimize suite runs ~1.3s |
| 14 | P2 | D1 list queries scan/order without indexes (memory 500, files 2000) | Partially fixed: indexes on memory/tasks/device_jobs/workflows/benchmarks; server-side ranking still in Worker |
| 15 | P2 | `performanceFor` filters all benchmarks per model (O(models x samples)) | Open: pre-aggregate once per ranking |
| 16 | P2 | Semantic cache Jaccard >= 0.92 only; paraphrases miss | Open: embeddings need a verified-free route; do not fake |
| 17 | P1 | `verifyResponse` shallow (placeholder/URL/schema only) | Open: claim-level grounding against observations |
| 18 | P1 | Agent prompt: unranked memory slice, observations truncated blindly | Partially fixed: ranked memory; observation summarisation open |
| 19 | P1 | Provider quota remaining is console-only; local estimates only | Open: quota-header accounting where providers expose it |
| 20 | P0 | No cloud browser host; laptop extension needs user load + pair | Blocked-user: load unpacked + pair token; Oracle/Azure decision for cloud host. Jobs queue safely meanwhile |

## What changed

- `src/optimize.js`: rankMemory, classifyTaskV2, modelUsageAdjustment,
  refinePlan, recoveryPlan, skillFromTask/matchSkills,
  proactiveSuggestions, normalizeDevice, validateDeviceJob,
  nextJobForDevice, jobResultTransition.
- Worker wiring: classifier, ranking reliability, ranked memory search,
  refined task plans, recovery on checkpoint results, auto-skill on
  verified completion, `GET /api/skills`, `GET /api/proactive`,
  device jobs (`POST/GET /api/devices/jobs`, device-token
  `POST /api/devices/jobs/poll`, `POST /api/devices/jobs/:id/result`),
  D1 indexes. Consequential jobs need `approved:true` at creation;
  password/banking refused server and extension side.
- Chrome extension: heartbeat + poll + execute (snapshot/extract/scroll/
  click/type/navigate) in active tab + report result, every minute.
  Offline laptop = jobs stay queued in D1, resume on poll. No paid hosting.
- Dashboard: Browser Jobs / Queue Snapshot Job / Proactive / Skills
  buttons; Android PWA vs Chrome execution stated plainly.
- OAuth: still blocked/deferred safely (queue in D1, no credential
  retries) until fresh consent. Unchanged by this milestone.

## Verified

- Coding engine: real app written to isolated temp dir, executed,
  `node --test` 2/2 pass, bug injected -> failure detected, fixed ->
  2/2 pass, security review pass. (Local isolation; Worker never executes
  generated code; CI remains the cloud route.)
- Persistent learning: correction extracted, applied deterministically in
  a new session (em dash removed), prompt carries source/confidence.
- Device jobs: pair -> queue -> poll/claim -> result/done via API;
  Android PWA poll refused. Real laptop execution still needs the user to
  load the extension unpacked and pair (cannot be done server-side).

## Blockers / user steps

1. Load `chrome-extension/` unpacked in laptop Chrome, pair token from
   dashboard Devices card. Then queued snapshot job executes for real.
2. Drive OAuth fresh consent later; queue preserved, no retries.
3. Browser cloud host Oracle/Azure decision; GitHub CI workflow scope;
   post-rotation/Aclide/DreamPrompting explicit-model chat tests.
Cost: Rs 0 throughout. No secrets exposed, nothing deleted.
