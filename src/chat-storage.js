// Drive-first encrypted chat storage: pure/testable primitives.
// Rs 0, fail-closed: no backup key => no bundle, never plaintext.
// Bundle = gzip(JSON) -> AES-GCM-256 (PBKDF2-SHA256 from the existing
// NEXUS_BACKUP_KEY Worker secret). Immutable revision files; pointers
// move only after download-back checksum verification (worker wiring).
const enc = new TextEncoder(), dec = new TextDecoder();

export const CHAT_BUNDLE_FORMAT = "nexus-chat-enc-v1";
export const CHAT_PLAIN_FORMAT = "nexus-chat-bundle-v1";
export const CHAT_MANIFEST_FORMAT = "nexus-chat-manifest-enc-v1";
export const CHAT_MANIFEST_PLAIN = "nexus-chat-manifest-v1";
export const DEFAULT_CHAT_HOT_TTL_HOURS = 24;
export const HOT_CACHE_TTL_MS = 60_000;

export const b64 = (bytes) => {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000)
    s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
};
export const unb64 = (s) => Uint8Array.from(atob(String(s)), c => c.charCodeAt(0));
export const b64url = (bytes) => b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64url = (s) => {
  const t = String(s).replace(/-/g, "+").replace(/_/g, "/");
  return unb64(t + "=".repeat((4 - t.length % 4) % 4));
};

export async function sha256HexBytes(bytes) {
  const h = await crypto.subtle.digest("SHA-256",
    bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, "0")).join("");
}

export function backupKeyOk(secret) {
  return typeof secret === "string" && secret.trim().length >= 16;
}
function requireKey(secret) {
  if (!backupKeyOk(secret))
    throw Object.assign(new Error(
      "NEXUS_BACKUP_KEY secret >=16 chars required; chat sync stays queued, plaintext never uploaded"),
      { status: 503, code: "backup_key_missing" });
}
async function deriveKey(secret, salt) {
  const base = await crypto.subtle.importKey(
    "raw", enc.encode(String(secret).trim()), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 100_000, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function pipeBytes(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}
export const gzipBytes = (bytes) => pipeBytes(bytes, new CompressionStream("gzip"));
export const gunzipBytes = (bytes) => pipeBytes(bytes, new DecompressionStream("gzip"));

async function seal(plainObj, secret, { format, conversationId, revision }) {
  requireKey(secret);
  const plain = enc.encode(JSON.stringify(plainObj));
  const checksum = await sha256HexBytes(plain);
  const gz = await gzipBytes(plain);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, await deriveKey(secret, salt), gz);
  const envelope = { format, conversationId, revision,
    checksum, compression: "gzip", kdf: "PBKDF2-SHA256-100k",
    cipher: "AES-GCM-256", salt: b64(salt), iv: b64(iv),
    ciphertext: b64(ct), createdAt: new Date().toISOString() };
  const bytes = enc.encode(JSON.stringify(envelope));
  return { envelope, bytes, checksum,
    bytesSha256: await sha256HexBytes(bytes), sizeBytes: bytes.length };
}

async function unseal(input, secret, { formats, conversationId = null } = {}) {
  requireKey(secret);
  let envelope = input;
  if (input instanceof Uint8Array || input instanceof ArrayBuffer) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    try { envelope = JSON.parse(dec.decode(bytes)); }
    catch { throw Object.assign(new Error("chat bundle is not a valid envelope"),
      { status: 502, code: "bundle_invalid" }); }
  }
  if (!envelope || (formats && !formats.includes(envelope.format)))
    throw Object.assign(new Error("chat bundle format not recognised"),
      { status: 502, code: "bundle_invalid" });
  if (conversationId && envelope.conversationId !== conversationId)
    throw Object.assign(new Error("chat bundle conversation mismatch"),
      { status: 502, code: "bundle_mismatch" });
  let gz;
  try {
    gz = new Uint8Array(await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: unb64(envelope.iv) },
      await deriveKey(secret, unb64(envelope.salt)),
      unb64(envelope.ciphertext)));
  } catch {
    throw Object.assign(new Error(
      "chat bundle decrypt failed (wrong key or tampered ciphertext)"),
      { status: 502, code: "bundle_decrypt_failed" });
  }
  let plain;
  try { plain = await gunzipBytes(gz); }
  catch { throw Object.assign(new Error("chat bundle gunzip failed"),
    { status: 502, code: "bundle_invalid" }); }
  if (await sha256HexBytes(plain) !== envelope.checksum)
    throw Object.assign(new Error("chat bundle checksum mismatch"),
      { status: 502, code: "bundle_checksum_mismatch" });
  const payload = JSON.parse(dec.decode(plain));
  return { payload, envelope };
}

export const bundleName = (conversationId, revision, checksum) =>
  `nexus-chat-${String(conversationId).replace(/[^A-Za-z0-9_-]/g, "_")}` +
  `-r${Number(revision) || 0}-${String(checksum).slice(0, 12)}.enc.json`;
export const manifestName = (revision, checksum) =>
  `nexus-chat-manifest-r${Number(revision) || 0}-${String(checksum).slice(0, 12)}.enc.json`;

// conversation: metadata object; messages: [{id,role,content,provider,model,at}]
export async function encodeChatBundle({ conversation, messages = [],
  revision, deleted = false }, secret) {
  const plain = { format: CHAT_PLAIN_FORMAT,
    conversationId: conversation.id, revision: Number(revision) || 0,
    deleted: Boolean(deleted), conversation,
    messages: deleted ? [] : messages,
    exportedAt: new Date().toISOString() };
  const sealed = await seal(plain, secret, { format: CHAT_BUNDLE_FORMAT,
    conversationId: conversation.id, revision: plain.revision });
  return { ...sealed, name: bundleName(conversation.id, plain.revision, sealed.checksum) };
}
export async function decodeChatBundle(input, secret, conversationId = null) {
  const { payload, envelope } = await unseal(input, secret,
    { formats: [CHAT_BUNDLE_FORMAT], conversationId });
  if (payload.format !== CHAT_PLAIN_FORMAT || !Array.isArray(payload.messages))
    throw Object.assign(new Error("chat bundle payload invalid"),
      { status: 502, code: "bundle_invalid" });
  return { ...payload, envelope };
}

export async function encodeChatManifest({ entries = [], revision }, secret) {
  const plain = { format: CHAT_MANIFEST_PLAIN,
    revision: Number(revision) || 0, entries,
    exportedAt: new Date().toISOString() };
  const sealed = await seal(plain, secret, { format: CHAT_MANIFEST_FORMAT,
    conversationId: "manifest", revision: plain.revision });
  return { ...sealed, name: manifestName(plain.revision, sealed.checksum) };
}
export async function decodeChatManifest(input, secret) {
  const { payload, envelope } = await unseal(input, secret,
    { formats: [CHAT_MANIFEST_FORMAT], conversationId: "manifest" });
  if (payload.format !== CHAT_MANIFEST_PLAIN || !Array.isArray(payload.entries))
    throw Object.assign(new Error("chat manifest payload invalid"),
      { status: 502, code: "bundle_invalid" });
  return { ...payload, envelope };
}

// Manifest entries carry metadata + verified file refs only, never bodies.
export function manifestEntries(rows = []) {
  return rows.map(r => ({
    id: r.id, title: r.title || "Conversation",
    createdAt: r.created_at || r.createdAt || null,
    updatedAt: r.updated_at || r.updatedAt || null,
    pinned: Boolean(r.pinned), archived: Boolean(r.archived),
    target: r.target || "chat",
    revision: Number(r.revision) || 0,
    driveRevision: Number(r.drive_revision ?? r.driveRevision) || 0,
    driveFileId: r.drive_file_id || r.driveFileId || null,
    driveChecksum: r.drive_checksum || r.driveChecksum || null,
    syncedAt: r.synced_at || r.syncedAt || null,
    deletedAt: r.deleted_at || r.deletedAt || null,
  }));
}

// ---- Queue coalescing (pure): one queued item per dedupe key; a newer
// revision replaces the queued payload instead of adding another upload.
export function coalesceQueueItem(items, incoming) {
  const list = items.map(x => ({ ...x, payload: { ...(x.payload || {}) } }));
  const i = list.findIndex(x => x.dedupeKey === incoming.dedupeKey);
  if (i < 0) return { items: [...list, incoming], item: incoming, coalesced: false };
  const prev = list[i];
  const merged = { ...prev,
    payload: { ...prev.payload, ...incoming.payload,
      revision: Math.max(Number(prev.payload?.revision) || 0,
        Number(incoming.payload?.revision) || 0) },
    status: "queued", nextRetryAt: null,
    attempts: prev.status === "queued" ? (prev.attempts || 0) : 0,
    lastError: incoming.lastError ?? prev.lastError ?? null,
    updatedAt: incoming.updatedAt || prev.updatedAt };
  list[i] = merged;
  return { items: list, item: merged, coalesced: true };
}

// ---- Eviction eligibility: verified-synced + inactive only. Unsynced
// bodies are NEVER pruned, force or not.
export function chatTtlHours(env = {}) {
  const n = Number(env.CHAT_HOT_TTL_HOURS);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_CHAT_HOT_TTL_HOURS;
}
export function evictionEligible(conv, { now = Date.now(),
  ttlHours = DEFAULT_CHAT_HOT_TTL_HOURS, force = false } = {}) {
  if (!conv) return { ok: false, reason: "missing" };
  const revision = Number(conv.revision) || 0;
  const driveRevision = Number(conv.drive_revision ?? conv.driveRevision) || 0;
  const checksum = conv.drive_checksum || conv.driveChecksum;
  const fileId = conv.drive_file_id || conv.driveFileId;
  const status = conv.sync_status || conv.syncStatus;
  if (status !== "synced" || driveRevision < revision || !checksum || !fileId)
    return { ok: false, reason: "not_verified_synced" };
  if (conv.hot_pruned_at || conv.hotPrunedAt)
    return { ok: false, reason: "already_pruned" };
  if (force) return { ok: true, reason: "force_verified_synced" };
  const last = Date.parse(conv.last_active_at || conv.lastActiveAt ||
    conv.updated_at || conv.updatedAt || "");
  if (!Number.isFinite(last)) return { ok: false, reason: "unknown_activity" };
  return now - last >= ttlHours * 3600_000
    ? { ok: true, reason: "inactive_past_ttl" }
    : { ok: false, reason: "recently_active" };
}

// ---- Sync state honesty: derived only from verified pointer + queue.
export function syncStateOf(conv, queueItem = null, { keyOk = true } = {}) {
  const revision = Number(conv?.revision) || 0;
  const driveRevision = Number(conv?.drive_revision ?? conv?.driveRevision) || 0;
  const checksum = conv?.drive_checksum || conv?.driveChecksum;
  if (driveRevision >= revision && checksum && revision > 0)
    return { status: "synced", label: "Synced to Drive", revision, driveRevision };
  if (queueItem && queueItem.status === "queued")
    return { status: keyOk ? "queued" : "blocked",
      label: keyOk ? "Queued" : "Not synced", revision, driveRevision };
  if (queueItem && (queueItem.attempts || 0) > 0)
    return { status: "syncing", label: "Syncing", revision, driveRevision };
  const stored = conv?.sync_status || conv?.syncStatus;
  if (stored === "syncing")
    return { status: "syncing", label: "Syncing", revision, driveRevision };
  if (stored === "queued" && keyOk)
    return { status: "queued", label: "Queued", revision, driveRevision };
  return { status: "not_synced", label: "Not synced", revision, driveRevision };
}
export const SYNC_LABELS = { synced: "Synced to Drive", syncing: "Syncing",
  queued: "Queued", blocked: "Not synced", not_synced: "Not synced" };

// ---- Pagination: cursor = base64url(JSON [createdAt, id]); page is the
// latest `limit` messages strictly before the cursor, ascending.
export const encodeCursor = (at, id) => b64url(enc.encode(JSON.stringify([at, id])));
export function decodeCursor(cursor) {
  if (!cursor) return null;
  try {
    const [at, id] = JSON.parse(dec.decode(unb64url(cursor)));
    return typeof at === "string" && typeof id === "string" ? { at, id } : null;
  } catch { return null; }
}
export function paginateMessages(messages, { limit = 30, before = null } = {}) {
  const lim = Math.max(1, Math.min(100, Number(limit) || 30));
  const sorted = [...messages].sort((a, b) =>
    String(a.at || a.created_at).localeCompare(String(b.at || b.created_at)) ||
    String(a.id).localeCompare(String(b.id)));
  const cur = decodeCursor(before);
  const eligible = cur ? sorted.filter(m => {
    const at = String(m.at || m.created_at);
    return at < cur.at || (at === cur.at && String(m.id) < cur.id);
  }) : sorted;
  const page = eligible.slice(-lim);
  const hasOlder = eligible.length > page.length;
  return { messages: page,
    nextCursor: hasOlder && page.length
      ? encodeCursor(String(page[0].at || page[0].created_at), String(page[0].id))
      : null };
}

// ---- Isolate hot cache (accelerator only; D1/Drive stay authoritative).
export function createHotCache(ttlMs = HOT_CACHE_TTL_MS) {
  const map = new Map();
  return {
    get(key, now = Date.now()) {
      const hit = map.get(key);
      if (!hit) return null;
      if (hit.exp <= now) { map.delete(key); return null; }
      return hit.value;
    },
    set(key, value, now = Date.now()) { map.set(key, { value, exp: now + ttlMs }); },
    invalidate(prefix = "") {
      for (const k of [...map.keys()]) if (!prefix || k.startsWith(prefix)) map.delete(k);
    },
    clear() { map.clear(); },
    size: () => map.size,
  };
}

// Mocked-Drive sync core (injected upload/download) so the verify-then-
// pointer ordering is unit-testable without Google. Worker passes the
// real driveUpload/driveDownload; tests pass fakes. Throws on any
// verification failure; caller must not move pointers on throw.
export async function uploadBundleVerified({ sealed, upload, download,
  secret, conversationId = null, manifest = false }) {
  const up = await upload({ name: sealed.name, bytes: sealed.bytes,
    mimeType: "application/json", project: "nexus-chat",
    appProperties: { project: "nexus-chat",
      nexusKind: manifest ? "chat-manifest" : "chat-thread",
      ...(conversationId ? { nexusConversationId: String(conversationId).slice(0, 100) } : {}),
      nexusRevision: String(sealed.envelope.revision) } });
  const fileId = up.file?.id;
  if (!fileId) throw Object.assign(new Error("drive upload returned no file id"),
    { status: 502 });
  const back = await download(fileId);
  const backSha = back.sha256 || await sha256HexBytes(back.bytes);
  if (backSha !== sealed.bytesSha256)
    throw Object.assign(new Error(
      "drive download-back checksum mismatch; pointer not moved"), { status: 502 });
  // Decrypt-verify the downloaded bytes, not just our local copy.
  if (manifest) await decodeChatManifest(back.bytes, secret);
  else await decodeChatBundle(back.bytes, secret, conversationId);
  return { fileId, deduped: Boolean(up.deduped), verified: true,
    checksum: sealed.checksum, bytesSha256: sealed.bytesSha256 };
}
