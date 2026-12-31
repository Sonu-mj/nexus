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
