# Drive-first encrypted chat storage (zero-local)

Owner-ordered design, 1 Jan 2027. Rs 0, fail-closed, honest labels.
Evidence labels: mocked = unit tests with injected Drive; live Drive
sync is unverified until exercised with the owner's auth.

## Goal

Chat content never persists on the device. The browser keeps threads
in volatile RAM only; on login/boot it loads conversation metadata
from the Worker, prefetches the top 3 threads (latest 30 messages
each) in parallel, and pages older messages on scroll-to-top.
Logout/unload clears RAM. The durable copy is an encrypted bundle in
the owner's Google Drive; D1 is a hot cache that can be pruned.

## Layers

1. Browser RAM (volatile): threads/messages, session flag, pair code.
   No chat/thread/memory/draft/session-token/pair-code keys in
   localStorage, sessionStorage, IndexedDB, or Cache Storage. Only
   non-chat UI prefs may persist (theme, rail, split width). Startup
   wipes legacy keys matching chat/thread/memory/draft/session/
   token/pair (plus the old api override and engine theme) and
   deletes IndexedDB databases with nexus names, best effort.
   Service worker caches the static shell allowlist only; /api/* and
   /chat are network-only, never cached.
2. Worker isolate RAM: 60s hot cache for conversation list/thread
   pages, invalidated on mutation. Not guaranteed to survive; it is
   an accelerator only. Durable Object RAM is likewise not a store:
   D1 hot cache + isolate RAM + brain broadcast is the model.
3. D1 hot cache: conversations metadata + messages bodies, plus the
   durable sync queue (`drive_queue`, ops `chat_thread` /
   `chat_manifest`) and manifest pointer table
   (`chat_drive_manifest`). Bodies prune only after verified sync.
4. Google Drive (durable): immutable encrypted revision bundles +
   an encrypted manifest. This is the long-term copy.

## Encryption (fail closed)

- Bundle plaintext: JSON {conversation metadata, messages, revision,
  deleted flag} -> gzip (CompressionStream) -> AES-GCM-256 with a
  PBKDF2-SHA256 (100k iterations) key derived from the existing
  `NEXUS_BACKUP_KEY` Worker secret. Random salt + IV per bundle.
- Envelope (the uploaded bytes): JSON {format, conversationId,
  revision, plaintext checksum (SHA-256), salt, iv, ciphertext b64}.
- If `NEXUS_BACKUP_KEY` is missing/short, sync stays queued/blocked
  and is labelled as such. Plaintext is never uploaded. Ever.
- Tamper evidence: AES-GCM auth + plaintext checksum verified after
  decrypt; a mismatch is an honest error, never silent repair.

## Grill fixes baked in

- Immutable revision bundles, no mutable overwrite race: each upload
  is a new file `nexus-chat-<id>-r<rev>-<checksum12>.enc.json` with
  appProperties `project=nexus-chat`. The D1 pointer
  (drive_file_id/checksum/revision) and the manifest move only
  after download-back verification: SHA-256 of the downloaded bytes
  must equal the uploaded bytes, and the bundle must decrypt with a
  matching plaintext checksum. Old revision files are left in Drive
  (no delete claim; see tombstones).
- Durable queue before waitUntil: every mutation first bumps the
  conversation revision in D1 and enqueues/coalesces a durable
  `drive_queue` row; only then may `ctx.waitUntil` opportunistically
  process it. waitUntil is not durability. Responses say `queued`,
  never `synced`, until verification above completes.
- Coalescing: one queued item per conversation (dedupe key
  `chat_thread:<id>`); rapid turns update the queued payload to the
  latest revision, so one upload carries the newest state. The
  manifest queue item coalesces the same way.
- drive.file visibility: the `drive.file` scope cannot see a
  pre-existing folder/files the app did not create, unless
  `GOOGLE_DRIVE_FOLDER_ID` points at an app-created/accessible
  folder. Bundles/manifest are therefore discoverable via
  appProperties (`project=nexus-chat`, `nexusSha256`,
  `nexusKind=chat-manifest`) search, not by folder listing.
- Cookies/CSRF: same-origin (Pages) session cookie is
  HttpOnly + Secure + SameSite=Strict. Secure + SameSite=None is
  used only for the cross-origin GitHub Pages rollback origin, or
  login breaks there. Cookie-authenticated mutations still require
  the `X-Nexus-Request: 1` CSRF header on both surfaces.
- Prune safety: hot bodies evict only when sync_status=synced AND
  drive_revision >= revision AND a verified checksum/file id exist
  AND inactive longer than the TTL (`CHAT_HOT_TTL_HOURS`, default
  24), or on explicit flush (force still requires verified sync).
  Unsynced bodies are never pruned. Metadata always stays.
- Cold hydration: opening a pruned thread downloads its bundle,
  verifies checksum/revision, reinserts messages into the D1 hot
  cache, and returns the requested page. Drive/decrypt failure is
  an honest 502/503, never an empty fake history.
- Delete = tombstone sync: delete marks `deleted_at`, removes hot
  bodies, and syncs an encrypted tombstone bundle + manifest entry.
  Drive bundle deletion is NOT claimed or implemented; old encrypted
  revision files remain in the owner's Drive until the owner deletes
  them manually. The manifest records the tombstone so restores do
  not resurrect the thread.
- Duplicate persistence fix: a chat turn inserts only the latest
  user message + the assistant reply (previously the whole history
  was re-inserted every turn, bloating D1 and every bundle).

## Drive rate limits / Rs 0

Drive API free quota is per-user request based; this design stays
far under it: coalesced queue, bounded processing slices (5 items),
exponential backoff with dead-letter retention (flush revives),
upload dedupe by content hash, one manifest update per coalesced
batch. No paid tier, no extra accounts, no quota bypass. When Drive
or the backup key is unavailable, work queues in D1 and the UI badge
says Queued / Not synced instead of pretending.

## Sync badge honesty

Badge state comes only from backend sync fields:
`Synced to Drive` (verified drive_revision >= revision),
`Syncing` (queue item processing/retrying), `Queued` (durable queue
row waiting), `Not synced` (no verified bundle / blocked). It
refreshes after send/mutation and on brain thread events.

## Endpoints (all inside the existing auth gate, 401 unauthenticated)

- `GET /api/conversations` metadata + sync fields.
- `GET /api/conversations/:id?limit=30&before=<cursor>` latest page,
  `nextCursor`, sync fields; cold hydration when pruned.
- `POST /api/chat-storage/flush` process queued chat sync (bounded),
  then evict verified-synced hot bodies; returns honest counts.
- `GET /api/chat-storage/status` counts by sync state, queue depth,
  TTL, manifest pointer, key/drive configured booleans (no secrets).

Cron (existing daily trigger): process chat queue + prune inactive
verified-synced bodies past TTL. No new paid infrastructure.

## Known limitations (honest)

- Live Drive sync/hydration: mocked evidence only until the owner
  runs it signed-in on phone/laptop and a flush reports synced.
- Old revision bundles accumulate in Drive (immutable by design);
  manual cleanup only. Tombstones do not delete Drive files.
- D1 free-plan row/write limits still apply to the hot cache; the
  24h prune bounds growth but a very active day stays in D1 until
  synced + inactive or flushed.
- Browser RAM still holds the open conversation while the tab lives;
  zero-local means no persistence, not no in-memory display.
