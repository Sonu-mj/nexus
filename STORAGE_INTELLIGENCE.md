# NEXUS Storage Intelligence

Implemented 2026-12-30, before connecting any Google Drive account.
NEXUS manages its own storage: audit first, policy decides location,
registry tracks metadata, monitoring warns. No blind uploads. Rs 0.

## Audit: where data lives today

Full machine-readable audit: `GET /api/storage/audit` (`AUDIT` in
`src/storage.js`). Summary:

| Data | Location | Permanent? | Growth | Backup | Retention |
|---|---|---|---|---|---|
| Source code + docs (54 files, ~620 KB) | GitHub `Sonu-mj/nexus` | yes | low | git history | permanent |
| Dashboard/demo/registry exports | GitHub Pages (derived, public) | yes | low | regenerated from repo | until next push |
| Conversations + messages | Cloudflare D1 `nexus` | yes | high (every chat) | NONE automated - gap | until user deletes |
| Tasks/workflows/memory/learning | D1 | yes | medium | NONE automated - gap | permanent, user-correctable |
| Experience/benchmarks/reports | D1 | yes | high (every task + daily cron) | NONE automated - gap | reports permanent; raw rows prunable with approval |
| Dev projects/files/versions | D1 | yes | medium (snapshot per save) | github-commit approval-gated | versions permanent (rollback) |
| Approvals/logs | D1 | yes | medium | not critical | approvals permanent; logs 30 days recommended |
| API keys/tokens | Worker secrets / Secure Vault | yes | none | re-issue from provider | until rotated |
| Router cache/cooldowns/health | Worker isolate memory | no | bounded | not needed | 1h / isolate life |
| Dashboard settings/offline fallback | browser localStorage | no | none | none (device-local) | until browser cleared |
| Screenshots/observations | memory-temp | no | high if kept | never | task duration only |
| Browser cookies/sessions | browser-engine profile | no | low | never | profile life |
| Generated artifacts (reports/files) | D1 metadata + Drive (planned) | yes | medium-high | Drive copy once connected | per importance |
| Passwords/OTPs/card/private keys | do-not-store | never | n/a | never | never retained |

Known gaps the monitor surfaces: D1 has no automated backup; D1 row
growth for logs/experience/benchmarks is unbounded (in-memory caps only);
dashboard admin token sits in localStorage if set; D1 database size is
not yet measured (registry seed marks it unknown).

## Centralized registry

D1 table `storage_registry` (schema.sql, auto-created by Worker):
`id, name, size_bytes, type, project, importance, location, content_hash,
retention, backup_status, sensitivity, status, notes, created_at,
last_accessed_at, updated_at`. **Metadata only - file content is never
stored in the registry.** Content sent to the register endpoint is hashed
(SHA-256) and discarded. `storage_accounts` holds one row per authorized
storage account (provider/label/quota/used/status) - never tokens.

API:
- `GET /api/storage/status` locations, monitor, Drive auth state
- `GET /api/storage/audit` full audit + never-retain + backup gaps
- `POST /api/storage/policy` decide location without storing
- `GET|POST /api/storage/registry` list (filter location/type/project/
  importance/status/q) / register (409 on exact-hash duplicate)
- `POST /api/storage/registry/:id/access|backup|delete-request|delete`
- `GET /api/storage/monitor|accounts`, `POST /api/storage/seed|demo`
- Direct `DELETE` is refused (403) always.

## Policy engine (`decideStorage`, deterministic, no model quota)

- Credential (`.env`, `*.pem/key`, api-key/secret/token type, flagged):
  Worker secrets / Secure Vault only. Ordinary storage refused; registry
  keeps at most a metadata-only class entry, no content, no hash.
- OTP / never-retain: `do-not-store`.
- Cache/screenshot/observation/temp/disposable: memory-temp,
  task-duration or 7-day retention. Temporary data never grows D1.
- Source/code/docs (non-sensitive): GitHub (git history = backup);
  public static: GitHub Pages with a no-sensitive-data warning.
- Records/conversations/tasks/memory/learning/logs and small
  (<=512 KB policy cap) json/text/markdown/csv: D1. Sensitive data is
  D1-private only; GitHub/Pages explicitly rejected.
- Large binaries/reports/media: Google Drive once authorized; until
  then metadata registered in D1 and content held, with a warning -
  never uploaded blindly.
- Critical/high importance requires backup; if no backup target is
  connected the decision carries a `backup-gap` warning.

## Duplicates, monitoring, deletion

- Exact duplicates by SHA-256 `content_hash`: second copy refused (409),
  reuse existing (`allowDuplicate:true` overrides explicitly).
  Probable duplicates by same name+size flagged for hash verification.
- `monitor()`: totals by location/type/project, duplicate groups +
  wasted bytes, unbacked important items, retention-due items, unknown
  sizes, 7/30-day growth + projection, D1 quota % (5 GB free), warnings
  (quota 50/80%, backup gap, duplicates, stale, Drive not connected,
  admin token unset). Dashboard Storage Intelligence panel shows it live.
- **Never permanently delete without approval:** delete-request creates
  a dashboard approval; delete requires that approved, entry-scoped
  approval and is a soft delete (registry tombstone). Retention expiry
  only flags review - nothing auto-deletes.

## Google Drive: next step, auth needed

Policies are in place; Drive itself is NOT connected. Connecting needs
the user, per account:
1. OAuth consent for each Google account to authorize (browser step).
2. Refresh token stored only as a Worker secret (never registry/files).
3. One `storage_accounts` row per account (label/quota/used/status);
   policy then routes large artifacts + D1 backup exports to Drive and
   `GOOGLE_DRIVE_CONNECTED` flips decisions from hold to upload.
Until then `drive.authNeeded: true` in `/api/storage/status` and large
artifacts are held with metadata registered. Multiple accounts are
supported by design (account rows + per-account quota in monitor).

## Demo

`POST /api/storage/demo`: registers a demo report, refuses its exact
duplicate by hash, routes `.env` to secret store, screenshot to
task-duration temp, 40 MB archive to held-for-Drive, returns monitor.
`POST /api/storage/seed`: registers the real current system (repo,
Worker, dashboard, D1, secrets class entry, registry exports, local
workspace) so monitoring starts from truth, not empty.

## Storage-first 30% optimization policy (2026-12-30)

Normal utilization stays at or below **30% of verified authorized
capacity**; 70% is reserved for future projects and exceptional
workloads. Storage is never filled unnecessarily.

- **Verified capacity only:** an account counts only when authorized
  AND its available space is verified (`verifiedAvailableBytes`, or
  verified quota minus used with `verifiedAt`). Nominal/advertised
  quota (e.g. Drive 15 GB, D1 5 GB) is ignored until verified.
  Register accounts via `POST /api/storage/accounts` (tokens refused:
  Worker secrets only).
- **Admission gate:** registering an artifact is checked against
  verified capacity. Projected use over 30% requires a justification
  (`justification`), over 50% requires user approval
  (`storageApproved:true`), over 100% is blocked. Only authorized
  cloud locations (GitHub/Pages/D1/Drive) count toward utilization;
  temp/local/secret locations do not.
- **Per-project budgets:** default 25% of the 30% target envelope per
  project, explicit budgets override; over-budget needs justification.
  Per-account quota monitoring reports used/verified/status per account.
- **Classes:** Permanent, Active, Temporary, Archive, Backup
  (`classifyFile`, stored as `storage_class` in the registry).
- **Dedupe:** SHA-256 content hash, exact duplicate refused.
- **Lossless compression:** real gzip (`POST /api/storage/compress`,
  CompressionStream) for text/json/csv/log/code; already-compressed
  binary formats skipped; per-type estimates in the optimize plan.
- **Selective backup:** critical/high + Permanent only, one copy per
  hash, Temporary/Backup excluded; gap bytes reported.
- **Temporary expiry:** auto-expire ONLY clearly Temporary
  (cache/screenshot/observation/temp/download) past retention under an
  approved retention rule (`STORAGE_TEMP_EXPIRY_APPROVED=1` or explicit
  plan flag). User files never auto-expire; everything else needs
  consent, and deletion stays approval-gated soft delete.
- **Incremental versions:** line-delta vs full snapshot, delta stored
  only when smaller (`POST /api/storage/version-delta`); rollback from
  base + deltas.
- **Log summaries:** old logs become compressed summaries (counts,
  error samples, time range) after 30 days with approval
  (`POST /api/storage/log-summary`).
- **Screenshots:** retained only when marked useful (30-day expiry),
  otherwise task-duration and discarded (`POST /api/storage/screenshot`).
- **Forecast + savings:** linear growth forecast (bytes/day, 30/90-day,
  days to 30/50/100%) and savings tracking (duplicate waste +
  compression + temp expiry, bytes and % of used).
- API: `GET /api/storage/policy-report`,
  `POST /api/storage/admission|optimize|compress|log-summary|version-delta|screenshot|accounts`.
  Dashboard Storage panel shows utilization vs 30% target, classes,
  project budgets, forecast and savings live.
