# Security
Admin token auth, secrets only in Worker secrets/.env, never frontend/chat. Policy layer: approval before send/post/submit/purchase/delete/create-account; blocked shell/banking/password/CAPTCHA-bypass/unauthorized access. Web content untrusted, injection flags. Audit logs. Emergency stop. Zero-cost guard blocks non-free providers and non-:free OpenRouter models. No multiple accounts to bypass quotas.

## v2 branch additions (2026-12-31, mocked evidence, not deployed)
- Approvals: action-bound detail hash, one-time, expiring; Workflow
  waitForEvent resume requires HMAC-signed approval event; changed payload
  never reuses an old approval. Ordinary chat never authorizes.
- Auth: /api/* + /chat fail closed; only login (rate-limited) and
  device-token routes precede the admin gate. Same-origin session cookie
  HttpOnly/Secure/SameSite=Strict + CSRF header; device tokens hashed,
  revocable, unchanged for extension/bridge.
- Google: separate refresh-token secret per service, least-privilege
  scopes; Gmail send/delete/archive blocked in code (403, no route);
  mail bodies untrusted, fenced, redacted, trusted providers only.
- Extension v2: SoM never reads input values; playbooks declarative JSON,
  no eval/remote JS; consequential steps re-approved every reuse.
- Local bridge: no arbitrary shell (exact argv, shell:false), realpath
  root confinement, secret filenames refused, approval hash verified.
- Rs 0: no paid bindings; AI Gateway off by default, Unified Billing
  must stay OFF, provider credentials required if ever enabled.

## Zero-local chat storage (2027-01-01)
- No chat/session/token/pair-code persistence in localStorage,
  sessionStorage, IndexedDB, or Cache Storage; startup wipes legacy
  keys and nexus-named IndexedDB databases. Only theme/rail/split
  UI prefs persist. Session cookie HttpOnly+Secure+SameSite=Strict
  same-origin; Secure+None only cross-origin GitHub rollback;
  X-Nexus-Request CSRF header on cookie mutations.
- Drive chat bundles/manifest AES-GCM encrypted with PBKDF2 from
  NEXUS_BACKUP_KEY; missing key = queued/blocked, never plaintext.
  Immutable revisions, download-back checksum verify before pointer
  moves, tombstone deletes (Drive file deletion not claimed),
  prune only verified-synced bodies. All chat-storage endpoints
  inside the existing auth gate (401 unauthenticated).
