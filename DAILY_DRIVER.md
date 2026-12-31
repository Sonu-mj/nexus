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

## Daily operation mode (entered 2026-12-31)
- Priority: reliability, then useful outcomes, then features. Security and
  spending restrictions unchanged (auth fail-closed, approvals one-time
  scoped, secrets never journalled, strictly Rs 0, never paid fallback).
- Learns from actual conversations, tasks, corrections, approvals,
  rejections and feedback already recorded in D1/memory.
- `GET /api/daily-driver/journal?date=YYYY-MM-DD` (auth): per-day journal
  (conversation/message/task counts, completed/failed/blocked, corrections
  redacted, approvals, rejections, feedback average, daily metrics),
  recurring failures, time saved, next reliability priorities.
  Counts + short redacted summaries only; no raw conversation bodies.
- Recurring failures: same normalized signature 2+ times across tasks,
  experience or corrections; safe action is a deterministic verification
  step; security/permission changes still need approval.
- Time saved: only verified completed tasks count. Measured only when a
  user-provided/measured manual baseline exists
  (`POST /api/daily-driver/journal/entry {kind:"time-baseline",taskId,manualMinutes}`);
  otherwise a category estimate, labelled not measured, low confidence.
- `POST /api/daily-driver/journal/entry` (auth) also records actual
  correction/approved/rejected evidence; secrets refused; approvals stay
  one-time scoped, never permanent.
- Dashboard Daily Driver panel shows mode, journal, recurring failures,
  time saved and next priorities. Tests 217/217.
