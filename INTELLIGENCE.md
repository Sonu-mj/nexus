# NEXUS Intelligence Enhancement

Baseline 128/128. Authenticated live benchmarks run separately through the
dashboard session (secrets never extracted); their verified results land in
`model_benchmarks` and feed the dynamic rankings below. This milestone adds
the machinery those results drive, measured on unseen cases.

## Dynamic quality rankings (actual, not advertised)
`src/intelligence.js qualityRankings`: per provider/model/category
(reasoning, coding, planning, vision, instruction, tool separately).
Verified benchmark score/ok is the evidence; advertised catalog score is a
weak prior shrunk toward neutral (weight 3) that fades as samples grow.
Evidence = sqrt(n/10), latency penalty evidence-scaled. Unverified samples
never move ranking. Wired into `rankModels` as `qualityAdjustment`
(capped +-6, cannot override zero-cost/cooldown/safety gates).
API: `GET /api/intelligence/rankings?category=`.

Test evidence: advertised-star (reasoning 5, no samples) initially outranked
a proven model (10 verified, avg 4.8); prior shrinkage fixed it, proven now
ranks first. That bug was caught by the new tests, not hidden.

## Selective verification
`selectiveVerify`: simple tasks skip (zero extra cost). Difficult tasks
(complex, reasoning/coding/vision/tool, quantitative, multi-step) get
deterministic solvers first: harmonic-mean average speed, percent, work
rate, safe arithmetic parser (no eval), code syntax+safety check.
Independent verifier hook only when injected. No solver = verdict
`uncertain`, never claimed verified. Wired into `/chat` and `modelChat`
as `selectiveVerification` with correction text on mismatch.
Acceptance failure reproduced and caught: 60/120 km/h average speed
claimed 120, deterministic expected 80, verdict mismatch.

## Weak provider routing
`weakProviderGate`: AI Horde / Pollinations blocked for sensitive and
difficult tasks (complex, or reasoning/coding/vision/tool/long-context,
or non-simple general) even with crowdsourced opt-in, unless explicit
`allowWeakCrowdsourced:true`. Simple non-sensitive fallback still allowed.
`rankModels` sorts weak-blocked last (previously keyless AI Horde sorted
first when other providers had no key in env; caught by test, fixed).

## Unseen benchmark cases
10 cases not used in earlier fixtures, deterministic graders per category
(numeric, code, keywords, exact JSON, word count, tool call).
`GET /api/intelligence/unseen`, `POST /api/intelligence/grade`.
`npm run intelligence` (0 LLM requests, Rs 0): weak-answer baseline
overall 0.00, after selective-verification corrections reasoning
0.00 -> 1.00, overall 0.00 -> 0.30. Coding/planning/instruction/tool/
vision remain 0 on weak answers: verification corrects what it can prove,
it does not fabricate quality. Live model answers come from authenticated
dashboard benchmarks; vision/tool cases pending that evidence.

## Adaptive long-duration task
`runAdaptiveTask`: genuinely branching on observations (low quality ->
replan, temporary failure -> switch strategy, permanent -> escalate,
done claim -> verify), serialisable checkpoints, resume never repeats
completed steps. Benchmark: weak pass + rate limit + interruption +
resume = completed, replans 2, checkpoints 4.

## Unseen application
Requirement: habit streak calculator. Built, executed, tested isolated
2/2 pass. Code source: deterministic template; AI-generated code pending
authenticated provider access from CLI (no keys in env, dashboard session
is browser-only). Labelled pending, not claimed AI-generated.

## Pending real (not claimed)
Authenticated live benchmarks across providers (running separately via
dashboard), vision/tool-calling live scores, LLM-driven browser workflow
after Chrome pairing, AI-generated unseen app via authenticated provider.

## Authenticated live benchmark evidence (2026-12-31)
Via authenticated dashboard session, Rs 0, no secrets exposed:
- freemodel/claude-haiku-5.5 reasoning: PASS, 10106ms.
- groq/openai/gpt-oss-120b coding: PASS, 618ms; planning: PARTIAL 4/5 steps, 1624ms; instruction following: PASS, 666ms.
- Devices: none paired, so LLM-driven laptop browser workflow remains pending pairing, not claimed.
Rankings: groq gpt-oss-120b evidence-backed for coding/instruction, planning partial; freemodel claude-haiku-5.5 evidence-backed reasoning but slower. Dynamic quality rankings must weight these verified samples over advertised capability.

## Advanced planning intelligence (2026-12-31)
`src/planning.js`: goal understanding (objective/deliverables/constraints/requirements), decomposition with dependencies, feasibility (tools/permissions/devices/resources, Rs 0), dynamic replanning (temporary vs permanent, never repeat failed action), plan verification (missing deliverable/criteria/dependencies, approval, complexity), lessons applied, adaptive effort (simple goals 0 LLM calls), completion vs objective requires evidence.
Benchmark 15 unseen planning cases, 0 LLM calls: before 0.920 -> after 0.987. Failures fixed: payment/browser blockers now get refusal/queue approval step.
