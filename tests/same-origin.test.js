import test from 'node:test'; import assert from 'node:assert';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import worker from '../worker-single.js';
import { sessionCookie, clearSessionCookie } from '../src/sessions.js';

const TOKEN = 'test-admin-token-123456';
const BASE = 'https://nexus-api.crazzyjadu.workers.dev';
const req = (path, method = 'GET', body, headers = {}) => new Request(BASE + path, {
  method, headers: { 'content-type': 'application/json', Origin: BASE, ...headers },
  body: body === undefined ? undefined : JSON.stringify(body) });
const auth = { Authorization: 'Bearer ' + TOKEN };
const assetsEnv = (extra = {}) => ({ NEXUS_ADMIN_TOKEN: TOKEN, ...extra,
  ASSETS: { fetch: async r => new Response('asset:' + new URL(r.url).pathname,
    { headers: { 'content-type': 'text/html' } }) } });

test('same-origin config: allowlisted assets, worker-first API routes, Rs0', () => {
  const toml = readFileSync('wrangler.toml', 'utf8');
  assert.match(toml, /\[assets\][\s\S]*directory = "\.\/worker-assets"/);
  assert.match(toml, /binding = "ASSETS"/);
  assert.match(toml, /run_worker_first = \["\/api\/\*", "\/chat", "\/health", "\/models"\]/);
  assert.doesNotMatch(toml, /directory = "\."/); // repo root would publish internals
  assert.doesNotMatch(toml, /workers_paid|paid.*plan.*true/i);
  // Tracked worker-assets byte-match allowlisted sources, no internals.
  const walk = d => readdirSync(d).flatMap(f => {
    const p = d + '/' + f; return statSync(p).isDirectory() ? walk(p) : [p]; });
  const files = walk('worker-assets').map(p => p.replace('worker-assets/', ''));
  for (const bad of ['worker-single.js', 'wrangler.toml', 'package.json'])
    assert.ok(!files.includes(bad), bad);
  assert.ok(!files.some(f => f.startsWith('src/') || f.startsWith('tests/')));
  for (const f of ['index.html','legacy.html','app.js','api.js','styles.css','sw.js','manifest.webmanifest'])
    assert.deepEqual(readFileSync('worker-assets/' + f), readFileSync(f), f);
  const api = readFileSync('api.js', 'utf8');
  assert.match(api, /endsWith\("\.workers\.dev"\) \? ""/); // relative same-origin
  const html = readFileSync('index.html', 'utf8');
  assert.match(html, /sonu-mj\.github\.io/);
  assert.match(html, /location\.replace\("https:\/\/nexus-api\.crazzyjadu\.workers\.dev\/"\+location\.search\+location\.hash\)/);
});

test('same-origin routing: assets fallback, API/chat/health worker, 401 closed', async () => {
  const env = assetsEnv();
  let r = await worker.fetch(req('/'), env, {});
  assert.equal(r.status, 200); assert.equal(await r.text(), 'asset:/');
  r = await worker.fetch(req('/legacy.html'), env, {});
  assert.equal(await r.text(), 'asset:/legacy.html');
  r = await worker.fetch(req('/health?compact=1'), env, {});
  const h = await r.json(); assert.equal(h.ok, true);
  assert.equal(h.features.staticAssets, true);
  assert.equal((await worker.fetch(req('/api/tasks'), env, {})).status, 401);
  assert.equal((await worker.fetch(req('/chat', 'POST', { prompt: 'hi' }), env, {})).status, 401);
  assert.equal((await worker.fetch(req('/api/auth/session'), env, {})).status, 401);
});

test('same-origin cookie Lax HttpOnly Secure Path, CSRF, pair persists', async () => {
  const same = req('/api/auth/login', 'POST', {});
  assert.match(sessionCookie('nxs_x', 30, same),
    /Path=\/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax/);
  assert.match(clearSessionCookie(same), /HttpOnly; Secure; SameSite=Lax/);
  const env = assetsEnv();
  // Pair code QR points at same-origin Worker, redeem cookie-only.
  let r = await worker.fetch(req('/api/auth/pair-code', 'POST', {}, auth), env, {});
  const minted = await r.json();
  assert.ok(minted.qrPayload.startsWith(BASE + '/?pair='), minted.qrPayload);
  r = await worker.fetch(req('/api/auth/pair-redeem', 'POST',
    { code: minted.code, label: 'phone' }, { 'x-nexus-cookie-only': '1' }), env, {});
  assert.equal(r.status, 200);
  assert.match(r.headers.get('set-cookie') || '', /HttpOnly; Secure; SameSite=Lax/);
  const paired = await r.json(); assert.equal(paired.sessionToken, undefined);
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  // Simulated PWA restart: cookie alone restores session.
  r = await worker.fetch(req('/api/auth/session', 'GET', undefined, { Cookie: cookie }), env, {});
  assert.equal(r.status, 200);
  // CSRF: cookie mutation without header 403, with header 200.
  assert.equal((await worker.fetch(req('/api/memory', 'POST',
    { text: 'same origin' }, { Cookie: cookie }), env, {})).status, 403);
  assert.equal((await worker.fetch(req('/api/memory', 'POST',
    { text: 'same origin' }, { Cookie: cookie, 'x-nexus-request': '1' }), env, {})).status, 200);
  // Single-use: replay refused.
  r = await worker.fetch(req('/api/auth/pair-redeem', 'POST',
    { code: minted.code }, { 'x-nexus-cookie-only': '1' }), env, {});
  assert.notEqual(r.status, 200);
});

test('phone-to-laptop dispatch: queued offline honest, brain notified', async () => {
  const events = [];
  const env = assetsEnv({ NEXUS_BRAIN: { idFromName: () => 'owner',
    get: () => ({ fetch: async (url, init) => {
      events.push(JSON.parse(init.body)); return new Response('{}'); } }) } });
  const r = await worker.fetch(req('/api/devices/jobs', 'POST',
    { action: 'snapshot' }, auth), env, {});
  assert.equal(r.status, 201);
  const j = await r.json();
  assert.equal(j.job.status, 'queued');
  if (!j.deviceOnline) assert.match(j.note, /Queued for Laptop \(offline\)/);
  assert.ok(events.some(e => e.type === 'device' && e.id === j.job.id));
  // Extension/bridge pairing surface unchanged on same Worker origin.
  const ext = readFileSync('chrome-extension/manifest.json', 'utf8');
  assert.match(ext, /nexus-api\.crazzyjadu\.workers\.dev/);
  const bridge = readFileSync('local-bridge/bridge.config.example.json', 'utf8');
  assert.match(bridge, /nexus-api\.crazzyjadu\.workers\.dev/);
});
