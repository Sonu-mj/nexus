# NEXUS Startup Performance Audit (2027-01-01)

Evidence labels: live endpoint timings are live-verified (curl from VM);
browser timings are mocked/local (headless Chromium, local static server,
unauthenticated) because Chrome egress to workers.dev is blocked in the
VM. Authenticated phone/PWA timings remain unverified until owner check
after an approved deploy. Nothing here was deployed without approval.

## Before (measured)

Live endpoints (3 runs each, TTFB/total):
- `/` 0.39-0.45s / 0.40-0.46s, 10,139 B
- `/styles.css` 0.48-0.53s, 36,850 B; `/app.js` 0.34-0.49s, 50,263 B;
  `/workspaces.js` 0.30-0.46s, 81,510 B (all `max-age=0, must-revalidate`)
- `/health?compact=1` 0.41-0.46s, 2,743 B
- `/models?compact=1&limit=60` 0.34-0.46s / 0.40-0.55s, **50,606 B**
- **`/api/auth/session` 19.1s, timeout >20s, 20.0s** (401, 74 B)

Local browser (shell visible / composer usable):
- Cold 395ms / 593ms; warm 269ms / 489ms; mobile 390px 379ms / 664ms;
  PWA-profile reload 267ms / 398ms. Boot JS ~177KB uncompressed
  (workspaces.js 81.5KB + qr.js 8.8KB blocked first render), CSS 36.9KB.
- Waterfall: HTML -> CSS + app.js -> 7 module imports -> composer;
  then models + session in parallel, health only after session probe
  resolved (sequential), authenticated boot added conversations +
  chat-storage status + 3 thread-body prefetches + brain WebSocket.
- Service worker was network-first: every warm/PWA asset waited on the
  network despite being cached.

## Root causes
1. **Cold-isolate schema DDL (~19s):** every `/api/*` request awaited
   `ensureSchema`; its DDL batch contains ALTERs for existing columns,
   so the batch failed and the fallback ran ~80 sequential DDL
   statements before the first API response. Concurrent requests also
   duplicated the work (no single-flight).
2. Heavy workspace renderers + QR imported statically before render.
3. Network-first SW; precache included lazy/heavy assets.
4. Health sequential after session; models payload 50KB at boot;
   thread-body prefetch + sync polling competed with startup.
5. No GET dedupe; duplicate status/history requests possible.

## Fixes (local commit only, not deployed)
- `ensureSchema`: one `sqlite_master` metadata query; fully migrated DB
  runs zero DDL; partial DB batches only missing statements;
  single-flight across concurrent requests; warm isolate zero queries.
- Lazy `workspaces.js` (dynamic import on first workspace open, idle
  prefetch except Save-Data/2G); shell home/chat register immediately;
  honest "Loading workspace..." state; boot JS ~177KB -> ~88KB.
- SW stale-while-revalidate shell (v13), precache boot-critical only,
  lazy assets runtime-cached; `/api/*`, `/chat`, auth still network-only.
- Health + model options in idle time (parallel), model picker loads on
  demand; compact models slimmed to picker fields, limit 60 -> 24
  (50,606 B -> a few KB; test asserts <12KB total body).
- Thread-body prefetch deferred to idle; sync polling only while a
  thread is queued/syncing; brain connect deferred to idle.
- API GET dedupe (in-flight) + 60s volatile-RAM cache for public
  health/models only; cleared on auth drop; private data never cached.
- `modulepreload` for core modules to flatten the import waterfall.

## After (local browser, same harness)
- Cold ~319ms shell / ~565ms composer (median of 3; VM noise ±100ms)
- Warm ~348-444ms / ~444-570ms; mobile 299ms / 486ms; PWA 317ms / 505ms
- Local numbers are noise-dominated; the structural wins are the
  removed ~19s cold-isolate API stall, ~50% less boot JS, SWR shell,
  and background-only health/models/prefetch. Targets (warm shell
  <500ms, usable <1s, cold <2s) are met in the local harness; live
  phone confirmation is still required after approved deploy.

## Remaining bottlenecks
- Live asset TTFB ~0.4s from this VM (network path, not app code);
  `max-age=0` static headers rely on SWR after first install.
- CSS 36.9KB render-blocking; splitting critical CSS is future work.
- Authenticated history metadata still one D1 round-trip at boot
  (necessary for cross-device consistency; bodies are idle-prefetched).
- Session probe retry adds 350ms only on network/5xx failure.
