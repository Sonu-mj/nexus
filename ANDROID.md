# NEXUS Android Companion + Unified Device Router

Evidence label: mocked tests + GitHub Actions build; owner phone install and
live control remain unverified until the owner pairs a real device.

## Plan

1. Worker: Android pairing (5-minute single-use 6-character code, HMAC-hashed
   at rest, attempt-capped), revocable hashed device token in `devices`,
   live JSON policy (`GET /api/android/config`), revoke endpoint, unified
   `GET /api/device/ws?device=chrome|android` over NEXUS_BRAIN, 3-tier router
   (Android -> Chrome -> Worker direct-fetch + Open Link chip), bounded
   Observe/Plan/Act/Verify Android agent loop (max 12 steps).
2. Android: frozen thin-shell Kotlin APK (`android-companion/`), accessibility
   driver protocol v1, system overlay (specialUse FGS), OkHttp WSS client,
   Custom Tab for NEXUS itself (never embedded WebView OAuth).
3. Build: GitHub Actions only (Rs 0), debug APK artifact
   `nexus-companion-v1.apk`, optional signed release from GitHub Secrets.
4. UI: Engine Room -> Android Companion + My Space -> Devices card.

## Grill (invariants, flaws fixed before coding)

- Rs 0: no paid service, no Firebase, GitHub Actions free minutes, Workers
  Free only. No paid fallback anywhere.
- Zero local storage: phone stores ONLY the revocable device token in
  EncryptedSharedPreferences/Keystore. No chat DB, no files, policy in RAM.
  Browser UI keeps pairing code in RAM only; zero localStorage writes.
- Fail-closed auth: pair/start, config PATCH, revoke, route, agent run all
  require owner session (401 otherwise). pair/complete is code-as-credential:
  HMAC hash only, 5-minute expiry, single-use consume-first, max 5 attempts
  then burned, per-IP rate limit like login. Device WS/config require a valid
  hashed device token; revoked token = 401 immediately.
- Prompt injection: every accessibility tree is fenced in
  `<untrusted_screen_tree package="...">` before any model sees it; closing
  tags stripped; nodes bounded (maxTreeNodes <= 80) and text capped.
- Passwords: `isPassword` nodes always emit `[REDACTED_PASSWORD]`; the Worker
  re-redacts defensively. Blocked packages (password managers, UPI, banking
  defaults, owner-editable) never read or clicked: HUMAN_TAKEOVER_REQUIRED.
- Approval: guarded mode (default) pauses before consequential taps/types
  outside open/search flows; full_auto is owner opt-in in Engine Room.
  Sensitive labels (password/OTP/PIN/pay) always takeover.
- Android 14/15/16: foregroundServiceType=specialUse with subtype property,
  runs only while connected/executing, stops on Disconnect/Stop/volume-down.
- Subrequest ceiling: one DO fetch per device command, max 12 steps, planner
  model call only when deterministic plan is exhausted; direct-fetch fallback
  is a single http_read. Never hangs on "Waiting...".
- Self-target ban: Android driver never locks com.nexus.companion; Worker
  never routes NEXUS-origin goals to a device.
- Raw JSON: chat/UI get step timeline + prose only; trees stay in trace data.
