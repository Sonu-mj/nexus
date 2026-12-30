# NEXUS Capability Registry + Intelligent Routing (2026-12-30)

Drive OAuth is temporarily deferred by user order. Integrations are NOT
removed; Drive-dependent work queues safely (below). Everything else keeps
developing independently. Strict Rs 0: only verified-free models are
callable, never a paid fallback.

## Capability registry (every model)

`src/capabilities.js` `capabilityFor(entry, providerMeta)` derives a full
record for every seed + discovered model:

- reasoning, coding, vision (+ visionCapable), toolCalling (+ toolCapable): 0..5
- contextWindow, speed (+ speedTier), quality (weighted reasoning/coding/tool,
  vision blended only when present), tier: cheap-fast | balanced | strongest
- quotaCostClass low|medium|high (estimate of free-quota burn per answer)
- freeQuota: costRs 0, verifiedFree, provider quota text + reset, shared
  across the provider's models

Exposed on `GET /models?task=&complexity=&prompt=` (catalog + ranked, with
per-model measured `performance` and a human `routing` reason) and summarised
on `GET /api/router/status` (auth).

## Intelligent routing

Task type (vision/coding/tool/long_context/reasoning/fast/general) x
complexity (simple/standard/complex, `classifyComplexity`):

- simple (short translate/classify/list/greeting): cheap-fast tier, low
  quota-cost rewarded, strongest models penalised so hard-task quota is saved.
- complex (architecture/strategy/multi-step/long/large code): strongest tier,
  quality+reasoning rewarded, weak/cheap models penalised.
- standard: balanced quality + speed.

Ranking still respects, in order: key configured, cooldown, score. Score =
task weights + complexity adjustment + proven reliability - observed latency
+ capped measured-performance weight. AI Horde (crowdsourced, opt-in) and
Pollinations (best-effort) stay low-priority fallbacks.

## Fallback, quota, cooldown, timeout, recovery

Ranked walk with full context preserved. 429 respects Retry-After;
429/408/5xx/timeout set exponential-backoff cooldown with jitter
(`cooldownFor`); cooling models are skipped and sort last; after expiry they
recover automatically (tested). Usage per provider:model (requests, success,
errors, rate-limited, tokens est, latency, last error, cooldown) persists in
D1 `provider_usage`. All providers exhausted -> 503 checkpoint, never paid.
Simulated-429 mode tests fallback without spending real quota.

## Performance learning + user feedback

Every real success AND failure (not simulated) records a verified benchmark
in D1 `model_benchmarks`. `POST /api/router/feedback`
{provider, model, taskType, rating 1-5 | thumbs up/down} records explicit
user feedback as verified quality evidence (registry models only). Routing
weight is evidence-scaled (full at 10 verified samples) and capped at +/-6,
so learning can never override the zero-cost or cooldown gates.

## Deferred Drive queue

D1 table `drive_queue` (memory fallback reported honestly):

- `POST /api/drive/queue` {op: backup|upload|verify, ...} -> 202 queued
- `GET /api/drive/queue` counts + items; `POST /api/drive/queue/process`
- Upload/backup failures auto-queue and return 202 {queued, deferred}
  instead of dropping work; daily cron backup failure queues (1/day dedupe)
- Dedupe keys: backup per day, upload by sha256/name, verify by fileId
- Secret-like names refused; upload content capped at 256KB base64 in queue,
  larger items keep metadata only (status needs_payload)
- While deferred/unconfigured, process burns no attempts; after OAuth,
  processing runs backup/upload/verify with 1h-24h backoff, dead-letter
  after 5 attempts (kept, never silently deleted)
- D1 memory, tasks and checkpoints are untouched by deferral

## Verification

- tests/capabilities.test.js 7/7; full suite 96/96 (2026-12-30)
- Real API (live Worker, pre-push code): /health ok, persistence d1,
  15 providers configured; /models?refresh=1 real provider model-list calls
  discovered 114 verified-free models, sources groq 3, nvidia 11, cohere 10,
  gemini 9, openrouter 15, nabh 1, dreamprompting 3, freemodel 6, blaze 31,
  jamai 6, meldport 3, errors {}
- Authenticated /chat real inference needs the user's dashboard login
  (admin token never shared); not claimed here.
