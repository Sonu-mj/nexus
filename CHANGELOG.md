# Changelog

## 2027-01-01 - Same-origin Workers Static Assets
- Frontend served from nexus-api workers.dev (allowlisted worker-assets,
  worker-first API/chat/health/models), GitHub Pages root redirects,
  legacy.html preserved. SameSite=Lax HttpOnly cookie, QR to Worker
  origin, relative API URLs. Tests 317/317 (mocked).

## 2027-01-01 - Zero-local Drive-first encrypted chat sync
- Browser chat is RAM-only: legacy local/session/IndexedDB chat and
  session keys wiped at startup, cookie-only session with volatile
  flag, RAM pair code, SW shell v8. Backend history load + top-3
  prefetch (latest 30), cursor pagination, honest sync badge.
- Encrypted immutable Drive revision bundles + manifest (gzip,
  AES-GCM, PBKDF2 from NEXUS_BACKUP_KEY), verify-before-pointer,
  durable coalesced queue, tombstone deletes, verified-only hot
  prune (24h TTL), cold hydration, My Space flush action.
- Fixed duplicate whole-history message persistence per chat turn.

## 2027-01-01 - NEXUS Anywhere cross-device
- Installable PWA (PNG/maskable icons, theme-color light/dark, safe-area),
  strict shell-only service worker (api/chat never cached, legacy uncached).
- Web Push RFC 8291 + VAPID in Worker (Rs 0, no Firebase/OneSignal):
  approval/reminder/task triggers, 404/410 pruning, generic payloads.
- QR + 6-digit pairing (HMAC hash-only, 60s, single-use, attempt burn)
  minting revocable labelled sessions; multi-device brain sync with
  honest queued-for-laptop labelling. Tests 299/299 (mocked).

## 2026-12-31 - v2 Phase 4 execution hands (branch, not deployed)
- Google Calendar/Tasks/Docs/Gmail APIs, per-service least-privilege
  OAuth, approval-bound writes, Gmail drafts only (send/delete/archive
  blocked), trusted-provider mail summarization with injection fencing.
- Chrome extension v2.0.0 protocol v2: Set-of-Mark indexing, declarative
  JSON playbooks, signed release. Local companion bridge allowlist daemon.

## 2026-12-31 - v2 Phase 3 orchestration (branch, not deployed)
- Cloudflare Workflow agent loop with signed approval wait/resume, single
  NEXUS_BRAIN SQLite Durable Object (hibernating WebSockets + alarms),
  Pages single-origin proxy, HttpOnly Strict cookie sessions, optional
  AI Gateway (Unified Billing OFF). Rs 0, polling/inline fallbacks kept.

## 2026-12-31 - Minimal frontend rebuild
- Ultra-clean design system: #F8F9FA + sky ambient glow, dark #131314/#1E1F20,
  Plus Jakarta/Inter + JetBrains Mono, one 1.75px SVG icon set, no emoji/glyphs.
- 100dvh shell, collapsible 56px/260px rail (logo, new, search, workspaces,
  files, recent history, settings, avatar), provider-health pill + quota
  drawer, incognito temporary chat.
- Hero greeting + suggestion pill + shared 700px pill composer (plus menu,
  model selector with quota dots, mic/send/stop morph) + Chat|Task switcher;
  same composer node moves home -> chat -> split. Resizable split divider.
- Thread-keyed history with workspace restore, streaming, markdown with
  syntax highlighting, actions/attribution, auth banners, scroll-to-bottom.
- Files/Library workspace (live /api/files), Engine Room Quotas tab with
  reset countdowns. API keys stay Worker-secret only. Rs 0, legacy.html rollback.
- Tests 241/241; desktop 1280 + mobile 375/390/430 screenshot/QA verified.

## 2026-12-31 production stabilization
Blaze REMOVED completely (legacy full-access key unrevocable, no support chase), backup key-check canary, storage integrity/allocation, execution classification, release gate docs/scripts. Tests 193/193, Rs 0. See STABILIZATION.md.
## 2026-12-31 extension maintenance v1.4.0
Stable action library protocol v1, compatibility heartbeat, pairing-safe migrations, optional permissions, signed verified Update-Nexus.ps1 with rollback, dashboard compatibility detail. Tests 185/185, Rs 0.
## 2026-12-31 browser intent
Open email/example.com goals queue navigate jobs to paired Chrome extension and verify observed page title; extension v1.1.0 new-tab navigate with title report, 30s poll.
## 0.1.0 - 30 Dec 2026
MVP: dashboard, agent, router, policy, memory, workflows, approvals, tests, docs, GitHub Pages.

- 2026-12-31: gmail_search claimed/queued loop fixed v1.4.1 (Gmail host permission + compatibility gate + permanent-error checkpoint); tests 186/186.

- 2026-12-31: explicit provider test POST /api/router/test (auth-only, one provider+model, no fallback/cache, provider/model/latency/error reported) + dashboard Provider Management test UI with DreamPrompting/Aclide presets; tests 202/202.

- 2026-12-31: Drive backup stack fix: chunked b64() (spreading whole ciphertext into fromCharCode threw Maximum call stack size exceeded on real D1 backup); Drive errors now surface Google subcode (invalid_grant/invalid_client/errors[].reason) in upload/backup/queue responses and dashboard upload test; tests 202/202.

- 2026-12-31 Drive backup queue fix: GOOGLE_DRIVE_OAUTH_BLOCKED=0 in wrangler.toml (git deploys no longer overwrite dashboard 0); POST /api/drive/queue/process {force:true} auth-only bypasses backoff (never OAuth/config gates); dashboard Force Process Queue sends force; successful direct /api/backup/run clears stale queued backup items; deduped manual failure resets backoff. Tests 203/203.

- 2026-12-31 Waterfall integrated: WATERFALL_API_KEY, https://api.getwaterfall.org/v1, only waterfall/free-smart free gate + discovery + dashboard preset + explicit no-fallback test; Free Smart no card 20 req/min. SilvR blocked: Discord account must be 90 days old, registry updated. Live inference pending secret paste.

- 2026-12-31 Daily Driver v1.0: feature freeze (bugfix/reliability/security/tests/docs/CI only; provider onboarding + new features deferred), 7-day real-use evaluation started 2026-12-31 (running, not claimed complete), daily improvement report (success/quality/mistakes/latency/resources/feedback), verified-task-to-skill conversion, evidence-only workflow/routing optimization (5+ samples, capped), dashboard panel + feedback. Tests 212/212 (205 preserved + 7 new). Rs 0.

- 2026-12-31 DreamPrompting temporarily disabled: retest HTTP 429 again; removed from routing/catalog/discovery/health (health=disabled, modelCount=0), explicit test returns 503 with no provider call. DREAMPROMPTING_API_KEY secret kept, free gate + registry pending-live-test kept for re-enable. Tests 212/212. Rs 0.

- 2026-12-31 Daily operation mode: journal from actual conversations/tasks/corrections/approvals/rejections/feedback (counts + redacted summaries, no raw bodies/secrets), recurring-failure detection with safe verification actions, time-saved with measured vs labelled category estimates (verified completed tasks only), reliability-first priorities, security/spending unchanged. GET /api/daily-driver/journal, POST journal/entry, dashboard panel updated. Tests 217/217 (212 preserved + 5 new). Rs 0.
- 2026-12-31 v2 upgrade branch (feature/phase-1-v2, not merged/deployed):
  Phase 1 AGENTS.md/skills/memory-D1/Engine telemetry/modular Worker;
  Phase 2 3-tier memory (profile/FTS5+embeddings/entities/proposals) +
  Architect-Worker-Critic loop; Phase 3 Workflows + NEXUS_BRAIN DO +
  single-origin cookie auth; Phase 4 Google Workspace APIs + extension
  v2 SoM/playbooks + local bridge. Final gate: tests 281/281, secret scan
  zero, release-check exit 0. Live behaviour unverified until owner deploy.
