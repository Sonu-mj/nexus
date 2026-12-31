# Test Results - 30 Dec 2026
Real: public website read https://example.com completed+verified; server smoke /api/health, /api/tasks, / dashboard; memory persistence across Store restart (file); checkpoint/pause/resume/cancel/workflow; approval gate browser task.
Mocked: provider 429 fallback (simulated fetch), demo model replies.
Not tested (needs his accounts/keys): live Gemini/Groq/OpenRouter calls, Cloudflare deploy, D1, cloud browser click/screenshot/vision, form submit (approval gate tested, submission intentionally not done).
Result: 10/10 node tests pass.

## Browser engine endurance - 30 Dec 2026 (this VM, real Chromium)
10 rounds goto+ariaSnapshot+click+goto on local test site (VM egress proxy blocks direct Chromium tunnel to public sites; TEST_URL=https://example.com on cloud VM): 41/41 actions success, 0 crashes, 7.6s wall, screenshot 12,675 bytes, node RSS 146MB, load avg 1.66. Public-site browser test pending cloud VM deploy. This proves engine mechanics, NOT 240h capacity.

## Browser engine v2 Northflank-ready (30 Dec 2026)
- API test `browser-engine/tests/api-test.js`: 14/14 pass locally (real Chromium, local test site). Unauthorized 401, session create, navigate 200, observe accessibility tree, extract, type form fill, click submit demo, click link, scroll, screenshot 4,714 bytes, metrics, idle auto-shutdown after 3s test timeout, restart recovery, close session. Wall 7.7s, Node RSS 124 MB, CPU user 816ms/system 136ms.
- Endurance: 10 rounds, 41/41 actions, 0 crashes, 4.0s, screenshot 12,195 bytes, Node RSS 146 MB. Chromium summed RSS ~941 MB (shared pages double-counted).
- Public site https://example.com from this VM: FAIL, VM egress proxy blocks direct Chromium tunnels (known local limitation, not engine code). Public-site test must run on Northflank after deploy, steps in browser-engine/NORTHFLANK.md.

## Provider pass 30 Dec 2026
13/13 tests pass. Simulated: NVIDIA 429 -> Z.AI fallback, Cohere response shape, Z.AI paid-model guard, quota-exhausted checkpoint error, honest not-connected status. Real: example.com read. NOT tested live: any provider API (no keys configured yet) - no fabricated connections.

## Intelligent multi-model router - 30 Dec 2026
- worker-single.js: 12-model verified-free catalog (Gemini 2.5 Flash/Flash-Lite, Groq gpt-oss-120b/20b, OpenRouter free router + Nemotron Ultra :free + Gemma 4 31B :free, Cohere Command A/R7B trial, Z.AI GLM-4.7/4.5-Flash + 4.6V-Flash vision), scored reasoning/coding/vision/tool/speed/context.
- Task classifier (vision/coding/tool/long_context/reasoning/fast/general) + weighted ranking with observed success/latency, cooldown skip, zero-cost allowlist guard.
- Endpoints GET /health, GET /models?task=, POST /chat {messages|prompt, taskType:auto, simulate:{rateLimitProviders:[...]}} returning provider/model/servedModel/latencyMs/attempts[]/usage. Conversation preserved across fallback. Usage/cooldown/quota-reset tracked per provider+model in memory, D1-ready (provider_usage table, env.DB).
- Dashboard defaults to https://nexus-api.crazzyjadu.workers.dev, live provider panel from /health+/models, chat shows actual response + provider/model/latency/attempts/errors, simulate-429 toggle.
- Tests: 19/19 pass (13 existing + 6 worker-router: catalog/guard, classifier/ranking, /models+/health no keys, simulated-429 fallback to Z.AI with context preserved and zero real calls to simulated providers, real-429 cooldown fallback, paid model refused).
- Live check 30 Dec: nexus-api Worker still serves Hello World template; real router code deploy pending Cloudflare Git integration/paste by parent. Provider live tests run after deploy via /chat per provider.

- FreeLLMAPI adapt tests: compression, handoff, health circuit, registry/guard, simulated fallback opt-in gate. worker-router+adapt 14/14 pass 30 Dec 2026.

## Dynamic registry - 30 Dec 2026
42-model seed, discovery refresh free-only filtering (mocked provider lists: paid OpenRouter/Gemini Pro/Groq llama-enterprise/whisper rejected, new :free/Flash/Command accepted), cache hit, capability detection, Workers AI env.AI chat (mock binding), guard patterns. Tests 23/23 pass in worker-router+nexus suites at time of run (sibling FreeLLMAPI adapters landing in same file).

- Registry audit tests updated counts/fields/Pollinations correction; live provider inference still pending deploy/accounts.

## Autonomous engine tests 30 Dec 2026
- tests/agent-engine.test.js 6/6: tool allowlist/no-shell/injection/private-IP block; memory+conversation endpoints; simulated model tool loop with mocked example.com http_read + memory_add + final verified, plan/verify/checkpoint steps; pause/resume/cancel/step-limit checkpoint; browser click approval gate 403 -> approve -> honest BROWSER_ENGINE_URL not-configured; workflow save; simulated 429 agent fallback checkpoint with rate_limited attempts; admin token 401.
- Simulated only for model responses/429; live provider inference pending deploy, not claimed.

## Dev module 30 Dec 2026
- dev-module.test.js 4/4: status/path guard/security review/plan/CI yaml; workspace files versions rollback; generate via mocked Groq coding fallback + deploy/GitHub approval gates; demo CRUD.
- Full suite run before push (see CI). Live verification after push: /api/dev/status, /api/demo/health, demo-app Pages 200, GitHub Actions run.

## Continuous Improvement Engine
- tests/improvement.test.js: 7/7 (benchmark evidence weighting, measured
  routing change, recurring failures, workflow learning, source inspection,
  regression + deployment gate incl. security-ack, daily report, full API
  flow experience->learn->regression->approval->deploy gate, rollback gate).
- Full suite: 48/48 pass. No live model quota spent by improvement tests.

## Live provider tests 2026-12-30 evening IST (deployed Worker, real requests)
Endpoint https://nexus-api.crazzyjadu.workers.dev, prompt "Reply NEXUS OK", explicit model each.
- Gemini gemini-3.5-flash-lite: OK, 7184ms (8911ms earlier). gemini-2.5-flash/-lite: HTTP 404 retired for this account, removed from seed+gate. gemini-3.6-flash: 503 transient, fallback OK.
- Groq openai/gpt-oss-20b: OK 354ms. gpt-oss-120b fallback OK 177-484ms.
- OpenRouter openrouter/free: OK 441ms, served liquid/lfm-3-1.7b:free.
- Cohere command-a-03-2025: HTTP 401. Error detail shows stored secret is the OpenRouter key (masked ending 33b3), wrong paste. Adapter verified correct (v2/chat, Bearer, X-Client-Name, key trim). Needs Cohere trial key re-pasted into COHERE_API_KEY secret. Fallback to Groq OK.
- Z.AI glm-4.7-flash: OK 3053ms. glm-4.5-flash: 429 rate limited, cooldown set, fallback OK.
- Cloudflare Workers AI @cf/openai/gpt-oss-20b: OK 834ms, env.AI bound.
- NVIDIA: auth OK after NVIDIA_PROTOTYPING_OK var moved into wrangler.toml (dashboard var was overwritten by Builds deploy). Seed models EOL (410 llama-3.3-70b/nemotron-super, 404 deepseek-r1); discovery via integrate.api.nvidia.com/v1/models added, pending deploy verification.
- Discovery live: gemini 9, groq 3, openrouter 15, cohere 401 (wrong secret), registry 61 total before Gemini fix.
- Unit tests 37/37 pass.
- NVIDIA discovery live: 22 models, registry total 76. nemotron-3.5-lightning-30b-a3b OK 2941ms, qwen/qwen4-35b-a3b OK 3716ms. EOL seeds replaced, embed/guard models filtered.

## Adaptive learning (2026-12-30)
- tests/learning.test.js: 8/8 (extraction explicit vs inference, secret/OTP
  refusal, latest-explicit-wins conflicts, approval scope/expiry/consumption,
  performance verdicts, deterministic dash enforcement, full API
  observe/status/correct/delete/approval-check, DEMO correction learned in
  session 1 and applied in brand-new session 2 with empty history).
- Full suite: 56/56 pass (also fixed stale worker-router test model id
  @cf/meta/llama-3.3-70b... removed from catalog -> @cf/openai/gpt-oss-20b;
  that test was failing 47/48 before this change).
- No model quota spent: extraction/enforcement deterministic.

## Cohere live retest 2026-12-30 19:39 IST
- Real request: POST https://nexus-api.crazzyjadu.workers.dev/chat, prompt "Reply NEXUS OK", explicit model command-a-03-2025.
- Result: HTTP 200, ok:true, provider cohere, servedModel command-a-03-2025, single attempt status ok (no fallback), latencyMs 3041, totalLatencyMs 3709, persistence d1. Response text was a verbose explanation about "NEXUS OK" rather than the exact two words, but a genuine Cohere completion.
- This supersedes the earlier Cohere HTTP 401 above: COHERE_API_KEY secret now holds a valid Cohere trial key (previously the OpenRouter key had been pasted). Cohere is connected and tested live.

## Storage Intelligence (2026-12-30)
- tests/storage.test.js: 8/8 (audit coverage, credential/OTP policy,
  source/records/screenshot/large-file routing, SHA-256 duplicate +
  probable detection, monitor totals/warnings/growth, API register +
  duplicate 409 + credential 400 + content not stored, approval-gated
  soft delete with direct-delete refusal, status/audit/seed/demo).
- Full suite: 64/64 pass. No model quota spent (deterministic policy).

## File Organization tests (2026-12-30)
- tests/files.test.js 3/3: classification/naming/secrets, search/tree/version/archive/overview/analytics, worker projects/organize/search/preview/version/transfer+delete approval/demo/status. Full suite 71/71 pass.

## FreeModel live test 2026-12-30 20:00 IST
- Real request: POST https://nexus-api.crazzyjadu.workers.dev/chat, prompt "Reply NEXUS OK", explicit provider freemodel, model deepseek-v4.1-flash-1017 (free-plan allowlisted).
- Result: ok:true, provider freemodel, servedModel deepseek-v4.1-flash-1017, text "NEXUS OK", single attempt status ok (no fallback), latencyMs 8666, totalLatencyMs 10133, persistence d1.
- Registry: freemodel tested=true, integration integrated-tested-live.

- 2026-12-30 nabh live: gpt-oss-20b NEXUS OK latencyMs 1264 total 3359 no fallback. Meldport adapter integrated pending MELDPORT_API_KEY secret/live test.
- 2026-12-30 meldport live: discovery 3 :free models, gpt-5.6-luna:free NEXUS OK 6494ms; mistral-medium-3.5:free timeout 30s, fallback Groq ok.
- 2026-12-30 blaze live: free/qwen3.8-27b NEXUS OK latencyMs 1862 total 4632 no fallback, base api.blazeapi.org/paid/v1 free/* only.
- 2026-12-30 dreamprompting: adapter dreamprompting.com/api/v1, DREAMPROMPTING_API_KEY configured, discovery 3 pinned free models ok; chat groq/openai/gpt-oss-120b, google/gemini-3.1-flash-lite, groq/openai/gpt-oss-20b all HTTP 429 rate_limited, fallback Groq NEXUS OK. NOT counted tested; retest pending (possible shared-egress 100/min/IP limit or account quota).
- 2026-12-30 jamai live: ellm/Qwen/Qwen3.6-35B-A3B NEXUS OK latencyMs 993 total 3675 no fallback, PAT Bearer + X-PROJECT-ID var, ellm/* only.

## Limitations implementation 2026-12-30 (local, mocked externals)
- tests/limitations.test.js 6/6: admin fail-closed (503 unset / 401 wrong /
  200 correct, health public), exponential backoff + Retry-After floor,
  Drive OAuth refresh + multipart upload + sha256 dedupe + verify (mocked
  Google), AES-GCM encrypted backup + isolated restore-test + wrong-key
  rejection, 30% quota governor adaptive pause, honest Drive-not-configured.
- Live verification pending deploy + user secrets (NEXUS_ADMIN_TOKEN,
  Drive OAuth, NEXUS_BACKUP_KEY). Private APIs will refuse until token set.
- Live 2026-12-30 after push 38c8db4 (Workers Builds): /health ok,
  adminAuthConfigured=false, drive configured=false (3 OAuth secrets
  missing), backupConfigured=false; GET /api/memory 503, POST /chat 503,
  GET /api/quota/status 503 (fail-closed until NEXUS_ADMIN_TOKEN set).
  Full local suite 86/86 pass. CI workflow push rejected: OAuth token
  lacks workflow scope; ci.yml kept local at .github/workflows/ci.yml.

## Secure login sessions 2026-12-30 (local fake-D1 + suite)
- tests/sessions.test.js 3/3: token shape/ttl clamp/hash hidden; login
  exchange stores SHA-256 hash only (raw session + admin token absent from
  DB rows), HttpOnly cookie, session + cookie auth, CSRF 403 without
  header, list hides hashes, logout revokes (401 after), direct admin
  Bearer still ok; revoke-all keepCurrent, expired session 401, login
  rate limit 429 after 5 failures. Full suite 89/89 pass.
- Live authenticated chat pending NEXUS_ADMIN_TOKEN secret (browser paste,
  never chat). Until set, login/private APIs return 503 fail-closed.
- Live 2026-12-30 after push d2f3be2 (Workers Builds + Pages): /health ok,
  adminAuthConfigured=true, secureLogin advertised; POST /api/auth/login
  with wrong token 401, GET /api/auth/session unauthenticated 401,
  POST /chat unauthenticated 401; dashboard Login button live.
  Authenticated login/chat verification needs the user to login once in
  the dashboard (admin token never shared with agent/chat).

## Capability registry / routing / Drive queue 2026-12-30
- tests/capabilities.test.js 7/7: all catalog models full capability fields
  + Rs 0 quota; complexity classifier; simple ranks cheap-fast first,
  complex ranks strongest first; /models capabilities+performance+prompt
  classification; feedback x10 rating 5 gives positive routing weight,
  paid-model feedback 400; timeout falls back + cooldown set + recovery
  after expiry; Drive queue sanitize/dedupe/backoff/dead-letter/secret
  refusal/deferred process burns no attempts/backup-run failure 202 queued.
- tests/limitations.test.js updated: Drive upload with OAuth missing now
  202 queued+deferred (was 503) by design.
- Full suite 96/96 pass.
- Real API live Worker: /health ok, persistence d1, admin configured,
  15 providers; /models?task=coding&refresh=1 total 114 discovered,
  errors {}, top groq/openai/gpt-oss-120b. Authenticated chat not run
  (needs user login; admin token never shared).
- Live post-push 9d1dcb7 (Workers Builds + Pages): /models?prompt=translate
  -> task fast, complexity simple, total 114, top nabh/gpt-oss-20b cheap-fast
  q3.25 Rs 0 (2 verified samples, successRate 1, routingWeight 0.98 from
  real history); complex architecture prompt -> reasoning/complex, top
  groq/openai/gpt-oss-120b strongest q4.75. /health ok d1 with deferred
  Drive queue note; dashboard Deferred Queue button live.

## ACLIDE 2026-12-30
Gate: aclide true, other model names false. Mocked Responses adapter test:
exact model aclide, input array, no messages field, output_text parsed.
Full suite result recorded in commit/live verification below.
- Live post-push 29cf85b: /health ok d1, 16 providers, aclide
  keyConfigured connected health ok modelCount 1. /models?refresh=1 real
  discovery total 115 (was 114), sources aclide:1, errors {}. Authenticated
  aclide chat inference not run (needs user dashboard login); adapter
  mocked-tested, discovery live-tested with real secret. Rs 0.

## 2026-12-31 authenticated live benchmarks
freemodel/claude-haiku-5.5 reasoning PASS 10106ms. groq/openai/gpt-oss-120b coding PASS 618ms, planning PARTIAL 4/5 steps 1624ms, instruction PASS 666ms. Devices none paired. Dashboard compact-health provider panel guard fixed.

## 2026-12-31 browser intent
tests/browser-intent.test.js 6/6: intent parse (email/example/domain,
read-summarize not hijacked), simulated paired device navigate email +
example.com completed verified observations>=1 with observed title, legacy
no-title snapshot fallback, timeout checkpoint + result-endpoint finalize,
model-invented device_navigate approval-gated. Full suite 162/162.

## 2026-12-31 email task checkpoint fix (truncated JSON title)
Live: navigate job done, Gmail title in result, task stuck checkpoint behind
snapshot fallback. Root cause: extension detail capped 2000 chars, Gmail
JSON (title+headings+1500 text) truncated mid-JSON, title parse failed;
snapshot result truncated identically, finalize returned null forever.
Fix: tolerant parseJobObservation extracts title/url from truncated JSON;
finalize cross-job lookup (done navigate title wins over snapshot stage);
reconcileBrowserTask self-heals checkpointed task on GET /api/tasks(/:id)
so the stuck live task completes on next dashboard poll, no new job.
Extension v1.1.1: text 600, headings 10, detail cap 4000 (server result cap
4000 too). Tests: browser-intent 9/9 (3 new truncated-JSON cases), full
suite 165/165 (162 preserved). Rs 0.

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

## 2026-12-31 extension auto-update
tests/extension-update.test.js 4/4: semver compare/status, untrusted
manifest origin refused, hosted manifest == extension manifest ==
LATEST_EXTENSION version, heartbeat version report + outdated flag +
bad version ignored. Full suite 177/177 (173 preserved). Rs 0.

## 2026-12-31 extension maintenance acceptance
tests/extension-maintenance.test.js 8/8: strict commands/no eval,
cloud workflow+model change no reload, heartbeat protocol/actions/
pending permissions + legacy compat, unsupported gmail_search on
v1.1 queued not assigned with explanation + unknown action 400,
maintenance pause assigns nothing + idempotency no duplicate,
pairing migration preserves credential, signed release verifies and
tampered version/hash/origin/archive rejected, interrupted-update
recovery + optional permission explicit-only. Full suite 185/185.
- 2026-12-31 dreamprompting retest: HTTP 429 again. Temporarily disabled from routing/catalog/discovery/health; explicit test 503 no call; secret + registry pending kept.
