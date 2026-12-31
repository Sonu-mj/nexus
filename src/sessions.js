// NEXUS secure login sessions. Admin token (Worker secret) is exchanged ONCE
// for a revocable session token. Only SHA-256 hashes of session tokens are
// stored (D1 admin_sessions, memory fallback). Raw tokens never logged,
// never in URLs, never in frontend code. Rs 0.
const enc = new TextEncoder();
export const SESSION_PREFIX = "nxs_";
export const SESSION_COOKIE = "nexus_session";
export const DEFAULT_TTL_DAYS = 30, MAX_TTL_DAYS = 90;

export async function sha256Hex(text) {
  const h = await crypto.subtle.digest("SHA-256", enc.encode(String(text)));
  return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, "0")).join("");
}
export function timingSafeEqual(a, b) {
  const x = enc.encode(String(a)), y = enc.encode(String(b));
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] || 0) ^ (y[i] || 0);
  return d === 0;
}
export function adminConfigured(env = {}) { return String(env.NEXUS_ADMIN_TOKEN || "").trim().length >= 16; }
export function checkAdminToken(env, given) {
  if (!adminConfigured(env)) return { ok: false, status: 503, error: "admin auth not configured: set NEXUS_ADMIN_TOKEN Worker secret (>=16 chars); private APIs fail closed" };
  // Tolerate copy/paste whitespace around the token or in the stored secret.
  const candidate = String(given || "").trim();
  if (!candidate || !timingSafeEqual(candidate, String(env.NEXUS_ADMIN_TOKEN).trim()))
    return { ok: false, status: 401, error: "unauthorized: valid admin token or session required" };
  return { ok: true, via: "admin-token" };
}
export function newSessionToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32)); // 256-bit
  let s = ""; for (const b of bytes) s += String.fromCharCode(b);
  return SESSION_PREFIX + btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export const isSessionToken = (t) => typeof t === "string" && t.startsWith(SESSION_PREFIX) && t.length >= 40;
export function clampTtlDays(v) {
  const n = Number(v); if (!Number.isFinite(n) || n <= 0) return DEFAULT_TTL_DAYS;
  return Math.max(1, Math.min(MAX_TTL_DAYS, Math.floor(n)));
}
// Login brute-force guard: per-key (hashed IP) failures, isolate-local.
// 5 failures / 15 min -> 429 until window passes. Success clears.
const loginFails = new Map();
export function loginRateCheck(key, now = Date.now()) {
  const e = loginFails.get(key);
  if (!e || now - e.first > 15 * 60_000) return { ok: true };
  if (e.count >= 5) return { ok: false, status: 429, retryAfterSec: Math.ceil((e.first + 15 * 60_000 - now) / 1000),
    error: "too many failed logins; retry later" };
  return { ok: true };
}
export function loginRateFail(key, now = Date.now()) {
  const e = loginFails.get(key);
  if (!e || now - e.first > 15 * 60_000) loginFails.set(key, { count: 1, first: now });
  else e.count++;
}
export const loginRateClear = (key) => loginFails.delete(key);

export function bearerOf(request) {
  return (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
}
export function cookieOf(request, name = SESSION_COOKIE) {
  const raw = request.headers.get("Cookie") || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("="); if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return "";
}
// Same-origin Worker/Pages sessions are SameSite=Lax so the cookie survives
// PWA restarts and top-level navigation on Android/iOS/desktop. The legacy
// cross-origin GitHub Pages rollback surface cannot receive Lax cookies
// cross-site, so only a cross-origin Origin gets SameSite=None; CSRF header
// still applies to every cookie-authenticated mutation either way.
export function cookieSameSite(request) {
  try {
    const origin = request?.headers?.get?.("Origin") || "";
    if (!origin) return "Lax";
    return new URL(origin).host === new URL(request.url).host ? "Lax" : "None";
  } catch { return "Lax"; }
}
export function sessionCookie(token, ttlDays, request) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${ttlDays * 86400}; HttpOnly; Secure; SameSite=${cookieSameSite(request)}`;
}
export const clearSessionCookie = (request) =>
  `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=${cookieSameSite(request)}`;

export const publicSession = (s, currentId = null) => ({
  id: s.id, label: s.label || null, createdAt: s.created_at, expiresAt: s.expires_at,
  lastSeenAt: s.last_seen_at || null, revokedAt: s.revoked_at || null,
  active: !s.revoked_at && Date.parse(s.expires_at) > Date.now(),
  current: currentId != null && s.id === currentId,
}); // token_hash deliberately never exposed
