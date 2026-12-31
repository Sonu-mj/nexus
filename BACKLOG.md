# NEXUS Engineering Backlog - Permanent Roadmap

Last audited: 2026-12-30 (Asia/Kolkata)
Budget rule: strict Rs 0. No paid plan, card, trial that converts, quota
bypass, duplicate accounts, or CI/CD used as permanent compute.
Account rule: Continue with Google using the authorized crazzyjadu account
wherever Google sign-in is offered. Credentials and API keys go only to
Secure Vault / Cloudflare Worker secrets, never chat, Git, logs, or frontend.

This file is the permanent development roadmap. `ROADMAP.md` is the short
phase view and `PROJECT_STATE.md` is the dated status log. When they conflict
with a newer dated entry here, this backlog wins until all three are synced.

## Status and evidence rules

- `DONE-VERIFIED`: implemented and its acceptance test passed with evidence.
- `IN-PROGRESS`: work started; not solved until the acceptance test passes.
- `READY`: no known blocker; can be done without user action.
- `BLOCKED-USER`: needs the user's login, consent, OTP/CAPTCHA, paste, or choice.
- `BLOCKED-EXTERNAL`: provider, capacity, eligibility, or platform limitation.
- `MONITOR`: working, but quota, terms, expiry, or health must be rechecked.
- `REJECTED-CLOSED`: investigated and deliberately not used; reopen only on
  new official evidence.
- Never mark a limitation solved from a plan, mock, screenshot, or claim.
  Record the real test, date, endpoint/model where relevant, and result.
- A blocked item never stops independent work. Pick the next READY item.
- Daily improvement cron and weekly review update status, evidence, quota and
  provider terms. User feedback and failures create or reopen backlog items.
- Production deployment, permission changes, account creation, key rotation,
  deletion, and security-sensitive changes keep their approval gates.

## Audit snapshot - 2026-12-30

Verified working:

- Dashboard: https://sonu-mj.github.io/nexus/
- Worker: https://nexus-api.crazzyjadu.workers.dev (`/health` live,
  zero-cost guard on, D1 persistence reported by live endpoints).
- D1 database `nexus` bound as `env.DB`; Workers AI bound as `env.AI`;
  Workers Builds deploys `main` with `npx wrangler deploy`.
- Live-tested providers: Gemini, Groq, OpenRouter free, Cohere trial,
  Z.AI $0 Flash, Cloudflare Workers AI, NVIDIA NIM prototyping, FreeModel.
  Evidence and latencies: `TEST_RESULTS.md`.
- Modules live: intelligent router/dynamic registry, agent engine, safe tools,
  software-engineering module + demo app, Continuous Improvement Engine,
  adaptive learning, Storage Intelligence with 30% policy, Intelligent File
  Organization. Module docs are linked from `PROJECT_STATE.md`.
- Provider audit: 87 discovered; registry currently records 6 connected,
  32 eligible, 39 rejected, 10 unverified, and FreeModel live-tested.
  Source of truth: `PROVIDER_REGISTRY.json`, `PROVIDER_AUDIT.csv`.
- Browser engine mechanics: real local Chromium API test 14/14 and endurance
  41/41 actions, 0 crashes. This does not prove public-site or 240h capacity.

Current audit findings:

- Full local suite at audit time: 70/71 pass. One provider-registry test is
  internally inconsistent after FreeModel became tested, and the nabh row was
  incorrectly copied from FreeModel in uncommitted registry work. See NEX-001.
- `NEXUS_ADMIN_TOKEN` is not known to be set; code allows mutations when it is
  unset. See NEX-002.
- FreeModel key was exposed in chat on 2026-12-30 and must be rotated.
  The value is deliberately not recorded here. See NEX-003.
- D1 has no automated backup; Drive is not OAuth-connected; verified storage
  capacity is not registered, so utilization % is honestly unknown.
- Cloud browser compute is not deployed. Azure student credit state and
  Oracle capacity/card verification are unresolved. Northflank is rejected.
- CI workflow file is not in GitHub because the token lacks `workflow` scope;
  `GITHUB_TOKEN` Worker secret is not configured.
- Several older `PROJECT_STATE.md` sections say deploy/D1/live tests are
  pending. Those statements are superseded by later dated sections and this
  audit; do not use them as current status.

## P0 - Security, integrity, and data safety

### NEX-001 Provider registry integrity and green test suite
- Status: IN-PROGRESS. Priority: P0.
- Evidence: audit run 70/71; failing assertion still requires every provider
  `tested=false` while FreeModel is `tested=true`; nabh registry row copied
  FreeModel integration/test text although nabh onboarding is not complete.
- Work: fix test semantics (tested count equals providers with tested=true),
  restore nabh to its own eligible/pending state, regenerate MD/CSV/public
  copies from JSON, keep counts derived rather than hand-edited.
- Acceptance: `npm test` all pass; JSON/MD/CSV/public agree; only providers
  with live evidence in `TEST_RESULTS.md` have `tested=true`.

### NEX-002 Lock Worker mutations with admin authentication
- Status: BLOCKED-USER. Priority: P0.
- Evidence: `worker-single.js` `adminOk()` returns true when
  `NEXUS_ADMIN_TOKEN` is unset; storage audit flags unauthenticated mutations.
- Work: generate/set `NEXUS_ADMIN_TOKEN` as a Worker secret, configure the
  dashboard token without exposing it in Git/logs, consider Cloudflare Access
  for the dashboard/API as the stronger long-term gate.
- Acceptance: unauthenticated mutating request returns 401; authenticated
  dashboard task/memory/file action succeeds; read-only health stays safe;
  no token appears in repo, frontend bundle, or logs.

### NEX-003 Rotate exposed FreeModel API key
- Status: BLOCKED-USER. Priority: P0.
- Evidence: user pasted the Free Tier key in chat 2026-12-30; secret is live
  in Cloudflare and FreeModel live test passed, so rotation must not break it.
- Work: create replacement key in FreeModel, paste only into Cloudflare
  `FREEMODEL_API_KEY` secret, live-test, then revoke/delete the exposed key.
- Acceptance: new key serves an explicit FreeModel `/chat` request; old key
  is revoked or rejected; registry/test evidence updated without any key value.

### NEX-004 Automated D1 backup and restore drill
- Status: BLOCKED-USER (depends on NEX-010 Drive OAuth or another authorized
  free backup target). Priority: P0.
- Evidence: `STORAGE_INTELLIGENCE.md` audit: D1 backup = none automated.
- Work: scheduled export of critical tables, compressed, hash-registered in
  Storage Intelligence, selective backup only, retention under 30% policy.
- Acceptance: a real backup artifact exists with hash/size; restore into a
  throwaway/test database or table succeeds and row counts/checksums match;
  failure alerts instead of silently claiming backup.

### NEX-005 Secret and permission audit
- Status: READY. Priority: P0, then MONITOR monthly.
- Work: inventory secret names only (never values), provider key expiry/scope,
  GitHub/Cloudflare permissions, dashboard localStorage exposure, log redaction.
- Acceptance: dated checklist in `SECURITY.md`; every secret has owner,
  purpose, scope, rotation path; no secret found in Git history or frontend.

## P1 - Core runtime completion

### NEX-010 Connect authorized Google Drive accounts
- Status: BLOCKED-USER. Priority: P1.
- Evidence: Storage Intelligence and File Organization are live, but Drive
  OAuth is deliberately not connected; large/binary artifacts are held as
  metadata and D1 backup has no target.
- Work: OAuth consent per authorized account, refresh tokens only as Worker
  secrets, one `storage_accounts` row per account, verified free-space
  measurement, NEXUS-owned folder only; never expose existing personal files.
- Acceptance: upload/download/delete-approval test on a NEXUS test file;
  verified capacity registered; utilization % becomes real; 30/50% gates
  tested; personal files outside the NEXUS folder are not listed.

### NEX-011 Cloud browser compute decision: Azure vs Oracle
- Status: BLOCKED-USER / BLOCKED-EXTERNAL. Priority: P1.
- Evidence: browser engine is built and locally tested; no
  `BROWSER_ENGINE_URL` deployment. Azure for Students may have $100 credit
  and free small VMs; Oracle Always Free A1 2 OCPU/12GB is the only identified
  permanent 240h+/month route but needs card verification and capacity.
- Work: user checks Azure remaining credit, offer, expiry, region without
  clicking Upgrade/PAYG or removing the spending cap; or explicitly decides
  on Oracle card verification. Deploy Docker engine on Azure B2s 4GB or
  Oracle A1, tunnel it, set `BROWSER_ENGINE_URL` + `BROWSER_API_TOKEN`.
- Acceptance: public website navigate/observe/click/type/extract/screenshot
  through NEXUS approval gate; measured CPU/RAM/actions/runtime; auto-stop
  outside active use; Rs 0 evidence. 240h/month is claimed only after
  measured capacity and quota math support it.
- Rejected alternative: Northflank Sandbox, 0.2 vCPU/512MiB and card required;
  Chromium measured about 941MB summed RSS. Status REJECTED-CLOSED unless
  official free limits materially change.

### NEX-012 Browser vision and accessibility verification
- Status: BLOCKED-EXTERNAL (depends on NEX-011). Priority: P1.
- Work: accessibility-tree first, screenshot only when needed, vision model
  through the free router, prompt-injection handling for page content.
- Acceptance: real public-page task completed with observation evidence,
  screenshot retention policy applied, sensitive click/type approval enforced.

### NEX-013 GitHub Actions CI workflow in repo
- Status: BLOCKED-USER. Priority: P1.
- Evidence: workflow YAML exists in docs/local work but push was rejected;
  GitHub token lacks `workflow` scope. Pages deployment runs, CI tests do not.
- Work: user refreshes GitHub auth with workflow scope or adds the workflow
  through GitHub UI. Keep `permissions: contents: read`, 10-minute timeout,
  build/test only, never permanent compute.
- Acceptance: a push triggers CI; `node --check` and full tests pass in the
  isolated runner; failed test blocks the green claim.

### NEX-014 Approval-gated GitHub commit from dev module
- Status: BLOCKED-USER. Priority: P1.
- Evidence: dev module returns honest 503 until `GITHUB_TOKEN` is set.
- Work: fine-grained token, this repo only, contents write only, stored as
  Worker secret; approval required before every commit/deploy.
- Acceptance: approved test commit lands on a branch; unapproved request is
  refused; token scope/expiry recorded without value.

### NEX-015 Package test command covers every test file
- Status: READY. Priority: P1.
- Evidence: `tests/files.test.js` exists; verify `npm test` always includes
  every `tests/*.test.js` instead of a hand-maintained list that can drift.
- Acceptance: adding a test file cannot silently skip it; CI and local counts
  match; full suite green after NEX-001.

## P1 - Providers, quotas, and routing

### NEX-020 Finish eligible provider onboarding queue
- Status: IN-PROGRESS / BLOCKED-USER per provider. Priority: P1.
- Evidence: 32 eligible in registry. FreeModel connected/tested. Nabh signup
  was at Google sign-in; next high-value queue includes meldport, blaze,
  dreamprompting, jamai, then remaining eligible providers in registry order.
- Rules: official signup only, Continue with Google, Rs 0/no card, one
  account, key copied to Cloudflare secret with user paste, adapter added,
  free models allowlisted, real inference test before `tested=true`.
- Acceptance per provider: registry status/evidence updated, explicit-model
  live response with latency or honest failure, quota/reset recorded, paid
  fallback impossible. Ineligible/card/region failures move to rejected with
  official evidence; unverified providers are not rejected without checking.

### NEX-021 Pollinations authenticated free route
- Status: BLOCKED-USER. Priority: P2.
- Evidence: current gen API text generation requires `sk_` authentication and
  Quest/paid balance; Classic anonymous is about 1 request/45s/IP, ~30/day.
  Adapter supports optional `POLLINATIONS_API_KEY`; no key is configured.
- Work: only if a genuinely no-card Quest/free balance is available, create
  key and store as Worker secret. Otherwise keep Classic as low-priority
  best-effort and label it clearly.
- Acceptance: real text response through NEXUS with quota evidence, or a
  dated official-doc decision to keep it anonymous-only/disabled.

### NEX-022 Quota truth from provider headers and consoles
- Status: READY. Priority: P1.
- Evidence: router tracks local usage/cooldowns, but several quotas are
  console-only or estimated; free tiers shrink and models rotate.
- Work: capture rate-limit headers where providers send them, persist
  provider/model usage in D1, show reset times and remaining estimates with
  confidence labels, daily discovery diff.
- Acceptance: simulated and real 429 both set cooldown and fall back with
  context preserved; dashboard distinguishes measured, reported, estimated,
  and unknown quota; no paid endpoint can be selected.

### NEX-023 Terms-sensitive provider guardrails
- Status: MONITOR. Priority: P1.
- Items: NVIDIA NIM prototyping only (`NVIDIA_PROTOTYPING_OK=1`), Cohere trial
  non-commercial/non-production, Gemini free-tier data use, OpenRouter free
  daily cap, AI Horde crowdsourced prompts only for non-sensitive opt-in
  tasks, FreeModel Telegram/free-plan conditions.
- Acceptance: router/dashboard labels match current official terms at each
  monthly recheck; a terms change disables or reclassifies the provider
  before further use.

### NEX-024 Model catalog freshness and benchmark quality
- Status: IN-PROGRESS. Priority: P2.
- Evidence: discovery refresh exists and daily cron is configured; seed models
  have already retired once (Gemini/NVIDIA), proving freshness is a real risk.
- Work: discovery diff report, dead-model removal, capability revalidation,
  benchmark samples from real tasks only, routing weight caps retained.
- Acceptance: retired model is removed/disabled by evidence; new free model
  appears only after free-evidence gate; benchmark change is traceable to
  verified samples, not synthetic claims.

## P2 - Product depth

### NEX-030 Scheduled autonomous tasks
- Status: READY. Priority: P2.
- Evidence: cron exists for daily discovery/report; general user scheduled
  tasks and quota-aware resume are not complete.
- Acceptance: create/pause/resume/cancel a scheduled task; quota exhaustion
  checkpoints and resumes after reset; approval gates still apply.

### NEX-031 Embeddings and semantic memory search
- Status: READY. Priority: P2.
- Evidence: memory/file search is keyword/semantic-synonym based, not true
  embedding retrieval.
- Work: only verified free embedding route or deterministic local-in-Worker
  approach within limits; private memory minimization.
- Acceptance: retrieval test beats keyword baseline on a fixed set; sensitive
  memory is not sent to providers unnecessarily; deletion removes vectors.

### NEX-032 Artifact storage and previews
- Status: BLOCKED-USER (Drive) / READY for small D1 artifacts. Priority: P2.
- Evidence: large/binary files are metadata-indexed; preview unavailable until
  authorized storage is connected. R2 free was in the old roadmap but is not
  adopted without a fresh zero-cost/terms check.
- Acceptance: generated report/image/code artifact is stored under policy,
  previewed in dashboard, hash-registered, backed up if important, and
  counted against the 30% storage budget.

### NEX-033 Workflow runner UI and reusable workflow validation
- Status: IN-PROGRESS. Priority: P2.
- Evidence: workflow save/learning exists; full visual runner, edit, dry-run,
  and pre-reuse validation need completion.
- Acceptance: a validated successful task becomes a workflow, dry-runs without
  side effects, then executes with approvals and verification.

### NEX-034 Report generation
- Status: READY. Priority: P2.
- Acceptance: research task produces a sourced report artifact with citations,
  stored through File Organization, and reopened in a later session.

### NEX-035 Storage growth, pruning, and verified capacity
- Status: IN-PROGRESS. Priority: P2.
- Evidence: 30% policy, compression, dedupe, expiry, forecast exist; D1 logs,
  experience, and benchmarks can grow unbounded; verified capacity unknown.
- Acceptance: growth forecast matches measured registry over time; pruning
  proposal requires approval; utilization uses verified capacity only;
  savings from dedupe/compression/expiry are reported in bytes.

### NEX-036 Dashboard authentication and usability audit
- Status: BLOCKED-USER for Access setup, READY for UI checks. Priority: P2.
- Acceptance: private dashboard requires authorized access; every button is
  clicked in a real browser test; loading/error/empty states are honest;
  mobile layout works; no fake statistics or simulated browser claims.

## Rejected / closed - do not reopen without new official evidence

- Northflank browser hosting: free sandbox 0.2 vCPU/512MiB, card required,
  Chromium memory exceeds it. REJECTED-CLOSED.
- Paid/trial-only or retired providers in `PROVIDER_REGISTRY.json`, including
  Mistral API free tier, Cerebras trial, GitHub Models, Hugging Face free
  inference credits, Steel credits, SambaNova payment requirement, and other
  rejected rows with official links. REJECTED-CLOSED until terms change.
- Premium FreeLLMAPI catalog subscription: not purchased; MIT components were
  adapted with attribution in `THIRD_PARTY_NOTICES.md`. REJECTED-CLOSED.
- Local deployment as the product runtime, laptop-on dependency, duplicate
  accounts for quota, CAPTCHA bypass, arbitrary shell tools, banking/payment
  automation: prohibited by design. REJECTED-CLOSED.

## Maintenance protocol

1. On every completed task, failure, correction, or provider change, update
   the affected item status and evidence in the same commit where practical.
2. Daily: improvement report reviews failures, recurring signatures, quota
   cooldowns, discovery diffs, and storage warnings; create backlog items for
   verified recurring problems.
3. Weekly: recheck P0/P1 blockers, provider terms/quotas, key expiry, backup
   status, storage utilization against verified capacity, and test health.
4. Before marking DONE-VERIFIED, run the item acceptance test and record the
   exact result. Mocks must be labelled mocks.
5. Keep `BACKLOG.md`, `ROADMAP.md`, `PROJECT_STATE.md`, registry files, and
   `TEST_RESULTS.md` consistent; stale claims are defects.

## 50-point backlog import audit (2026-12-30)

Source: user-uploaded `NEXUS-50-Point-Engineering-Backlog.md` v1.0.
Statuses below use that document's definitions (Verified only after
acceptance passes, live/mocked labelled).

Audit findings fixed during import:
1. `tests/files.test.js` was excluded from `npm test` and failing:
   `isSecretName(".env")` returned false. Fixed `src/files.js`, suite added.
2. Approval gate matched action name only (payload could change/replay).
   Now exact-detail binding + one-time consumption (NX-45).
3. Added `tests/backlog.test.js` P0 acceptance tests.

| ID | Pri | Status | Evidence / next |
|---|---|---|---|
| NX-01 8h browser | P0 | Blocked | Engine local 41/41; no free host; never claim 8h |
| NX-02 Cloud computer | P0 | Blocked | Planes separated; browser worker missing |
| NX-03 Worker CPU | P0 | Reported | Live OK; instrument next |
| NX-04 Heavy execution | P0 | Blocked | CI yaml local, unpushed (workflow scope) |
| NX-05 Long tasks | P1 | Reported | Checkpoint tested mocked; leases next |
| NX-06 Laptop control | P2 | Deferred | Out of scope |
| NX-07 Downtime | P1 | Planned | Fallback exists; backup/restore next |
| NX-08 Quotas | P1 | Reported | Usage/cooldown/Retry-After; header accounting next |
| NX-09 All exhausted | P1 | Reported | 503 checkpoint; auto-resume next |
| NX-10 Quality routing | P1 | Reported | Benchmark weights; fixed suite next |
| NX-11 Reasoning reserve | P1 | Planned | Classifier only |
| NX-12 Vision | P1 | Reported | Catalog+accessibility; live vision pending host |
| NX-13 Hallucination | P0 | Reported | Verify step; false-claim test next |
| NX-14 Context fallback | P1 | Verified (mocked) | Simulated 429 context preserved |
| NX-15 Retirement | P1 | Verified (live) | Gemini 2.5 404 removed, discovery filter |
| NX-16 Slow inference | P1 | Reported | Timeout/latency/circuit; bounded-retry test next |
| NX-17 CAPTCHA | P0 | Reported | Blocked class; user pause in onboarding |
| NX-18 Site restrictions | P0 | Verified (mocked) | Allowlist, private-IP blocked |
| NX-19 Layout change | P1 | Planned | Accessibility engine local |
| NX-20 Crash/session | P1 | Reported | Local restart recovery 14/14 |
| NX-21 Forms | P0 | Reported | Approval-gated; live demo pending |
| NX-22 Browser honesty | P1 | Reported | Runtime never claimed |
| NX-23 Coding sandbox | P0 | Blocked | NX-04 |
| NX-24 APK/Windows | P2 | Deferred | Source only |
| NX-25 Large apps | P1 | Reported | Demo app live; rollback test next |
| NX-26 Dependencies | P1 | Planned | Zero-dep policy; checker next |
| NX-27 Testing | P1 | Reported | Mock/live labelled; exclusion fixed |
| NX-28 ML training | P2 | Deferred | Hosted inference only |
| NX-29 Bad learning | P0 | Verified (mocked) | Explicit/inference split, secret refusal |
| NX-30 Conflicts | P1 | Verified (mocked) | Latest-explicit-wins |
| NX-31 Stale memory | P1 | Planned | Timestamps; expiry next |
| NX-32 Retrieval | P1 | Reported | Keyword+semantic synonyms |
| NX-33 Repeat mistakes | P1 | Verified (live demo) | Correction applied new session, D1 |
| NX-34 Retraining | P2 | Reported | Labelled memory learning |
| NX-35 Self-update bugs | P0 | Reported | Regression+approval gate; CI pending |
| NX-36 Storage 30% | P1 | Reported | Policy live; Drive capacity unverified |
| NX-37 Revoked access | P0 | Planned | After Drive connect |
| NX-38 Duplicates | P1 | Verified (mocked+live) | SHA-256 dedupe, versions, index |
| NX-39 Large files | P1 | Reported | Caps, held for Drive |
| NX-40 Backup | P0 | Planned | D1 no automated backup - gap |
| NX-41 Injection | P0 | Verified (mocked) | Flags + broker allowlist |
| NX-42 Key exposure | P0 | Reported | Secrets only, .env fixed; ROTATE FreeModel key (pasted in chat), set admin token |
| NX-43 Unauthorized | P0 | Verified (mocked) | Default-deny gates |
| NX-44 Privacy | P0 | Reported | AI Horde non-sensitive opt-in; redaction next |
| NX-45 Approvals | P0 | Verified (mocked) | Exact payload + one-time (this import) |
| NX-46 Billing | P0 | Verified (mocked+live) | Free allowlist, paid 400, no card |
| NX-47 False completion | P0 | Reported | Verify step; fake-success test next |
| NX-48 Recovery | P0 | Reported | Checkpoint mocked; live kill test next |
| NX-49 Loops | P0 | Verified (mocked) | Cap 12, emergency stop |
| NX-50 Live verification | P0 | Reported | 8 providers live; browser/coding E2E missing |

Priority: rotate FreeModel key + admin token (NX-42), push CI (NX-04),
D1 backup (NX-40), then NX-08/09/13/44, provider onboarding (nabh,
Continue with Google), Drive OAuth (NX-36/37/40), browser host (NX-01).

## 2026-12-31 OAuth blocked
NX-36/37/40 BLOCKED-EXTERNAL: Drive OAuth HTTP 401, sub-code unknown from
sanitized logs, credential trio mismatch. No retries; D1 queue preserves
uploads/backup (256KB cap, dedupe, dead-letter kept). Scheduling/recovery/
PWA implemented, tests 101/101. Browser cloud host still BLOCKED-USER
(Oracle/Azure), CI workflow scope still blocked.

## 2026-12-31 AI OS milestone
DONE-VERIFIED (tests 108/108): semantic cache + dedupe + structured
validation + deterministic verification; lifecycle decomposition + loop
guard; Chrome MV3 extension + device pairing/heartbeat/snapshot/selection;
resource optimiser endpoint + dashboard card; benchmarks mocked-vs-real.
BLOCKED-USER: load extension unpacked + pair token; Oracle/Azure browser
host; Drive OAuth fresh consent. No silent security changes: device tokens
hashed, revocable, snapshot capped, passwords never captured.

## 2026-12-31 Capability optimisation
DONE-VERIFIED: ranked memory, classification v2, Bayesian model reliability,
refined plans, recovery taxonomy, auto-skills, explicit-only proactive,
device job queue + extension poll/execute/report, Android PWA interface-only
distinction, D1 indexes. Evidence: OPTIMIZATION.md before/after fixtures
(memory P@5 0->1, classification 0.75->1), tests 120/120.
OPEN (from 20-weakness audit): worker monolith split, 45s suite profile,
benchmark pre-aggregation, semantic cache paraphrase, claim-level
verification grounding, observation summarisation, quota-header accounting.
BLOCKED-USER unchanged: extension load+pair, Drive OAuth consent,
Oracle/Azure browser host, CI workflow scope.

## 2026-12-31 Production validation
DONE-VERIFIED: 10-task validation real vs simulated labelled (VALIDATION.md),
compact payloads, secure job gate/idempotency/binding, versioned skills,
context assembly, replan, quota headers, benchmark aggregation. Tests 126/126.
OPEN: monolith gradual split, claim-level verification, semantic paraphrase,
embeddings only if unseen-benchmark gain. BLOCKED-USER unchanged.

## 2026-12-31 Acceptance
DONE-VERIFIED: ACCEPTANCE.md 7 tests real vs pending labelled, lost-ack
duplicate fix + uncertain reconciliation, tests 128/128.
BLOCKED-USER: laptop extension pair, authenticated provider/tool test via
dashboard session, Drive OAuth consent. OPEN: keyless reasoning quality weak.

## 2026-12-31 Intelligence Enhancement
DONE-VERIFIED: quality rankings actual-benchmark per category, selective
verification, weak-provider difficult gate, unseen cases/graders, adaptive
branching task. Evidence INTELLIGENCE.md, tests 136/136.
BLOCKED-USER: authenticated live benchmarks via dashboard session feed
rankings; Chrome pairing for LLM browser workflow; Drive OAuth consent.
OPEN: vision/tool live scores, AI-generated unseen app via authenticated
provider, independent verifier provider wiring.

- Unified loop live endpoint; pending Chrome pair, vision live, AI app explicit.

- Critical: package/vision-harness/AI-app done; BLOCKED-USER Chrome pair, vision image upload route.
- Vision upload/API done; live benchmark score pending dashboard run.
- Chrome pairing DONE-VERIFIED online + snapshot; LLM browser workflow next.

## 2026-12-31 Gmail read-only workflow + vision/app benchmarks closed
Gmail: deterministic workflow (src/gmail-workflow.js), zero model calls,
private email content never to providers. Goal "search gmail for NEXUS"
-> navigate inbox job -> gmail_search job (extension v1.2.0 identifies
Gmail search field, types query, Enter, extracts sender/subject/date rows
only, never clicks rows) -> verify query echo + results/no-results +
read-only + gmail origin -> deterministic final text. Send/delete/modify
verbs refused before any job/model. Sensitive search terms refused.
Gmail navigate/snapshot results redacted to title/url in extension.
Timeout checkpoints; job-result finalize + reconcile self-heal stages.
Vision LIVE: dashboard benchmark gemini/gemini-3.6-flash score 1 (5/5
text/button/layout/error/action), latency 14586ms, 2026-12-31 18:13 IST.
AI app benchmark: authenticated groq gpt-oss-120b Pomodoro app 2.5s +
AI Horde unseen late-fee debug loop exit 0 (CRITICAL.md). Both closed.
Tests 173/173 (165 preserved + 8 gmail). Rs 0.
PENDING LIVE: parent browser validates "search gmail for NEXUS" on paired
Chrome after extension reload to v1.2.0 (zip updated).

## 2026-12-31 extension auto-update channel DONE-VERIFIED (code/tests)
Pages-hosted extension-version.json + zip, badge/popup notify, one-click
download/reload steps, heartbeat version, dashboard outdated flag.
Silent update impossible for unpacked MV3; server-side features avoid
most reloads. Live pending: one v1.3.0 reload by user, then Gmail test.
