# Phase 4 — plan + grill

Plan: Google Workspace APIs (Calendar/Tasks/Docs/Gmail), Chrome
extension v2.0 protocol v2 (Set-of-Mark + declarative playbooks), scoped
local companion bridge. Rs 0, AGENTS.md invariants win.

## Grill findings (fixed in this phase)

1. **One OAuth token = blast radius.** A single refresh token holding
   Drive+Calendar+Tasks+Docs+Gmail scopes means one leak owns
   everything. Fix: separate refresh-token secret per service
   (`GOOGLE_CALENDAR_REFRESH_TOKEN`, `GOOGLE_TASKS_REFRESH_TOKEN`,
   `GOOGLE_DOCS_REFRESH_TOKEN`, `GOOGLE_GMAIL_REFRESH_TOKEN`), same
   OAuth client, each consent grant carrying only its own scopes.
   Drive grant unchanged (`drive.file`).
2. **Least-privilege scopes, honestly.** Calendar: `calendar.events`
   only (read+write events; free/busy computed locally from events,
   no `calendar.readonly`/`calendar.freebusy` grant). Tasks: `tasks`.
   Docs: `documents`, but code restricts read/append to documents
   NEXUS itself created (tracked in D1 `google_docs`). Gmail:
   `gmail.readonly` + `gmail.compose`. Grill truth: `gmail.compose`
   technically permits sending — Google offers no drafts-only scope.
   Fix is code-level: no send/delete/archive route exists in the
   Worker, those verbs return 403, and a test asserts no send
   endpoint string exists in the Google module.
3. **Approval hash bound only truncated detail.** `approvalGate`
   hashed the first 500 chars, so payload beyond that was unbound.
   Fix: canonical full-payload hash (`detailHashFor`) for Google
   writes, playbook consequential steps, and bridge write/run jobs;
   display detail stays a short preview. Resubmitting a changed
   payload with an old approvalId creates a new approval, never
   executes.
4. **Email/webpage prompt injection.** Gmail bodies and page text are
   untrusted data. Fix: bodies reach only trusted authenticated
   providers (gemini/groq/cohere/cloudflare/zai — never crowdsourced
   or aggregator routes), wrapped in explicit untrusted-data
   delimiters with ignore-instructions system text, OTP/secret-like
   strings redacted before any provider call, sensitive search terms
   refused. Summarization is the only body-to-model path.
5. **Extension MV3.** SoM tags must never read input values (password
   fields excluded entirely, values never extracted), overlay is
   temporary and removed, click/type by index revalidates the
   element identity before acting, protocol v2 stays backward
   compatible (v1 devices get update-required for new actions, jobs
   stay queued). Playbooks are declarative JSON validated against a
   strict schema — no eval, no remote JS, unknown fields rejected —
   and every consequential step needs a fresh action-bound approval
   on every replay.
6. **Local bridge allowlist.** Arbitrary shell is the failure mode.
   Fix: zero-dependency Node daemon, `shell:false`, only exact argv
   scripts named in local `bridge.config.json`, file access confined
   to realpath-resolved configured roots (symlink/traversal checked),
   secret-like filenames refused, writes/runs require approval proof
   (approvalId + full-payload hash) verified locally before acting,
   clipboard is write-only handoff. Outbound WebSocket to
   NEXUS_BRAIN is a wake-up signal only; job claim/result stay on
   the existing lease/idempotent HTTP device protocol, so a forged
   WS frame cannot inject work.
7. **Honest health.** Configured != verified. `/api/google/status`
   reports configured services and, only when asked, tokeninfo
   granted scopes vs required scopes. Release check fails on any
   forbidden scope and labels an undeployed Google field
   unverified instead of faking a pass.

## Owner steps later (not done here)

- Google Cloud: enable Calendar/Tasks/Docs/Gmail APIs on the existing
  project; consent each service separately with only its scopes;
  store each refresh token as its own Worker secret. Never paste
  tokens in chat/repo.
- Extension: reload v2.0.0 unpacked (or verified updater), pairing
  token survives; heartbeat should report protocol 2.
- Bridge: copy `bridge.config.example.json` to `bridge.config.json`,
  set roots/scripts, pair once (admin), token file stays local
  chmod 600, run `node bridge.mjs`.
