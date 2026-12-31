# NEXUS Production Stabilization (2026-12-31)

Rs 0. Verified results only. Tests: 193/193 (186 preserved + 7 stabilization).

## Phase 1 - Security
- Blaze: legacy full-access key has no revoke/delete UI (Reveal/Copy/Reset
  only). Per user order, Blaze integration DISABLED temporarily in router,
  discovery, health and explicit-model calls (`src/stabilization.js`
  DISABLED_PROVIDERS, providerStatus `disabled-security`). Code, free gate
  and BLAZE_API_KEY secret preserved for re-enable. User action: ask Blaze
  official support to revoke legacy key, or recreate account; re-enable only
  after confirmation.
- Backup key: `NEXUS_BACKUP_KEY` (Cloudflare secret only) AES-GCM/PBKDF2
  encrypts D1 backup bundles before Drive upload; decrypt only in isolated
  restore-test. Losing it = backups undecryptable. Recoverability UNCONFIRMED
  (no confirmed password-manager copy). No backup records exist yet, so
  rotation is safe NOW and only now: generate in Bitwarden first, save item,
  paste to Cloudflare, verify `POST /api/backup/key-check` canary (auth-only,
  encrypts/decrypts known plaintext, exposes no value/fingerprint).
- Audit (repo scan 2026-12-31): no real secret values in repo (only fake
  test fixtures); provider keys only in Worker secrets, sent only as
  Authorization headers to their own provider, never returned/logged;
  /api/* + /chat fail-closed admin/session auth, cookie mutations need
  X-Nexus-Request; device tokens shown once, SHA-256 hash at rest, revocable,
  extension storage trusted-contexts; dashboard stores only revocable
  session, admin token wiped; provider gates allowlist free models only,
  paid ids refused; crowdsourced AI Horde opt-in + sensitive-blocked.
  Residual: dashboard session in localStorage (XSS would steal session, not
  admin token; revocable), /health+/models public status only (no keys).

## Phase 2 - Persistent storage (prep done, OAuth blocked)
- Drive OAuth remains blocked (`GOOGLE_DRIVE_OAUTH_BLOCKED=1`): queue in D1,
  zero Google calls, no rejected-credential retries. Fresh consent is a
  user/browser action; then upload/download/refresh, encrypted backup and
  isolated restore must be live-tested before claiming done.
- Added `GET /api/storage/integrity`: missing-hash entries, duplicate hash
  groups, per-authorized-account utilization + headroom to 30% target,
  recommended allocation account. Unverified nominal quota never counted.

## Phase 3 - Model ecosystem (prep; signups/live tests via parent browser)
- DreamPrompting + Aclide: connected, live chat test still pending.
- Remaining 26 eligible, batches (avoid duplicates; NVIDIA + Cloudflare
  Workers AI already connected, excluded):
  - Batch 1: waterfall (chat/code/vision), moondream (vision specialist),
    silvr (volume quota, India unverified).
  - Batch 2: beatapi (Kimi family), typhoon (high RPM), septor (volume,
    Indian), exa (search-grounded, not LLM), freeai (coding/reasoning auto).
  - Batch 3: clod (Trinity), gizmo (Laguna), zro (256K context, non-sensitive
    only), nutrient (documents), airforce (quota insurance).
  - Skip: lucidity, electronhub, plugsky, novai, kenari, kiosapi, nagaai,
    numes, sixtydb (small/duplicate/off-brief); pollinations/aihorde already in.
- No registry entry proves tool-calling: live tool-call test required per
  provider before routing tool tasks.

## Phase 4 - Engineering reliability (prep; CI not live)
- `.github/workflows/ci.yml`: contents:read only, 10m, syntax + secret scan
  + npm test, no deploy from CI. NOT live: GitHub OAuth lacks workflow
  scope, push rejected. User action: `gh auth refresh -h github.com -s
  workflow` or paste via GitHub Actions UI.
- Regression gate: full npm test before push; Workers Builds deploys main.
- Rollback: `git revert <commit>` + push, or Cloudflare deployment rollback;
  extension `Update-Nexus.ps1 -Rollback` (files only, revoked creds never
  restored). Release verification: /health ok + persistence d1, dashboard,
  one authenticated chat, device heartbeat protocol. See
  `scripts/release-check.mjs`.

## Phase 5 - Execution availability
- `classifyExecution` separates cloud-api (24x7 Worker, no laptop) from
  device-browser (paired Chrome; queues in D1 offline/incompatible with
  lease + idempotency, resumes on reconnect) and hybrid.
  `GET /api/stabilization/status?goal=...` exposes this + disabled providers
  + backup-key report + release gate.
- Android: PWA interface-only today, poll refused 403. No background browser
  execution claimed. No 240 cloud-browser-hours claim without verified
  infrastructure capacity.
