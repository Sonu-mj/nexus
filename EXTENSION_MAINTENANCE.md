# Extension maintenance architecture (MV3, Rs 0)

Goal: minimize manual extension updates without breaking Chrome
Manifest V3 rules. No silent auto-update is claimed for the unpacked
extension; Chrome cannot silently replace unpacked code and MV3 bans
remote code. Silent updates would require Chrome Web Store publishing.

## Stable execution layer
- Predefined, locally packaged actions only (`src/extension-protocol.js`,
  action library v1.0.0): snapshot, extract, scroll, click, type,
  navigate, gmail_search.
- Planning, reasoning, workflows, model selection, website parameters,
  memory and orchestration live in the cloud backend (Worker + D1).
- Commands are strictly validated JSON referencing predefined actions
  (allowlisted fields, plain types), validated at queue time on the
  server and again at execute time in the extension.
- Never remote JavaScript, eval, arbitrary scripts, or a disguised
  remote-code interpreter. Unknown actions/fields are rejected.

## Compatibility management
- Heartbeat reports extension version, protocol version (v1; legacy
  pre-1.4 heartbeats are protocol 0), supported actions, granted
  permissions and pending optional permissions.
- Server never assigns unsupported jobs: they stay queued and the poll
  response + dashboard explain the update required (action, versions).
- Backward compatible: old builds' actions are inferred from version
  (gmail_search needs v1.2+); protocol 0 devices keep working.

## Secure pairing persistence
- Same extension identity, installation directory and Chrome profile;
  updates replace files in place, never remove the extension.
- Revocable device credential in `chrome.storage.local`, restricted to
  trusted contexts (`setAccessLevel TRUSTED_CONTEXTS` where available).
- Backward-compatible storage migrations (schema v2) never overwrite
  api/token. Admin credentials and provider keys never enter the
  extension. Rollback restores code files only; revoked credentials
  are never restored.

## Permission optimization
- Minimum necessary permissions: storage, alarms, activeTab, scripting,
  tabs + two host origins (API, Pages update manifest).
- `notifications` is a declared optional permission, requested only
  from an explicit popup click. Access is never silently expanded and
  broad permissions are never requested just to avoid future updates.

## Verified local updater (Update-Nexus.ps1)
Optional, user-run. It never downloads/executes an unverified script.
1. Fetches versioned release from the authorized GitHub Pages channel.
2. Verifies signed release metadata (ECDSA P-256) against the locally
   pinned public key in the script (private key outside the repo).
3. Verifies SHA-256; rejects unexpected files, unsafe archive paths
   and untrusted releases/origins.
4. Shows changes and permission differences before installing.
5. Optionally pauses/reconciles browser jobs via the maintenance API
   (admin token prompted, never stored); claimed consequential jobs
   reconcile as uncertain, never duplicated.
6. Stages verified files, preserves the previous version, journals
   each step (interrupted updates are recoverable).
7. Updates the existing directory in place.
8. Requests an explicit Chrome reload (always the user's click).
9. Verifies same identity, pairing, heartbeat and compatibility.
10. Rollback to the preserved verified version, files only.

Maintainer release build: `node scripts/build-extension-release.mjs`
(zips the 5 extension files, hashes, signs `extension-version.json`).

## Dashboard
Devices card shows installed version, latest version, protocol
compatibility, supported actions, granted/pending permissions, last
heartbeat, maintenance pause state, update instructions, and the
cloud-only vs extension-update distinction:
- Cloud-only (no reload): workflows, models, planning, reasoning,
  memory, site parameters, orchestration, providers.
- Extension update: new browser action/primitive, permission, manifest.

## Acceptance tests
`tests/extension-maintenance.test.js`: new cloud workflow/model change
needs no reload (classification), unsupported command rejected +
queued with explanation, tampered release rejected (signature, hash,
origin, archive paths), pairing survives migration, interrupted
update recoverable, permission changes user-controlled (optional,
explicit request), consequential actions not duplicated during
maintenance pause (pause assigns nothing + idempotency).
Live pairing-survives-reload verification happens on the user's laptop
after the v1.4.0 reload (dashboard ONLINE + protocol v1).
