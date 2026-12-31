# NEXUS Unified Agent Intelligence

Integrated existing modules, no new module: planning + memory context + skill
composition + model router + safe tools + selective verification + learning.

## Loop
Understand (deterministic) -> memory assemble -> advanced plan -> compose
verified skills -> model decision (labelled model) -> validated tool calls
(allowlist schemas, approval gates) -> observe tool results (labelled tool)
-> replan on failure -> selective verification with assumption check ->
completion vs objective with evidence -> learn reusable skill only if verified.
Events carry phase, source (model/deterministic/tool), uncertainty, time.
Requests, latency, human interventions counted.

## API
- POST /api/unified/run {goal, approved?, skills?} authenticated. Uses
  modelChat (free router, tool definitions) + runTool allowlist.
- POST /api/unified/vision {observation, goal} decision harness: no visual
  evidence = request screenshot; sensitive screen = pause user; click
  candidate still approval-gated. Screenshot not stored.

## Security
Sensitive auto-detection (credentials, personal data, email, phone-like):
caller flag can add, never remove. Weak crowdsourced providers blocked for
sensitive tasks even when allowWeakCrowdsourced override is set, wired into
modelChat providerAllowed. Difficult tasks also routed away from weak.

## Evidence
- Authenticated live tool task PASS: groq/openai/gpt-oss-120b 665ms,
  http_read + memory_search correct (dashboard session, 2026-12-31).
- Earlier authenticated: freemodel reasoning pass 10106ms, groq coding
  618ms, planning partial, instruction 666ms.
- Devices: none paired. Real Chrome extension workflow pending user
  load+pair, not claimed. Vision live screenshot pending pairing/session.
- AI-generated unseen app via authenticated provider pending explicit run;
  deterministic app builds previously verified, not relabelled AI.
- Dashboard map error: compact-health guard fixed in code; stale service
  worker cache suspected, cache bumped nexus-shell-v3-unified + sw.js?v=3
  update check.
- Cost Rs 0.
