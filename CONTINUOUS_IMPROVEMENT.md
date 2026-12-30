# NEXUS Continuous Improvement Engine

Zero rupees, zero model quota for improvement bookkeeping. Production code is
never modified blindly; every change is a branch proposal behind user approval
and a passing regression suite.

## What it does
1. **Experience memory** (`experience` D1 table, `/api/improve/experience`):
   successes, failures, solutions, strategies, preferences, verified feedback.
   Chat/agent outcomes are recorded automatically with provider/model/latency.
2. **Model benchmarking** (`model_benchmarks`, `/api/improve/benchmarks`):
   reasoning/coding/vision/tool/quality scores, success rate, latency, tokens.
   Only verified samples move routing, capped at +/-6, full weight at 10
   verified samples. Unverified opinions weigh zero. Paid models refused.
3. **Workflow learning** (`POST /api/improve/learn`): completed validated
   tasks and verified strategies become reusable workflows; recurring
   failures (same signature 2+ times) become fix proposals with approvals.
4. **Self-development** (`POST /api/improve/inspect`): read-only scan of own
   public source (or supplied files) for secrets/eval/http/TODO/empty-catch.
   Findings become `nexus/improve-*` branch proposals, pending approval.
5. **Regression testing** (`POST /api/improve/regression`): deterministic
   checks (zero-cost catalog, paid guard, classifier, ranking, compression)
   plus baseline-vs-current metric regression tolerance.
6. **Provider discovery** (`POST /api/improve/discover` + daily cron):
   refreshes provider model lists, counts verified-free models, keeps
   unverified candidates disabled until official free-tier + India
   verification, key setup and a live test.
7. **Daily report** (`GET /api/improve/report`): improved, failed + why,
   recurring failures, benchmarks, before/after performance, next proposals.
   Deterministic generation, no inference calls.
8. **Safe deployment** (`deploy-request` / `rollback-request`): gate requires
   approved proposal + approved user approval + passing regression;
   security-sensitive changes also need `security-ack` in the approval.
   Merge happens on GitHub, Workers Builds deploys main, versions recorded
   in `deployment_versions` for rollback.

## Schedule
Cloudflare Cron Trigger `30 3 * * *` UTC = 09:00 IST daily: discovery +
report + log. Free plan, no model calls.

## Persistence honesty
Durable when D1 `env.DB` is bound (schema.sql / auto-created tables);
otherwise per-isolate memory, reported as such in `/api/improve/status`.
