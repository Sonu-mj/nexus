// NEXUS limitations: fail-closed admin auth, provider backoff/quota,
// Drive OAuth client, encrypted D1 backup, 30% quota governor. Rs 0.
const enc = new TextEncoder(), dec = new TextDecoder();
export const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
export const unb64 = (s) => Uint8Array.from(atob(String(s)), c => c.charCodeAt(0));
export async function sha256HexBytes(bytes) {
  const h = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, "0")).join("");
}
function timingSafeEqual(a, b) {
  const x = enc.encode(String(a)), y = enc.encode(String(b));
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] || 0) ^ (y[i] || 0);
  return d === 0;
}
// Fail-closed: no/weak token => private APIs refuse (503 setup), wrong => 401.
export function adminAuth(request, env = {}) {
  const token = String(env.NEXUS_ADMIN_TOKEN || "");
  if (token.length < 16) return { ok: false, status: 503, error: "admin auth not configured: set NEXUS_ADMIN_TOKEN Worker secret (>=16 chars); private APIs fail closed" };
  const given = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!given || !timingSafeEqual(given, token)) return { ok: false, status: 401, error: "unauthorized: valid admin Bearer token required" };
  return { ok: true };
}
// Exponential backoff with deterministic jitter; respects Retry-After floor.
export function backoffMs(consecutiveFailures = 1, retryAfterSec = 0, seed = "") {
  const n = Math.max(1, Math.min(10, consecutiveFailures));
  const base = Math.min(30 * 60_000, 5_000 * 2 ** (n - 1));
  let h = 0; for (const c of String(seed)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const jitter = base * 0.2 * ((h % 100) / 100);
  return Math.round(Math.max(base + jitter, (Number(retryAfterSec) || 0) * 1000));
}
export function cooldownFor(err, consecutiveFailures, seed) {
  if (err?.status === 429) return backoffMs(consecutiveFailures, err.retryAfter || 60, seed);
  if ([408, 500, 502, 503, 504].includes(err?.status) || /timeout|abort|fetch/i.test(String(err?.message || "")))
    return backoffMs(consecutiveFailures, 0, seed);
  return 0; // 4xx config errors: no cooldown, fallback still applies
}
export const MIME = { png:"image/png", jpg:"image/jpeg", jpeg:"image/jpeg", gif:"image/gif", webp:"image/webp",
  pdf:"application/pdf", doc:"application/msword", docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls:"application/vnd.ms-excel", xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv:"text/csv", md:"text/markdown", txt:"text/plain", json:"application/json", js:"text/javascript",
  ts:"text/typescript", py:"text/x-python", html:"text/html", zip:"application/zip" };
export const mimeFor = (name, fallback = "application/octet-stream") =>
  MIME[String(name).split(".").pop().toLowerCase()] || fallback;
export function driveConfig(env = {}) {
  const need = ["GOOGLE_DRIVE_CLIENT_ID", "GOOGLE_DRIVE_CLIENT_SECRET", "GOOGLE_DRIVE_REFRESH_TOKEN"];
  const missing = need.filter(k => !env[k]);
  return { configured: missing.length === 0, missing,
    folderId: env.GOOGLE_DRIVE_FOLDER_ID || null, accountLabel: env.GOOGLE_DRIVE_ACCOUNT_LABEL || null,
    note: missing.length ? "OAuth consent required: create Google OAuth client, consent drive.file scope, store client id/secret/refresh token as Worker secrets (never chat/repo)"
      : "OAuth refresh-token flow configured; access tokens minted per request, never stored" };
}
let driveTokenCache = { token: null, exp: 0 };
export async function driveAccessToken(env, fetchImpl = fetch) {
  const cfg = driveConfig(env);
  if (!cfg.configured) throw Object.assign(new Error("drive not configured: missing " + cfg.missing.join(",")), { status: 503 });
  if (driveTokenCache.token && driveTokenCache.exp > Date.now() + 60_000) return driveTokenCache.token;
  const r = await fetchImpl("https://oauth2.googleapis.com/token", { method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: String(env.GOOGLE_DRIVE_CLIENT_ID).trim(), client_secret: String(env.GOOGLE_DRIVE_CLIENT_SECRET).trim(),
      refresh_token: String(env.GOOGLE_DRIVE_REFRESH_TOKEN).trim(), grant_type: "refresh_token" }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw Object.assign(new Error("drive token refresh failed HTTP " + r.status + " " + (j.error || "")), { status: 502 });
  driveTokenCache = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return j.access_token;
}
const driveHeaders = async (env, f) => ({ Authorization: "Bearer " + await driveAccessToken(env, f) });
export async function driveFindByHash(env, hash, fetchImpl = fetch) {
  const q = encodeURIComponent(`appProperties has { key='nexusSha256' and value='${hash}' } and trashed=false`);
  const r = await fetchImpl(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,size,mimeType,md5Checksum,appProperties)`,
    { headers: await driveHeaders(env, fetchImpl) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error("drive search HTTP " + r.status), { status: 502 });
  return (j.files || [])[0] || null;
}
export async function driveUpload(env, { name, bytes, mimeType, folderId, project }, fetchImpl = fetch) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const hash = await sha256HexBytes(data);
  const existing = await driveFindByHash(env, hash, fetchImpl);
  if (existing) return { deduped: true, file: existing, sha256: hash, sizeBytes: data.length };
  const boundary = "nexus" + hash.slice(0, 16);
  const meta = { name, mimeType: mimeType || mimeFor(name),
    parents: [folderId || env.GOOGLE_DRIVE_FOLDER_ID].filter(Boolean),
    appProperties: { nexusSha256: hash, ...(project ? { nexusProject: String(project).slice(0, 100) } : {}) } };
  const head = enc.encode(`--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\ncontent-type: ${meta.mimeType}\r\n\r\n`);
  const tail = enc.encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(head.length + data.length + tail.length);
  body.set(head); body.set(data, head.length); body.set(tail, head.length + data.length);
  const r = await fetchImpl("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,mimeType,md5Checksum,appProperties",
    { method: "POST", headers: { ...(await driveHeaders(env, fetchImpl)), "content-type": `multipart/related; boundary=${boundary}` }, body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw Object.assign(new Error("drive upload HTTP " + r.status), { status: 502 });
  return { deduped: false, file: j, sha256: hash, sizeBytes: data.length };
}
export async function driveDownload(env, fileId, fetchImpl = fetch) {
  const r = await fetchImpl(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    { headers: await driveHeaders(env, fetchImpl) });
  if (!r.ok) throw Object.assign(new Error("drive download HTTP " + r.status), { status: 502 });
  const bytes = new Uint8Array(await r.arrayBuffer());
  return { bytes, sha256: await sha256HexBytes(bytes), sizeBytes: bytes.length };
}
export async function driveVerify(env, fileId, expectedSha256, fetchImpl = fetch) {
  const d = await driveDownload(env, fileId, fetchImpl);
  return { ok: !expectedSha256 || d.sha256 === expectedSha256, sha256: d.sha256, sizeBytes: d.sizeBytes };
}
// Encrypted backup: AES-GCM, key derived from NEXUS_BACKUP_KEY secret via PBKDF2.
async function backupKey(secret, salt) {
  const base = await crypto.subtle.importKey("raw", enc.encode(String(secret)), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: 100_000, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
export async function encryptBackup(payload, secret) {
  if (!secret || String(secret).length < 16) throw Object.assign(new Error("NEXUS_BACKUP_KEY secret >=16 chars required"), { status: 503 });
  const plain = enc.encode(JSON.stringify(payload));
  const checksum = await sha256HexBytes(plain);
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await backupKey(secret, salt), plain);
  return { format: "nexus-backup-v1", createdAt: new Date().toISOString(), checksum,
    tables: Object.fromEntries(Object.entries(payload.tables || {}).map(([k, v]) => [k, v.length])),
    salt: b64(salt), iv: b64(iv), ciphertext: b64(ct) };
}
export async function decryptBackup(bundle, secret) {
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(bundle.iv) },
    await backupKey(secret, unb64(bundle.salt)), unb64(bundle.ciphertext));
  const bytes = new Uint8Array(plain);
  if (await sha256HexBytes(bytes) !== bundle.checksum) throw new Error("backup checksum mismatch");
  return JSON.parse(dec.decode(bytes));
}
// Isolated restore test: decrypt + validate into a throwaway object. Never prod.
export async function restoreTest(bundle, secret) {
  const payload = await decryptBackup(bundle, secret);
  const isolated = {};
  for (const [table, rows] of Object.entries(payload.tables || {})) {
    if (!Array.isArray(rows)) throw new Error("invalid table " + table);
    isolated[table] = rows.map(r => ({ ...r }));
  }
  return { ok: true, isolated: true, productionTouched: false,
    tables: Object.fromEntries(Object.entries(isolated).map(([k, v]) => [k, v.length])),
    schemaTables: payload.schema || [], createdAt: payload.createdAt };
}
// 30% Cloudflare free-quota governor (verified free limits, target = 30%).
export const CF_FREE = { workerRequestsPerDay: 100_000, d1RowsReadPerDay: 5_000_000,
  d1RowsWrittenPerDay: 100_000, d1StorageBytes: 5e9, workersAiNeuronsPerDay: 10_000 };
export function quotaGovernor(used = {}) {
  const rows = Object.entries(CF_FREE).map(([k, limit]) => {
    const u = Number(used[k] || 0), pct = limit ? u / limit : 0;
    return { resource: k, used: u, freeLimit: limit, target30: Math.floor(limit * 0.3),
      utilizationPct: Math.round(pct * 10000) / 100, withinTarget: pct <= 0.3 };
  });
  const worst = Math.max(...rows.map(r => r.utilizationPct), 0);
  return { targetPct: 30, rows, worstUtilizationPct: worst,
    adaptivePollMs: worst <= 30 ? 60_000 : worst <= 50 ? 300_000 : 900_000,
    cacheTtlMs: worst <= 30 ? 3_600_000 : 21_600_000,
    batchSize: worst <= 30 ? 50 : worst <= 50 ? 20 : 5,
    pauseNonessential: worst > 50,
    checkpoint: "task checkpoints persist in D1 after every step; resume skips completed observations",
    costMonthlyRs: 0 };
}
export const BACKUP_TABLES = ["conversations","messages","tasks","memory","workflows","approvals","logs",
  "learning_entries","experience","model_benchmarks","storage_registry","storage_accounts",
  "file_projects","file_index","file_versions","dev_projects","dev_files","provider_usage"];
