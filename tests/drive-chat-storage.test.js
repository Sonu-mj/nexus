import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../worker-single.js";
import { encodeChatBundle, decodeChatBundle, encodeChatManifest,
  decodeChatManifest, manifestEntries, coalesceQueueItem,
  evictionEligible, syncStateOf, paginateMessages, createHotCache,
  uploadBundleVerified, gzipBytes, gunzipBytes, bundleName }
  from "../src/chat-storage.js";
import { wipeLegacyChatStorage, isLegacyChatKey, syncBadgeLabel }
  from "../chat-storage-client.js";
import { sanitizeDriveQueuePayload, driveQueueDedupeKey }
  from "../src/capabilities.js";

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const SECRET = "test-backup-key-1234567890";
const conv = { id: "conv_test1", title: "Hello", createdAt: "2027-01-01T00:00:00Z" };
const msgs = [
  { id: "m1", role: "user", content: "hi there", at: "2027-01-01T00:00:01Z" },
  { id: "m2", role: "assistant", content: "hello back", provider: "groq",
    model: "x", at: "2027-01-01T00:00:02Z" }];

test("frontend zero-local: no chat/session web-storage writes, legacy wipe wired", () => {
  const app = read("app.js"), api = read("api.js"), ws = read("workspaces.js"),
    core = read("companion-core.js"), client = read("chat-storage-client.js");
  for (const src of [app, api, ws, core]) {
    assert.doesNotMatch(src, /nexus_threads|nexus_active_thread/);
  }
  for (const src of [app, api, ws, core, client]) {
    assert.doesNotMatch(src, /sessionStorage\.(setItem|getItem)/);
    assert.doesNotMatch(src, /indexedDB\.open/);
  }
  assert.doesNotMatch(api, /localStorage\.|nexus_session_present|nexus_api/);
  assert.match(api, /probeSession/);
  assert.match(api, /pairCodeRam/);
  // Only non-chat UI prefs may be written by app.js.
  const writes = [...app.matchAll(/localStorage\.setItem\("([^"]+)"/g)]
    .map(m => m[1]);
  assert.ok(writes.length > 0);
  assert.ok(writes.every(k =>
    ["nexus_theme", "nexus_rail", "nexus_split_w"].includes(k)), writes);
  assert.match(app, /wipeLegacyChatStorage/);
  assert.match(app, /createThreadStore\(\[\]\)/);
  assert.match(app, /pagehide/);
  assert.match(app, /beforeunload/);
  assert.doesNotMatch(core, /serialize/);
});

test("legacy wipe removes chat/session keys, keeps UI prefs, deletes nexus IDB", async () => {
  const fakeStore = init => {
    const map = new Map(Object.entries(init));
    return { map, get length() { return map.size; },
      key: i => [...map.keys()][i],
      removeItem: k => map.delete(k) };
  };
  const local = fakeStore({ nexus_threads: "[]", nexus_active_thread: "x",
    nexus_session: "tok", nexus_session_present: "1", nexus_api: "u",
    nexus_theme: "dark", nexus_rail: "expanded", nexus_split_w: "400",
    other_app: "keep" });
  const session = fakeStore({ nexus_pair_code: "123456",
    "nexus-engine-theme": "dark", draft_chat: "hi" });
  const deleted = [];
  const idb = { databases: async () => [{ name: "nexus-chat" },
      { name: "other" }, { name: "NEXUS-cache" }],
    deleteDatabase: name => { deleted.push(name);
      const req = {}; queueMicrotask(() => req.onsuccess?.()); return req; } };
  const out = wipeLegacyChatStorage(
    { local, session, indexedDBRef: idb });
  assert.deepEqual([...local.map.keys()].sort(),
    ["nexus_rail", "nexus_split_w", "nexus_theme", "other_app"]);
  assert.equal(session.map.size, 0);
  assert.deepEqual((await out.deletedDatabases).sort(),
    ["NEXUS-cache", "nexus-chat"]);
  assert.equal(isLegacyChatKey("nexus_theme"), false);
  assert.equal(isLegacyChatKey("my_memory_draft"), true);
});

test("SW shell-only v9, api/chat excluded, client shell included", () => {
  const sw = read("sw.js");
  assert.match(sw, /nexus-shell-v24-android-companion/);
  assert.match(sw, /chat-storage-client\.js/);
  assert.match(sw, /\/api\//);
  assert.match(sw, /endsWith\("\/chat"\)/);
  const shell = sw.match(/const SHELL = \[([\s\S]*?)\];/)[1];
  assert.doesNotMatch(shell, /api\/|chat(?!-storage-client)/);
});

test("badge + flush UI + prefetch/pagination wiring present", () => {
  assert.match(read("index.html"), /id="syncBadge"/);
  const app = read("app.js"), ws = read("workspaces.js");
  assert.match(app, /pollSyncBadge/);
  assert.match(app, /rows\.slice\(0, 3\)/);
  assert.match(app, /limit: 30/);
  assert.match(app, /nextCursor/);
  assert.match(ws, /Flush Hot Cache to Drive Now/);
  assert.match(ws, /chatStorageFlush/);
  assert.equal(syncBadgeLabel({ status: "synced" }), "Synced to Drive");
  assert.equal(syncBadgeLabel({ status: "queued" }), "Queued");
  assert.equal(syncBadgeLabel(null), "Not synced");
});

test("gzip + AES-GCM bundle roundtrip, immutable name, tamper refused", async () => {
  const gz = await gzipBytes(new TextEncoder().encode("hello hello hello"));
  assert.equal(new TextDecoder().decode(await gunzipBytes(gz)),
    "hello hello hello");
  const sealed = await encodeChatBundle(
    { conversation: conv, messages: msgs, revision: 3 }, SECRET);
  assert.equal(sealed.name, bundleName(conv.id, 3, sealed.checksum));
  assert.match(sealed.name, /^nexus-chat-conv_test1-r3-[0-9a-f]{12}\.enc\.json$/);
  assert.doesNotMatch(new TextDecoder().decode(sealed.bytes), /hi there/);
  const back = await decodeChatBundle(sealed.bytes, SECRET, conv.id);
  assert.equal(back.revision, 3);
  assert.deepEqual(back.messages.map(m => m.content),
    ["hi there", "hello back"]);
  // Tampered ciphertext fails AES-GCM.
  const env1 = JSON.parse(new TextDecoder().decode(sealed.bytes));
  env1.ciphertext = (env1.ciphertext[0] === "A" ? "B" : "A") +
    env1.ciphertext.slice(1);
  await assert.rejects(decodeChatBundle(
    new TextEncoder().encode(JSON.stringify(env1)), SECRET), /decrypt/);
  // Tampered checksum fails verification.
  const env2 = JSON.parse(new TextDecoder().decode(sealed.bytes));
  env2.checksum = "0".repeat(64);
  await assert.rejects(decodeChatBundle(
    new TextEncoder().encode(JSON.stringify(env2)), SECRET), /checksum/);
  await assert.rejects(decodeChatBundle(sealed.bytes, "wrong-key-123456789"),
    /decrypt/);
  // Missing key: fail closed, never plaintext.
  await assert.rejects(encodeChatBundle(
    { conversation: conv, messages: msgs, revision: 4 }, ""),
    /never uploaded/);
  // Tombstone carries no bodies.
  const tomb = await encodeChatBundle(
    { conversation: conv, messages: msgs, revision: 5, deleted: true }, SECRET);
  const tombBack = await decodeChatBundle(tomb.bytes, SECRET, conv.id);
  assert.equal(tombBack.deleted, true);
  assert.deepEqual(tombBack.messages, []);
});

test("mocked Drive upload/verify/manifest/hydration ordering", async () => {
  const store = new Map();
  let n = 0;
  const upload = async ({ name, bytes, appProperties }) => {
    assert.equal(appProperties.project, "nexus-chat");
    const id = "file" + (++n);
    store.set(id, { name, bytes: new Uint8Array(bytes) });
    return { file: { id }, deduped: false };
  };
  const download = async id => ({ bytes: store.get(id).bytes });
  const sealed = await encodeChatBundle(
    { conversation: conv, messages: msgs, revision: 2 }, SECRET);
  const verified = await uploadBundleVerified({ sealed, upload, download,
    secret: SECRET, conversationId: conv.id });
  assert.equal(verified.verified, true);
  // Hydration = download + decode of the stored bytes.
  const hydrated = await decodeChatBundle(
    store.get(verified.fileId).bytes, SECRET, conv.id);
  assert.equal(hydrated.messages.length, 2);
  // Corrupt download-back: pointer must not move (throws).
  const badDownload = async id => {
    const b = new Uint8Array(store.get(id).bytes); b[b.length - 3] ^= 1;
    return { bytes: b };
  };
  await assert.rejects(uploadBundleVerified({ sealed, upload,
    download: badDownload, secret: SECRET, conversationId: conv.id }),
    /checksum mismatch/);
  // Manifest roundtrip + verified upload.
  const entries = manifestEntries([{ id: conv.id, title: "Hello",
    revision: 2, drive_revision: 2, drive_file_id: verified.fileId,
    drive_checksum: sealed.checksum, deleted_at: null }]);
  const man = await encodeChatManifest({ entries, revision: 1 }, SECRET);
  const manVerified = await uploadBundleVerified({ sealed: man, upload,
    download, secret: SECRET, manifest: true });
  const manBack = await decodeChatManifest(
    store.get(manVerified.fileId).bytes, SECRET);
  assert.equal(manBack.entries[0].driveFileId, verified.fileId);
});

test("queue coalescing: rapid turns collapse to latest revision", () => {
  const payload = sanitizeDriveQueuePayload("chat_thread",
    { conversationId: "c1", revision: 2, content: "must not queue" });
  assert.equal(payload.content, undefined);
  assert.equal(driveQueueDedupeKey("chat_thread", payload), "chat_thread:c1");
  assert.equal(driveQueueDedupeKey("chat_manifest", {}), "chat_manifest");
  const item = (rev, status = "queued") => ({ id: "q1", op: "chat_thread",
    dedupeKey: "chat_thread:c1", status, attempts: 1, nextRetryAt: "x",
    payload: { conversationId: "c1", revision: rev } });
  const { items, coalesced } = coalesceQueueItem([item(2)],
    { ...item(5), id: "q2" });
  assert.equal(coalesced, true);
  assert.equal(items.length, 1);
  assert.equal(items[0].payload.revision, 5);
  assert.equal(items[0].nextRetryAt, null);
  const fresh = coalesceQueueItem([], item(1));
  assert.equal(fresh.coalesced, false);
  assert.equal(fresh.items.length, 1);
});

test("eviction: unsynced refused even forced; synced+inactive only", () => {
  const now = Date.parse("2027-01-03T00:00:00Z");
  const base = { revision: 3, drive_revision: 3, drive_checksum: "abc",
    drive_file_id: "f1", sync_status: "synced",
    last_active_at: "2027-01-01T00:00:00Z" };
  assert.equal(evictionEligible(base, { now, ttlHours: 24 }).ok, true);
  assert.equal(evictionEligible({ ...base, sync_status: "queued" },
    { now, force: true }).ok, false);
  assert.equal(evictionEligible({ ...base, drive_revision: 2 },
    { now, force: true }).ok, false);
  assert.equal(evictionEligible({ ...base, drive_checksum: null },
    { now, force: true }).ok, false);
  assert.equal(evictionEligible(
    { ...base, last_active_at: "2027-01-02T12:00:00Z" },
    { now, ttlHours: 24 }).ok, false);
  assert.equal(evictionEligible(
    { ...base, last_active_at: "2027-01-02T12:00:00Z" },
    { now, force: true }).ok, true);
});

test("pagination helper + sync state honesty + hot cache TTL", () => {
  const many = Array.from({ length: 75 }, (_, i) => ({
    id: "m" + String(i).padStart(3, "0"), role: "user",
    content: "c" + i, at: new Date(1700000000000 + i * 1000).toISOString() }));
  const page1 = paginateMessages(many, { limit: 30 });
  assert.equal(page1.messages.length, 30);
  assert.equal(page1.messages[0].content, "c45");
  assert.ok(page1.nextCursor);
  const page2 = paginateMessages(many,
    { limit: 30, before: page1.nextCursor });
  assert.equal(page2.messages[0].content, "c15");
  const page3 = paginateMessages(many,
    { limit: 30, before: page2.nextCursor });
  assert.equal(page3.messages.length, 15);
  assert.equal(page3.nextCursor, null);
  assert.equal(syncStateOf({ revision: 2, drive_revision: 2,
    drive_checksum: "x" }).label, "Synced to Drive");
  assert.equal(syncStateOf({ revision: 2, drive_revision: 1 },
    { status: "queued" }).label, "Queued");
  assert.equal(syncStateOf({ revision: 2, drive_revision: 1 },
    { status: "queued" }, { keyOk: false }).label, "Not synced");
  assert.equal(syncStateOf({ revision: 1 }).label, "Not synced");
  const cache = createHotCache(1000);
  cache.set("conv:list", [1], 0);
  assert.deepEqual(cache.get("conv:list", 500), [1]);
  assert.equal(cache.get("conv:list", 2000), null);
});

test("duplicate persistence bug fixed in worker source", () => {
  const w = read("worker-single.js");
  assert.doesNotMatch(w, /\[\.\.\.messages, \{role:"assistant"/);
  assert.match(w, /persistChatTurn/);
  assert.match(w, /latest user message \+ assistant reply/);
  assert.match(w, /tombstone:true/);
  assert.match(w, /driveDeletionClaimed:false/);
});

const TOKEN = "test-admin-token-123456";
const req = (path, method = "GET", body, headers = {}) => new Request(
  "https://nexus.example" + path, { method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
const auth = { Authorization: "Bearer " + TOKEN };

test("worker chat-storage routes fail closed 401, honest flush/status", async () => {
  const env = { NEXUS_ADMIN_TOKEN: TOKEN };
  for (const [path, method] of [["/api/chat-storage/status", "GET"],
      ["/api/chat-storage/flush", "POST"],
      ["/api/conversations/conv_x?limit=30", "GET"],
      ["/api/conversations", "GET"]]) {
    const r = await worker.fetch(req(path, method,
      method === "POST" ? {} : undefined), env, {});
    assert.equal(r.status, 401, path);
  }
  const created = await worker.fetch(
    req("/api/conversations", "POST", { title: "Drive chat" }, auth), env, {});
  assert.equal(created.status, 200);
  const cj = await created.json();
  assert.ok(cj.conversation.id);
  // No backup key in env: honest blocked/queued, never synced.
  assert.equal(cj.sync.label, "Not synced");
  const list = await (await worker.fetch(
    req("/api/conversations", "GET", undefined, auth), env, {})).json();
  const row = list.find(x => x.id === cj.conversation.id);
  assert.ok(row.sync);
  assert.notEqual(row.sync.label, "Synced to Drive");
  const page = await (await worker.fetch(req(
    `/api/conversations/${cj.conversation.id}?limit=30`,
    "GET", undefined, auth), env, {})).json();
  assert.equal(page.ok, true);
  assert.deepEqual(page.messages, []);
  assert.equal(page.nextCursor, null);
  const status = await (await worker.fetch(
    req("/api/chat-storage/status", "GET", undefined, auth), env, {})).json();
  assert.equal(status.ok, true);
  assert.equal(status.backupKeyConfigured, false);
  assert.equal(status.ttlHours, 24);
  const flush = await (await worker.fetch(
    req("/api/chat-storage/flush", "POST", {}, auth), env, {})).json();
  assert.equal(flush.evicted, 0); // unsynced never evicted
  assert.equal(flush.synced, 0);
  // Tombstone delete: row hidden, Drive deletion not claimed.
  const del = await (await worker.fetch(req(
    `/api/conversations/${cj.conversation.id}`, "DELETE", {}, auth),
    env, {})).json();
  assert.equal(del.tombstone, true);
  assert.equal(del.driveDeletionClaimed, false);
  const gone = await worker.fetch(req(
    `/api/conversations/${cj.conversation.id}`, "GET", undefined, auth),
    env, {});
  assert.equal(gone.status, 404);
});
