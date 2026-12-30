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
