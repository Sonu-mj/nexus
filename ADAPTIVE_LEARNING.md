# NEXUS Adaptive Learning

Learns automatically from conversation, corrections, explicit feedback,
approved/rejected actions and verified task/chat outcomes. No manual
retraining, no prompt editing, no model quota spent on bookkeeping
(deterministic extraction in `src/learning.js`).

## Five persistent systems (one D1 table: `learning_entries`)
1. **Preference** - communication style, language, length, format, technical/design preferences.
2. **Correction** - mistake + corrected approach + context; verified mistakes are not repeated.
3. **Experience** - which strategy/model/tool worked or failed on verified results.
4. **Approval** - approved/rejected with exact scope, one-time flag and expiry (default 24h).
5. **Performance** - applied/success/failure counts per entry; judged entries
   (3+ outcomes) get confidence adjusted up when helping, down when hurting.

Every entry: learned, evidence, confidence, context, source
(explicit vs inference), risk, scope, status, created/updated timestamps.
Confirmed (explicit) and inferred entries are counted separately in
`GET /api/learn/status` and shown in the dashboard.

## Rules
- Latest explicit instruction wins conflicts; inference never overrides explicit.
- Low-risk, confident (>= 0.6), active entries auto-apply: injected as a
  system prompt into every `/chat` and agent task, plus deterministic style
  enforcement (e.g. learned em-dash correction) after the model reply.
- Ordinary conversation is never authorization. Approval entries never
  auto-apply; `POST /api/learn/approval-check` requires exact scope match,
  unexpired, unconsumed. Sensitive actions can never hold permanent approval.
- Passwords, OTPs, API keys, tokens and card-like numbers are refused and
  redacted; they are never stored in learning memory.
- Wrong memories: `POST /api/learn/entries/:id/correct` or
  `DELETE /api/learn/entries/:id` (dashboard Delete button).

## API
`GET /api/learn/status`, `GET|POST /api/learn/entries`,
`POST /api/learn/entries/:id/correct`, `DELETE /api/learn/entries/:id`,
`POST /api/learn/observe|feedback|apply|approval-check|demo`,
`GET /api/learn/applicable`.

## Demo (correction remembered in a new session)
`POST /api/learn/demo` - session 1 learns "Never use em dash, use hyphen.
Keep answers short."; session 2 is a brand-new conversation with empty
history: the learned prompt is injected and a draft containing em dashes
comes back with plain hyphens. Covered by `tests/learning.test.js`.

## Persistence honesty
Durable when D1 `env.DB` is bound (auto-created table + schema.sql);
otherwise per-isolate memory, reported as such. Zero rupees.
