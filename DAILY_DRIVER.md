# NEXUS Daily Driver v1.0

Frozen 2026-12-31. Strictly Rs 0. Existing functionality and tests preserved.

## Feature freeze
- Allowed: bugfix, reliability, security, tests, docs, CI.
- Deferred: new provider onboarding, new features, new integrations.
- Check: `GET /api/daily-driver/freeze-check?change=<kind>` (auth).

## Seven-day real-use evaluation
- Started 2026-12-31, running, not complete until 7 real days elapse.
- Tracks per day and total: task success, answer quality, correctness,
  mistakes (repeated flagged), latency, resource consumption
  (requests, tokens est, cost Rs 0), user feedback, human interventions,
  recoveries.
- `GET /api/daily-driver/status` (auth): freeze state, evaluation,
  daily report, routing evidence, verified skill names.
- Dashboard: Daily Driver v1.0 panel, Refresh Evaluation + Save Feedback.
- `POST /api/daily-driver/feedback {rating:1-5, taskId?, note?}` (auth):
  stored as verified experience, feeds report and routing evidence.

## Verified task to reusable skill
- Only completed tasks with verified evidence convert; unverified never.
- `POST /api/daily-driver/skill {taskId}` (auth) saves via workflows,
  deduped by signature, provenance recorded, Rs 0.
- Consequential goals (send/post/submit/delete/pay/apply/publish) keep
  approvalRequired on every reuse.

## Evidence-only optimization
- Repeated mistake (>=2): safe auto-apply deterministic verification step.
- Latency: 5+ samples averaging over 15s, prefer faster measured providers
  for simple tasks.
- Low feedback (<3 over 3+): human review, never silent change.
- Routing: per provider/model adjustment only with 5+ measured samples,
  capped at +/-0.25; insufficient evidence means no change.
- Security, permission and consequential changes always need approval.
