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
