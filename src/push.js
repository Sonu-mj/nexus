// NEXUS Web Push: RFC 8291 (aes128gcm) + VAPID (RFC 8292) implemented
// directly on Web Crypto. Rs 0, no Firebase/OneSignal/paid push service.
// VAPID public key = plain var; private key = Worker secret only, never
// returned or logged. Payloads carry generic title/body + id + app path
// only - never goals, email content, memory text or secrets.
const enc = new TextEncoder();
export const MAX_PUSH_SUBSCRIPTIONS = 10;
export const PUSH_TTL_SEC = 3600;

export function b64uEncode(bytes) {
  let s = ""; for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function b64uDecode(text) {
  const t = String(text || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = t.length % 4 ? "=".repeat(4 - (t.length % 4)) : "";
  const bin = atob(t + pad);
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}
const isB64u = (t, min, max) => typeof t === "string"
  && /^[A-Za-z0-9_-]+$/.test(t) && t.length >= min && t.length <= max;

export function vapidConfig(env = {}) {
  const publicKey = String(env.VAPID_PUBLIC_KEY || "").trim();
  const privateKey = String(env.VAPID_PRIVATE_KEY || "").trim();
  let valid = false, reason = "VAPID not configured: set VAPID_PUBLIC_KEY var + VAPID_PRIVATE_KEY Worker secret (node scripts/generate-vapid.mjs)";
  if (publicKey && privateKey) {
    try {
      const pub = b64uDecode(publicKey), priv = b64uDecode(privateKey);
      valid = pub.length === 65 && pub[0] === 4 && priv.length === 32;
      reason = valid ? "configured" : "VAPID keys malformed (public must be 65-byte P-256 point, private 32-byte scalar)";
    } catch { reason = "VAPID keys are not valid base64url"; }
  }
  return { configured: valid, publicKey: valid ? publicKey : "",
    subject: String(env.VAPID_SUBJECT || "https://nexus-api.crazzyjadu.workers.dev/"),
    reason };
}

// Strict subscription validation: https endpoint without credentials,
// 65-byte uncompressed P-256 p256dh, >=16-byte auth secret.
export function validatePushSubscription(body = {}) {
  const endpoint = String(body.endpoint || "");
  if (!endpoint || endpoint.length > 2048) return { ok: false, error: "endpoint required (max 2048 chars)" };
  let url; try { url = new URL(endpoint); } catch { return { ok: false, error: "endpoint must be a URL" }; }
  if (url.protocol !== "https:" || url.username || url.password)
    return { ok: false, error: "endpoint must be https without credentials" };
  const keys = body.keys || {};
  if (!isB64u(keys.p256dh, 80, 120) || !isB64u(keys.auth, 16, 64))
    return { ok: false, error: "keys.p256dh and keys.auth (base64url) required" };
  try {
    const p = b64uDecode(keys.p256dh), a = b64uDecode(keys.auth);
    if (p.length !== 65 || p[0] !== 4) return { ok: false, error: "p256dh must be a 65-byte P-256 point" };
    if (a.length < 16) return { ok: false, error: "auth secret must be at least 16 bytes" };
  } catch { return { ok: false, error: "keys are not valid base64url" }; }
  return { ok: true, subscription: { endpoint,
    keys: { p256dh: keys.p256dh, auth: keys.auth },
    label: String(body.label || "device").replace(/[\u0000-\u001f]/g, " ").slice(0, 60) } };
}

// Payload allowlist: generic notification text + id + same-app path only.
export function sanitizePushPayload(p = {}) {
  const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").slice(0, n);
  let url = clean(p.url || "./", 200);
  if (!url.startsWith("./") && !url.startsWith("#")) url = "./";
  return { title: clean(p.title || "NEXUS", 80),
    body: clean(p.body || "You have a NEXUS update.", 180),
    tag: clean(p.tag || "nexus", 60), url,
    id: clean(p.id || "", 80) };
}
export const PUSH_EVENTS = {
  approval: (id) => sanitizePushPayload({ title: "NEXUS approval needed",
    body: "An action is waiting for your approval.", tag: "nexus-approval", id }),
  reminder: (id) => sanitizePushPayload({ title: "NEXUS reminder",
    body: "A scheduled task just ran.", tag: "nexus-reminder", id }),
  taskDone: (id) => sanitizePushPayload({ title: "NEXUS task finished",
    body: "A background task completed.", tag: "nexus-task", id }),
  taskFailed: (id) => sanitizePushPayload({ title: "NEXUS task needs attention",
    body: "A background task failed or is blocked.", tag: "nexus-task", id }),
  test: () => sanitizePushPayload({ title: "NEXUS notifications on",
    body: "This device will get approval, reminder and task alerts.", tag: "nexus-test" }),
};

// RFC 8291 aes128gcm encryption of payloadBytes for one subscription.
export async function encryptPushPayload(subscription, payloadBytes) {
  const uaPublic = b64uDecode(subscription.keys.p256dh);
  const authSecret = b64uDecode(subscription.keys.auth);
  const asKeys = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", asKeys.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic,
    { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits(
    { name: "ECDH", public: uaKey }, asKeys.privateKey, 256));
  // IKM = HKDF(auth_secret, ecdh_secret, "WebPush: info\0"||ua||as, 32)
  const info = new Uint8Array([...enc.encode("WebPush: info\0"), ...uaPublic, ...asPublic]);
  const ikm = await hkdf(authSecret, ecdhSecret, info, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const plaintext = new Uint8Array([...payloadBytes, 0x02]); // last-record delimiter
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce }, aesKey, plaintext));
  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096); // record size
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return new Uint8Array([...header, ...ciphertext]);
}
async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8);
  return new Uint8Array(bits);
}

// VAPID JWT (ES256). Private key is the raw 32-byte scalar (base64url);
// x/y come from the public var so the secret stays a single value.
export async function vapidJwt(env, endpoint, now = Date.now()) {
  const cfg = vapidConfig(env);
  if (!cfg.configured) throw new Error(cfg.reason);
  const pub = b64uDecode(cfg.publicKey);
  const jwk = { kty: "EC", crv: "P-256",
    x: b64uEncode(pub.slice(1, 33)), y: b64uEncode(pub.slice(33, 65)),
    d: String(env.VAPID_PRIVATE_KEY).trim() };
  const key = await crypto.subtle.importKey("jwk", jwk,
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const header = b64uEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64uEncode(enc.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + 12 * 3600, sub: cfg.subject })));
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, key, enc.encode(header + "." + claims));
  return header + "." + claims + "." + b64uEncode(new Uint8Array(sig));
}

// Send one notification. Returns {status, pruned} - 404/410 means the
// subscription is gone and the caller must delete it. Never throws on
// push-service errors; configuration errors throw (honest 503 upstream).
export async function sendPush(env, subscription, payload, fetchFn = fetch) {
  const cfg = vapidConfig(env);
  if (!cfg.configured) throw new Error(cfg.reason);
  const body = await encryptPushPayload(subscription,
    enc.encode(JSON.stringify(sanitizePushPayload(payload))));
  const jwt = await vapidJwt(env, subscription.endpoint);
  let res;
  try {
    res = await fetchFn(subscription.endpoint, { method: "POST", body,
      headers: { "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        ttl: String(PUSH_TTL_SEC), urgency: "high",
        authorization: `vapid t=${jwt}, k=${cfg.publicKey}` } });
  } catch (e) { return { status: 0, pruned: false, error: String(e?.message || e).slice(0, 120) }; }
  return { status: res.status, pruned: res.status === 404 || res.status === 410 };
}
