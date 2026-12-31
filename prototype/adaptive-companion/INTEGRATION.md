# Production integration report (design branch only)

Branch: `design/adaptive-companion-prototype`. Nothing here is deployed.
Production dashboard, Worker, D1, device pairing and data are untouched
until the owner reviews and approves replacement. Cost: Rs 0 (existing
Cloudflare Workers Free + Pages free tiers only, no new services).

## Connected to existing backend APIs

`api.js` reuses the production session storage keys (`nexus_api`,
`nexus_session`) so a revocable session on the same origin carries over.
Admin token is exchanged once at `POST /api/auth/login`, cleared from the
field, and never stored. 401 clears the session; private APIs fail closed.

- Companion chat: `POST /chat` when logged in; honest prototype reply
  when logged out. Home status from public `GET /health?compact=1`.
- Activity: live `GET /api/tasks`, `GET /api/approvals`,
  `GET /api/schedules` replace sample rows; pause/resume/cancel/run via
  `POST /api/tasks/:id/:action`; approvals via
  `POST /api/approvals/:id/decide` from the approval sheet showing exact
  action, target and consequence (one-time, detail-bound in production).
- My space: login/logout (Security row), live `GET /api/memory` with
  inspect/correct/disable/remove UI (correction persistence is local in
  this branch; delete endpoint exists, edit endpoint does not yet).
- History drawer: live `GET /api/conversations`; pin/rename/archive are
  local-only until backend fields exist; delete is confirmed in UI.
- Voice: real Web Speech recognition states (listening waveform and
  interim transcript only while actually listening); unsupported browsers
  say so. Transcript hands to the composer via the keyboard control.
- Engine Room: live provider rows from `GET /models`; other modules are
  labelled sample until wired section by section. Gate + step-up are
  visual in this branch; production must enforce the admin session
  server-side (existing APIs already do).

## Design system

Tokens in `styles.css` `:root` (ivory, forest, charcoal, sage, line,
radius, shadow). Modular registries: `registry.js` workspaces and the
Engine Room module registry; new capabilities register without rebuilding
the shell. Philosophy in `DESIGN.md`.

## Verification

- Full test suite must pass (`npm test`), including prototype tests for
  home preservation, Activity, My space, history, voice, approval sheet,
  Engine Room and visual quality.
- Screenshots in `screenshots/` (desktop + mobile: home, activity,
  approval sheet, history drawer, My space, voice, browser, research,
  dev, Engine Room light/dark). Regenerate:
  `node scripts/screenshot-prototype.mjs`.
- Live endpoints were not exercised with the owner's session in this
  branch work; verify after login on a preview origin before deploy.

## Rollback

Production was never changed, so rollback is simply not merging.
If merged later: revert the merge commit (Pages redeploys previous
dashboard), Worker and D1 need no rollback because no schema or API
changed. Sessions remain valid; device pairing untouched.

## Limitations

- Sample data remains wherever live data is absent or an endpoint does
  not exist yet; every such surface is labelled.
- Memory correction, history pin/rename/archive, workflow editing and
  most Engine Room modules need backend endpoints before they persist.
- Voice depends on browser speech recognition; no cloud speech service
  is used (Rs 0).
- Approval sheet is detail-bound in UI; server-side exact-detail binding
  already exists for browser jobs and must be confirmed for email/deploy
  actions before those go live.
