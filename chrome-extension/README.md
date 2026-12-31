# NEXUS Chrome Companion (MV3, Rs 0)

Load unpacked: chrome://extensions -> Developer mode -> Load unpacked -> this folder.
Pair: NEXUS dashboard -> Devices & Resources -> Pair Chrome device -> copy the
one-time device token -> paste in extension popup -> Save pairing + heartbeat.
Server stores only the token hash; revoke anytime from the dashboard/API.

Capabilities: 1-minute heartbeat (device online detection), accessibility-first
page snapshot (headings/links/buttons/input labels, never input values or
passwords) sent to NEXUS, user-initiated click/type/scroll from the popup.
This is browser automation, not unrestricted OS control. Desktop-level work
needs a native helper with explicit approval (not installed).
When Chrome is offline, NEXUS checkpoints browser tasks and resumes on heartbeat.

Execution worker (2026-12-31): every minute the extension heartbeats, polls
the D1 job queue, executes one queued job in the active tab
(snapshot/extract/scroll/click/type/navigate) and reports the result.
Consequential jobs (click/type/navigate) require user approval at creation
in the dashboard; password fields and banking/payment pages are refused.
Offline laptop: jobs stay queued safely and resume on next poll. No paid
cloud hosting. The Android PWA is interface only (chat/approve/view) and
cannot execute browser actions; this extension is the execution worker.

## Install (2 minutes)
1. Download/unzip nexus-companion.zip (or use this folder).
2. Chrome address bar: chrome://extensions
3. Turn ON Developer mode (top right).
4. Click Load unpacked, select the unzipped folder.
5. Open NEXUS dashboard, Devices & Resources, Pair Chrome Device, copy token.
6. Click NEXUS Companion icon, paste token, Save pairing + heartbeat.
7. Dashboard should show device online within 1 minute.

## Auto-update (v1.3.0, free, Rs 0)
Chrome cannot silently replace code of an unpacked developer-mode
extension (MV3 also bans remote code), so no honest silent auto-update
exists without Chrome Web Store publishing. Closest free mechanism:
- Version manifest hosted on GitHub Pages with the dashboard:
  https://sonu-mj.github.io/nexus/extension-version.json
- Extension checks it on install/startup, every 6 hours, and from the
  popup "Check for updates" button. Download URL is validated to our
  Pages origin only.
- Update available -> icon badge "NEW" + popup banner with one-click
  "Download update zip" and "Open chrome://extensions" buttons.
- User: extract zip over the SAME folder (replace files), click reload
  icon. Pairing token in chrome.storage.local survives, no re-pairing.
- Heartbeat reports extensionVersion; dashboard Devices card shows the
  installed version and flags UPDATE when behind.
- Minimising reloads: most features ship server-side through the generic
  job protocol (navigate/snapshot/click/type/scroll/extract/gmail_search).
  Extension reload only for a new browser primitive or permission.
This v1.3.0 reload is the last manual one needed to gain the checker.

## Maintenance architecture (v1.4.0)
Stable predefined action library (protocol v1): snapshot/extract/scroll/
click/type/navigate/gmail_search, strictly validated JSON commands.
Planning, workflows, models and site parameters live in the cloud
backend, so most features ship with NO extension reload. Heartbeat
reports version, protocol, supported actions and granted/pending
optional permissions; unsupported jobs stay queued with an explanation
instead of being assigned. Optional permissions (notifications) are
requested only from an explicit popup click. Pairing token in
chrome.storage.local (trusted contexts) survives updates; migrations
never overwrite it.
Verified updater: run Update-Nexus.ps1 from the repo root - it verifies
the signed release (pinned public key) + SHA-256, shows permission
changes, pauses jobs, preserves the previous version, updates this
folder in place, then asks for your explicit Chrome reload and verifies
heartbeat. Rollback: Update-Nexus.ps1 -Rollback. No silent auto-update
is claimed for the unpacked extension. See EXTENSION_MAINTENANCE.md.

## v2.0.0 protocol v2 (Phase 4)
Set-of-Mark: `som_snapshot` overlays temporary numeric tags [1]..[60]
on visible interactive elements and returns a compact element map
(role/label/type only, never input values, password fields excluded).
`som_click`/`som_type` act by index after approval. Declarative JSON
playbooks (server-side, validated schema, no eval) replay these
predefined actions deterministically; consequential steps need fresh
approval on every replay. Backward compatible: v1 devices keep
working and get update-required for v2 actions. Pairing survives.

## v2.1.0 Chrome Auto-Browse (side panel)
Canonical live app: https://nexus-api.crazzyjadu.workers.dev/ (update
manifest + download host; sonu-mj.github.io host permission kept only for
legacy rollback reads). Reload required for this version; pairing in
chrome.storage.local survives, no re-pairing.
- Side panel (popup -> "Open Side Panel"): active-tab badge, multi-tab
  checkbox selector ("Include N selected tabs"), goal -> POST
  /api/browser/tasks (device token), Live Task Control
  Pause/Take Over/Resume/Stop, step log (capped 50), pending-approval
  Approve button. Optional all-sites host permission is requested only
  from the explicit side-panel button; declining changes nothing.
- New primitives: list_tabs, read_tab, read_multiple_tabs (CSV tabIds),
  click_ref/type_ref/select_ref, wait_for, screenshot_tab,
  read_page_diagnostics. Existing gmail_search/som_*/navigate/snapshot/
  click/type/scroll unchanged.
- Compact snapshot: refs e1.. with role/name/non-sensitive value/bbox,
  masked text (head+tail+error lines, ~6000-char cap), urlHash + structural
  domEpoch. Ref actions verify both hashes or throw BROWSER_PAGE_STALE.
  Repeated failure on same ref/epoch (2x) throws ANTI_LOOP: fresh snapshot,
  different ref/strategy.
- Firewall: banking/UPI/password-manager/auth-console/payment domains and
  password/OTP/CAPTCHA/payment elements -> HUMAN_TAKEOVER. Write labels
  (submit/send/post/comment/delete/purchase/checkout/download/...) need
  approved="1" or APPROVAL_REQUIRED with binding shown in the side panel;
  approving records it and the server re-issues that exact job - approval
  never transfers. Cookies/page storage/passwords are never read.
- Task state, epoch leases, log, pending approval and screenshot dataUrl
  live only in chrome.storage.session. Screenshot returns byte count only
  (server detail cap 4000 chars); Set-of-Mark tags are removed immediately.
- Diagnostics only on localhost/127.0.0.1/*.local or the canonical NEXUS
  host (github.io legacy); console capture is best-effort after injection.
- Keepalive during a task: 0.5-min alarm + WebSocket /api/brain/ws pinged
  every 20s (device token in first message, never in URL, bounded
  reconnect). Overlay on the browsed tab offers Take Over/Stop.
- Pause/Take Over/Stop fence execution: queued jobs wait until Resume or a
  new task from the side panel.
