import test from 'node:test'; import assert from 'node:assert';
import { readFileSync, existsSync } from 'node:fs';
import worker, { NexusBrain } from '../worker-single.js';
import { vapidConfig, validatePushSubscription, sanitizePushPayload,
  encryptPushPayload, sendPush, b64uEncode, b64uDecode, PUSH_EVENTS } from '../src/push.js';
import { newPairCode, pairCodeHash, pairRedeemDecision,
  PAIR_MAX_ATTEMPTS } from '../src/pairing.js';
import { qrMatrix, qrSvg, _qrInternals } from '../qr.js';

const TOKEN = 'test-admin-token-123456';
const req = (path, method = 'GET', body, headers = {}) => new Request(
  'https://nexus.example' + path, { method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
const auth = { Authorization: 'Bearer ' + TOKEN };

async function makeVapid() {
  const keys = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', keys.privateKey);
  return { VAPID_PUBLIC_KEY: b64uEncode(pub), VAPID_PRIVATE_KEY: jwk.d };
}
async function makeSubscription(endpoint = 'https://push.example/sub/1') {
  const keys = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const authSecret = crypto.getRandomValues(new Uint8Array(16));
  return { keys, authSecret,
    sub: { endpoint, keys: { p256dh: b64uEncode(pub), auth: b64uEncode(authSecret) } } };
}
async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}
async function decryptPush(ua, body) {
  const salt = body.slice(0, 16), idlen = body[20];
  const asPublic = body.slice(21, 21 + idlen), ct = body.slice(21 + idlen);
  const uaPublic = b64uDecode(ua.sub.keys.p256dh);
  const asKey = await crypto.subtle.importKey('raw', asPublic,
    { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: asKey }, ua.keys.privateKey, 256));
  const enc = new TextEncoder();
  const info = new Uint8Array([...enc.encode('WebPush: info\0'), ...uaPublic, ...asPublic]);
  const ikm = await hkdf(ua.authSecret, secret, info, 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const pt = new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: nonce }, aes, ct));
  assert.equal(pt[pt.length - 1], 0x02); // last-record delimiter
  return JSON.parse(new TextDecoder().decode(pt.slice(0, -1)));
}

test('anywhere PWA: manifest/icons/meta, SW caches shell only never api/chat', () => {
  const manifest = JSON.parse(readFileSync('manifest.webmanifest', 'utf8'));
  assert.equal(manifest.display, 'standalone');
  for (const icon of manifest.icons) assert.ok(existsSync(icon.src), icon.src);
  assert.ok(manifest.icons.some(i => i.sizes === '512x512' && i.purpose === 'maskable'));
  const html = readFileSync('index.html', 'utf8');
  assert.match(html, /viewport-fit=cover/);
  assert.match(html, /theme-color" media="\(prefers-color-scheme: dark\)"/);
  assert.match(html, /apple-touch-icon/);
  const sw = readFileSync('sw.js', 'utf8');
  assert.match(sw, /\/api\//); assert.match(sw, /endsWith\("\/chat"\)/);
  assert.match(sw, /SHELL_PATHS\.has/);
  assert.ok(!sw.includes('"./legacy.html"'), 'legacy rollback never cached');
  assert.match(sw, /addEventListener\("push"/);
  assert.match(sw, /notificationclick/);
  // Canonical cache key: ?pair= code never persisted in Cache Storage.
  assert.match(sw, /pathname, self\.location\.origin/);
  const css = readFileSync('styles.css', 'utf8');
  assert.match(css, /env\(safe-area-inset-bottom\)/);
  assert.match(css, /overflow-x:hidden/);
});

test('anywhere push: validation, honest unconfigured, payload allowlist', async () => {
  assert.equal(vapidConfig({}).configured, false);
  const ua = await makeSubscription();
  assert.equal(validatePushSubscription(ua.sub).ok, true);
  assert.equal(validatePushSubscription({ endpoint: 'http://x.example/', keys: ua.sub.keys }).ok, false);
  assert.equal(validatePushSubscription({ endpoint: 'https://u:p@x.example/', keys: ua.sub.keys }).ok, false);
  assert.equal(validatePushSubscription({ endpoint: ua.sub.endpoint,
    keys: { p256dh: 'AAAA', auth: ua.sub.keys.auth } }).ok, false);
  const p = sanitizePushPayload({ title: 'x'.repeat(200), body: 'goal text',
    url: 'https://evil.example/', id: 't1' });
  assert.equal(p.title.length, 80); assert.equal(p.url, './');
  // Trigger payloads are generic: no goal/email/memory content possible.
  for (const ev of [PUSH_EVENTS.approval('a1'), PUSH_EVENTS.reminder('s1'),
    PUSH_EVENTS.taskDone('t1'), PUSH_EVENTS.taskFailed('t2')])
    assert.ok(!/goal|email|memory/i.test(ev.title + ev.body));
});

test('anywhere push: RFC8291 encrypt/decrypt roundtrip + VAPID send + prune', async () => {
  const env = await makeVapid();
  assert.equal(vapidConfig(env).configured, true);
  const ua = await makeSubscription();
  const payload = PUSH_EVENTS.approval('appr_1');
  const body = await encryptPushPayload(ua.sub,
    new TextEncoder().encode(JSON.stringify(payload)));
  assert.deepEqual(await decryptPush(ua, body), payload);
  let seen = null;
  const ok = await sendPush(env, ua.sub, payload, async (url, opts) => {
    seen = { url, opts }; return { status: 201 }; });
  assert.equal(ok.status, 201); assert.equal(ok.pruned, false);
  assert.match(seen.opts.headers.authorization, /^vapid t=eyJ/);
  assert.equal(seen.opts.headers['content-encoding'], 'aes128gcm');
  assert.deepEqual(await decryptPush(ua, seen.opts.body), payload);
  for (const status of [404, 410]) {
    const r = await sendPush(env, ua.sub, payload, async () => ({ status }));
    assert.equal(r.pruned, true);
  }
  const down = await sendPush(env, ua.sub, payload,
    async () => { throw new Error('network down'); });
  assert.equal(down.status, 0); assert.equal(down.pruned, false);
});

test('anywhere pairing unit: code shape, HMAC hash, expiry/attempt decisions', async () => {
  for (let i = 0; i < 50; i++) assert.match(newPairCode(), /^\d{6}$/);
  const env = { NEXUS_ADMIN_TOKEN: TOKEN };
  const h1 = await pairCodeHash(env, '123456');
  assert.notEqual(h1, await pairCodeHash({ NEXUS_ADMIN_TOKEN: 'other-secret-123456' }, '123456'));
  assert.ok(!h1.includes('123456'));
  const now = Date.now();
  assert.equal(pairRedeemDecision(null, now).status, 401);
  assert.equal(pairRedeemDecision({ expires_at: new Date(now - 1).toISOString(), attempts: 0 }, now).status, 410);
  assert.equal(pairRedeemDecision({ expires_at: new Date(now + 60000).toISOString(),
    attempts: PAIR_MAX_ATTEMPTS }, now).status, 429);
  assert.equal(pairRedeemDecision({ expires_at: new Date(now + 60000).toISOString(),
    consumed_at: new Date(now).toISOString(), attempts: 0 }, now).status, 401);
});

test('anywhere worker: pair mint auth, redeem single-use, session revoke', async () => {
  const env = { NEXUS_ADMIN_TOKEN: TOKEN };
  let r = await worker.fetch(req('/api/auth/pair-code', 'POST', {}), env);
  assert.equal(r.status, 401); // fail closed
  r = await worker.fetch(req('/api/auth/pair-code', 'POST', {}, auth), env);
  assert.equal(r.status, 200);
  const minted = await r.json();
  assert.match(minted.code, /^\d{6}$/);
  assert.ok(minted.qrPayload.endsWith('?pair=' + minted.code));
  assert.ok(!JSON.stringify(minted).includes(TOKEN));
  // Wrong code counts an attempt, correct code still works once.
  const wrong = minted.code === '000000' ? '000001' : '000000';
  r = await worker.fetch(req('/api/auth/pair-redeem', 'POST', { code: wrong }), env);
  assert.equal(r.status, 401);
  r = await worker.fetch(req('/api/auth/pair-redeem', 'POST',
    { code: minted.code, label: 'My phone' }, { 'x-nexus-cookie-only': '1' }), env);
  assert.equal(r.status, 200);
  const redeemed = await r.json();
  assert.equal(redeemed.session.label, 'My phone');
  assert.equal(redeemed.sessionToken, undefined); // cookie-only
  assert.match(r.headers.get('set-cookie') || '', /HttpOnly/);
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  // Single-use: same code again fails.
  r = await worker.fetch(req('/api/auth/pair-redeem', 'POST', { code: minted.code }), env);
  assert.equal(r.status, 401);
  // Session visible with label, revocable, then cookie no longer works.
  r = await worker.fetch(req('/api/auth/sessions', 'GET', undefined, auth), env);
  const sessions = (await r.json()).sessions;
  const mine = sessions.find(x => x.label === 'My phone');
  assert.ok(mine && mine.active);
  r = await worker.fetch(req('/api/auth/session', 'GET', undefined, { Cookie: cookie }), env);
  assert.equal(r.status, 200);
  r = await worker.fetch(req(`/api/auth/sessions/${mine.id}/revoke`, 'POST', {}, auth), env);
  assert.equal(r.status, 200);
  r = await worker.fetch(req('/api/auth/session', 'GET', undefined, { Cookie: cookie }), env);
  assert.equal(r.status, 401);
});

test('anywhere worker: pairing attempts burn the code', async () => {
  const env = { NEXUS_ADMIN_TOKEN: TOKEN };
  let r = await worker.fetch(req('/api/auth/pair-code', 'POST', {}, auth), env);
  const { code } = await r.json();
  const wrong = code === '999999' ? '999998' : '999999';
  for (let i = 0; i < PAIR_MAX_ATTEMPTS; i++) {
    r = await worker.fetch(req('/api/auth/pair-redeem', 'POST', { code: wrong }), env);
    // 401 per wrong attempt; the shared per-IP limiter may 429 sooner.
    assert.ok([401, 429].includes(r.status), 'status ' + r.status);
  }
  r = await worker.fetch(req('/api/auth/pair-redeem', 'POST', { code }), env);
  assert.equal(r.status, 429); // burned even for the correct code
});

test('anywhere worker: push routes fail closed, subscribe/test/prune', async () => {
  const vapid = await makeVapid();
  const env = { NEXUS_ADMIN_TOKEN: TOKEN, ...vapid };
  let r = await worker.fetch(req('/api/push', 'GET'), env);
  assert.equal(r.status, 401);
  r = await worker.fetch(req('/api/push/subscribe', 'POST', {}), env);
  assert.equal(r.status, 401);
  // Unconfigured server is honest 503, never fake success.
  const bare = { NEXUS_ADMIN_TOKEN: TOKEN };
  const ua = await makeSubscription('https://push.example/sub/prune-me');
  r = await worker.fetch(req('/api/push/subscribe', 'POST', ua.sub, auth), bare);
  assert.equal(r.status, 503);
  r = await worker.fetch(req('/api/push/subscribe', 'POST',
    { ...ua.sub, label: 'phone' }, auth), env);
  assert.equal(r.status, 200);
  r = await worker.fetch(req('/api/push/status', 'POST',
    { endpoint: ua.sub.endpoint }, auth), env);
  assert.equal((await r.json()).thisDevice, true);
  // Test send hits the push endpoint; 410 prunes the subscription.
  const realFetch = globalThis.fetch;
  let pushed = 0;
  globalThis.fetch = async (url, opts) => {
    if (String(url).startsWith('https://push.example/')) { pushed++; return { status: 410 }; }
    return realFetch(url, opts);
  };
  try {
    r = await worker.fetch(req('/api/push/test', 'POST', {}, auth), env);
    const out = await r.json();
    assert.equal(pushed, 1); assert.equal(out.pruned, 1); assert.equal(out.sent, 0);
  } finally { globalThis.fetch = realFetch; }
  r = await worker.fetch(req('/api/push/status', 'POST',
    { endpoint: ua.sub.endpoint }, auth), env);
  assert.equal((await r.json()).thisDevice, false);
});

test('anywhere brain: broadcast reaches every owner device socket', async () => {
  const sockets = [];
  const ctx = { acceptWebSocket(ws, tags) { ws.tags = tags; sockets.push(ws); },
    getWebSockets(tag) { return sockets.filter(w => !tag || w.tags?.includes(tag)); },
    setWebSocketAutoResponse() {},
    storage: { async getAlarm() { return null; }, async setAlarm() {}, async deleteAlarm() {} } };
  const brain = new NexusBrain(ctx, { NEXUS_ADMIN_TOKEN: TOKEN });
  const received = [[], [], []];
  for (let i = 0; i < 3; i++) {
    const ws = { tags: [i < 2 ? 'owner' : 'device'],
      send(m) { received[i].push(JSON.parse(m)); }, close() {} };
    sockets.push(ws);
  }
  const r = await brain.fetch(new Request('https://brain.internal/notify',
    { method: 'POST', body: JSON.stringify(
      { type: 'thread', id: 'conv_1', status: 'updated', label: 'conversation' }) }));
  const out = await r.json();
  assert.equal(out.delivered, 3); // phone + desktop + extension
  for (const list of received) {
    assert.equal(list[0].type, 'thread');
    assert.ok(!('content' in list[0])); // ids/status only, no bodies
  }
});

test('anywhere QR: structure, format bits, RS syndrome, cap', () => {
  const qr = qrMatrix('https://sonu-mj.github.io/nexus/?pair=123456');
  assert.ok(qr && qr.size === qr.version * 4 + 17);
  // Finder patterns at three corners.
  assert.deepEqual(qr.modules[0].slice(0, 7), [true, true, true, true, true, true, true]);
  assert.deepEqual(qr.modules[0].slice(-7), [true, true, true, true, true, true, true]);
  assert.equal(qr.modules[qr.size - 8][8], true); // dark module
  assert.equal(qrMatrix('x'.repeat(85)), null);
  assert.match(qrSvg('https://example.com/?pair=123456'), /^<svg/);
  // ECC M mask 0 format bits are the known constant; RS remainder of a
  // full block (data+ec) is zero syndrome.
  assert.equal(_qrInternals.formatBits(0), 0b101010000010010);
  const cw = _qrInternals.finalCodewords([...new TextEncoder().encode('HELLO')], 1);
  assert.deepEqual(_qrInternals.rsRemainder(cw, _qrInternals.rsDivisor(10)),
    new Array(10).fill(0));
});

test('regression phone signin: CORS preflight allows cookie-only login header', async () => {
  const env = { NEXUS_ADMIN_TOKEN: TOKEN };
  const pre = await worker.fetch(new Request(
    'https://nexus.example/api/auth/login', { method: 'OPTIONS', headers: {
      Origin: 'https://sonu-mj.github.io',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type,x-nexus-cookie-only' } }),
    env, {});
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'),
    'https://sonu-mj.github.io');
  assert.match(pre.headers.get('access-control-allow-headers'),
    /X-Nexus-Cookie-Only/);
  assert.match(pre.headers.get('access-control-allow-methods'), /PATCH/);
  assert.match(pre.headers.get('access-control-allow-methods'), /PUT/);
  const bad = await worker.fetch(req('/api/auth/login', 'POST',
    { adminToken: 'wrong-token-value' },
    { Origin: 'https://sonu-mj.github.io', 'X-Nexus-Cookie-Only': '1' }), env, {});
  assert.equal(bad.status, 401); // fail-closed preserved
});


test('regression phone auth: RAM bearer fallback when third-party cookie blocked', async () => {
  const env = { NEXUS_ADMIN_TOKEN: TOKEN };
  const mobile = { Origin: 'https://sonu-mj.github.io',
    'X-Nexus-Ram-Session': '1', 'CF-Connecting-IP': '203.0.113.77', 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) Mobile' };
  const pre = await worker.fetch(new Request(
    'https://nexus-api.crazzyjadu.workers.dev/api/auth/login', { method: 'OPTIONS',
      headers: { Origin: mobile.Origin, 'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type,authorization,x-nexus-ram-session' } }),
    env, {});
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get('access-control-allow-headers'), /Authorization/);
  assert.match(pre.headers.get('access-control-allow-headers'), /X-Nexus-Ram-Session/);

  // Login still sets the HttpOnly cross-site cookie, but also returns the
  // revocable session once for volatile RAM because phones/PWAs may block
  // the third-party workers.dev cookie entirely.
  let r = await worker.fetch(req('/api/auth/login', 'POST',
    { adminToken: TOKEN, label: 'phone' }, mobile), env, {});
  assert.equal(r.status, 200);
  assert.match(r.headers.get('set-cookie') || '', /HttpOnly; Secure; SameSite=None/);
  const login = await r.json();
  assert.match(login.sessionToken, /^nxs_/);
  assert.match(login.note, /volatile RAM Authorization/);
  const bearer = { Origin: mobile.Origin,
    Authorization: 'Bearer ' + login.sessionToken, 'X-Nexus-Request': '1' };
  // No Cookie header at all: subsequent API + chat must still authorize.
  r = await worker.fetch(req('/api/auth/session', 'GET', undefined, bearer), env, {});
  assert.equal(r.status, 200);
  r = await worker.fetch(req('/api/tasks', 'GET', undefined, bearer), env, {});
  assert.equal(r.status, 200);
  r = await worker.fetch(req('/chat', 'POST',
    { prompt: 'Run v2 live self-verification for all 4 subsystems' }, bearer), env, {});
  assert.equal(r.status, 200);
  assert.match((await r.json()).text || '', /Memory|Workflow|Google|Extension/);

  // Pair redeem gets the same RAM fallback; cookie-only stays token-free.
  r = await worker.fetch(req('/api/auth/pair-code', 'POST', {}, auth), env, {});
  const minted = await r.json();
  r = await worker.fetch(req('/api/auth/pair-redeem', 'POST',
    { code: minted.code, label: 'paired phone' }, mobile), env, {});
  assert.equal(r.status, 200);
  const paired = await r.json();
  assert.match(paired.sessionToken, /^nxs_/);
  r = await worker.fetch(req('/api/auth/session', 'GET', undefined,
    { Authorization: 'Bearer ' + paired.sessionToken }), env, {});
  assert.equal(r.status, 200);

  // Frontend contract: RAM-only token, Authorization on api/chat/probe,
  // cleared on logout/401/unload, never web storage or SW persistence.
  const api = readFileSync('api.js', 'utf8');
  const app = readFileSync('app.js', 'utf8');
  const sw = readFileSync('sw.js', 'utf8');
  assert.match(api, /let ramSessionToken = ""/);
  assert.match(api, /authorization: "Bearer " \+ ramSessionToken/);
  assert.match(api, /x-nexus-ram-session/);
  assert.match(api, /x-nexus-cookie-only/); // same-origin stays cookie-only
  assert.match(api, /sessionToken: _discarded/); // not handed to UI callers
  assert.doesNotMatch(api, /localStorage\.|sessionStorage\.|indexedDB/);
  assert.match(app, /clearRamSession\(\);\s+threads\.clear\(\)/);
  assert.match(app, /addEventListener\("pagehide", clearRamChat\)/);
  assert.match(app, /addEventListener\("beforeunload", clearRamChat\)/);
  assert.doesNotMatch(sw, /ramSessionToken|Authorization/);
});
