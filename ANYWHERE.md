# NEXUS Anywhere (Cross-Device) - plan + grill

Evidence labels: mocked = unit tests; live-verified = exercised in
production; unverified = not yet exercised. Rs 0 throughout.

## Plan
1. Installable PWA: manifest + PNG/SVG icons + theme-color (light/dark)
   + safe-area/100dvh polish; strict service worker caching only the
   versioned static shell.
2. Web Push (RFC 8291 + VAPID, Web Crypto in the Worker, no
   Firebase/OneSignal): `push_subscriptions` D1 table, authenticated
   subscribe/unsubscribe/test, My Space -> Devices toggle, triggers on
   approval-required, schedule alarm/reminder, background task
   completed/failed; 404/410 subscriptions pruned.
3. Pairing: authenticated `POST /api/auth/pair-code` mints a single-use
   6-digit code (60s) + QR payload; `POST /api/auth/pair-redeem` on the
   login screen mints an independent revocable 30-day session with a
   device label. Admin-token login stays as fallback.
4. Multi-device sync: NEXUS_BRAIN broadcasts task/approval/thread
   events to every owner socket; HTTP polling fallback. Device-bound
   work queued while the laptop is offline is labelled honestly
   ("Queued for Laptop (offline) - will run when online"); cloud tools
   run immediately from any device.

## Grill (flaws found and fixed before implementation)
- **SW cache leak (existing bug):** the old `sw.js` runtime-cached ANY
  same-origin GET, so on single-origin Pages it would cache `/api/*`
  and `/chat` responses (private, authenticated) and `/legacy.html`.
  Fix: explicit static-shell allowlist only; `/api/*`, `/chat`,
  `/health`, `/models` and every non-allowlisted path are network-only;
  no runtime `cache.put` outside the allowlist; versioned cache name.
- **6-digit code is only 10^6:** a plain SHA-256 of the code in D1 is
  rainbow-table trivial and online guessing is cheap. Fix: HMAC-SHA256
  keyed with the admin secret (hash-only at rest, never the code),
  exactly ONE active code (minting invalidates the previous), 60s
  expiry, max 5 redeem attempts total then the code is burned,
  per-IP rate limit shared with login, single-use (consumed on
  success), redeem mints a normal revocable session (label visible in
  Security, revocable there) and never exposes the admin token.
  Residual risk stated honestly: anyone who sees the code/QR within
  60s can pair; that is the same trust model as the approval sheet.
- **Push payload privacy:** notification payloads carry only a generic
  title/body, an id and a same-app path - never goals, email content,
  memory text or secrets. Encryption is RFC 8291 `aes128gcm` to the
  subscription keys; VAPID private key is a Worker secret only, public
  key a plain var. Unconfigured VAPID = honest 503, no fake success.
- **Push endpoint abuse:** subscribe requires auth + CSRF header
  (existing gate); endpoint must be https without credentials, keys
  must decode to a 65-byte P-256 point and >=16-byte auth secret;
  subscriptions capped (10) so a leaked session cannot fan out sends;
  expired endpoints (404/410) pruned on send.
- **Platform honesty:** iOS Web Push requires iOS 16.4+ AND the PWA
  installed to the Home Screen; the toggle says so when unsupported
  instead of pretending. No paid push service, no Firebase/OneSignal,
  no billing activation. Push delivery itself is best-effort by the
  browser vendor push service (free, standard Web Push).
- **Broadcast honesty:** brain events stay ids/status/short labels
  only (existing sanitizer); thread updates broadcast conversation id
  + status, never message bodies. Offline laptop work is labelled
  queued, never shown as running or failed.
- **Rollback:** additive tables/routes/UI only; revert commit restores
  previous behaviour; `/legacy.html` untouched; old sessions, device
  pairing and D1 data preserved.

## Owner one-time setup (after deploy)
1. Generate VAPID keys locally: `node scripts/generate-vapid.mjs`
2. Put the printed public key in `wrangler.toml` var `VAPID_PUBLIC_KEY`
   (already wired, empty until set) and the private key as Worker
   secret `VAPID_PRIVATE_KEY` (dashboard/wrangler secret, never chat).
3. Redeploy, open NEXUS on each device, My Space -> Devices -> enable
   notifications; pair extra devices from My Space -> Security.
