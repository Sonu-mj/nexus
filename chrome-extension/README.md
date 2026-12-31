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
