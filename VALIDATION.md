# NEXUS Production Validation — 2026-12-31

Run: `npm run validate` (scripts/validate-production.mjs). Simulated execution
is never counted as real success. LLM requests consumed: 0 (deterministic /
cache / routing paths; no provider quota spent). Cost: Rs 0.

## 10 tasks, before -> after fixes

| # | Task | Kind | Quality before | After | Evidence |
|---|------|------|---------------|-------|----------|
| 1 | Browser automation test form | real-local Chromium | 0 (playwright import/revision mismatch) | 1 | fill+click, title=done:nexus, ~8.2s cold launch |
| 2 | Research public page | real-public | 1 | 1 | http_read example.com 200, ~0.5s |
| 3 | App development | real-local | 1 | 1 | isolated app, node --test exit 0 |
| 4 | Debugging | real-local | 1 | 1 | buggy exit 1 -> fixed exit 0, 1 retry |
| 5 | Persistent learning | real-local | 1 | 1 | correction learned, em dash enforced in new session |
| 6 | Provider fallback | simulated-not-real | 0.5 routing only | 0.5 | routing real (reasoning); fallback simulated in tests; real provider call pending auth/quota, not claimed |
| 7 | Interrupted recovery | real-local | 1 | 1 | task created, /api/recover 200 |
| 8 | Cross-device execution | simulated-not-real | 0.5, replay accepted (bug) | 0.5, replay 409 | pair->queue->poll->result done; duplicate result refused; real laptop pairing pending user |
| 9 | Scheduled automation | real-local | 1 | 1 | schedule 201, process ran 1 |
| 10 | Live Worker surface | real-live | 1 but 237KB/11.8s | 1, compact after deploy | health+models 200 reasoning; compact payloads below |

Real-task quality: 0.875 -> 1.00 (8 real tasks). Total validation time
14.7s -> 10.9s (Chromium cold launch dominates). Worker local bytes
94,186 -> 32,563 (-65%).

## Bottlenecks found and fixed

1. `/models` live 206,516B / up to 16.7s cold (catalog+ranked duplicated),
   `/health` 30,751B. Fix: `?compact=1` (ranked top 25, catalog omitted,
   slim providers), `?limit=`; dashboard now uses compact. Local compact
   models 90,886B -> 29,219B (-68%). Live verified after deploy: health compact 54,144B -> 1,761B, models compact 206,516B/12.1s -> 28,586B/0.40s (compact skips cold discovery + D1 schema stall).
2. Device job result replay accepted twice (duplicate consequential risk).
   Fix: `jobResultGate` — terminal 409, wrong device 403, unclaimed 409,
   lease-expired 409, expired 410; idempotency-key dedupe on create;
   expectedOrigin/tab binding validated server-side; client approved flag
   never trusted at result time.
3. Browser validation import/revision mismatch. Fix: import playwright-core
   from browser-engine, resolve installed Chromium executable.

## Deep milestone additions (same run)

- Versioned composable skills: version, dependencies, permissions,
  successRate, limitations, estimatedCost Rs 0, retire failing (<50% after
  5+ outcomes); `composeSkills` in GET /api/skills.
- Hierarchical memory: `assembleContext` ranked observations, summary,
  conflict rule (explicit/ranked wins), char budget. Deterministic;
  embeddings not adopted without measured gain on unseen benchmarks.
- Dynamic replanning: `replan` temporary vs permanent, alternative,
  escalate. Quota-header accounting: `parseQuotaHeaders` on provider
  success/429, absent headers stay null. Benchmark aggregation:
  `aggregateBenchmarks` per provider/model/task.
- Test split: `npm run test:unit` (37 tests, ~2.2s) vs full suite 126.
  Monolith (2,247 lines) split remains gradual, not big-bang.
- Laptop Chrome is primary browser worker (queue offline, resume on poll);
  Android PWA interface only; no Azure dependency. OAuth deferred, queue safe.

## Pending real (not claimed)

Real laptop extension execution (user loads unpacked + pairs), real provider
fallback call (auth/quota), Drive OAuth fresh consent, cloud browser host
decision, CI workflow scope. Tests: 126/126 pass (120 preserved + 6).
