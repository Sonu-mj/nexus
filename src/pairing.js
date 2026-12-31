// NEXUS cross-device pairing: single-use 6-digit code, 60s expiry.
// Grill: 10^6 codes are cheap to guess, so the code is stored only as
// HMAC-SHA256 keyed with the admin secret (never plain, never logged),
// exactly one code is active at a time, redeem attempts are capped at
// 5 total (then burned) plus the shared per-IP login rate limit, and a
// successful redeem mints a normal revocable session. The admin token
// itself is never exposed by pairing.
const enc = new TextEncoder();
export const PAIR_CODE_TTL_MS = 60_000;
export const PAIR_MAX_ATTEMPTS = 5;

export function newPairCode() {
  // Rejection sampling: uniform 000000-999999, no modulo bias.
  const buf = new Uint32Array(1);
  do { crypto.getRandomValues(buf); } while (buf[0] >= 4_294_000_000);
  return String(buf[0] % 1_000_000).padStart(6, "0");
}
export async function pairCodeHash(env, code) {
  const key = await crypto.subtle.importKey("raw",
    enc.encode(String(env?.NEXUS_ADMIN_TOKEN || "")),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key,
    enc.encode("nexus-pair-code:" + String(code)));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("");
}
export const isPairCodeShape = (c) => /^\d{6}$/.test(String(c || ""));
export function timingSafeEqualHex(a, b) {
  const x = String(a || ""), y = String(b || "");
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++)
    d |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  return d === 0;
}
// Pure redeem decision over the stored row (mocked-testable).
export function pairRedeemDecision(row, now = Date.now()) {
  if (!row) return { ok: false, status: 401, error: "no active pairing code; generate a new one on a signed-in device" };
  if (row.consumed_at) return { ok: false, status: 401, error: "pairing code already used; generate a new one" };
  if (Date.parse(row.expires_at) <= now)
    return { ok: false, status: 410, error: "pairing code expired (60s); generate a new one" };
  if ((row.attempts || 0) >= PAIR_MAX_ATTEMPTS)
    return { ok: false, status: 429, error: "too many pairing attempts; code burned, generate a new one" };
  return { ok: true };
}
export const sanitizeDeviceLabel = (v) =>
  String(v || "paired device").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 60)
  || "paired device";
