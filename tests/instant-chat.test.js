import test from 'node:test'; import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import worker, { callModelStream, chatPrefetchBatch, rankModels,
  retrieveMemory } from '../worker-single.js';
import { speedAdjustment, rerankWanted, withCap, ttftDeadlineMs,
  formatTiming } from '../src/perf.js';
import { freshnessTrigger } from '../src/grounding.js';

const TOKEN = 'test-admin-token-0123456789abcdef';
const req = (body, auth = true) => new Request(
  'https://nexus-api.crazzyjadu.workers.dev/chat',
  { method: 'POST', headers: { 'content-type': 'application/json',
      ...(auth ? { Authorization: 'Bearer ' + TOKEN } : {}) },
    body: JSON.stringify(body) });
const sse = (chunks) => new Response(new ReadableStream({
  start(c) { const e = new TextEncoder();
    for (const x of chunks) c.enqueue(e.encode(x)); c.close(); } }),
  { status: 200, headers: { 'content-type': 'text/event-stream' } });

test('perf policy: fast lane, heavy gated, rerank conditional, caps', () => {
  const groq = { provider: 'groq', model: 'openai/gpt-oss-20b', scores: { speed: 5 } };
  const heavy = { provider: 'openrouter', model: 'z-ai/glm-5.3:free', scores: { speed: 2 } };
  assert.ok(speedAdjustment(groq, {}) > speedAdjustment(heavy, {}));
  assert.ok(speedAdjustment(heavy, { mode: 'apex' }) >= 0);
  assert.equal(ttftDeadlineMs({}), 2000);
  assert.equal(ttftDeadlineMs({ mode: 'apex' }), 7000);
  assert.equal(rerankWanted({ candidates: 3 }), false);
  assert.equal(rerankWanted({ candidates: 7 }), true);
  assert.equal(rerankWanted({ candidates: 3, hasFiles: true }), true);
  assert.equal(rerankWanted({ candidates: 3, mode: 'apex' }), true);
  assert.match(formatTiming({ prefetchMs: 90, ttftMs: 380, totalMs: 1200 }),
    /Prep 90ms · First token 380ms · Total 1\.2s/);
  // Grounding only for live data, never evergreen coding.
  assert.equal(freshnessTrigger('what is the latest news today').needed, true);
  assert.equal(freshnessTrigger('explain recursion now with an example').needed, false);
  assert.equal(freshnessTrigger('what version of python should I learn').needed, false);
  assert.equal(freshnessTrigger('search for monsoon forecast').needed, true);
});

test('enrichment cap: slow optional work never stalls', async () => {
  const t0 = Date.now();
  const out = await withCap(new Promise(r => setTimeout(() => r('late'), 2000)), 30, 'fallback');
  assert.equal(out, 'fallback');
  assert.ok(Date.now() - t0 < 500);
});

test('rankModels: normal chat speed-first, heavy only apex/complex', () => {
  const env = { GROQ_API_KEY: 'x', GEMINI_API_KEY: 'x', OPENROUTER_API_KEY: 'x' };
  const normal = rankModels('fast', env, Date.now(),
    { complexity: 'simple', promptText: 'hi there' })
    .filter(m => m.keyConfigured && !m.cooldown);
  assert.equal(normal[0].provider + ':' + normal[0].model,
    'groq:openai/gpt-oss-20b');
  const heavyIdx = normal.findIndex(m => m.model === 'z-ai/glm-5.3:free');
  assert.ok(heavyIdx === -1 || heavyIdx > 5);
  // Pending-live-test fast models never auto-routed (zero-cost grill).
  assert.ok(!normal.some(m => m.model === 'qwen/qwen3.8-27b'));
  assert.ok(!normal.some(m => m.model === 'gemini-helium'));
});

test('callModelStream: TTFT watchdog aborts hanging provider', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (url, opt) => new Promise((_, rej) => {
    opt.signal.addEventListener('abort', () =>
      rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
  try {
    await assert.rejects(
      callModelStream({ provider: 'groq', model: 'openai/gpt-oss-20b' },
        'k', [{ role: 'user', content: 'hi' }], {}, () => {}, { ttftMs: 40 }),
      (e) => e.ttftTimeout === true);
  } finally { globalThis.fetch = real; }
});

test('callModelStream: Gemini SSE deltas forwarded incrementally', async () => {
  const real = globalThis.fetch; const deltas = [];
  globalThis.fetch = async (url) => {
    assert.match(String(url), /streamGenerateContent\?alt=sse/);
    return sse([
      'data: {"candidates":[{"content":{"parts":[{"text":"Hel"}]}}]}\n',
      'data: {"candidates":[{"content":{"parts":[{"text":"lo"}]}}]}\n']);
  };
  try {
    const out = await callModelStream(
      { provider: 'gemini', model: 'gemini-3.5-flash-lite' }, 'k',
      [{ role: 'user', content: 'hi' }], {}, d => deltas.push(d), {});
    assert.deepEqual(deltas, ['Hel', 'lo']);
    assert.equal(out.text, 'Hello'); assert.equal(out.streamed, true);
    assert.ok(out.ttftMs != null);
  } finally { globalThis.fetch = real; }
});

test('chatPrefetchBatch: exactly one D1 batch roundtrip', async () => {
  let batches = 0;
  const env = { DB: {
    prepare: (sql) => ({ bind: (...binds) => ({ sql, binds }) }),
    batch: async (stmts) => { batches++;
      return stmts.map(() => ({ results: [] })); },
  } };
  const out = await chatPrefetchBatch(env, { conversationId: 'c1' });
  assert.equal(batches, 1); assert.equal(out.batched, true);
});

test('retrieveMemory: reranker skipped on simple turn', async () => {
  let aiCalls = 0;
  const env = { AI: { run: async () => { aiCalls++; return {}; } },
    DB: { prepare: (sql) => ({ bind: () => ({ all: async () => ({
      results: sql.includes('memory_fts')
        ? [{ source_type: 'memory', source_id: 'm1', rank: -1 },
           { source_type: 'memory', source_id: 'm2', rank: -0.5 }]
        : sql.includes('FROM memory')
          ? [{ id: 'm1', text: 'alpha fact', tags: '', enabled: 1, embedding: 'x' },
             { id: 'm2', text: 'beta fact', tags: '', enabled: 1, embedding: 'y' }]
          : [] }) }) }) } };
  const out = await retrieveMemory(env, 'alpha fact please', {});
  assert.equal(aiCalls, 0);
  assert.match(out.mode, /reranker skipped/);
});

test('stream chat e2e: stage first, deltas, timing, no critic', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('groq'))
      return sse([
        'data: {"model":"openai/gpt-oss-20b","choices":[{"delta":{"content":"Fast "}}]}\n',
        'data: {"choices":[{"delta":{"content":"reply"}}]}\n',
        'data: [DONE]\n']);
    throw new Error('unexpected fetch ' + url);
  };
  try {
    const res = await worker.fetch(req({ prompt: 'explain gravity simply',
      stream: true }),
      { NEXUS_ADMIN_TOKEN: TOKEN, GROQ_API_KEY: 'k' }, {});
    assert.equal(res.status, 200);
    const text = await res.text();
    const events = [...text.matchAll(/event: (\w+)/g)].map(m => m[1]);
    assert.equal(events[0], 'stage');
    assert.ok(events.includes('delta'));
    assert.equal(events[events.length - 1], 'done');
    assert.match(text, /"label":"Thinking\.\.\."/);
    const done = JSON.parse(text.split('event: done\ndata: ')[1]);
    assert.equal(done.provider, 'groq');
    assert.ok(done.timing.prefetchMs != null);
    assert.ok(done.timing.ttftMs != null);
    assert.ok(done.timing.totalMs != null);
    assert.equal(done.timing.fastFailoverCount, 0);
  } finally { globalThis.fetch = real; }
});

test('stream chat: TTFT failover to next fast provider + cooldown', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (url, opt) => {
    if (String(url).includes('groq'))
      return new Promise((_, rej) => opt.signal.addEventListener('abort',
        () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    if (String(url).includes('generativelanguage'))
      return Promise.resolve(sse([
        'data: {"candidates":[{"content":{"parts":[{"text":"Gemini fast"}]}}]}\n']));
    return Promise.reject(new Error('unexpected ' + url));
  };
  try {
    const res = await worker.fetch(req({ prompt: 'explain tides simply',
      stream: true }),
      { NEXUS_ADMIN_TOKEN: TOKEN, GROQ_API_KEY: 'k', GEMINI_API_KEY: 'k' }, {});
    const text = await res.text();
    const done = JSON.parse(text.split('event: done\ndata: ')[1]);
    assert.equal(done.provider, 'gemini');
    assert.equal(done.timing.fastFailoverCount, 1);
    assert.ok(done.attempts.some(a => a.status === 'ttft_timeout'));
    // Speed cooldown: groq 20b now skipped in ranking.
    const ranked = rankModels('fast',
      { GROQ_API_KEY: 'k', GEMINI_API_KEY: 'k' }, Date.now(),
      { complexity: 'simple', promptText: 'hi' });
    assert.equal(ranked.find(m => m.model === 'openai/gpt-oss-20b').cooldown, true);
  } finally { globalThis.fetch = real; }
}, { timeout: 15000 });

test('auth fail-closed + UI timing popover + zero localStorage chat', async () => {
  const res = await worker.fetch(req({ prompt: 'hi', stream: true }, false),
    { NEXUS_ADMIN_TOKEN: TOKEN, GROQ_API_KEY: 'k' }, {});
  assert.equal(res.status, 401);
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  const api = readFileSync(new URL('../api.js', import.meta.url), 'utf8');
  assert.match(app, /data-timing/);
  assert.match(app, /timing-pop/);
  assert.match(css, /\.timing-pop\{[^}]*max-width:min\(340px,calc\(100vw - 48px\)\)/);
  assert.match(api, /event === "stage"/);
  assert.doesNotMatch(api, /localStorage\./);
  const workerSrc = readFileSync(new URL('../worker-single.js', import.meta.url), 'utf8');
  const fast = workerSrc.slice(workerSrc.indexOf('function streamNormalChat'),
    workerSrc.indexOf('export default {'));
  assert.doesNotMatch(fast, /deepConsensus|crossModelCritic/);
  assert.match(fast, /TransformStream/);
  assert.match(fast, /ctx\.waitUntil\(postWrites\)/);
});

test('output budget + low reasoning + no tools on normal chat', async () => {
  const { outputBudget, reasoningEffortFor } = await import('../src/perf.js');
  assert.equal(outputBudget({ complexity: 'simple', promptText: 'hi' }), 512);
  assert.equal(outputBudget({ complexity: 'standard', promptText: 'explain gravity' }), 1024);
  assert.equal(outputBudget({ mode: 'apex', promptText: 'x' }), 4096);
  assert.equal(reasoningEffortFor({}), 'low');
  assert.equal(reasoningEffortFor({ mode: 'apex' }), 'medium');
  const real = globalThis.fetch; let payload = null;
  globalThis.fetch = async (url, opt) => {
    if (String(url).includes('groq')) { payload = JSON.parse(opt.body);
      return sse(['data: {"choices":[{"delta":{"content":"ok"}}]}\n', 'data: [DONE]\n']); }
    throw new Error('unexpected ' + url);
  };
  try {
    const res = await worker.fetch(req({ prompt: 'explain gravity simply',
      stream: true, messages: [
        { role: 'user', content: 'x'.repeat(3000) },
        { role: 'assistant', content: 'y'.repeat(3000) },
        { role: 'user', content: 'explain gravity simply' }] }),
      { NEXUS_ADMIN_TOKEN: TOKEN, GROQ_API_KEY: 'k' }, {});
    const text = await res.text();
    const done = JSON.parse(text.split('event: done\ndata: ')[1]);
    assert.equal(done.provider, 'groq'); // fast lane despite long history
    assert.ok(done.timing.ttftMs != null);
    assert.ok(payload.max_completion_tokens <= 1024, 'max_completion_tokens capped: ' + payload.max_completion_tokens);
    assert.equal(payload.max_tokens, undefined);
    assert.equal(payload.reasoning_effort, 'low');
    assert.equal(payload.tools, undefined); // no tool intent, no schemas
  } finally { globalThis.fetch = real; }
});

test('reasoning deltas do not disarm visible-TTFT watchdog', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async (url, opt) => new Response(new ReadableStream({
    start(c) { const e = new TextEncoder();
      c.enqueue(e.encode('data: {"choices":[{"delta":{"reasoning":"thinking"}}]}\n'));
      // then hang: headers + reasoning arrived, no visible token;
      // real fetch abort errors the body stream, mirror that here
      opt.signal.addEventListener('abort', () =>
        c.error(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    } }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  try {
    await assert.rejects(
      callModelStream({ provider: 'groq', model: 'openai/gpt-oss-20b' },
        'k', [{ role: 'user', content: 'hi' }], {}, () => {}, { ttftMs: 60 }),
      (e) => e.ttftTimeout === true);
  } finally { globalThis.fetch = real; }
});
