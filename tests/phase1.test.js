import test from 'node:test'; import assert from 'node:assert';
import { readFileSync, existsSync } from 'node:fs';
import worker, { PENDING_LIVE_TESTS, routerTestReadiness } from '../worker-single.js';
import { validateMemoryPatch, memoryRow } from '../src/memory/index.js';
import { CATALOG as ROUTER_CATALOG } from '../src/router/index.js';
import { TOOLS as DOMAIN_TOOLS } from '../src/tools/index.js';

const TOKEN = 'test-admin-token-123456';
const req = (path, method = 'GET', body) => new Request(
  'https://nexus-api.crazzyjadu.workers.dev' + path,
  { method, headers: { 'content-type': 'application/json',
      Authorization: 'Bearer ' + TOKEN, Origin: 'https://sonu-mj.github.io' },
    body: body === undefined ? undefined : JSON.stringify(body) });

// Minimal fake D1: only the memory table is stateful; every other
// statement succeeds empty. This proves D1 persistence wiring mocked.
function fakeDb() {
  const memory = new Map();
  return { memory,
    prepare(sql) { const stmt = { args: [],
      bind(...a) { stmt.args = a; return stmt; },
      async all() {
        if (/FROM memory/.test(sql)) {
          let rows = [...memory.values()];
          if (/WHERE id=\?/.test(sql)) rows = rows.filter(r => r.id === stmt.args[0]);
          return { results: rows.map(r => ({ ...r })) };
        }
        return { results: [] };
      },
      async run() {
        if (/INSERT INTO memory/.test(sql)) {
          const [id, text, tags, created_at, updated_at] = stmt.args;
          memory.set(id, { id, text, tags, created_at, enabled: 1, updated_at });
        } else if (/UPDATE memory SET/.test(sql)) {
          const [text, tags, enabled, updated_at, id] = stmt.args;
          const row = memory.get(id);
          if (row) Object.assign(row, { text, tags, enabled, updated_at });
        } else if (/DELETE FROM memory/.test(sql)) memory.delete(stmt.args[0]);
        return { success: true };
      } };
      return stmt; } };
}

test('phase1: AGENTS.md and three skills exist with invariants', () => {
  const agents = readFileSync(new URL('../AGENTS.md', import.meta.url), 'utf8');
  assert.ok(agents.split('\n').length <= 120);
  for (const needle of ['Rs 0', 'no paid fallback', 'detail hash', 'one-time',
    'Fail closed', '/legacy.html', 'live-verified', 'release-check'])
    assert.ok(agents.toLowerCase().includes(needle.toLowerCase()), needle);
  for (const skill of ['nexus-eval-to-test', 'nexus-release-gate', 'nexus-ui-polish']) {
    const path = new URL(`../.muse/skills/${skill}/SKILL.md`, import.meta.url);
    assert.ok(existsSync(path), skill);
    assert.match(readFileSync(path, 'utf8'), new RegExp(`name: ${skill}`));
  }
});

test('phase1: domain modules are the source of catalog and tools', () => {
  assert.ok(ROUTER_CATALOG.length >= 10);
  assert.ok(ROUTER_CATALOG.every(m => m.free));
  assert.ok(DOMAIN_TOOLS.some(t => t.name === 'memory_search'));
  for (const dir of ['auth', 'router', 'memory', 'tools', 'workflows', 'storage'])
    assert.ok(existsSync(new URL(`../src/${dir}/index.js`, import.meta.url)), dir);
});

test('phase1: memory patch validation refuses secrets and empty updates', () => {
  assert.match(validateMemoryPatch({}).error, /nothing to update/);
  assert.match(validateMemoryPatch({ text: '  ' }).error, /empty/);
  assert.ok(validateMemoryPatch({ enabled: false }).patch.enabled === false);
  assert.equal(memoryRow({ id: 'm1', text: 'x', tags: '', created_at: 't', enabled: 0 }).enabled, false);
  assert.equal(memoryRow({ id: 'm1', text: 'x', tags: '', created_at: 't' }).enabled, true);
});

test('phase1: My Space memory edit/disable/delete persist in D1 (mocked)', async () => {
  const db = fakeDb();
  const env = { NEXUS_ADMIN_TOKEN: TOKEN, DB: db };
  const created = await (await worker.fetch(req('/api/memory', 'POST',
    { text: 'Phase1 prefers short replies', tags: 'preference' }), env)).json();
  assert.equal(created.ok, true); assert.equal(created.persistence, 'd1');
  const id = created.saved.id;
  assert.equal(db.memory.get(id).text, 'Phase1 prefers short replies');

  const edited = await (await worker.fetch(req(`/api/memory/${id}`, 'PATCH',
    { text: 'Phase1 prefers very short replies' }), env)).json();
  assert.equal(edited.ok, true);
  assert.equal(db.memory.get(id).text, 'Phase1 prefers very short replies');

  const disabled = await (await worker.fetch(req(`/api/memory/${id}`, 'PATCH',
    { enabled: false }), env)).json();
  assert.equal(disabled.saved.enabled, false);
  assert.equal(db.memory.get(id).enabled, 0);

  // Disabled memory is hidden from agent search, visible to My Space.
  const agentView = await (await worker.fetch(req('/api/memory?q=Phase1'), env)).json();
  assert.ok(!agentView.some(m => m.id === id));
  const spaceView = await (await worker.fetch(
    req('/api/memory?q=Phase1&includeDisabled=1'), env)).json();
  assert.ok(spaceView.some(m => m.id === id && m.enabled === false));

  const missing = await worker.fetch(req('/api/memory/mem_nope', 'PATCH', { enabled: true }), env);
  assert.equal(missing.status, 404);

  const deleted = await (await worker.fetch(req(`/api/memory/${id}`, 'DELETE', {}), env)).json();
  assert.equal(deleted.ok, true); assert.equal(deleted.existed, true);
  assert.equal(db.memory.has(id), false);
});

test('phase1: engine telemetry is authenticated real counts, unknowns honest', async () => {
  const db = fakeDb();
  const env = { NEXUS_ADMIN_TOKEN: TOKEN, DB: db };
  const unauth = await worker.fetch(new Request(
    'https://nexus-api.crazzyjadu.workers.dev/api/engine/telemetry',
    { headers: { Origin: 'https://sonu-mj.github.io' } }), env);
  assert.equal(unauth.status, 401);
  const r = await worker.fetch(req('/api/engine/telemetry'), env);
  const t = await r.json();
  assert.equal(r.status, 200); assert.equal(t.ok, true);
  assert.equal(t.evidence, 'live-d1'); assert.equal(t.operatingCostRs, 0);
  assert.equal(typeof t.overview.providersEnabled, 'number');
  assert.equal(typeof t.approvals.pending, 'number');
  assert.ok(Array.isArray(t.tools.names) && t.tools.names.includes('memory_search'));
  assert.ok(Array.isArray(t.audit));
  assert.ok(t.unknown.some(x => /CI/.test(x)));
  assert.ok(!JSON.stringify(t).includes(TOKEN));
});

test('phase1: router test readiness lists post-rotation retests, no call, no secret', async () => {
  const env = { NEXUS_ADMIN_TOKEN: TOKEN, FREEMODEL_API_KEY: 'test-freemodel-key',
    NABH_API_KEY: 'test-nabh-key', MELDPORT_API_KEY: 'test-meldport-key',
    DREAMPROMPTING_API_KEY: 'test-dream-key' };
  const readiness = routerTestReadiness(env);
  assert.deepEqual(readiness.slice(0, 4).map(x => x.provider),
    ['freemodel', 'nabh', 'meldport', 'dreamprompting']);
  assert.ok(readiness.length > 4); // Accuracy/APEX pending tests
  assert.ok(readiness.slice(0, 3).every(x => x.ready && x.status === 'ready-for-explicit-live-test'));
  const dream = readiness.find(x => x.provider === 'dreamprompting');
  assert.equal(dream.ready, false); assert.equal(dream.status, 'disabled');
  assert.ok(readiness.every(x => x.evidence === 'unverified-live'));
  assert.equal(PENDING_LIVE_TESTS.length, readiness.length);

  let calls = 0; const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { calls++; throw new Error('must not call provider'); };
  try {
    const r = await worker.fetch(req('/api/router/test'), env);
    const out = await r.json();
    assert.equal(r.status, 200); assert.equal(out.pendingLiveTests.length, readiness.length);
    assert.equal(calls, 0);
    assert.ok(!JSON.stringify(out).includes('test-freemodel-key'));
  } finally { globalThis.fetch = realFetch; }
});

test('phase1: frontend wires live memory + telemetry, no device-only save claim', () => {
  const ws = readFileSync(new URL('../workspaces.js', import.meta.url), 'utf8');
  const api = readFileSync(new URL('../api.js', import.meta.url), 'utf8');
  assert.match(api, /updateMemory/); assert.match(api, /engineTelemetry/);
  assert.match(ws, /ctx\.live\.updateMemory/);
  assert.match(ws, /ctx\.live\.deleteMemory/);
  assert.match(ws, /ctx\.live\.engineTelemetry/);
  assert.ok(!ws.includes('saved on this device only'));
  assert.ok(!ws.includes('618 ms sample'));
  assert.ok(!ws.includes('2 approvals waiting - sample'));
});
