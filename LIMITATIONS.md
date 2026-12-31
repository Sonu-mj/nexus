# NEXUS Limitations - implemented 2026-12-30

Monthly cost Rs 0. Nothing marked complete without a test below.

## 1. Secure administration (fail-closed)
- Previous: `adminOk` returned true when `NEXUS_ADMIN_TOKEN` unset; private GETs open.
- Now: `/api/*` (all methods) and `/chat` require Bearer admin token.
  Unset/weak (<16 chars) token => 503 setup error. Wrong token => 401.
  `/health` and `/models` stay public status only, no keys, no private data.
  Constant-time compare.
- Secure login sessions (2026-12-30): `POST /api/auth/login` exchanges the
  admin token ONCE for a 256-bit revocable session token (default 30d,
  max 90d). Only its SHA-256 hash is stored (D1 `admin_sessions`, memory
  fallback reported honestly). Dashboard stores only the session token,
  never the admin token; old stored admin token is wiped on load.
  HttpOnly Secure SameSite=None cookie also set; cookie-only mutations
  require `X-Nexus-Request: 1` (CSRF guard). `GET /api/auth/session`,
  `POST /api/auth/logout` (revokes), `GET /api/auth/sessions` (hashes
  never exposed), `POST /api/auth/sessions/:id/revoke`,
  `POST /api/auth/sessions/revoke-all` (keepCurrent). Login rate limit:
  5 failures/15min per hashed IP => 429. Direct admin Bearer still works
  for scripts. Tokens never in chat, frontend code, URLs or logs
  (login/logout log session id only).
- User action: generate a cryptographically secure token, set it as
  `NEXUS_ADMIN_TOKEN` Worker secret (browser paste), then login once in
  dashboard Settings. Until then private APIs intentionally refuse.

## 2. Provider reliability
- Previous: fixed Retry-After cooldown on 429 only.
- Now: exponential backoff with jitter, Retry-After floor, cooldown on
  429/408/5xx/timeout, consecutive-failure tracking reset on success,
  fallback to next ranked free provider with full context (existing).
  Key rotation for FreeModel/Nabh/Meldport/Blaze/DreamPrompting is a
  browser/account action, tracked separately; code needs no change.

## 3. Google Drive integration
- Code: OAuth refresh-token flow (access token cached in isolate, never
  stored), multipart upload, SHA-256 appProperties dedupe, download,
  integrity verify, MIME map (images/PDF/docs/sheets/code/ZIP), folder
  parent, project tag. No delete endpoint. 30% storage policy unchanged.
- Endpoints: `GET /api/drive/status`, `POST /api/drive/upload`
  (name + contentBase64), `GET /api/drive/download?id=`, `POST /api/drive/verify`.
- User action: Google OAuth consent (drive.file scope), then Worker secrets
  `GOOGLE_DRIVE_CLIENT_ID/SECRET/REFRESH_TOKEN` (+ folder id var/secret).
  Status endpoint reports missing names honestly until then.

## 4. Disaster recovery
- Daily cron (03:30 UTC) + `POST /api/backup/run`: exports D1 tables
  (conversations, messages, tasks, memory, workflows, approvals, logs,
  learning, experience, benchmarks, storage, files, dev, provider usage),
  AES-GCM encrypts (PBKDF2 from `NEXUS_BACKUP_KEY` secret), SHA-256
  checksum, uploads to Drive, records version in `backup_records`.
- `POST /api/backup/restore-test`: decrypt + checksum + isolated
  validation only. Production restore is never automated; approval required.
- User action: set `NEXUS_BACKUP_KEY` secret + Drive OAuth above.

## 5. GitHub CI/CD
- `.github/workflows/ci.yml`: contents:read, syntax check, secret-pattern
  scan, full tests, 10m timeout, concurrency cancel. Deploy stays
  Workers Builds on main; rollback via git revert / Workers rollback.
  Learning proposals cannot deploy without approval + regression (existing).
- Note: pushing workflow files needs GitHub `workflow` scope on the token.

## 6. Remaining providers
- Registry/audit unchanged here; onboarding continues in batches with
  official free verification. No paid endpoint enabled by this change.

## 7. Infrastructure optimization (30% governor)
- `GET /api/quota/status`: Cloudflare free limits, 30% targets, adaptive
  poll interval, cache TTL, batch size, pause-nonessential above 50%.
  Task checkpoints already persist per step in D1 and resume.

## Tests
`tests/limitations.test.js` (6): fail-closed 503/401/200, backoff,
Drive refresh/upload/dedupe/verify with mocked Google, encrypted backup
+ isolated restore + wrong-key failure, quota governor, honest Drive status.

## v2 branch limitations (2026-12-31, pre-merge)
- All Phase 1-4 behaviour is mocked evidence until owner merges/deploys:
  Workflow/DO/Pages, D1 FTS5 + real embeddings, Google APIs, extension
  v2 SoM, local bridge are unverified live.
- Quota remaining values are observed-usage estimates, not provider
  balances; unknown quotas display unknown.
- Streaming token-real only for OpenAI-compatible providers.
- API key entry in browser remains forbidden; keys stay Worker secrets.
- Drive upload and Google scope grants unverified by release-check.

## Zero-local Drive chat limitations (2027-01-01)
- Live Drive sync/hydration is mocked evidence only until the owner
  runs a signed-in flush and sees Synced to Drive on phone/laptop.
- Immutable revision bundles accumulate in Drive; tombstones do not
  delete Drive files (manual cleanup only, not claimed otherwise).
- drive.file cannot see pre-existing folders; bundles/manifest are
  discoverable via appProperties, folder only if app-created or
  GOOGLE_DRIVE_FOLDER_ID points to an accessible folder.
- D1 hot cache still bounded by free-plan limits; prune needs
  verified sync + 24h inactivity or explicit flush.
- Open conversation exists in browser RAM while the tab lives;
  zero-local means no persistence, not no in-memory display.
