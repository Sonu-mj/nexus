# Critical capabilities 2026-12-31

Freeze nonessential. Rs 0. Simulated never counted real.

## 1 Browser execution
Package: chrome-extension/nexus-companion.zip (5,745 bytes), MV3, permissions
storage/alarms/activeTab/scripting only, host only nexus-api worker.
Install/pair instructions in chrome-extension/README.md (2 minutes).
Validation: package validator ok, least-privilege test pass.
PENDING REAL: devices none paired (authenticated dashboard check). LLM-driven
navigation/click/type/extract/multi-step on laptop NOT claimed until pairing.

## 2 Visual intelligence
Real non-sensitive screenshot vision-benchmark.png (11,363 bytes, local
Chromium): Order Status, alert Payment failed: card declined, buttons
Retry Payment / Cancel Order. DOM/accessibility observation extracted
heading/alert/buttons; domFirstDecision answered click-candidate Retry
Payment, uncertainty 0.15, visionNeeded false, zero vision quota.
5 graded cases (text/button/layout/error/action) in src/critical.js.
PENDING REAL: authenticated vision model benchmark - dashboard UI has no
image upload, so live vision scores NOT claimed. Vision is fallback only
when DOM/accessibility insufficient.

## 3 Autonomous software development
Authenticated evidence (dashboard, separate run): groq openai/gpt-oss-120b
generated complete Pomodoro HTML app in 2.5s, project bench-pomodoro.
Local real AI evidence (npm run critical): unseen library late-fee
requirement, architecture recorded, AI Horde generated code+tests, isolated
temp dir, attempt 1 failed, error fed back, attempt 2 node --test exit 0.
2 LLM requests, 26.9s total script, code 1,489 bytes, no template used.
Honest quality note: generated file layout messy (tests/module swapped in
one file) though tests pass; authenticated Groq app is stronger evidence.

## Resources
LLM requests: 2 AI Horde local + 1 authenticated Groq app. Human
interventions: pairing still required. Cost Rs 0.

## Update 2026-12-31 evening: device online + vision upload wired
Browser execution REAL: user loaded extension, paired device token, backend
returned online:true (chrome-extension, dom/accessibility/screenshot/click/
type/scroll/navigate/extract). Snapshot from laptop tab stored successfully
(headings extracted incl. Devices & Resources). Pairing blocker closed.
Visual intelligence: dashboard Visual Intelligence card (file upload
png/jpeg/webp max 1.5MB, preview, prompt, optional DOM observation JSON,
Analyze + Run Vision Benchmark) wired to authenticated POST /api/vision.
DOM/accessibility first (zero quota); explicit benchmark/upload routes image
only to authenticated vision-capable free models (gemini/openai-compat/
cohere/responses adapters), never crowdsourced, never stored, sensitive
screens pause. Benchmark grades 5 cases (text/button/layout/error/action)
on vision-benchmark.png in one call. Tests 156/156.
PENDING REAL: live authenticated vision benchmark score after deploy
(dashboard session run); not claimed until provider answer graded.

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
