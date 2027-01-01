import test from 'node:test'; import assert from 'node:assert';
import { readFileSync } from 'node:fs';

// Mocked browser globals before importing the frontend API module.
globalThis.location = { hostname: 'nexus-api.crazzyjadu.workers.dev',
  origin: 'https://nexus-api.crazzyjadu.workers.dev' };
let fetchImpl = async () => new Response('{}', { status: 401 });
globalThis.fetch = (...args) => fetchImpl(...args);
const auth = await import('../api.js');
const jsonRes = (body, status = 200) => new Response(JSON.stringify(body),
  { status, headers: { 'content-type': 'application/json' } });

test('auth state: checking first, stale probe cannot overwrite login, 401 closes', async () => {
  assert.equal(auth.sessionState(), 'checking'); // never signed-out by default
  assert.equal(auth.hasSession(), false);
  const seen = [];
  const off = auth.onSessionState(s => seen.push(s));

  // Boot probe hangs; a login completes first; stale probe then says 401.
  let releaseProbe;
  fetchImpl = url => String(url).endsWith('/api/auth/session')
    ? new Promise(r => { releaseProbe = () => r(jsonRes({ error: 'no' }, 401)); })
    : Promise.resolve(jsonRes({ ok: true, expiresAt: '2027-01-29T00:00:00Z' }));
  const probe = auth.probeSession();
  assert.equal(auth.probeSession(), probe); // single-flight
  assert.equal(auth.ensureSession(), probe);
  await auth.login('fake-admin-token-for-test');
  assert.equal(auth.sessionState(), 'authenticated');
  releaseProbe();
  assert.equal(await probe, true); // stale 401 ignored
  assert.equal(auth.sessionState(), 'authenticated');

  // A real authenticated API success keeps state; a real 401 closes it.
  fetchImpl = async () => jsonRes({ ok: true });
  await auth.api('/api/tasks');
  assert.equal(auth.sessionState(), 'authenticated');
  fetchImpl = async () => jsonRes({ error: 'unauthorized' }, 401);
  await assert.rejects(() => auth.api('/api/tasks'), /unauthorized/);
  assert.equal(auth.sessionState(), 'unauthenticated');

  // Valid cookie probe authenticates deterministically.
  fetchImpl = async () => jsonRes({ ok: true, via: 'session-cookie',
    session: { expiresAt: '2027-01-29T00:00:00Z' } });
  assert.equal(await auth.probeSession(), true);
  assert.equal(auth.sessionState(), 'authenticated');

  // Network failure after retry is unknown, never a guessed sign-out.
  fetchImpl = async () => { throw new Error('offline'); };
  assert.equal(await auth.probeSession(), false);
  assert.equal(auth.sessionState(), 'unknown');
  off();
  assert.ok(seen.includes('authenticated') && seen.includes('unauthenticated'));
});

test('auth UI contract: checking gate, one transition rerenders all, badge honest', () => {
  const app = readFileSync('app.js', 'utf8');
  const ws = readFileSync('workspaces.js', 'utf8');
  const html = readFileSync('index.html', 'utf8');
  const sw = readFileSync('sw.js', 'utf8');
  assert.match(html, /id="syncBadge"[^>]*>Checking session</);
  assert.match(app, /auth === "checking" \? "Checking session"/);
  assert.match(app, /t\?\.sync \? syncBadgeLabel\(t\.sync\) : "Ready to sync"/);
  assert.match(app, /await ensureSession\(\); \/\/ never emit Sign in needed/);
  assert.match(app, /onSessionState\(auth => \{[\s\S]*render\(\); renderRailHistory\(\); renderSyncBadge\(\);/);
  assert.match(app, /t\.messages = t\.messages\.filter\(m => m\.kind !== "auth"\)/);
  assert.match(app, /liveHistoryInFlight/); // coalesced history loads
  assert.match(ws, /Checking your live NEXUS session/);
  assert.match(ws, /engineSessionRetry/);
  assert.match(sw, /nexus-shell-v24-android-companion/);
  // Worker assets must byte-match sources (same-origin deploy surface).
  for (const f of ['app.js', 'api.js', 'workspaces.js', 'index.html', 'sw.js', 'styles.css'])
    assert.deepEqual(readFileSync('worker-assets/' + f), readFileSync(f), f);
});
