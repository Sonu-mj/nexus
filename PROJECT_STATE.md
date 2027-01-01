## Universal execution protocol v1 core (2027-01-01, mocked; not deployed)
`src/execution/protocol.js`: versioned worker capability advertisement
(strict fields, stale heartbeat = offline, Rs 0 only, secret fields
refused), selection by requirements/availability/latency/quota-cost with
rejection reasons + checkpoint-wait (never paid fallback), task-scoped
grants (named scope only, no wildcard, <=15min expiry, revoke, max-uses;
authorization record, not a credential), checkpoint/reconnect/recovery
state machine (resume needs checkpoint, doNotReplay side-effect keys,
bounded retries), waterfall planner API>HTTP>accessibility>DOM>vision>
reasoning (consequential blocked without approval; reasoning never
executes), capability registry + MCP evaluation (never auto-trusted:
clean MCP still quarantined, schema/$ref/broad-scope/paid rejected,
isolation flags, usable only via explicit owner approval). Authenticated
routes after the fail-closed gate: GET /api/execution/protocol,
POST /api/execution/plan (defaults to live paired devices via adapter),
POST /api/execution/evaluate-mcp (evaluation only, enables nothing).
Evidence: mocked tests/universal-protocol.test.js 9/9; adjacent
brain/capabilities/android/worker-router 36/36. No commit/push/deploy.

## Browser-open fix (2027-01-01, mocked; owner reload pending)
Root causes: popup awaited chrome.windows.getCurrent() before
sidePanel.open(), expiring the user gesture; + Browser task only armed
composer mode/prefix without opening the browser workspace; Clear mode
left the "Browser task: " prefix. Fix: cached windowId at popup load +
synchronous sidePanel.open in click handler, chip opens ctx browser
workspace (non-sidepanel), clear/toggle strips chip prefix keeping user
text. Extension v2.5.1 signed, SW v23. Evidence:
tests/browser-open.test.js 3/3 mocked. Owner: reload extension v2.5.1,
refresh NEXUS, retry Open Side Panel / + Browser task.

## Chrome Auto-Browse Gemini-style (2027-01-01, mocked)
Side-panel-first: cyan NEXUS tab group lease (new/reused tab, current tab
for page goals), atomic navigate+inject+overlay+snapshot (5s readiness,
8s RPC timeout), ensureDriverInjected, gradient border (cyan working /
amber takeover / emerald done) + pill Pause/Take Over/Stop/Escape,
active-tab context bar ON/OFF + +Tabs attach (volatile RAM, live
onActivated/onUpdated via origin-locked postMessage), 12-step loop with
pressEnter/go_back/upload_ref, step timeline + clean prose (zero raw
JSON), phone-only captureVisibleTab preview. Extension v2.5.0 signed.
Evidence: tests/gemini-autobrowse.test.js 5/5 mocked. Owner: reload
extension, pin side panel, live Wikipedia search unverified.

# Project State - 1 Jan 2027

## 1 Jan 2027 Android companion APK + unified device router (mocked; owner install pending)
Frozen thin-shell Kotlin APK (android-companion/, minSdk 26 targetSdk 35)
built only by GitHub Actions (workflow canonical copy android-companion/ci/build-android-apk.yml; .github/workflows/ push blocked until owner grants gh workflow scope,
artifact nexus-companion-v1.apk, optional signed release from secrets).
Worker: 5-minute single-use 6-char pairing (HMAC hash-only, attempt cap,
rate limit), hashed revocable device token, live JSON policy
(GET/PATCH /api/android/config, guarded|full_auto, blocked packages,
maxTreeNodes 80), DELETE /api/android/devices/:id + phone self-revoke,
unified GET /api/device/ws?device=chrome|android over NEXUS_BRAIN with
per-device command RPC, 3-tier router (Android phone-first -> Chrome ->
direct-fetch + Open Link chip, never hangs), bounded 12-step Android
agent loop with <untrusted_screen_tree> fencing, password redaction,
blocked-package HUMAN_TAKEOVER_REQUIRED, guarded approval pause/resume,
step timeline + clean prose (zero raw JSON). Engine Room -> Android
Companion and My Space -> Devices card (pair, protected apps, mode,
revoke). Phone stores only the device token in EncryptedSharedPreferences;
NEXUS opens via Custom Tab, never WebView OAuth. Evidence: mocked
tests/android-companion.test.js 6/6, Kotlin unit tests 14/14 local
kotlinc (full Gradle/lint/APK proof is the first CI run), owner phone
install + live control unverified. See ANDROID.md.

## 1 Jan 2027 Self-snapshot + raw JSON dump fix (mocked; owner reload pending)
Root causes: fallbackBrowserSynthesis in browser-agent.js printed page
text verbatim, and a truncated/double-encoded snapshot JSON landed in
that text field, so chat showed the raw snapshot (NEXUS sidebar refs)
instead of prose; extension capJson sliced JSON mid-string making it
unparseable; resolveTab returned an explicitly-named self tab and only
some callers asserted, legacy actions fell back to the active tab
(NEXUS itself while watching split view), diagnostics exempted the
NEXUS origin, and tab-scoped steps could omit tabId/windowId. Fix:
shared isForbiddenSelfUrl (worker policy, browser-agent, extension,
overlay, popup) rejecting self/chrome/edge/about on every handler,
explicit leasedTabId/leasedWindowId injected into every tab-scoped
step + overlay + capture, most-recent non-NEXUS tab for read-current
(ask when none, takeover when only blocked), self observations
discarded whole, JSON unwrap/salvage + raw-dump synthesis guard,
capJson always valid JSON, extension v2.4.1 signed. Evidence mocked
tests/self-snapshot.test.js 6/6. Owner must reload extension v2.4.1.

## 1 Jan 2027 Browser-task multi-step loop (mocked; live owner retry pending)
Root cause: /api/browser/tasks queued exactly one primitive and app.js
polled that single job, synthesizing only title/text snapshots and
otherwise dumping raw job JSON into chat. Fix: browser-agent.js
Observe->Plan->Act->Observe loop (max 10, anti-loop, approval/takeover
pause + approve-resume, stop), deterministic common plans + LLM planner
fallback, clean synthesized prose with <untrusted_webpage> fencing,
raw trace only in collapsed View trace, step pills in chat + Live
Browser Stage, overlay working/approval/takeover/off-unmount,
throttled screenshot preview queue. set_overlay_state added to server
action library/classifier (was extension-only, unqueueable). Evidence:
tests/browser-agent.test.js 5/5 mocked.

## 1 Jan 2027 Chat total-latency fix (Prep 286ms, Total 9.5s)
Audit: prep was fine; generation dominated. Root causes: no max-token
cap on any provider payload (reasoning models unbounded), complexity
classified over full history (long thread = complex/heavy routing),
3 default tool schemas on every turn, fast-stream path dead code with
a recursive self-call never wired into /chat, TTFT watchdog 3.5s.
Fix: output budget simple 512/standard 1024/complex 1536/coding-long
2048/APEX 4096 across OpenAI/Gemini/Cohere/Responses/WorkersAI,
reasoning_effort low normal, zero tools without tool intent,
complexity from latest turn only, fast path wired (tool-intent turns
excluded), normal TTFT watchdog 2s on first VISIBLE token (headers/
reasoning deltas do not disarm it), timing chip always shows First
token, frontend token renders coalesced 50ms. Evidence: mocked
tests/instant-chat.test.js 12/12; live owner timing unverified until
retry. Live /models ranked groq gpt-oss-20b first (live-verified).
## 1 Jan 2027 NEXUS Flows chained workflow engine (mocked; live owner run pending)
Declarative DAG flows (max 12 steps, max 3 parallel/wave, 1 retry,
token/Neuron/subrequest budgets, cycle rejection) checkpointed in D1
workflow_defs/runs/steps, tick = one wave, master */15 cron resumes +
scheduled starts with IST quiet hours. Adapters: llm_task (skill slug,
structured JSON), deep_research, web_watch SHA-256 0-token
short-circuit, chrome_browse device dispatch/waiting_device,
studio_artifact (pptx JSON/docx/pdf-brief/image neuron guard),
workspace_read/draft (draft only, never auto-send), drive_save honest
queued/saved, notify push+Telegram, approval_gate mandatory direct
dependency before every external write (single-use, hash-bound,
replay 409). Step outputs fenced <untrusted_step_output> on
substitution. NL compiler (model first, Hinglish heuristic fallback)
+ 4 starter templates. UI My Space > Flows + composer Run Flow, step
card inspector approve/retry/cancel. Encrypted Drive metadata sync
queued/pending-key honest; tables in daily backup list. Detail
FLOWS.md. Evidence mocked tests/flows.test.js 9/9, full suite 466/466.

## 1 Jan 2027 Instant chat performance (mocked; live owner check pending)
Stage-first SSE (TransformStream) for normal chat, true delta streaming
(OpenAI/Gemini/WorkersAI/Cohere/Responses), speed-first verified-free
routing (groq gpt-oss-20b first; pending-live-test qwen3.8/helium stay
excluded), heavy models APEX/Forge/Research/complex only, TTFT watchdog
3.5s normal/7s heavy with failover + 5min speed cooldown, one D1 batch
prefetch, reranker/embedding conditional (>6 candidates/files/APEX),
450ms enrichment cap, grounding live-data only + parallel, registry
discovery backgrounded, post-turn writes in waitUntil, timing waterfall
in done + tappable popover. Critic/consensus APEX/Forge/explicit only.
Detail INSTANT_CHAT.md. Evidence mocked tests/instant-chat.test.js.

## 1 Jan 2027 read_tab tabId type fix ext v2.2.1 (mocked; owner laptop unverified)
Owner log: job read_tab failed: read_tab needs string tabId. Root cause:
server sent numeric Chrome tabId, extension validation demanded string.
Both boundaries normalize now (server accepts numeric-string -> number;
extension accepts number -> string; tabIds array -> CSV), covering
read_tab/read_multiple_tabs/click_ref/type_ref/select_ref/upload_ref/
scroll_ref/wait_for/screenshot_tab/read_page_diagnostics. Epoch/approval
binding unchanged. Signed zip v2.2.1 rebuilt; update via fixed-folder
nexus-companion.bat updater + reload icon, pairing preserved. Same pass:
HUD Pause/Take Over/Stop were dead (host pointer-events:none, HUD never
re-enabled); .hud/.hud button now pointer-events:auto above shield,
Escape unlock regression-tested.

## 1 Jan 2027 One-click extension updater + BRAIN WS 404 fix (mocked; owner laptop unverified)
Root fix for wrong-folder extracts/re-pairing: updater
chrome-extension/update-nexus-companion.bat/.ps1 always installs into
fixed %USERPROFILE%\nexus-companion (same folder = same extension ID =
pairing preserved), downloads signed zip from canonical app, verifies
SHA-256 + manifest version, fails loudly changing nothing, prints the
chrome://extensions reload click. Served from live app
/chrome-extension/update-nexus-companion.bat|.ps1; download buttons in
My Space > Devices and extension popup update box (popup ships in next
signed zip; signed 2.2.0 zip unchanged). First-time: Load unpacked
once from fixed folder, pair once, never Remove.
BRAIN WS bug: worker forwarded public /api/brain/ws to the DO whose
internal route is /ws, so every handshake 404'd; also browser WS cannot
send Authorization. Fix: brainWsForward rewrites to /ws, strips
auth/cookie/protocol/client tag, sets owner/device tag after auth;
extension presents device token as subprotocol ["nexus-device", token],
verified + stripped server-side, subprotocol echoed. Unauth = 401.
Evidence mocked tests/extension-updater.test.js.

## 1 Jan 2027 Visual Cinema Mode ext v2.2.0 (mocked; owner laptop/phone live unverified)
Shadow-DOM overlay (content/visual-overlay.js): glowing border blue
working/amber approval-paused/red takeover, input-lock shield with
HUD pulse, Escape/Take Over instant unlock, eased AI cursor +
highlight/ripple/typing/upload/scroll animations, typed text never
shown. upload_ref single-use approval + secret-file blocklist via
DataTransfer; scroll_ref smooth. Live preview streamer: task-active
AND viewer-subscribed only, 1fps coalesced throttle (Chrome cap
2/sec), OffscreenCanvas 720px JPEG 0.5, telemetry normalized coords,
NEXUS_BRAIN relay device->owner RAM-only (never localStorage/D1/
Drive), auto-blur redacted placeholder + mandatory takeover on
password/OTP/CAPTCHA/payment/banking. Phone 390 Live Browser Stage
+ side panel stage, step timeline, Pause/Take Over/Approve/Stop.
Preview subscribe fail-closed 401. Evidence mocked
tests/visual-cinema.test.js, suite 399/399.

## 1 Jan 2027 Extension pairing UX fix v2.1.1 (mocked; owner re-pair unverified)
My Space > Devices now mints a Chrome-extension device token
(POST /api/devices, session-authenticated), shown once in a copyable
read-only field, RAM only, never web storage/D1/logs; 401 says sign
in first. Side panel status mirrors under Send and permission
buttons (top line was off-screen when scrolled). Extension 2.1.1,
signed zip rebuilt, LATEST_EXTENSION updated. Evidence mocked
tests/pairing-ux.test.js, suite 393/393.

## 1 Jan 2027 Deep Research & Artifact Studio (mocked; live sources unverified)
Decompose/dedupe/citation validation, DOCX/XLSX/CSV/MD/HTML slides
pure JS, sandboxed preview, honest Drive queue. Evidence mocked
tests/research-artifacts.test.js.

## 1 Jan 2027 Hands-Free Live Voice (mocked; device mic unverified)
Groq whisper transcribe 5MB magic gate, RAM-only audio, browser
fallback honest, voiceMode spoken prompt, overlay orb/barge-in.
Evidence mocked tests/voice.test.js.

## 1 Jan 2027 Proactive Autopilot (mocked; push/telegram live unverified)
Cron */15, D1 autopilot_jobs/runs, briefing/watcher/followup,
quiet 23-07 IST, watcher SHA unchanged zero LLM tokens, write
approval gate, existing VAPID push reused, Telegram webhook double
lock disabled unless secrets configured, My Space Autopilot UI.
Evidence mocked tests/autopilot.test.js.

## 1 Jan 2027 Chrome Auto-Browse v2.1.0 (mocked; owner laptop reload unverified)
Extension sidePanel + multi-tab selector + task controls, compact
ref snapshot, epoch fencing BROWSER_PAGE_STALE, read/write firewall
(password/OTP/CAPTCHA/payment/banking human takeover, single-use
approval bound tabId/ref/domEpoch), untrusted_webpage wrapping,
phone-laptop relay via NEXUS_BRAIN with honest offline http_read
fallback, /api/browser/* fail-closed. Transient state
chrome.storage.session only, zero localStorage. Evidence: mocked
tests/auto-browse.test.js; live side panel/phone-laptop unverified
until owner reloads unpacked extension.

## 1 Jan 2027 regenerate + anti-filler + passive style (mocked + local Chromium)
Live mobile failures fixed: (1) Regenerate duplicated the user bubble
and returned near-identical same-model replies. Now POST /chat
regenerate:true + targetMessageId resolves the user turn from D1/RAM,
never re-inserts it, replaces the assistant row in place
(message_versions keeps prior replies, frontend < 1/2 > toggle),
strictly bypasses semantic cache lookup+store (skipCache), injects the
rejected reply as a negative constraint, rotates to the next ranked
free provider/model (rejected last-resort), temperature 0.9, and
records implicit negative signal (style profile + benchmark +
experience). Same-ms message ordering fixed via rowid. (2) Robotic
filler: persona forbids generic closing questions, stripFiller guard
on chat replies, casual acks ("good," -> "Sorted.") deterministic
zero-quota short-circuit, hero greeting de-fillered. (3) Passive
Style Fingerprint src/memory/style-profiler.js: deterministic per-turn
analysis (length/brevity, casual/formal, Hinglish/Hindi mix,
punctuation/directness, filler aversion), implicit regenerate/edit/
copy/confirm signals, D1 owner_style_profile + encrypted Drive sync
via drive_queue style_profile op (honest queued/synced status), one
bounded free reflection every 10 user messages + nightly compaction
(deterministic fallback labelled), ~120-token block injected after
explicit Tier-1 in chat/task prompts (explicit always wins), My Space
Memory/Style inspect/tweak/reset, authenticated /api/style-profile +
/api/feedback/signal fail-closed. (4) Mobile header: provider pill
nowrap/flex-shrink:0 compact, title min-width:0 ellipsis, color-scheme
meta + theme-color light #E9ECEF / dark #131314. SW v15.
Evidence: mocked tests/regenerate-style.test.js (5 tests, in-memory
fake D1 SQL double for Node 20 CI, fake provider fetch), full suite 342/342, secret
scan zero, release-check exit 0, local Chromium 390x844 + 1280x800
pill single-line zero overflow (screenshot checked). Live reflection,
live Drive style sync, owner phone click-through: unverified.

## 1 Jan 2027 file/document/ZIP upload (mocked + local Chromium; live Drive unverified)
Composer + popover: Attach image / file-doc / ZIP, multi-file max 5,
drag-and-drop, chips (name/type badge/size/honest state/remove), RAM only
(zero localStorage/sessionStorage/IndexedDB for file contents). Theme-color
light #E9ECEF / dark #131314 synced to app theme (white-on-white fix).
Pure-JS file-parser.js shared browser+Worker: text/CSV/JSON/MD/code direct,
ZIP tree + readable extraction (skips node_modules/.git/binaries), DOCX/
XLSX/PPTX Office-XML text, all client-side (Worker CPU saved). Limits:
10MB/file, 1.5MB images, ZIP 200 entries / 25MB uncompressed / 100x ratio,
traversal + secret-filename (.env/*.pem/*.key/id_rsa*/credentials*.json/
*secret*/*token*) hard-block top-level and in ZIP, backend magic-byte
verification (disguised executables rejected). Authenticated
POST /api/files/upload, GET /api/files, GET /api/files/:id,
POST /api/files/:id/link, DELETE /api/files/:id (approval, soft tombstone).
Original AES-GCM encrypted (HKDF from NEXUS_BACKUP_KEY) to Drive drive.file
with hash dedupe + 30% admission; honest driveStatus saved only after Drive
confirms, else queued_needs_payload (queue payload cap: original not held,
re-upload needed) with metadata/manifest/extracted chunks in D1 file_index/
file_chunks linked to conversation (+optional entity link). Chat/tasks:
<attached_file> untrusted wrapping + system note, trusted providers only
(Pollinations/AI Horde blocked), PDF native inline_data on Gemini only with
honest refusal for explicit non-PDF model, follow-ups resolve thread files,
My Space Files list + re-attach. Grill fixes: client extraction (Free CPU),
HKDF not PBKDF2-100k, queue-cap honesty, semantic cache bypass for file
chats. Evidence: mocked tests/file-upload.test.js (9 tests), local Chromium
390x844 + 1280x800 chip layout zero overflow composer visible. Live Drive
upload, live Gemini PDF, owner phone click-through: unverified.

## 1 Jan 2027 mobile UI + missing-messages fix (mocked + local Chromium)
Bug 1 root cause: sending the first message re-keyed the RAM thread to
its backend conversation id via upsert(), which swapped the still-empty
messages array for a fresh [], orphaning the array createSender pushed
the optimistic user/assistant bubbles into; sidebar/header showed "hi"
while renderMessages read the empty merged thread. Fixes: upsert
preserves messages-array identity and never shrinks a longer local
transcript; send() adopts the merged store object; openThread hydrates
when loaded-but-empty; prefetch/placeholder-removal never clobber an
in-flight send. Bug 2: mobile drawer one left-aligned column
min(280px,85vw), overflow-x hidden, ellipsis thread titles, pinned
footer with top border (collapsed-rail centering specificity was the
cause). Bug 3: <768px workspaces full-screen with Back to chat, split
divider + conversation FAB hidden, Activity filter tabs scroll, and
authenticated Activity shows real D1 rows or honest empty state, never
sample/Prototype data (sample remains signed-out only, labelled).
Bug 4: visualViewport-driven --app-height shell, interactive-widget
resizes-content, pinned header/composer, messages scroll between.
SW cache v12-mobile-fix. Evidence: mocked tests/mobile-ui.test.js
(hi bubbles survive re-key/refresh/hydration, zero localStorage chat
writes), local Chromium 390x844 + desktop 1280 programmatic bounds
(zero overflow, drawer items inside 280px left-aligned, divider none,
back visible mobile only, no Prototype data authenticated), full
suite 321/321, secret scan zero, release-check exit 0. Owner Android
re-check after deploy: unverified until he refreshes.

## 1 Jan 2027 same-origin Workers Static Assets (mocked; live pending deploy)
Frontend now serves from https://nexus-api.crazzyjadu.workers.dev/ via
Workers Static Assets (Free plan, Rs 0). Grill fix: assets directory is
tracked allowlisted worker-assets/ (built by scripts/build-pages.mjs),
never repo root, so tests/src/worker/docs are not published; byte-match
test guards drift because Workers Builds runs only wrangler deploy.
run_worker_first covers /api/*, /chat, /health, /models; static bypasses
Worker. api.js uses relative URLs on workers.dev/pages.dev. GitHub Pages
root redirects to Worker origin preserving search/hash; legacy.html stays.
Same-origin session cookie HttpOnly Secure SameSite=Lax Path=/ (PWA
restart persistence), cross-origin rollback None, CSRF header unchanged,
401 fail-closed. QR pair payload points to Worker origin. Device jobs
brain-notify dispatched/queued; offline note honest. SW v10.
Evidence: mocked tests/same-origin.test.js, full suite 317/317.
Live UI/health and owner phone login to verify after deploy.

## 1 Jan 2027 phone cross-site auth RAM fallback (mocked; owner phone unverified)
Laptop worked but phone did not after the CORS fix. Root cause: the
GitHub Pages frontend calls workers.dev cross-site and login/pair-redeem
used cookie-only mode, so when the phone/PWA blocked the third-party
HttpOnly cookie the browser had no session credential for later API/chat
calls. Fix: cross-origin login/pair-redeem send X-Nexus-Ram-Session and
receive the revocable session once; api.js keeps it only in volatile RAM,
sends Authorization on probe/API/chat-stream, strips it from caller
results, and clears it on logout, 401, pagehide, and beforeunload. It is
never written to localStorage, sessionStorage, IndexedDB, Cache Storage,
or the service worker. The HttpOnly Secure SameSite=None cookie is still
set cross-origin; same-origin Pages remains cookie-only SameSite=Strict.
SW shell bumped to v9 so installed PWAs refresh api.js. Evidence: mocked
mobile-origin regression in tests/anywhere.test.js (preflight, login,
no-cookie session/tasks/chat, pair redeem, frontend storage contract),
full suite 313/313, secret scan zero. Live owner phone sign-in remains
unverified until he refreshes/reinstalls the PWA and retries.

## 1 Jan 2027 admin login whitespace fix (mocked tests; owner login unverified)
Owner reported correct admin token rejected, then login rate limit.
Admin token check now trims copy/paste whitespace from the supplied
token and stored Worker secret before timing-safe comparison.
Evidence: mocked sessions tests including whitespace regression;
live owner sign-in remains unverified until he retries after deploy.

## 1 Jan 2027 zero-local Drive-first encrypted chat sync (mocked; live Drive unverified)
Chat no longer persists on device: RAM-only threads, startup legacy
wipe (local/session keys + nexus IndexedDB), cookie-only volatile
session flag, RAM pair code, SW shell v8 (api/chat never cached).
Backend history on login/boot, top-3 prefetch latest-30, cursor
pagination, honest sync badge, My Space Storage flush action.
Worker: src/chat-storage.js gzip+AES-GCM (PBKDF2, NEXUS_BACKUP_KEY,
fail-closed queued/blocked, never plaintext), immutable revision
bundles + encrypted manifest, download-back checksum verify before
pointer move, durable coalesced drive_queue before waitUntil,
tombstone delete (Drive deletion not claimed), prune only
verified-synced inactive >24h (CHAT_HOT_TTL_HOURS), cold hydration,
flush/status endpoints inside auth gate, duplicate whole-history
message re-insert fixed (latest user+assistant only).
Evidence: mocked tests/drive-chat-storage.test.js (11) + full suite;
live Drive sync/hydration unverified until owner signed-in flush on
phone/laptop reports Synced to Drive. Detail DRIVE_CHAT_STORAGE.md.

## 1 Jan 2027 v2 deterministic self-check (live-verified health, mocked tests)
Root cause of repeated 4-blocked report: live Worker b912e5d had
Workflows/NEXUS_BRAIN bindings and D1, but chat/task self-verification
was still answered by the LLM, which guessed inaccessible/unavailable
from empty profile, missing Google OAuth, and offline devices.
Fix: deterministic backend v2 self-check in chat (incl. stream) and
task mode, exact subsystem states in /api/system/v2-status
(accessible-empty profile, schedule ready via brain/D1-cron fallback,
Google oauth-not-configured with exact scopes, extension/bridge
heartbeat evidence), authoritative status injection for relevant
prompts, SW cache v6 + update, API no-store. Evidence: mocked
tests/v2-wiring.test.js; live health build verified after deploy.
Google OAuth, extension v2 heartbeat, local bridge remain owner steps.


## 31 Dec 2026 v2 Phase 4 execution hands (branch, not deployed)
Google Workspace APIs least-privilege per-service refresh tokens
(calendar.events / tasks / documents NEXUS-created-only / gmail.readonly+
compose drafts-only in code, send/delete/archive 403), approval writes
bound to full canonical payload hash, mail bodies trusted-providers-only
fenced+redacted. Extension v2.0.0 protocol v2 Set-of-Mark + declarative
playbooks (zero LLM replay, fresh approval per consequential step),
signed release rebuilt. Local bridge allowlist daemon (roots/scripts,
shell:false, traversal+secret refusal, approval hash verified locally,
WS wake-up + HTTP lease protocol). Evidence: mocked tests phase4;
live Google/extension/bridge unverified until owner consent/reload/pair.
Detail PHASE4.md.

## 31 Dec 2026 Waterfall + SilvR
Waterfall integrated pending live test (WATERFALL_API_KEY, api.getwaterfall.org/v1, waterfall/free-smart only). SilvR blocked 90-day Discord account age, no key. Registry connected 12 eligible 25.

## 31 Dec 2026 production stabilization
Blaze REMOVED completely (legacy full-access key no revoke UI; integration deleted, no support chase). Backup key canary endpoint, storage integrity, cloud-vs-device classification, release-check script. Drive OAuth still blocked, CI still not live (workflow scope), DreamPrompting/Aclide live tests + provider batches pending parent browser. Tests 193/193. Detail STABILIZATION.md.
Done: MVP dashboard/API/router/memory/workflows/approvals, tests 10/10, Pages live. Browser engine built+tested locally 41/41 actions.
Next (his login, 5 min): verify Azure for Students credits/expiry safely: portal.azure.com -> Cost Management -> check credit balance + subscription offer/expiry; Sponsorships portal for $100 balance. Do NOT click Upgrade/PAYG, do NOT remove spending cap. Report: remaining $, expiry date, region.
Then deploy browser-engine: Azure B2s (credit) or Oracle Always Free A1 2OCPU/12GB; docker compose up, Cloudflare Tunnel, set BROWSER_ENGINE_URL+token in Worker secrets.
Blockers: his Azure account state unknown until he checks; Oracle needs card verification + capacity.

## 30 Dec 2026 Northflank browser engine
- Engine v2: isolated sessions, navigate/observe/click/type/scroll/extract/screenshot/close/health/metrics, token auth BROWSER_API_TOKEN, CDP never public, idle auto-shutdown + restart recovery.
- Northflank Sandbox $20/mo resources; recommended 1 vCPU/2GB, 240h = $8.00, must pause outside active hours (always-on $24.80 exceeds free). Guide: browser-engine/NORTHFLANK.md
- Next: user creates project nexus + service from Sonu-mj/nexus Dockerfile browser-engine/Dockerfile port 8787, sets BROWSER_API_TOKEN secret, then public-site verification.

## Provider pass 30 Dec 2026
Enabled adapters: Gemini, Groq, OpenRouter :free, Cloudflare AI, NVIDIA NIM (prototyping only), Z.AI $0 Flash allowlist, Cohere trial (non-commercial). Disabled: Mistral, Cerebras, GitHub Models, Hugging Face, Steel, Northflank browser (512MiB+card). Provider Management dashboard: status/models/capabilities/quota/reset/cooldown/usage/health, honest not-connected. Fallback+cooldown+QuotaExhausted checkpoint. Tests 13/13. Next: his account/key actions in priority order (Cloudflare, Gemini, Groq, NVIDIA, Z.AI, Cohere, OpenRouter, Browserless/Browserbase), keys into Worker secrets only, never chat.

## Router upgrade 30 Dec 2026 evening
Intelligent multi-model router + live dashboard pushed. Blocker: deploy worker-single.js to nexus-api (currently Hello World) via Cloudflare Workers Builds GitHub integration, then live-test each of 5 providers (force model field) and record latency/errors.

- FreeLLMAPI MIT adaptation: compression, context handoff, health/circuit breaker, tool passthrough, Pollinations + AI Horde opt-in + NVIDIA opt-in prototyping, 87-provider registry integrated vs rejected. Deploy still pending Cloudflare GitHub integration.

## Dynamic registry 30 Dec 2026
42 seed free models, 6 providers incl Cloudflare Workers AI env.AI ([ai] binding in wrangler.toml - deploy must include it), GET /models?refresh=1 discovery cached 1h, dashboard shows all providers/models/registry/disabled. Next: deploy, live /models?refresh=1, per-provider /chat tests.

- 87-provider audit done: 5 connected, 33 eligible, 10 unverified, 39 rejected, 0 live tested. Pollinations optional-key corrected. Next: deploy, NVIDIA + India-explicit freemodel/nabh onboarding, live tests.

## Autonomous execution engine 30 Dec 2026
- Worker agent loop: plan -> execute -> observe -> verify -> checkpoint, step limit 12, pause/resume/cancel, emergency stop, waiting_approval state.
- Persistent conversation/task/memory/workflow/approval/log endpoints under /api/*; D1 env.DB durable (schema.sql conversations/messages/tasks/memory/workflows/approvals/logs/provider_usage), in-memory fallback reported honestly as persistence=memory.
- Safe tools allowlist: http_read (public https only, injection flags), memory_search, memory_add, workflow_save, browser_navigate/observe/click/type/screenshot/extract via BROWSER_ENGINE_URL + BROWSER_API_TOKEN secrets; navigate/click/type approval-gated; no shell/banking/password/CAPTCHA tools.
- Dashboard: real task run (no fake demo), task history pause/resume/cancel, memory, workflows, approvals approve/reject, tools/browser status, logs, provider registry + PROVIDER_AUDIT.csv (87 rows).
- Security: set NEXUS_ADMIN_TOKEN secret to lock mutations (dashboard Settings token). Keys server-side only.
- Live inference still pending Worker deploy (nexus-api Hello World until GitHub integration/GitHub code + AI binding + D1 binding). After deploy: create D1, bind env.DB, run schema.sql, set BROWSER_ENGINE_URL/TOKEN + NEXUS_ADMIN_TOKEN, live-test /chat per provider and /api/tasks.

## Software engineering module 30 Dec 2026
- Dev APIs: GET /api/dev/status, projects/files CRUD (D1 dev_projects/dev_files/dev_versions or memory fallback), plan, generate (free coding router, security-reviewed save), review, versions, rollback, deploy-request + github-commit approval-gated (GITHUB_TOKEN secret optional, contents API).
- Security: secret-like paths blocked (.env/.pem/.key), deterministic review score/verdict, generated code never executed in Worker.
- CI: .github/workflows/ci.yml GitHub Actions isolated runner, contents:read, 10m timeout, node --check + npm test. Build/test only, never permanent compute.
- Demo full-stack app: demo-app/index.html on GitHub Pages + Worker /api/demo/items (D1 demo_items or memory) - https://sonu-mj.github.io/nexus/demo-app/
- Dashboard Software Engineering panel: status, coding models, create project, generate code.
- Tests: dev-module 4 new. Hosting Pages + Workers free, Rs 0.

## Continuous Improvement Engine (2026-12-30)
Experience memory, verified model benchmarking with capped routing weights,
workflow learning + recurring-failure proposals, read-only self-inspection
branch proposals, deterministic regression gate, daily cron discovery/report
(09:00 IST, no model quota), approval+regression safe deployment and rollback
requests. Dashboard panel added. See CONTINUOUS_IMPROVEMENT.md. Tests 48/48.

## Adaptive learning (2026-12-30)
Five persistent systems (preference/correction/experience/approval/performance)
in D1 learning_entries (memory fallback honest), deterministic extraction from
chat/tasks/feedback, latest-explicit-wins, low-risk auto-apply via prompt
injection + style enforcement, scoped expiring one-time approvals, secret/OTP
refusal, correct/delete, dashboard panel, new-session correction demo.
See ADAPTIVE_LEARNING.md. Tests 56/56.

## Storage Intelligence (2026-12-30)
Audit of all data locations (GitHub/Pages/D1/secrets/memory/localStorage/
temp/never-retain) with permanence, growth, backup, retention. Centralized
D1 storage_registry (metadata only, SHA-256 hash, importance, location,
retention, backup status, created/accessed) + storage_accounts for future
Drive accounts. Deterministic policy engine routes artifacts (credentials
to secret store only, temp to memory, source to GitHub, records to D1,
large files held for Drive), exact-duplicate refusal by hash, monitoring
with warnings (backup gap, quota, duplicates, stale, Drive not connected),
approval-gated soft delete only. Dashboard panel. Google Drive NOT yet
connected: needs user OAuth consent per account, tokens to Worker secrets.
See STORAGE_INTELLIGENCE.md. Tests 64/64.

## File Organization (2026-12-30)
- Project-first workspaces + shared/resources, classification, naming convention, central D1 file_index, unified virtual FS (authorized only), semantic keyword search, meaningful versions, archive suggestions, approval-gated delete/transfer, project overviews, dashboard tree/search/preview/analytics. Tests 71/71.

## Engineering backlog imported (2026-12-30)
- Permanent roadmap is now BACKLOG.md (NEX-001..NEX-036) with priority,
  status, evidence, blockers, and acceptance tests. ROADMAP.md rewritten as
  the phase summary; older pending-deploy/D1/live-test statements above are
  superseded by later sections and the backlog audit snapshot.
- Audit evidence: Worker /health live with zero-cost guard; D1 and Workers AI
  bound; live-tested Gemini/Groq/OpenRouter/Cohere/Z.AI/Cloudflare AI/NVIDIA/
  FreeModel; modules through File Organization live.
- Audit defects recorded, not hidden: local suite 70/71 at audit time
  (provider-registry test inconsistency after FreeModel tested; nabh row
  copied from FreeModel in uncommitted work) = NEX-001. NEXUS_ADMIN_TOKEN not
  known set, mutations allowed when unset = NEX-002. FreeModel key exposed in
  chat, rotation required = NEX-003. D1 automated backup absent = NEX-004.
- Blocked items kept explicit: Drive OAuth, Azure/Oracle browser compute,
  CI workflow scope, GITHUB_TOKEN, eligible provider onboarding queue,
  Pollinations authenticated route, quota-header truth. Northflank rejected.
- Rule: never mark a limitation solved without its BACKLOG acceptance test
  passing; blocked items do not stop independent READY work; strict Rs 0.

## Limitations code 2026-12-30
Fail-closed admin auth, provider backoff, Drive OAuth client, encrypted
D1 backup + isolated restore test, CI workflow, 30% quota governor.
See LIMITATIONS.md. Pending user/browser: admin token secret, Drive OAuth
consent + secrets, backup key secret, provider key rotations, workflow
scope if push rejects .github/workflows/ci.yml.

## Capability registry + complexity routing + Drive queue 2026-12-30
- Drive OAuth temporarily deferred by user order; integrations kept.
  Drive-dependent work queues in D1 drive_queue (dedupe, backoff,
  dead-letter kept, secret names refused, 256KB content cap); upload/backup
  failures return 202 queued; cron backup failure queues 1/day. D1 memory
  and checkpoints untouched. See CAPABILITY_REGISTRY.md.
- Every model: reasoning/coding/vision/tool/context/speed/quality/tier
  (cheap-fast|balanced|strongest)/quota-cost/free quota Rs 0, on /models
  catalog+ranked with measured performance; GET /api/router/status (auth).
- Complexity routing: simple -> cheap-fast low quota-cost, complex ->
  strongest quality, standard balanced. Failures now record verified
  benchmarks; POST /api/router/feedback rating/thumbs moves capped routing.
- Tests 96/96. Real live API pre-push: /health ok d1, /models?refresh=1
  discovered 114 verified-free models across 11 provider list APIs, 0 errors.
- Still pending (not claimed): authenticated real /chat after user login,
  Drive live upload/backup/restore test, key rotations, remaining provider
  onboarding, browser compute. Monthly cost Rs 0.

## ACLIDE integration 2026-12-30
ACLIDE_API_KEY secret already in Cloudflare. Adapter kind responses:
POST https://aclide.com/v1/responses, input messages, output_text/output
parsing, tool_calls passthrough, 402 quota -> cooldown fallback (nothing
billed). Discovery GET /v1/models, gate model aclide only. Capability
seed reasoning/coding/tool 4, vision 3, speed 3, context 128k estimate
(unpublished). Registry connected 12, eligible 26. Live models refresh
verification after deploy; authenticated chat test still needs user login.
Rs 0.

## OAuth blocked + independent modules 2026-12-31
- Google OAuth TEMPORARILY BLOCKED: token refresh HTTP 401 after client
  ID/secret/refresh redeploys (deployments f10cb554/85d2b9c0/ca3a97ac/46b9dfa7).
  Exact sub-code invalid_client vs invalid_grant NOT visible: sanitized
  dashboard log truncates after 401. Root cause recorded: deployed credential
  trio does not match a valid grant. GOOGLE_DRIVE_OAUTH_BLOCKED=1 in
  wrangler.toml: upload/backup/cron queue in D1 drive_queue with NO Google
  credential retry; existing Drive files untouched, nothing deleted.
  Return later with fresh consent, then set flag 0.
- Scheduling: D1 schedules table, GET/POST /api/schedules, pause/resume,
  POST /api/schedules/process; daily cron runs due (max 3) via agent loop.
- Recovery: stale running tasks (>15m) -> checkpoint via POST /api/recover
  and cron; no side-effect replay, explicit resume.
- Android companion: installable PWA (manifest.webmanifest, icon.svg, sw.js
  shell-only cache, API never cached), TWA-ready, Rs 0, no Play fee claimed.
- Browser engine: existing local Playwright engine unchanged, cloud host
  still blocked (Oracle/Azure decision); dev engine + adaptive learning
  already live. Tests 101/101.

## AI Operating System milestone 2026-12-31
Audit first: router/classification/complexity/capability registry/benchmarks/
fallback/cooldown/compression, agent loop, dev engine, learning, storage 30%,
scheduling, recovery, PWA already live - not rebuilt. Implemented missing
highest-value pieces (src/brain.js, tests/brain.test.js):
- Semantic cache: D1 semantic_cache, TTL 1h, Jaccard >=0.92, safe single-turn
  non-personal non-time-sensitive prompts only, secrets never cached, wired
  into /chat and modelChat; cache hit spends zero provider quota.
- Duplicate prevention: in-flight Dedupe class (tested); structured output
  validation (JSON-schema subset) in /chat + modelChat, invalid response
  falls through to next free provider; deterministic verifyResponse
  (non-empty/placeholder/source-url/schema/grounding) on chat/agent results.
- Execution lifecycle: decomposeGoal Understand-Plan-Execute-Observe-Verify-
  Correct-Complete-Learn with dependencies/parallel-safe groups stored on
  task; loop guard stops same tool+args twice at checkpoint.
- Chrome extension chrome-extension/ MV3: pairing token (hash only server),
  1-min heartbeat, accessibility-first snapshot (no input values/passwords),
  user-initiated click/type/scroll. APIs: POST/GET /api/devices,
  /api/devices/heartbeat|snapshot (device token), revoke, snapshots list.
  Device selection: online (<2m) + capable, else checkpoint-resume note.
  Android companion remains installable PWA. Not OS control; native helper
  needs explicit approval, not installed.
- Resource optimiser GET /api/resources: measured worker/provider/token/
  storage/device/cache counters, 30% target, normal/conserve/pause modes,
  bounded concurrency, adaptive polling, never paid. Dashboard Devices &
  Resources card wired (pair/resources/benchmarks, all functional).
- Benchmarks GET /api/benchmarks + BENCHMARKS list, mocked vs real labelled;
  browser-form real-pending-device, backup-restore mocked-pending-oauth.
- Tests 108/108 pass, dashboard/Worker/extension syntax checked. Cost Rs 0.
Blockers unchanged: Drive OAuth fresh consent later, browser cloud host
Oracle/Azure decision, GitHub CI workflow scope, extension needs user to
load unpacked + pair (cannot be done server-side), post-rotation provider
chat tests pending.

## Capability optimisation 2026-12-31
Baseline 11a0ada (108/108) not rebuilt. src/optimize.js wired into router/
agent/devices: BM25-lite ranked memory, scored task classification with
context guards (live before: "research API pricing" -> coding), Bayesian
evidence-scaled model reliability, refined plans (evidence/approval/device/
observe/criteria), error recovery taxonomy (auth/paid never retry),
verified tasks auto-save reusable skills (GET /api/skills), proactive from
explicit goals/state only (GET /api/proactive), laptop Chrome job queue
(D1 device_jobs, poll/lease/result, 3 failures -> checkpoint) with
extension poll/execute/report, Android PWA normalised interface-only
(chat/approve/view, poll 403) vs Chrome browser execution, D1 indexes.
Before/after fixtures (npm run benchmark): memory precision@5 0.00->1.00,
classification 0.75->1.00, plan completeness 0->1, recovery 0->1.
20 weaknesses with severity/evidence/status in OPTIMIZATION.md.
Tests 120/120 (108 preserved + 12 production, incl. coding build/test/
debug in isolated temp dir and learning changing new-session behaviour;
new tests caught deviceByToken JSON.parse crash + jobs route shadowing,
both fixed). OAuth still blocked/deferred, queue safe, no retries. Rs 0.
User step: load extension unpacked + pair for real laptop execution.

## Production validation 2026-12-31
10-task validation (npm run validate, VALIDATION.md): 8 real tasks quality
0.875->1.00, 2 simulated labelled not-real (provider fallback routing only,
cross-device simulated device, replay bug found+fixed 409). LLM requests 0,
Rs 0. Bottlenecks fixed: compact health/models payloads (-65% local bytes,
dashboard uses compact), device job gate/idempotency/origin binding,
Chromium validation path. Deep additions: versioned composable skills +
retire failing, hierarchical context assembly budget/conflict, replan
temporary/permanent, quota-header parsing, benchmark aggregation, unit/full
test split. Tests 126/126. Pending real: laptop pairing, provider fallback
call, Drive OAuth, browser host, CI scope.

## Real-world acceptance 2026-12-31
ACCEPTANCE.md: live AI Horde reasoning/coding/planning quality 0.67
(reasoning wrong), live fallback primary marked unavailable -> AI Horde real
answer 23.1s, local Chromium multi-step, complete app build/test/debug,
27.1-min actual long task 15 checkpoints interruption+resume errors 0,
learning correction new session, lost-ack safety fix (consequential expired
lease -> uncertain reconciliation, never re-offered; idempotency dedupe all
statuses). Tests 128/128. Pending real: authenticated tool calling/laptop
pairing/OAuth. Rs 0, 4 AI Horde + 1 Pollinations attempt quota.

## Intelligence Enhancement 2026-12-31
INTELLIGENCE.md: dynamic quality rankings from actual verified benchmarks
per category (reasoning/coding/planning/vision/instruction/tool),
advertised score only shrinking prior, wired into rankModels; selective
verification deterministic solvers (average speed/percent/work/arithmetic/
code syntax) catches acceptance 120 vs 80 km/h failure, simple tasks skip;
weak crowdsourced gate blocks AI Horde/Pollinations on difficult/sensitive
even with opt-in, rankModels sorts weak-blocked last; 10 unseen cases
deterministic graders, weak baseline overall 0.00 -> 0.30 after correction
(reasoning 0->1); adaptive branching long task checkpoints/resume; unseen
habit-streak app deterministic template tested 2/2, AI-generated pending
authenticated provider. Tests 136/136. Pending real: authenticated live
benchmarks (dashboard session, separate), vision/tool live, browser after
pairing. Rs 0, 0 LLM requests in harness.

## 2026-12-31 dashboard fix + authenticated benchmarks
Fixed provider panel crash: compact health omits per-provider models/quota, dashboard now guards `(p.models||[])`, quota/reset fallbacks, ranked/disabled guards. Authenticated evidence: freemodel claude-haiku-5.5 reasoning pass 10106ms; groq gpt-oss-120b coding pass 618ms, planning partial 4/5 1624ms, instruction pass 666ms; devices none paired.

## 2026-12-31 advanced planning
Planning module live via plan endpoint `advanced` field. 15 unseen cases 0.920 -> 0.987, 0 LLM calls, Rs 0.

## Unified Agent Intelligence 2026-12-31
See UNIFIED.md. Authenticated tool task groq gpt-oss-120b 665ms pass. Devices none paired. SW cache v3.

## Critical capabilities 2026-12-31
CRITICAL.md: extension zip packaged least-privilege, install/pair docs; real screenshot DOM-first vision harness, live vision pending no image upload; AI app groq Pomodoro 2.5s bench-pomodoro + AI Horde unseen late-fee debug loop exit0. Devices none paired.

## 2026-12-31 evening vision + device online
Chrome device paired online:true, laptop snapshot stored (headings pass).
Dashboard image upload UI + POST /api/vision authenticated, DOM-first,
benchmark 5-case grading, sensitive pause, no crowdsourced/storage.
Tests 156/156. Pending: live vision benchmark score post-deploy.

## 2026-12-31 browser intent fix
"open email/example.com + title" now deterministic: parseBrowserIntent maps
email->mail.google.com, queues navigate job (priority 1, user goal = approval
for exact URL) to paired extension, waits up to 75s for result, verifies
observations>0 + observed title before completing. Timeout checkpoints
pending; device job result finalizes task later. Legacy extension (no title)
falls back to snapshot job. Extension v1.1.0: navigate opens new tab, waits
load, reports title/url/headings, polls every 30s, tabs permission.
Dashboard polls pending browser tasks. Tests 162/162.
Pending live: user reloads extension v1.1.0, dashboard "open email" test.

## 2026-12-31 email checkpoint fix
Truncated-JSON title parse + finalize cross-job lookup + reconcile on task
read; extension v1.1.1 smaller payload. Tests 165/165. Stuck live email
task self-heals on next dashboard poll after deploy.

## 2026-12-31 Gmail read-only workflow + vision/app benchmarks closed
Gmail: deterministic workflow (src/gmail-workflow.js), zero model calls,
private email content never to providers. Goal "search gmail for NEXUS"
-> navigate inbox job -> gmail_search job (extension v1.2.0 identifies
Gmail search field, types query, Enter, extracts sender/subject/date rows
only, never clicks rows) -> verify query echo + results/no-results +
read-only + gmail origin -> deterministic final text. Send/delete/modify
verbs refused before any job/model. Sensitive search terms refused.
Gmail navigate/snapshot results redacted to title/url in extension.
Timeout checkpoints; job-result finalize + reconcile self-heal stages.
Vision LIVE: dashboard benchmark gemini/gemini-3.6-flash score 1 (5/5
text/button/layout/error/action), latency 14586ms, 2026-12-31 18:13 IST.
AI app benchmark: authenticated groq gpt-oss-120b Pomodoro app 2.5s +
AI Horde unseen late-fee debug loop exit 0 (CRITICAL.md). Both closed.
Tests 173/173 (165 preserved + 8 gmail). Rs 0.
PENDING LIVE: parent browser validates "search gmail for NEXUS" on paired
Chrome after extension reload to v1.2.0 (zip updated).

## 2026-12-31 extension auto-update channel (v1.3.0)
Free GitHub Pages version manifest (extension-version.json) + hosted zip.
Extension checks on install/startup/6h/popup, badges NEW, popup one-click
download + open chrome://extensions, extract-over-same-folder + reload,
token preserved. Heartbeat reports extensionVersion, dashboard flags
outdated devices. Chrome cannot silently update unpacked extensions;
server-side job protocol keeps reloads rare. Tests 177/177 (173+4). Rs 0.
Pending live: user reloads v1.3.0 once (gains checker + gmail_search),
then Gmail search validation.

## 2026-12-31 extension maintenance redesign v1.4.0
Stable action library protocol v1 (predefined actions, strict JSON,
no remote code/eval), planning/workflows/models/memory cloud-side.
Heartbeat: version/protocol/actions/granted+pending permissions;
unsupported jobs stay queued with update-required explanation, legacy
protocol-0 compatible. Pairing in chrome.storage.local trusted
contexts, migrations never overwrite credential. Optional
notifications permission, explicit popup request only. Verified
updater Update-Nexus.ps1: signed release (ECDSA pinned public key,
private key outside repo), SHA-256, archive allowlist, permission
diff, maintenance pause API (no duplicate consequential jobs),
stage/backup/journal/in-place update, explicit reload, heartbeat
verify, rollback files-only. Dashboard: versions/protocol/actions/
permissions/heartbeat/cloud-vs-extension distinction. Tests 185/185
(177 preserved + 8 acceptance). Rs 0. No silent-update claim.
Pending live: user reloads v1.4.0 once (or runs updater), dashboard
shows ONLINE protocol v1, then Gmail search validation.

## 2026-12-31 gmail_search loop fix v1.4.1
Root cause: extension manifest lacked https://mail.google.com/* host permission, so scripting.executeScript into Gmail threw Cannot access contents; result error requeued job (claimed/queued loop). Fix: Gmail host permission, v1.4.1 signed release, server never assigns gmail_search to <1.4.1 even if advertised, permanent device errors checkpoint immediately with lastError, extension single-flight poll + HTTP error surfacing. Tests 186/186 (185 preserved +1 regression). User reload v1.4.1 required; pairing token kept if same folder/extension.

## 2026-12-31 Drive backup stack + error subcode fix
Queue-process backup failed Maximum call stack size exceeded: b64() spread the entire encrypted D1 bundle as fromCharCode arguments. Now chunked 32KB; 400KB-payload backup regression inside existing test. Drive token/search/upload/download failures surface Google subcode via driveErrorDetail (message + driveError/driveHttpStatus fields); dashboard upload test no longer hides server error behind "upload returned no file id". Tests 202/202 preserved. Live Drive success still depends on matching client secret + refresh token from fresh consent (parent redoing).

Drive backup queue: upload live-passed 2026-12-31; stale backoff items cleared via Force Process Queue (force:true) or direct Run Encrypted Backup Now. OAuth blocked flag 0 in wrangler.toml.

Daily Driver v1.0 (2026-12-31): freeze on, evaluation running from 2026-12-31, GET /api/daily-driver/status, POST feedback/skill, docs DAILY_DRIVER.md. Tests 212/212.

## 31 Dec 2026 DreamPrompting disabled
Retest HTTP 429 again. Temporarily disabled from routing/catalog/discovery; health disabled/modelCount 0; secret kept; registry disabled-temporarily-429-pending-live-test, tested=false. Re-enable only after successful explicit live test. Tests 212/212.

Daily operation mode (2026-12-31): src/daily-operation.js, journal/recurring failures/time-saved evidence-labelled, GET /api/daily-driver/journal + POST journal/entry, status includes operation+journal, dashboard updated. Reliability first; security/Rs0 unchanged. Tests 217/217.


## 2026-12-31 v2 Phase 1 (feature/phase-1-v2, not deployed)
Daily Driver freeze lifted by owner for structured v2. AGENTS.md (86 lines)
encodes Rs0/secrets/approvals/fail-closed/evidence/exit-check invariants.
Skills: .muse/skills/nexus-eval-to-test, nexus-release-gate, nexus-ui-polish.
Gap closures (mocked evidence): PATCH /api/memory/:id edit/disable + DELETE
persist in D1 (memory.enabled/updated_at), disabled hidden from agent search,
My Space wires live actions and never claims device-only saves; GET
/api/engine/telemetry authenticated D1 counts, Engine Room panels render it
with honest unknown states (CI/quota balance unknown); GET /api/router/test
readiness lists post-rotation retests freemodel/nabh/meldport ready and
dreamprompting disabled, no provider call, evidence unverified-live.
Modularization: src/router (catalog/weights/pending tests), src/tools,
src/memory, src/auth, src/workflows, src/storage domain entries;
worker-single.js remains wrangler entrypoint and re-exports test surface.
Live owner checks pending: deploy branch, login click-through My Space +
Engine Room, explicit live retests above. Drive upload unverified by
release-check. Tests: see commit report (241 preserved + 7 phase1).

## 2026-12-31 v2 Phase 2 (feature/phase-1-v2, not deployed)
Plan+grill first (PHASE2.md): Rs0, Workers Free 10ms CPU, D1 free rows,
prompt injection. Grill fixes: schema DDL via one D1 batch (sequential DDL
could exceed 50 queries/invocation), FTS5 candidate cap 24 + int8 cosine,
embedding neuron reserve 2500/day (25% of 10k pool) + 500 calls/day cap,
FTS5-only fallback, deterministic nightly compaction (no model quota),
retrieved memory labelled data-only, trivial prompts skip retrieval.
3-tier memory (mocked evidence): owner_profile (~300 token, owner-editable,
latest instruction wins), memory_fts FTS5 over memory+learnings with
embedding columns (memory/learning_entries, @cf/baai/bge-small-en-v1.5,
quantized int8) hybrid rerank, entities+entity_links mention-only inject,
memory_proposals staged nightly (never auto-applied, owner accept/reject),
ai_usage neuron accounting. APIs /api/profile, /api/entities(+links),
/api/memory-proposals(+compact/decide). My Space: Core Profile, Memory
Proposals, Entities rows wired live, sample never saved.
Perfection loop (mocked): role routing plan/critic strongest, extract/
format/classify cheap-fast; Architect acceptance criteria 2-4 before
execution; deterministic Critic + schema-validated actions; max 2 repairs;
honest partial/blocked with unmet criteria; 12-step/emergency/checkpoint
preserved. Tests 260/260 (248 preserved + 12 phase2). Live unverified:
D1 FTS5/embedding on production, My Space click-through after deploy.

## 2026-12-31 v2 Phase 3 (feature/phase-1-v2, not deployed)
Plan+grill first (PHASE3.md): Workflows Free 3,000 steps/day + 10ms CPU/step,
SQLite DO Free 100k req/day; no paid add-ons/billing; rollback additive.
Grill fixes: <=13 workflow steps/task, IDs-only payloads, signed action-bound
approval events, schedule claim-before-run (alarm/cron race), Strict cookie
same-origin with None only for cross-origin legacy, AI Gateway refused unless
Unified Billing OFF + provider credentials required.
Implemented (mocked evidence): NexusAgentWorkflow waitForEvent approvals +
pause/resume/cancel/emergency-stop, NexusBrain DO hibernating WebSockets +
exact-minute alarms + polling fallback, Pages single-origin config/functions
proxy/build allowlist (legacy.html preserved), cookie-only frontend session
(no token in localStorage), optional AI Gateway vars off by default.
Live unverified: real Workflow/DO/Pages behaviour until owner deploys
(one-time commands in PHASE3.md). Tests: see commit report.

## 2026-12-31 v2 Phase 4 + final pre-merge verification (feature/phase-1-v2, not merged/deployed)
Phase 4 (6859d2b, mocked): Google Calendar/Tasks/Docs/Gmail APIs with
per-service least-privilege refresh-token secrets, approval-bound writes,
Gmail drafts only (send/delete/archive 403, no send route), trusted-provider
only mail summarization with injection fencing + redaction; extension v2.0.0
protocol v2 SoM indexing + declarative playbooks (no eval); local-bridge
allowlist daemon (no shell, realpath roots, approval-bound writes/commands).
Final gate 2026-12-31: syntax sweep all JS/MJS pass; CI secret scan zero
findings (diff scan: only fake test fixtures); npm test 281/281 pass;
release-check exit 0 vs live production (Drive upload + google scopes
unverified by that check, labelled). Hostile grill: /api/* + /chat fail
closed (only login + device-token routes precede admin gate, both 401 on
bad credentials); no paid bindings/billing (AI Gateway off, Unified
Billing "0"); legacy.html rollback intact. UI polish: local render
desktop 1280 + mobile 375/390/430 visually checked, 100dvh composer
visible, no horizontal overflow, sample data labelled (mocked evidence;
backend unreachable in sandbox render, honest state shown).
Pending live owner checks: merge/deploy decision; Workflow/DO/Pages live
behaviour; Google OAuth per-service consent + secrets; extension v2 reload;
local-bridge pairing; provider post-rotation retests (freemodel/nabh/
meldport ready, dreamprompting disabled); authenticated click-through.


## 2027-01-01 v2 live wiring fix (mocked tests; live pending deploy verification)
- Root cause: Tier-1 profile was skipped for trivial prompts and empty profile was silent; chat did not pass tool definitions; Google Calendar/Gmail OAuth secrets are not configured live; extension v2/local bridge have no current heartbeat. Live health showed Workflows+Brain bindings true, Drive configured, Google services configured:false.
- Fix: personalContext always loads profile/entities/FTS retrieval for authenticated chat/tasks and states accessible-but-empty profile; deterministic "Save this as my Tier-1 Core Profile: ..." persists to D1 in chat and tasks; tool registry adds profile/entities/schedule/Google calendar/Gmail draft/device heartbeat/system status with approval-gated writes; chat passes tool definitions and executes allowlisted tool calls (max 3 rounds); GET /api/system/v2-status (auth) reports build/gitSha/deployment version, D1 v2 tables, profile populated, bindings, Google required scopes/missing config, schedules, extension/bridge heartbeats.
- Evidence: mocked integration tests in tests/v2-wiring.test.js; full suite 286/286 before deploy. Live Google/extension/bridge remain unverified until owner OAuth consent, extension reload, bridge start.

## 2027-01-01 local-bridge Windows path fix (mocked)
- Failure (owner report, Node v20.19.4 Windows): `node bridge.mjs pair`
  ENOENT on `C:\C:\Users\sonim\nexus\local-bridge\bridge.config.json`.
  Root cause: `new URL(import.meta.url).pathname` yields `/C:/...`.
- Fix: `bridgeModuleDir()` in bridge-lib uses `fileURLToPath` +
  `path.join`/`path.resolve`; roots normalized with `path.resolve`
  (C:/ == C:\); containment via `isPathWithinRoot` (sibling-prefix and
  `..foo` handled); absolute targets must land inside a root;
  drive-relative `C:foo`, UNC/root-relative escapes, secret filenames
  and symlink escapes refused. No auth/approval/allowlist weakening.
- Regression tests: tests/local-bridge-windows.test.js
  ("regression: Windows file URL resolves without doubled drive",
  "Windows roots: C:/ and C:\ equivalent, traversal refused"),
  evidence mocked (path.win32 semantics on Linux CI). Live Windows
  re-run unverified until owner runs pair/start again.

## 2027-01-01 NEXUS Anywhere cross-device (mocked; live pending VAPID setup)
- Plan+grill in ANYWHERE.md. Grill flaws fixed: old SW runtime-cached any
  same-origin GET (would cache /api/* + /chat on single-origin Pages) ->
  strict static-shell allowlist, api/chat/health/models network-only,
  legacy.html never cached, canonical path-only cache keys (?pair= code
  never persisted). 6-digit pairing hardened: HMAC hash-only storage,
  one active code, 60s, 5 attempts then burned, per-IP limiter,
  single-use, revocable labelled 30-day session, admin login fallback.
- PWA: manifest PNG 192/512 + maskable + apple-touch icons, theme-color
  light/dark, viewport-fit=cover, safe-area padding, overflow-x guard.
  Viewport check (local Chromium, mocked backend): desktop 1280 +
  mobile 375/390/430 zero horizontal overflow, composer visible.
- Web Push RFC 8291 aes128gcm + VAPID ES256 in Worker Web Crypto
  (src/push.js), D1 push_subscriptions (cap 10, excluded from backup),
  auth+CSRF subscribe/unsubscribe/test/status, generic payloads only,
  triggers approval-pending / schedule-fired / task completed-failed
  via brainNotify with dedupe, 404/410 pruning. Unconfigured = honest
  503 until owner sets VAPID_PUBLIC_KEY var + VAPID_PRIVATE_KEY secret.
- Pairing: POST /api/auth/pair-code (auth) + QR payload, dependency-free
  QR encoder qr.js (byte mode ECC M v1-5), POST /api/auth/pair-redeem,
  My Space > Security pair/redeem/session list+revoke, Devices push
  toggle. Brain broadcasts thread events (id/status only) to all owner
  sockets; WS reconnect backoff + polling fallback. Offline laptop work
  labelled "Queued for Laptop (offline) - will run when online".
- Evidence: mocked tests/anywhere.test.js 9 tests (SW exclusion, push
  encrypt/decrypt roundtrip, VAPID send/prune, pairing single-use/burn/
  revoke, broadcast, QR structure/RS). Full suite 299/299, syntax sweep
  pass, secret scan zero, release-check exit 0. Live push/pairing
  unverified until deploy + VAPID keys + owner device check. iOS push
  needs 16.4+ and Home Screen install (stated in UI).

## 2027-01-01 same-origin auth state consistency fix (mocked; live pending owner refresh)
- Owner-observed failure: Engine initially showed unauthorized/sign-in despite
  a live session expiring 2027-01-29, header said Not synced, a Sign in
  needed entry appeared, and navigation later showed authenticated.
- Root cause (mocked/source evidence): frontend rendered signed-out before
  the boot `/api/auth/session` probe returned (`sessionPresent=false`
  default), and probe completion never re-rendered the workspace; only
  navigation re-rendered with the resolved session. Sync badge also mapped
  authenticated-but-no-thread-sync to Not synced.
- Fix: deterministic auth state machine in api.js
  (checking -> authenticated | unauthenticated | unknown after one bounded
  retry), single-flight probe, generation guard so stale probe results
  cannot overwrite newer login/logout/API outcomes, listener that
  re-renders workspace/history/messages/badge on every transition, Engine
  checking/retry gate (no admin-token form while checking), send() awaits
  ensureSession(), stale auth-kind messages purged once authenticated,
  badge Checking session / Ready to sync, SW cache v11-auth-state.
- Evidence: tests/auth-state.test.js (mocked fetch + UI contract), full
  suite 319/319 pass. Live owner refresh/click-through unverified until
  owner reloads the same-origin app after deploy.

## 2027-01-01 conversational coherence fix (mocked)
- Root cause: frontend sent prompt only and Worker never loaded stored
  history by conversationId, so each provider call saw one turn despite
  D1 persistence. Empty-profile status and numbered-points preference
  were injected every turn; explicit name facts were not captured;
  provider attribution rendered for any role with meta.
- Fix: backend loads last 30 D1 turns (Drive hydration if cold), merges
  client RAM history without duplication, compression protects recent
  turns, natural persona anchored to previous turn, empty-profile only
  when asked, numbered points only for lists/steps, lone-number guard,
  explicit name/preferred-name/nickname/location facts persist to
  owner_profile + explicit memory with Drive sync queued on the turn,
  attribution assistant-only.
- Evidence: tests/conversation-coherence.test.js exact 3-turn mocked
  provider sequence incl. Gemini->Groq->Gemini payload history and
  casual denumber; full suite 324/324. Live owner chat unverified.

## 2027-01-01 startup performance audit + optimization (local only, NOT deployed)
- Live-verified before: /api/auth/session 19.1s/timeout/20.0s on cold
  isolate; root cause ensureSchema DDL batch failing on duplicate
  ALTERs then ~80 sequential DDL statements before first API response,
  duplicated across concurrent requests. Models compact 50,606 B.
- Local-browser before (mocked/local): cold shell 395ms/composer 593ms,
  warm 269/489, mobile 379/664, PWA 267/398; boot JS ~177KB incl.
  workspaces.js 81.5KB statically imported; SW network-first.
- Fixes: schema metadata fast path (zero DDL when migrated, missing-only
  batch, single-flight), lazy workspaces + idle prefetch, SW
  stale-while-revalidate v13 with boot-critical precache only, health/
  models idle + on-demand, compact models slim limit 24, thread prefetch
  idle, sync poll only while queued/syncing, brain idle, GET dedupe +
  60s RAM public cache, modulepreload core modules. Boot JS ~88KB.
- Evidence: STARTUP_PERFORMANCE.md; tests/startup-performance.test.js
  (mocked). Deploy/push held for owner approval; authenticated phone
  timing unverified until then.

## 2027-01-01 Accuracy & APEX Intelligence Engine (mocked)
- Specialist catalog refresh connected providers only, pending_live_test
  excluded from auto routing; paid blocklist gemini-4-carbon/neon/argon,
  gemini-3.1-pro, @cf/deepseek-ai/deepseek-v4.1-flash-1017; OpenRouter
  non-:free refused. 5-tier intent routing + Bayesian feedback ranking.
- Two-stage retrieval FTS5+cosine -> bge-reranker-base budget-gated,
  Cohere rerank only if key exists, hybrid fallback, superseded_by
  facts never co-injected, untrusted delimiters.
- Golden few-shot D1 + encrypted Drive queue honest status, Teach/Fix
  UI, secret refusal, subordinate to Tier-1. Cross-family critic rubric
  grounding/constraints/completeness/style, APEX mode 2 families +
  verifier, deterministic math/date/JSON, auto-grounding freshness.
- Weekly prompt optimizer stages strictly higher, diff+scores in
  Engine Room, never auto-promotes.
- Evidence: mocked tests/accuracy-engine.test.js 12; full suite 354/354;
  release-check exit 0. Unverified: live model Tests, live reranker
  quota, live Drive sync, owner phone click-through.

## 2027-01-01 Live Token Usage & Free-Quota Telemetry (mocked)
- D1 usage_logs + provider_quota_snapshots; exact usage Gemini
  usageMetadata / OpenAI-compat prompt+completion / Workers AI,
  char/4 estimated labelled; rate-limit headers snapshot via
  waitUntil. Neuron estimate guard 80% warn / 95% hard-skip
  Workers AI, reset 00:00 UTC = 05:30 IST.
- Auth APIs GET /api/usage/summary?range=today|7d|30d and
  /api/usage/thread/:id; chat usage {inputTokens,outputTokens,
  totalTokens,accuracy}; message usage_json metadata.
- UI message meta model+latency+in/out (~est), Engine Room
  Usage & Quotas cards/bars/breakdown, zero localStorage.
- Evidence: mocked tests/telemetry.test.js 6; full suite 360/360;
  release-check exit 0. Unverified: live header snapshots, owner
  phone click-through.

## 2027-01-01 FORGE autonomous app building (mocked)
- Bridge primitives repo_tree/fs_grep/fs_patch atomic exact-match/
  worktree nexus/forge-<id>/cmd_run allowlisted kinds/preview_verify
  localhost; secrets/traversal/shell refused, approval-bound.
- Cloud Forge Workspace My Space, D1 forge_projects/runs/files,
  multi-file generation, iframe sandbox="allow-scripts" only,
  error capture harness, pure-JS ZIP, GitHub PR only if token.
- 5-stage orchestrator explore/maker/stop-hook/checker/approval,
  max 4 repairs circuit breaker honest partial, cross-family
  checker, never auto-merge/push main. No paid sandbox bindings.
- Evidence: mocked tests/forge.test.js 5; full suite 365/365;
  release-check exit 0. Unverified: live laptop bridge run, owner
  phone preview click-through.

## 2027-01-01 Universal Git Skill Engine + Discovery (mocked)
- Formats SKILL.md/.instructions.md/.prompt.md/.cursorrules/
  AGENTS.md/rule .md normalized; GitHub repo/tree/blob/shorthand/
  raw URLs, optional GITHUB_TOKEN fallback raw, exact SHA pinning.
- Auditor critical injection/secret-exfil/curl|sh blocks install
  without explicit confirm; bundled scripts ignored never executed.
- D1 agent_skills category/format; catalog 10 curated pointers
  (not live-verified contents), Core Pack 7, browse-repo live tree
  multi-select, discover search, inspect/install batch/check-update.
- Progressive loader compact catalog, /slug + auto max3 token cap,
  safety/Tier-1 override delimiters, Skills pill. UI 3 tabs.
- Evidence: mocked tests/skills.test.js 5; full suite 370/370;
  release-check exit 0. Unverified: live GitHub fetch/rate-limit,
  owner phone click-through. Optional free read-only GITHUB_TOKEN
  secret recommended only to raise GitHub rate limits.

## 2027-01-01 Agent Optimization Engine (mocked)
- Zero-LLM fast-path trivial/social/ack bypass reranker/skills/
  golden/tools; parallel prefetch 600ms soft timeout; prompt
  compiler ZoneA byte-stable / ZoneB dynamic budgets, history
  priority truncation keeps immediate previous, rolling summary.
- Tool pruning 0-6, observation masking, anti-loop duplicate/
  2-fail block, 10min read-only memoization, subrequest budget
  reserve below 45, adaptive cooldown.
- agent_traces + GET /api/optimization/metrics p50/p95/fastpath/
  tokens/loop/cache; POST benchmark 8 quota-safe cases; Engine
  Room Optimization waterfall + Run Benchmark.
- Evidence: mocked tests/optimization.test.js 5; full suite
  375/375; release-check exit 0; benchmark mocked deterministic
  zero quota, live TTFT unverified until traces accumulate.

## Frozen thin-shell Driver v1 (ext 2.3.0)
- Side panel = frozen shell iframe to cloud UI (?mode=sidepanel&view=browser),
  origin-locked postMessage bridge; UI/policy updates live on deploy, zero
  extension reload. GET /api/extension/config (401 fail-closed, device token
  or session) serves pure JSON policy cached in chrome.storage.session.
- CSP frame-ancestors 'self' chrome-extension: via _headers + Worker;
  no X-Frame-Options. Badge: Driver v1 · Cloud Live.
- Sensitive probe tightened: visible+focused password/OTP/payment or
  visible captcha iframe only; frame redaction no longer fences read-only
  tasks (hidden login modals were false-positiving takeover).
- Evidence: mocked tests/thin-shell-driver.test.js; owner laptop live
  side-panel iframe + title task unverified until he reloads once.

## Sidepanel browser routing + control chip (cloud-only)
- Root cause owner screenshot: mode=sidepanel composer was plain chat, so
  "show the title of the page" got a profile answer, no browser task.
  syncUrl also overwrote mode=sidepanel with layout mode.
- Fix cloud-side only, zero extension reload: sidepanel composer defaults
  to Browser task (pill visible, clearing it = explicit chat, "chat:"
  prefix also chat); page prompts route via origin-locked bridge
  list_tabs -> active/leased tab -> POST /api/browser/tasks -> job poll;
  title/heading answered deterministically from read_tab snapshot, other
  goals answered from untrusted-wrapped page text. Non-sidepanel chat
  unchanged.
- Claude-style chip above composer, sidepanel only: active tab title +
  "Let NEXUS control this tab" Allow -> lease (RAM session state) ->
  "NEXUS can use this tab" Stop/Release (task-control stop). Page prompts
  run on leased tab.
- Evidence: mocked tests/sidepanel-routing.test.js 8; full suite 417/417;
  release-check exit 0. Owner live retry unverified until he reopens panel.

## NEXUS Studio
- Five modules: PDF, Word .docx, native PPT .pptx, image editor,
  Workers AI image generator. Composer + and My Space entry points.
- Documents/images volatile RAM only; explicit download/Drive save.
  No localStorage/IndexedDB/CDN in Studio. CSP in _headers.
- Authenticated /api/studio/status, image-generate, image-edit;
  Neuron guard 80% warn / projected 95% skip, usage_logs estimates,
  magic-byte validation, no paid fallback.
- Evidence: mocked studio tests 30; full suite 457/457 at build;
  release-check exit 0. Image models pending_live_test:
  flux-1-schnell, stable-diffusion-xl-lightning,
  stable-diffusion-v1-5-img2img, stable-diffusion-v1-5-inpainting.
  Live owner Studio click-through unverified until deploy check.

## Robotic apology reset fix (2027-01-01)
- Root causes (code audit): complexityGate fast-pathed any text
  <=12 chars ("fix kar", "same again"); classifyComplexity marked
  short Hinglish follow-ups simple, allowing weak fallback models;
  Gemini adapter flattened system+history into one text blob with no
  systemInstruction; persona had no anti-sycophancy rule.
- Fixes: fast-path only pure pleasantry with no active context;
  frustrated follow-ups standard complexity; Gemini systemInstruction
  + alternating user/model contents; Zone A anti-reset persona;
  stripRoboticReset deterministic guard; capable-model floor
  (reasoning<3 penalised, pending-live-test models stay excluded);
  latency chip historyTurnsSent/fastPathHit/fallbackReason.
- Evidence: mocked tests/robotic-reset.test.js 7. Live owner retry
  unverified until deploy check.

## Split-view / side-panel browser live fix (2027-01-01)
- Evidence: mocked tests/split-browser-live.test.js (5) + full suite;
  live owner retry pending after deploy.
- Root causes: browser-view normal chat was not routed to the browser
  agent (only sidepanel/explicit mode was) and a cleared mode pill made
  side-panel browser intent plain chat; navigate results omitted tabId
  so overlay/capture had no target; screenshot frames stayed in
  extension session storage and capturePreview was fenced by a task
  state cloud jobs never set; active-tab metadata was never injected
  into chat; provider failover retried several models of the same
  provider; Groq used deprecated max_tokens.
- Fixes: browser-intent routing in sidepanel/browser view, active-tab
  browserContext prompt (blocked redacted), navigate tabId + overlay
  mount, overlay-working sets extension task running + BRAIN viewer
  count on device connect + screenshot frame relay, overflow-wrap
  anywhere, one failover attempt per provider, Groq
  max_completion_tokens + gpt-oss-only reasoning_effort.

## Self-lock / automation window / Live Stage fix (2027-01-01)
- Evidence: mocked tests/self-lock-stage.test.js (5) + full suite
  490/490; live owner retry unverified until extension v2.4.0 reload.
- Root causes: overlay queued before navigate resolved to the active
  NEXUS tab (self-lock); navigate opened active tab in the same window
  (focus steal); streamer captured currentWindow active tab, host
  permission was optional-only, frames had no late-joiner cache and
  capture errors were swallowed (blank stage).
- Fixes: SELF_LOCK_BLOCKED guard in Worker policy, agent loop,
  extension background and overlay content (NEXUS/chrome never leased,
  locked or automated); split caller opens/reuses dedicated
  automation window focused:false 1280x800, lease binds to target
  tabId/windowId, overlay only on target after load, others unmounted;
  capture from target window with OffscreenCanvas fallback, immediate
  + action + 1fps frames, preview-error telemetry; BRAIN RAM
  latest-frame 10s replay for late subscribers; stage renders
  Live Frame #N host / Capture blocked reason, blocked redaction kept.
- Extension files changed: YES, v2.4.0 signed release rebuilt; owner
  must reload unpacked extension (pairing stays).

## Phone-only browser fallback (2027-01-01)
- Owner laptop off, phone-only. Offline browser tasks no longer queue
  silently: open/navigate goals (incl. Hinglish "YouTube kholo") return a
  tappable phone open-link card labelled laptop offline; read/search
  goals use cloud http_read/search. Laptop execution unchanged when
  online (heartbeat or BRAIN socket). Browser workspace shows live
  laptop/Android/cloud-fallback device state via /api/browser/status.
- Evidence: mocked tests/phone-browser-fallback.test.js (5) + full
  suite 515/515; release-check exit 0. Owner phone retry unverified.

## Phone open-goal instant fast path (2027-01-01)
- Owner live: YouTube kholo slow, not opening. Root: phone normal chat
  routed open goal to model loop (no driver, no browser view).
- Fix: companion-core openLinkPlan + route open_link when no
  sidepanel/driver; app renders real anchor target=_blank rel=noopener
  instantly, zero session/network/model. Browser-task phone path no
  longer awaits refreshActiveTab before device route.
- Evidence: mocked timing test <50ms, handler no fetch/model asserted.

## Zero-CAPTCHA search + In-App Reader (2027-01-01)
- Evidence: mocked tests/zero-captcha-search.test.js (5); live verify after push.
- Root: offline fallback Worker-fetched google.com/search?q=and+search... and dumped CAPTCHA text.
- Fix: google.com/search fetch hard-banned, isBotBlockedOrCaptcha discard+failover,
  query extractor, Gemini google_search grounding -> Google News RSS/Wikipedia API
  -> DDG lite, source cards, POST /api/web/read sanitized RAM reader drawer.

## Physical-device validation pack (2027-01-01)
- Evidence: mocked tests/device-validation.test.js; live endpoint/page
  verified after deploy. Physical phone result UNVERIFIED until owner runs
  /validate.html with laptop off.
- POST /api/validation/report + GET /api/validation/summary (auth,
  metrics/enums only, no chat/page content). validate.html measures
  cold-start + reload continuity + driver presence, reports to Worker.
- Firefox package v0.2.0 gecko_android declared; permanent Android install
  needs AMO-signed package (listed/unlisted), unsigned bypass refused.
  OWNER-INSTALL.md one-page steps. No separate APK started.

## In-app auto browser + live view (2027-01-02, mocked; live pending deploy)
Owner order: no tap-to-open. Browser/open/search/read goals execute
server-side inside NEXUS (cloud fetch/search/reader), result synthesized
in chat with step timeline; external link small secondary only
("Bahir kholna hai to"), never primary. Pure open fetches homepage
title/summary/headings preview card, states opened inside NEXUS.
Interactive click/type only with live driver; offline honest fallback
to public-fetch result. Live browser view in chat + Browser workspace:
URL bar, preview/result frame, step timeline, honest "Cloud preview"
label offline, "Live driver" when driver online, never blank stage.
Evidence: mocked tests/in-app-browser.test.js + updated fallback tests;
full suite 561/561. Owner phone retry unverified.

## YouTube search / grounding fix (2027-01-02, mocked; live pending deploy)
Root cause: grounded search pinned gemini-3.5-flash-lite, which rejects
the google_search tool, so Tier 1 always failed and fallbacks dead-ended
with a bare unavailable message; open youtube duplicated meta description
in prose + preview, 4 status pills, no deep-link button.
Fix: native v1beta generateContent, tools google_search only, non-lite
verified-free gemini-3.6-flash (3-flash-preview fallback), no
responseMimeType json with search, groundingChunks + searchEntryPoint
parsed, YouTube query "<q> YouTube channel latest videos". Parallel
fallbacks Google News RSS + Wikipedia opensearch/summary + DDG Instant
JSON + DDG lite; never bare dead-end (LLM synthesis note + deep link).
Always deep-link button (youtube/wikipedia/google button-only/github/
reddit/amazon/flipkart/maps/spotify), YouTube video cards with
Play inside NEXUS nocookie embed (strict 11-char id), ONE compact
collapsible Cloud search pill with per-tier diagnostics, no duplicate
meta. GET /api/debug/search-health?q= behind 401 auth, tiers only.
Evidence: mocked tests/youtube-search-fix.test.js (5). Owner phone
retry unverified until deploy.
