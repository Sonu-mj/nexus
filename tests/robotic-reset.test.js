import test from 'node:test'; import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import worker, { callModelStream, geminiPayload, rankModels }
  from '../worker-single.js';
import { complexityGate } from '../src/agent/optimizer.js';
import { classifyComplexity } from '../src/capabilities.js';
import { PERSONA_PROMPT, stripRoboticReset } from '../src/conversation.js';
import { speedAdjustment, timingSummary, formatTiming } from '../src/perf.js';

const TOKEN = 'test-admin-token-0123456789abcdef';
const sse = (chunks) => new Response(new ReadableStream({
  start(c) { const e = new TextEncoder();
    for (const x of chunks) c.enqueue(e.encode(x)); c.close(); } }),
  { status: 200, headers: { 'content-type': 'text/event-stream' } });
const HISTORY = [
  { role: 'user', content: 'chat slow hai, fix karo' },
  { role: 'assistant', content: 'Prep 286ms tha, generation slow thi.' },
];

test('fast-path: only pure pleasantry, never Hinglish follow-ups', () => {
  assert.equal(complexityGate('hi').fastPath, true);
  assert.equal(complexityGate('hi', { historyTurns: 4 }).fastPath, false);
  for (const t of ['same issue again', 'galat hai bro',
    'kya kar raha hai', 'fix kar', 'same again'])
    assert.equal(complexityGate(t, { historyTurns: 2 }).fastPath, false, t);
  for (const t of ['galat hai bro', 'fix kar', 'same again'])
    assert.equal(classifyComplexity(t).complexity, 'standard', t);
});

test('persona forbids robotic resets; stripper removes them', () => {
  assert.match(PERSONA_PROMPT, /didn't mean to upset you/);
  assert.match(PERSONA_PROMPT, /What would you like to talk about/);
  assert.match(PERSONA_PROMPT, /direct, and peer-like/);
  const out = stripRoboticReset(
    "Sorry, I didn't mean to upset you. What would you like to talk about?");
  assert.doesNotMatch(out, /upset|talk about/);
  assert.equal(stripRoboticReset('Cause ye tha. Fix kar diya.'),
    'Cause ye tha. Fix kar diya.');
});

test('gemini adapter: systemInstruction + alternating history', () => {
  const p = geminiPayload([
    { role: 'system', content: 'ZONE A persona' },
    ...HISTORY, { role: 'user', content: 'galat hai bro' }], {});
  assert.equal(p.systemInstruction.parts[0].text, 'ZONE A persona');
  assert.deepEqual(p.contents.map(c => c.role), ['user', 'model', 'user']);
  assert.match(p.contents[1].parts[0].text, /generation slow/);
});

test('openai/workersai adapters preserve system + history', async () => {
  const real = globalThis.fetch; const bodies = [];
  globalThis.fetch = async (url, opt) => { bodies.push(JSON.parse(opt.body));
    return sse(['data: {"choices":[{"delta":{"content":"ok"}}]}\n',
      'data: [DONE]\n']); };
  const msgs = [{ role: 'system', content: 'ZONE A' }, ...HISTORY,
    { role: 'user', content: 'same issue again' }];
  try {
    await callModelStream({ provider: 'groq', model: 'openai/gpt-oss-20b' },
      'k', msgs, {}, () => {}, {});
    await callModelStream(
      { provider: 'openrouter', model: 'z-ai/glm-5.3:free' },
      'k', msgs, {}, () => {}, {});
    for (const b of bodies) {
      assert.equal(b.messages[0].role, 'system');
      assert.match(b.messages[0].content, /ZONE A/);
      assert.deepEqual(b.messages.slice(1).map(m => m.role),
        ['user', 'assistant', 'user']);
    }
    let aiMsgs = null;
    const env = { AI: { run: async (model, input) => {
      aiMsgs = input.messages;
      return sse(['data: {"response":"ok"}\n']).body; } } };
    await callModelStream(
      { provider: 'cloudflare', model: '@cf/openai/gpt-oss-20b' },
      null, msgs, env, () => {}, {});
    assert.equal(aiMsgs[0].role, 'system');
    assert.equal(aiMsgs.length, 4);
  } finally { globalThis.fetch = real; }
});

test('capable floor: tiny models below verified capable fallback', () => {
  const tiny = { provider: 'cohere', model: 'command-r7b-12-2024',
    scores: { reasoning: 2, speed: 5 } };
  const capable = { provider: 'groq', model: 'openai/gpt-oss-120b',
    scores: { reasoning: 5, speed: 4 } };
  assert.ok(speedAdjustment(capable, {}) > speedAdjustment(tiny, {}));
  const ranked = rankModels('general',
    { GROQ_API_KEY: 'k', COHERE_API_KEY: 'k' }, Date.now(),
    { complexity: 'standard', promptText: 'galat hai bro' })
    .filter(m => m.keyConfigured && !m.cooldown);
  assert.ok(!ranked.some(m => m.pendingLiveTest));
  const tinyIdx = ranked.findIndex(m => m.model === 'command-r7b-12-2024');
  const capIdx = ranked.findIndex(m => m.model === 'openai/gpt-oss-120b');
  assert.ok(capIdx >= 0 && (tinyIdx === -1 || capIdx < tinyIdx));
});

test('e2e Hinglish follow-up: history sent, diag chip metadata', async () => {
  const real = globalThis.fetch; let sent = null;
  globalThis.fetch = async (url, opt) => {
    if (String(url).includes('groq')) { sent = JSON.parse(opt.body);
      return sse(['data: {"choices":[{"delta":{"content":' +
        '"Cause wahi tha, fix kar diya."}}]}\n', 'data: [DONE]\n']); }
    throw new Error('unexpected ' + url);
  };
  try {
    const res = await worker.fetch(new Request(
      'https://nexus-api.crazzyjadu.workers.dev/chat',
      { method: 'POST',
        headers: { 'content-type': 'application/json',
          Authorization: 'Bearer ' + TOKEN },
        body: JSON.stringify({ prompt: 'galat hai bro', stream: true,
          messages: [...HISTORY, { role: 'user', content: 'galat hai bro' }] }) }),
      { NEXUS_ADMIN_TOKEN: TOKEN, GROQ_API_KEY: 'k' }, {});
    const text = await res.text();
    const done = JSON.parse(text.split('event: done\ndata: ')[1]);
    assert.equal(sent.messages[0].role, 'system');
    assert.match(sent.messages[0].content, /didn't mean to upset you/);
    assert.ok(sent.messages.some(m => m.role === 'assistant' &&
      /generation slow/.test(m.content)));
    assert.ok(done.timing.historyTurnsSent >= 2);
    assert.equal(done.timing.fastPathHit, false);
    assert.equal(done.timing.fallbackReason, null);
    assert.doesNotMatch(done.text, /upset|talk about/);
  } finally { globalThis.fetch = real; }
});

test('timing diag format + app chip fields', () => {
  const t = timingSummary({ totalMs: 900, historyTurnsSent: 5,
    fastPathHit: false, fallbackReason: 'groq:ttft_timeout' });
  assert.equal(t.historyTurnsSent, 5);
  assert.match(formatTiming(t), /History 5 turns/);
  assert.match(formatTiming(t), /Fallback: groq:ttft_timeout/);
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /historyTurnsSent/);
  assert.match(app, /fastPathHit/);
  assert.match(app, /fallbackReason/);
});
