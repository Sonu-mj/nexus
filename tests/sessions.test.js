import test from "node:test"; import assert from "node:assert/strict";
import worker from "../worker-single.js";
import { newSessionToken, isSessionToken, clampTtlDays, sha256Hex, publicSession, checkAdminToken } from "../src/sessions.js";
const T = "test-admin-token-123456";
// Minimal fake D1 for admin_sessions only; other tables return empty.
function fakeDB() {
  const rows = new Map();
  return { rows, prepare(sql) { let binds = [];
    return { bind(...b) { binds = b; return this; },
      async run() {
        if (sql.startsWith("INSERT INTO admin_sessions")) {
          const [id, token_hash, label, created_at, expires_at, last_seen_at, ua_hash] = binds;
          rows.set(token_hash, { id, token_hash, label, created_at, expires_at, last_seen_at, revoked_at: null, ua_hash });
        } else if (sql.startsWith("UPDATE admin_sessions SET revoked_at")) {
          for (const r of rows.values()) if (r.id === binds[1] && !r.revoked_at) r.revoked_at = binds[0];
        } else if (sql.startsWith("UPDATE admin_sessions SET last_seen_at")) {
          for (const r of rows.values()) if (r.id === binds[1]) r.last_seen_at = binds[0];
        } else if (sql.startsWith("DELETE FROM admin_sessions")) {
          for (const [k, r] of rows) if (r.expires_at < binds[0]) rows.delete(k);
        }
        return { success: true };
      },
      async all() {
        if (sql.includes("FROM admin_sessions WHERE token_hash")) {
          const r = rows.get(binds[0]); return { results: r ? [r] : [] };
        }
        if (sql.includes("FROM admin_sessions")) return { results: [...rows.values()] };
        return { results: [] };
      } }; } };
}
const call = async (path, method = "GET", body, env, headers = {}) => {
  const r = await worker.fetch(new Request("https://x" + path, { method,
    headers: { "content-type": "application/json", ...headers },
    body: body ? JSON.stringify(body) : undefined }), env);
  return { s: r.status, j: await r.json().catch(() => ({})), h: r.headers };
};

test("session token shape, ttl clamp, public view hides hash", async () => {
  const t = newSessionToken(); assert.ok(isSessionToken(t)); assert.ok(t.length >= 40);
  assert.notEqual(newSessionToken(), t);
  assert.equal(clampTtlDays(0), 30); assert.equal(clampTtlDays(999), 90); assert.equal(clampTtlDays(7), 7);
  const pub = publicSession({ id: "s1", token_hash: "secret-hash", expires_at: new Date(Date.now() + 1e6).toISOString() });
  assert.ok(!JSON.stringify(pub).includes("secret-hash"));
});

test("login exchange: hashed at rest, session authorizes, logout revokes", async () => {
  const DB = fakeDB(); const env = { NEXUS_ADMIN_TOKEN: T, DB };
  assert.equal((await call("/api/auth/login", "POST", { adminToken: "wrong-token-123456" }, env)).s, 401);
  assert.equal((await call("/api/auth/login", "POST", { adminToken: T }, {})).s, 503); // fail-closed unset
  const login = await call("/api/auth/login", "POST", { adminToken: T, label: "test" }, env);
  assert.equal(login.s, 200); assert.ok(isSessionToken(login.j.sessionToken));
  assert.match(login.h.get("set-cookie") || "", /HttpOnly; Secure; SameSite=Strict/); // no Origin = same-origin
  assert.equal(login.j.persistence, "d1");
  // Only the hash is stored; raw token and admin token nowhere in DB rows.
  const stored = JSON.stringify([...DB.rows.values()]);
  assert.ok(!stored.includes(login.j.sessionToken)); assert.ok(!stored.includes(T));
  assert.ok(DB.rows.has(await sha256Hex(login.j.sessionToken)));
  const auth = { Authorization: "Bearer " + login.j.sessionToken };
  const me = await call("/api/auth/session", "GET", null, env, auth);
  assert.equal(me.j.via, "session"); assert.equal(me.j.session.current, true);
  assert.equal((await call("/api/quota/status", "GET", null, env, auth)).s, 200);
  // Cookie auth works for GET; cookie mutation without CSRF header is 403.
  const cookie = { Cookie: "nexus_session=" + encodeURIComponent(login.j.sessionToken) };
  assert.equal((await call("/api/auth/session", "GET", null, env, cookie)).j.via, "session-cookie");
  assert.equal((await call("/api/memory", "POST", { text: "x" }, env, cookie)).s, 403);
  assert.equal((await call("/api/memory", "POST", { text: "x" }, env, { ...cookie, "X-Nexus-Request": "1" })).s, 200);
  // List hides hashes; logout revokes; revoked session rejected everywhere.
  const list = await call("/api/auth/sessions", "GET", null, env, auth);
  assert.equal(list.j.sessions.length, 1);
  assert.ok(!JSON.stringify(list.j).includes("token_hash"));
  assert.equal((await call("/api/auth/logout", "POST", {}, env, auth)).j.loggedOut, true);
  assert.equal((await call("/api/auth/session", "GET", null, env, auth)).s, 401);
  assert.equal((await call("/api/quota/status", "GET", null, env, auth)).s, 401);
  // Direct admin token still works for scripts/automation.
  assert.equal((await call("/api/quota/status", "GET", null, env, { Authorization: "Bearer " + T })).s, 200);
});

test("revoke-all keeps current, expired session rejected, login rate limit", async () => {
  const DB = fakeDB(); const env = { NEXUS_ADMIN_TOKEN: T, DB };
  const a = await call("/api/auth/login", "POST", { adminToken: T, label: "a" }, env);
  const b = await call("/api/auth/login", "POST", { adminToken: T, label: "b" }, env);
  const authA = { Authorization: "Bearer " + a.j.sessionToken };
  const out = await call("/api/auth/sessions/revoke-all", "POST", { keepCurrent: true }, env, authA);
  assert.equal(out.j.revoked, 1);
  assert.equal((await call("/api/auth/session", "GET", null, env, authA)).s, 200);
  assert.equal((await call("/api/auth/session", "GET", null, env,
    { Authorization: "Bearer " + b.j.sessionToken })).s, 401);
  // Expire the remaining session in storage -> rejected.
  for (const r of DB.rows.values()) r.expires_at = new Date(Date.now() - 1000).toISOString();
  assert.equal((await call("/api/auth/session", "GET", null, env, authA)).s, 401);
  // Rate limit: 5 bad logins from same IP, 6th is 429 even before token check.
  const ip = { "CF-Connecting-IP": "203.0.113.9" };
  for (let i = 0; i < 5; i++)
    assert.equal((await call("/api/auth/login", "POST", { adminToken: "bad-token-1234567" }, env, ip)).s, 401);
  const blocked = await call("/api/auth/login", "POST", { adminToken: T }, env, ip);
  assert.equal(blocked.s, 429); assert.ok(Number(blocked.h.get("retry-after")) > 0);
});

test("admin token check tolerates copy/paste whitespace", () => {
  assert.equal(checkAdminToken({ NEXUS_ADMIN_TOKEN: T + "\n" }, "  " + T + " ").ok, true);
  assert.equal(checkAdminToken({ NEXUS_ADMIN_TOKEN: T }, T + "x").ok, false);
});
