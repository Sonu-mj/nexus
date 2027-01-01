# NEXUS Companion for Firefox (MV3 compatibility package, Rs 0)

Status: **unverified**. This package was written against the documented
Firefox MV3 surface and the existing Chrome driver's primitive protocol.
It has **not** been loaded or physically tested in Firefox (desktop or
Android) yet, and it is not at Chrome parity. Do not claim otherwise.
First real test: load it as a temporary add-on (below), pair it, and run
`list_tabs` / `read_tab` / one `click_ref` on a harmless page.

## What is reused, what differs

Reused concept/protocol from `chrome-extension/`:

- Allowlisted JSON primitives only (`list_tabs`, `read_tab`,
  `snapshot_tab`, `read_multiple_tabs`, `click_ref`, `type_ref`,
  `select_ref`, `scroll_ref`, `wait_for`, `go_back`, `navigate`,
  `screenshot_tab`, `set_overlay_state`), validated field-by-field.
  Planning/models live in the NEXUS backend; commands are data.
- Compact accessibility snapshot: refs `e1..`, role/name/non-sensitive
  value/bbox, masked text, `urlHash` + structural `domEpoch`.
  Ref actions verify both hashes or fail `BROWSER_PAGE_STALE`.
- Firewall: banking/UPI/password-manager/auth/payment domains and
  password/OTP/CAPTCHA/payment elements -> `HUMAN_TAKEOVER`.
  Write labels (submit/send/delete/pay/...) need `approved="1"` or the
  action returns `APPROVAL_REQUIRED` with its binding. Cookies, page
  storage and password values are never read.
- Self-lock: the NEXUS origin and browser-internal pages are never
  leased, overlaid or automated.
- Same Worker job protocol: heartbeat + poll
  (`/api/devices/heartbeat`, `/api/devices/jobs/poll`,
  `/api/devices/jobs/:id/result`). Device token lives only in
  extension `storage.local`; the server stores only its hash.
- Visual overlay (`content/visual-overlay.js`, shadow DOM) adapted
  from the Chrome one.

Firefox differences handled in this package:

- `background.scripts` **event page**, not `background.service_worker`
  (Firefox MV3 does not run extension service workers the Chrome way).
  Listeners are registered synchronously at top level; the heartbeat
  alarm re-wakes the page. Long-lived state must not live in globals.
- `browser.*` promise APIs (with `chrome.*` fallback).
- `sidebar_action` + `sidebar.html` instead of Chrome `sidePanel`.
- No `tabGroups` assumption, no Chrome tab-group organisation.
- Host access: only the NEXUS Worker origin is a required
  `host_permissions` entry. All-sites access is
  `optional_host_permissions`; in Firefox MV3 host permissions are
  user-granted, so the user must grant site access for pages NEXUS
  should read/act on (add-on permissions UI), or reads fail closed
  with a takeover-style error. Nothing is silently granted.
- `browser_specific_settings.gecko.id` is set (required for signing)
  and `strict_min_version` is 109.0 (first Firefox with MV3).
  `data_collection_permissions` declares `browsingActivity` +
  `websiteContent`, because snapshots (URLs, page text/elements) are
  sent to the user's own NEXUS Worker. Re-verify the exact categories
  and wording against current AMO policy at submission time; do not
  declare "none" while snapshot data leaves the browser.

Not ported yet (Chrome-only today): side-panel task control
(pause/takeover/stop fencing), pending-approval UI, Set-of-Mark
screenshot map, Gmail search, upload_ref, diagnostics, live preview
frames, driver-config refresh, update checker. The sidebar here is
state + tab list only. Approval for write actions therefore happens
server-side/at job creation, exactly as the returned binding requires;
there is no in-extension approve button in this package yet.

## No remote code

All executable code is packaged in this folder. The manifest CSP for
extension pages is `script-src 'self'; object-src 'self'`. There is no
`eval`, no remote script, no remotely hosted code of any kind; fetches
to the NEXUS Worker exchange JSON data (jobs/results) only, and every
job is validated against the local allowlist before anything runs.
This matches both MV3 rules and AMO policy. Updates therefore mean a
new signed package, never a server-pushed script.

## Development load (temporary, unsigned)

1. Firefox: open `about:debugging#/runtime/this-firefox`.
2. "Load Temporary Add-on...", select `firefox-extension/manifest.json`.
3. Grant site access when Firefox asks (or via the add-on's
   Permissions tab) for the sites to test.
4. Toolbar popup: paste the one-time device token from the NEXUS
   dashboard, Save pairing + heartbeat.
5. Temporary add-ons are removed when Firefox closes. This route is
   for development only and proves nothing about distribution.

## Signing and distribution (honest)

- Release Firefox refuses permanently installed unsigned add-ons.
  Permanent install requires a Mozilla-signed package, in practice
  signing through **addons.mozilla.org (AMO)**:
  - **Listed**: public AMO listing, AMO review, AMO-hosted updates.
  - **Unlisted / self-distribution**: still uploaded to AMO for
    signing and (automated + possibly manual) review, then the signed
    `.xpi` can be self-hosted; updates need a signed package plus an
    update manifest (`browser_specific_settings.gecko.update_url`)
    served over HTTPS. Self-distribution is not a signing bypass.
- Unsigned permanent installs are only possible on Developer Edition /
  Nightly / ESR with `xpinstall.signatures.required=false`, which is
  not a distribution plan for normal users.
- AMO submission will need: a privacy policy matching the declared
  data collection, permission justifications (especially optional
  all-sites host access and `tabs`/`scripting`), reviewer notes
  explaining the approval/takeover firewall, and source/build notes if
  any code is minified or generated (this package is plain source).
  Broad host access + page-content reading is exactly the class of
  add-on AMO reviews closely; expect questions and possible rejection
  until the justification and consent flow are tight.
- There is no honest silent auto-update for an unpacked/temporary
  install, and no update channel is wired in this package yet.

## Firefox for Android limits

- Desktop-first. Firefox for Android supports a subset of the
  WebExtension APIs and its add-on catalogue is AMO-mediated; an
  unpacked desktop package does not simply install there, and
  sideloading routes are limited/version-dependent.
- Surfaces used here may not exist or may behave differently on
  Android: `sidebar_action` (no desktop-style sidebar), `tabs`
  window semantics, `scripting` injection, `captureVisibleTab`,
  alarms/event-page lifetime, and host-permission prompts all need
  on-device verification before any Android claim.
- The NEXUS Android PWA remains interface-only (chat/approve/view);
  this package does not change that.

## GeckoView evaluation (not a shortcut)

Embedding GeckoView in a native Android companion is a different
product, not a port of this folder:

- GeckoView exposes WebExtension support through its runtime
  (`GeckoRuntime` / WebExtension controller) mainly for **built-in**
  extensions bundled with the app; arbitrary user-installed desktop
  add-ons are not the model, and signing/allowlist constraints apply.
- Cost: a native Android app carrying the Gecko engine (large APK,
  engine update cadence, crash/telemetry decisions), extension
  lifecycle bridging to NEXUS pairing/approvals, and Play/policy
  review for browser-automation behaviour. All at Rs 0, so no paid
  services, but real maintenance.
- Benefit would be a controlled browsing surface on the phone with
  the same primitive protocol. Worth evaluating only after (a) this
  desktop package is physically verified and signed, and (b) the
  phone-browser fallback limits are measured. Until then: unverified
  idea, no commitment, no claim.
