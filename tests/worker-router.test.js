import test from 'node:test'; import assert from 'node:assert';
import worker, { CATALOG, classifyTask, rankModels, assertFree } from '../worker-single.js';

const env = { GEMINI_API_KEY:'g', GROQ_API_KEY:'q', OPENROUTER_API_KEY:'o', COHERE_API_KEY:'c', ZAI_API_KEY:'z' };
const req = (path, body) => new Request('https://nexus-api.crazzyjadu.workers.dev'+path, body
  ? { method:'POST', headers:{'content-type':'application/json', Origin:'https://sonu-mj.github.io'}, body: JSON.stringify(body) }
  : { headers:{ Origin:'https://sonu-mj.github.io' } });

test('catalog all free, guard blocks paid', () => {
  assert.ok(CATALOG.length >= 10); assert.ok(CATALOG.every(m => m.free));
  assert.throws(() => assertFree('openrouter','openai/gpt-5'), /zero-cost guard/);
  assert.throws(() => assertFree('zai','glm-5.4'), /zero-cost guard/);
  assert.ok(assertFree('zai','glm-4.6v-flash'));
});
test('classifier + ranking by task', () => {
  assert.equal(classifyTask('debug this python function'), 'coding');
  assert.equal(classifyTask('describe this screenshot image'), 'vision');
  assert.equal(classifyTask('quick classify this'), 'fast');
  const vision = rankModels('vision', env);
  assert.ok(vision.every(m => m.scores.vision > 0));
  assert.ok(['gemini','zai','openrouter'].includes(vision[0].provider));
  const coding = rankModels('coding', env);
  assert.ok(coding[0].scores.coding >= 4);
});
test('GET /models and /health expose status, never keys', async () => {
  const m = await (await worker.fetch(req('/models?task=coding'), env)).json();
  assert.equal(m.ok, true); assert.ok(m.ranked.length >= 10);
  const h = await (await worker.fetch(req('/health'), env)).json();
  assert.equal(h.providers.length, 5);
  assert.ok(h.providers.every(p => p.keyConfigured && p.models.length >= 2));
  assert.ok(!JSON.stringify(h).includes('"g"'));
});
test('simulated 429 fallback preserves context, no real request to simulated provider', async () => {
  const seen = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opt) => {
    seen.push({ url: String(url), body: JSON.parse(opt.body) });
    return { ok:true, status:200, headers:{ get:()=>null },
      json: async () => String(url).includes('generativelanguage')
        ? { candidates:[{ content:{ parts:[{ text:'gemini ok' }] } }] }
        : { model:'served', choices:[{ message:{ content:'fallback ok' } }], usage:{ total_tokens:42 },
            message:{ content:[{ text:'cohere ok' }] } } };
  };
  try {
    // simulate rate limit on every provider except zai: router must walk the ranked list to zai
    const r = await worker.fetch(req('/chat', {
      messages:[{role:'user',content:'first'},{role:'assistant',content:'reply'},{role:'user',content:'debug python code'}],
      taskType:'auto', simulate:{ rateLimitProviders:['gemini','groq','openrouter','cohere'] },
    }), env);
    const out = await r.json();
    assert.equal(out.ok, true); assert.equal(out.provider, 'zai'); assert.equal(out.taskType, 'coding');
    assert.ok(out.attempts.some(a => a.status === 'rate_limited' && a.simulated));
    assert.equal(typeof out.latencyMs, 'number');
    // only zai got a real (mocked) HTTP call, with full conversation preserved
    assert.equal(seen.length, 1); assert.ok(seen[0].url.includes('z.ai'));
    assert.equal(seen[0].body.messages.length, 3);
    assert.equal(seen[0].body.messages[0].content, 'first');
    assert.ok(out.usage.find(p => p.id === 'zai').models.some(m => m.usage.success >= 1));
  } finally { globalThis.fetch = realFetch; }
});
test('real 429 sets cooldown and falls back', async () => {
  const realFetch = globalThis.fetch; let calls = 0;
  globalThis.fetch = async (url) => { calls++;
    if (calls === 1) return { ok:false, status:429, headers:{ get:()=>'45' }, json: async()=>({}) };
    return { ok:true, status:200, headers:{ get:()=>null },
      json: async () => String(url).includes('generativelanguage')
        ? { candidates:[{ content:{ parts:[{ text:'ok2' }] } }] }
        : { choices:[{ message:{ content:'ok2' } }], message:{ content:[{ text:'ok2' }] } } };
  };
  try {
    const out = await (await worker.fetch(req('/chat', { prompt:'hello there general question about history' }), env)).json();
    assert.equal(out.ok, true); assert.ok(calls >= 2);
    assert.ok(out.attempts[0].status === 'rate_limited' || out.attempts.some(a => a.status === 'rate_limited'));
  } finally { globalThis.fetch = realFetch; }
});
test('explicit paid model refused', async () => {
  const r = await worker.fetch(req('/chat', { prompt:'hi', model:'openai/gpt-5' }), env);
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /zero-cost guard/);
});
