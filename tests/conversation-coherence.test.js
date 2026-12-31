import test from 'node:test'; import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import worker, { personalContext, compressMessages } from '../worker-single.js';
import { mergeConversationHistory, extractExplicitFacts, denumberCasual } from '../src/conversation.js';
const TOKEN = 'test-admin-token-0123456789abcdef';
const env = () => ({ NEXUS_ADMIN_TOKEN: TOKEN, GEMINI_API_KEY: 'test-gemini', GROQ_API_KEY: 'test-groq' });
const req = (path, method = 'GET', body) => new Request('https://nexus-api.crazzyjadu.workers.dev' + path,
  { method, headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + TOKEN },
    body: body === undefined ? undefined : JSON.stringify(body) });

test('coherence units: merge, facts, denumber, compression keeps preceding turn', () => {
  const merged = mergeConversationHistory(
    [{ role: 'user', content: 'my name is jadhav srinivas' }, { role: 'assistant', content: 'Hello Jadhav Srinivas.' }],
    [], 'give me a nick name');
  assert.deepEqual(merged.map(m => m.content),
    ['my name is jadhav srinivas', 'Hello Jadhav Srinivas.', 'give me a nick name']);
  assert.equal(extractExplicitFacts('my name is jadhav srinivas')[0].value, 'jadhav srinivas');
  assert.equal(extractExplicitFacts('call me Sonu')[0].label, 'Preferred name');
  assert.equal(extractExplicitFacts('I live in Bangalore')[0].label, 'Lives in');
  assert.equal(denumberCasual('1. Ready.', 'okay'), 'Ready.');
  const big = [{ role: 'system', content: 's'.repeat(5000) },
    ...Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'x'.repeat(900) + i })),
    { role: 'assistant', content: 'previous answer' }, { role: 'user', content: 'what is this' }];
  const out = compressMessages(big, 6000).messages;
  assert.ok(out.some(m => m.content === 'previous answer'));
  assert.equal(out[out.length - 1].content, 'what is this');
});

test('coherence e2e: exact 3 turns, persistence, payloads, provider switch', async () => {
  const seen = []; const real = globalThis.fetch;
  const replies = ['Hello Jadhav Srinivas, noted.', 'For Jadhav Srinivas: Jaddu, Srini, or JS.', 'Those are nickname options for your name.'];
  let call = 0;
  globalThis.fetch = async (url, opt) => {
    seen.push({ url: String(url), body: JSON.parse(opt.body) });
    const text = replies[Math.min(call++, replies.length - 1)];
    return { ok: true, status: 200, headers: { get: () => null },
      json: async () => String(url).includes('generativelanguage')
        ? { candidates: [{ content: { parts: [{ text }] } }] }
        : { choices: [{ message: { content: text } }] } };
  };
  try {
    const created = await (await worker.fetch(req('/api/conversations', 'POST', { title: 'coherence' }), env(), {})).json();
    const id = created.conversation.id;
    // Frontend sends prompt only (mobile path); backend must load D1 history.
    const t1 = await (await worker.fetch(req('/chat', 'POST',
      { prompt: 'my name is jadhav srinivas', conversationId: id, provider: 'gemini' }), env(), {})).json();
    assert.equal(t1.ok, true);
    assert.equal(t1.factCapture.saved, true);
    const ctx = await personalContext(env(), 'give me a nick name');
    assert.match(ctx.prompt, /Name: jadhav srinivas/i);
    assert.doesNotMatch(ctx.prompt, /not populated yet/);

    const t2 = await (await worker.fetch(req('/chat', 'POST',
      { prompt: 'give me a nick name', conversationId: id, provider: 'groq' }), env(), {})).json();
    assert.equal(t2.ok, true); assert.equal(t2.provider, 'groq');
    const p2 = JSON.stringify(seen[1].body);
    assert.match(p2, /my name is jadhav srinivas/);
    assert.match(p2, /Hello Jadhav Srinivas, noted\./);
    assert.match(p2, /give me a nick name/);
    // Role-separated messages[] for OpenAI-compatible Groq.
    const roles = seen[1].body.messages.map(m => m.role);
    assert.ok(roles.includes('user') && roles.includes('assistant'));

    const t3 = await (await worker.fetch(req('/chat', 'POST',
      { prompt: 'what is this', conversationId: id, provider: 'gemini' }), env(), {})).json();
    assert.equal(t3.ok, true);
    const p3 = JSON.stringify(seen[2].body);
    assert.match(p3, /my name is jadhav srinivas/);
    assert.match(p3, /give me a nick name/);
    assert.match(p3, /nickname options|Jaddu/);
    assert.match(p3, /what is this/);
    assert.doesNotMatch(p3, /Tier-1 Core Profile is accessible in D1 but not populated/);

    // Casual reply not numbered (mock returns numbered, guard strips).
    replies[0] = '1. Ready.'; call = 0;
    const ok = await (await worker.fetch(req('/chat', 'POST',
      { prompt: 'okay', conversationId: id, provider: 'groq' }), env(), {})).json();
    assert.equal(ok.text, 'Got it.'); // casual ack short-circuit
  } finally { globalThis.fetch = real; }
});

test('coherence UI: provider tag assistant-only, history sent', () => {
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /m\.role !== "assistant" \|\| !m\.meta\?\.provider/);
  assert.match(app, /messages: \[\.\.\.thread\.messages/);
});
