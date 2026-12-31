import test from 'node:test'; import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import worker, { NexusAgentWorkflow, NexusBrain } from '../worker-single.js';
import { runAgentWorkflow, approvalEventType, approvalDetailHash,
  signApprovalEvent, verifyApprovalEvent, nextAlarmAt, sanitizeBrainEvent,
  validateBrainClientMessage, aiGatewayConfig, gatewayEndpoint,
  WORKFLOW_FREE, DO_FREE, MAX_WORKFLOW_SEGMENTS } from '../src/orchestration.js';
import { sessionCookie, clearSessionCookie } from '../src/sessions.js';
import { proxyToWorker } from '../functions/_proxy.js';

const TOKEN = 'test-admin-token-123456';
const env = () => ({ NEXUS_ADMIN_TOKEN: TOKEN });
const req = (path, method = 'GET', body, headers = {}) => new Request(
  'https://nexus.example' + path, { method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
const auth = { Authorization: 'Bearer ' + TOKEN };

// Mocked Workflow step: records step.do names, waitForEvent returns queued event.
function mockStep(events = []) {
  const names = [];
  return { names,
    async do(name, cfgOrFn, maybeFn) {
      names.push(name);
      const fn = typeof cfgOrFn === 'function' ? cfgOrFn : maybeFn;
      return fn();
    },
    async waitForEvent(name, opts) {
      names.push('wait:' + opts.type);
      const e = events.shift();
      if (!e) throw new Error('waitForEvent timeout');
      return e;
    } };
}

test('phase3 grill: free limits bounded, segment cap fits step quota', () => {
  assert.equal(WORKFLOW_FREE.stepsPerDay, 3000);
  assert.equal(WORKFLOW_FREE.cpuMsPerStep, 10);
  assert.equal(DO_FREE.requestsPerDay, 100000);
  assert.ok(MAX_WORKFLOW_SEGMENTS <= 13);
  // Even 200 tasks/day stays inside 3,000 workflow steps.
  assert.ok(200 * MAX_WORKFLOW_SEGMENTS <= WORKFLOW_FREE.stepsPerDay);
});

test('phase3 workflow: pause on approval, signed approve resumes exact action', async () => {
  const detailHash = await approvalDetailHash('task1', 'browser_click', '{"x":1}');
  const approval = { id: 'appr_1', task_id: 'task1', detail_hash: detailHash,
    expires_at: new Date(Date.now() + 3600e3).toISOString() };
  const payload = await signApprovalEvent(env(), { ...approval, decision: 'approved' });
  let segments = 0, finished = null;
  const step = mockStep([{ payload }]);
  const out = await runAgentWorkflow({ payload: { taskId: 'task1' } }, step, {
    runSegment: async (id, { approvalId }) => {
      segments++;
      if (segments === 1) return { id, status: 'waiting_approval',
        approval: { id: approval.id, detail_hash: detailHash, expires_at: approval.expires_at } };
      assert.equal(approvalId, 'appr_1'); // exact approved action resumes
      return { id, status: 'completed' };
    },
    verifyApproval: (p, a) => verifyApprovalEvent(env(), p, a),
    finish: async (id, status, result) => { finished = { id, status, result }; },
  });
  assert.equal(out.status, 'completed');
  assert.equal(finished, null);
  assert.ok(step.names.includes('wait:' + approvalEventType('appr_1')));
});

test('phase3 workflow: reject, forged event and expiry never execute', async () => {
  const detailHash = await approvalDetailHash('t', 'send', 'x');
  const approval = { id: 'appr_2', task_id: 't', detail_hash: detailHash,
    expires_at: new Date(Date.now() + 3600e3).toISOString() };
  const mk = events => {
    let finished = null, segments = 0;
    return { get finished() { return finished; }, get segments() { return segments; },
      deps: { runSegment: async id => { segments++;
          return { id, status: 'waiting_approval',
            approval: { id: approval.id, detail_hash: detailHash, expires_at: approval.expires_at } }; },
        verifyApproval: (p, a) => verifyApprovalEvent(env(), p, a),
        finish: async (id, status, result) => { finished = { status, result }; } },
      step: mockStep(events) };
  };
  // Rejected by owner.
  let m = mk([{ payload: await signApprovalEvent(env(), { ...approval, decision: 'rejected' }) }]);
  let out = await runAgentWorkflow({ payload: { taskId: 't' } }, m.step, m.deps);
  assert.equal(out.status, 'cancelled'); assert.equal(m.segments, 1);
  // Forged signature.
  const forged = await signApprovalEvent({ NEXUS_ADMIN_TOKEN: 'attacker-token-123456' },
    { ...approval, decision: 'approved' });
  m = mk([{ payload: forged }]);
  out = await runAgentWorkflow({ payload: { taskId: 't' } }, m.step, m.deps);
  assert.equal(out.status, 'cancelled'); assert.match(m.finished.result.error, /refused/);
  // Detail-hash mismatch (different action payload).
  const wrong = await signApprovalEvent(env(),
    { ...approval, detail_hash: 'deadbeef', decision: 'approved' });
  m = mk([{ payload: wrong }]);
  out = await runAgentWorkflow({ payload: { taskId: 't' } }, m.step, m.deps);
  assert.equal(out.status, 'cancelled');
  // Timeout/expiry.
  m = mk([]);
  out = await runAgentWorkflow({ payload: { taskId: 't' } }, m.step, m.deps);
  assert.equal(out.status, 'blocked'); assert.equal(out.reason, 'approval-expired');
});

test('phase3 workflow class exported and runs with mocked step', async () => {
  const wf = new NexusAgentWorkflow({}, env());
  const out = await wf.run({ payload: {} }, mockStep());
  assert.equal(out.ok, false); // no taskId: honest refusal, no execution
});

function fakeBrainCtx() {
  const sockets = []; let alarm = null;
  return { sockets, get alarm() { return alarm; },
    acceptWebSocket(ws, tags) { ws.tags = tags; sockets.push(ws); },
    getWebSockets(tag) { return sockets.filter(w => !tag || w.tags?.includes(tag)); },
    setWebSocketAutoResponse() {},
    storage: { async getAlarm() { return alarm; },
      async setAlarm(t) { alarm = t; }, async deleteAlarm() { alarm = null; } } };
}

test('phase3 brain DO: hibernation accept, broadcast, alarm sync, receive-only', async () => {
  const ctx = fakeBrainCtx();
  const brain = new NexusBrain(ctx, env());
  // Notify with one hibernating socket attached.
  const sent = [];
  ctx.sockets.push({ tags: ['owner'], send: m => sent.push(JSON.parse(m)) });
  let r = await brain.fetch(new Request('https://brain.internal/notify',
    { method: 'POST', body: JSON.stringify(
      { type: 'task', id: 'task1', status: 'completed', label: 'x'.repeat(500) }) }));
  assert.equal((await r.json()).delivered, 1);
  assert.ok(sent[0].label.length <= 120); // sanitized, bounded
  // Alarm sync sets once, delete when none.
  const at = Date.now() + 60000;
  r = await brain.fetch(new Request('https://brain.internal/alarm-sync',
    { method: 'POST', body: JSON.stringify({ nextAlarmAt: at }) }));
  assert.equal(ctx.alarm, at);
  r = await brain.fetch(new Request('https://brain.internal/alarm-sync',
    { method: 'POST', body: JSON.stringify({ nextAlarmAt: null }) }));
  assert.equal(ctx.alarm, null);
  // Client messages: ping ok, commands refused.
  assert.equal(validateBrainClientMessage('{"type":"ping"}').ok, true);
  assert.equal(validateBrainClientMessage('{"type":"run","goal":"x"}').ok, false);
  const replies = [];
  await brain.webSocketMessage({ send: m => replies.push(JSON.parse(m)) },
    '{"type":"delete-everything"}');
  assert.match(replies[0].error, /receive-only/);
  // nextAlarmAt picks earliest enabled.
  assert.equal(nextAlarmAt([{ enabled: true, nextRunAt: new Date(at + 5000).toISOString() },
    { enabled: true, nextRunAt: new Date(at).toISOString() },
    { enabled: false, nextRunAt: new Date(at - 5000).toISOString() }]), at);
  assert.equal(sanitizeBrainEvent({ type: 'evil', label: 'a' }).type, 'system');
});

test('phase3 cookie auth: Strict same-origin, None cross-origin rollback, CSRF, 401', async () => {
  const same = new Request('https://nexus.example/api/auth/login',
    { headers: { Origin: 'https://nexus.example' } });
  assert.match(sessionCookie('nxs_x', 30, same), /HttpOnly; Secure; SameSite=Strict/);
  const cross = new Request('https://nexus-api.workers.dev/api/auth/login',
    { headers: { Origin: 'https://sonu-mj.github.io' } });
  assert.match(sessionCookie('nxs_x', 30, cross), /SameSite=None/);
  assert.match(clearSessionCookie(same), /SameSite=Strict/);
  // Cookie-only login omits token from body, sets Strict cookie same-origin.
  const login = await worker.fetch(req('/api/auth/login', 'POST',
    { adminToken: TOKEN }, { Origin: 'https://nexus.example', 'x-nexus-cookie-only': '1' }), env());
  assert.equal(login.status, 200);
  const body = await login.json();
  assert.equal(body.sessionToken, undefined);
  assert.match(login.headers.get('set-cookie') || '', /HttpOnly; Secure; SameSite=Strict/);
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  // Cookie GET works; mutation without CSRF header 403; with header 200.
  assert.equal((await worker.fetch(req('/api/auth/session', 'GET', undefined,
    { Cookie: cookie }), env())).status, 200);
  assert.equal((await worker.fetch(req('/api/memory', 'POST', { text: 'hi' },
    { Cookie: cookie }), env())).status, 403);
  assert.equal((await worker.fetch(req('/api/memory', 'POST', { text: 'hi phase3' },
    { Cookie: cookie, 'x-nexus-request': '1' }), env())).status, 200);
  // Fail-closed: no auth anywhere private.
  for (const p of ['/api/tasks', '/api/brain/ws', '/api/brain/status',
                   '/api/orchestration', '/api/approvals'])
    assert.equal((await worker.fetch(req(p), env())).status, 401, p);
  assert.equal((await worker.fetch(req('/chat', 'POST', { prompt: 'hi' }), env())).status, 401);
  // Brain status honest fallback when unbound; orchestration report Rs0.
  const brain = await (await worker.fetch(req('/api/brain/status', 'GET', undefined, auth), env())).json();
  assert.equal(brain.bound, false); assert.equal(brain.fallback, 'polling');
  const orch = await (await worker.fetch(req('/api/orchestration', 'GET', undefined, auth), env())).json();
  assert.equal(orch.aiGateway.unifiedBilling, false);
  assert.equal(orch.workflowBound, false);
});

test('phase3 task creation falls back inline without workflow binding', async () => {
  const r = await worker.fetch(req('/api/tasks', 'POST',
    { goal: 'answer question', simulate: { modelResponses: [{ action: 'final', text: 'done' }] } },
    auth), env());
  const j = await r.json();
  assert.equal(j.task.status, 'completed');
});

test('phase3 AI gateway guard: Unified Billing refused, own keys only', () => {
  const base = 'https://gateway.ai.cloudflare.com/v1/acct/nexus/{provider}';
  assert.equal(aiGatewayConfig({ AI_GATEWAY_ENABLED: '1', AI_GATEWAY_BASE_URL: base,
    AI_GATEWAY_UNIFIED_BILLING: '1' }).enabled, false);
  assert.equal(aiGatewayConfig({ AI_GATEWAY_ENABLED: '1', AI_GATEWAY_BASE_URL: base,
    AI_GATEWAY_REQUIRE_PROVIDER_CREDENTIALS: '0' }).enabled, false);
  assert.equal(aiGatewayConfig({ AI_GATEWAY_ENABLED: '1',
    AI_GATEWAY_BASE_URL: 'http://evil.example/{provider}' }).enabled, false);
  const on = { AI_GATEWAY_ENABLED: '1', AI_GATEWAY_BASE_URL: base };
  assert.equal(aiGatewayConfig(on).enabled, true);
  assert.equal(gatewayEndpoint('groq', 'https://api.groq.com/openai/v1/chat/completions', on),
    base.replace('{provider}', 'groq') + '/chat/completions');
  // Unsupported provider keeps direct free endpoint.
  assert.equal(gatewayEndpoint('gemini', 'https://generativelanguage.googleapis.com/x', on),
    'https://generativelanguage.googleapis.com/x');
  assert.equal(gatewayEndpoint('groq', 'https://api.groq.com/openai/v1/chat/completions', {}),
    'https://api.groq.com/openai/v1/chat/completions');
});

test('phase3 Pages proxy + wrangler config: no paid bindings', async () => {
  let seen = null;
  const out = await proxyToWorker({ request: new Request('https://nexus.pages.dev/api/tasks'),
    env: { API_WORKER: { fetch: async r => { seen = r.url;
      return new Response('{"ok":true}', { status: 200 }); } } } });
  assert.equal(out.status, 200); assert.match(seen, /\/api\/tasks/);
  const noBind = await proxyToWorker({ request: new Request('https://x/api/tasks'), env: {} });
  assert.equal(noBind.status, 503);
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.match(toml, /\[\[workflows\]\][\s\S]*class_name = "NexusAgentWorkflow"/);
  assert.match(toml, /name = "NEXUS_BRAIN", class_name = "NexusBrain"/);
  assert.match(toml, /new_sqlite_classes = \["NexusBrain"\]/);
  assert.match(toml, /AI_GATEWAY_UNIFIED_BILLING = "0"/);
  assert.doesNotMatch(toml, /\[\[(kv_namespaces|r2_buckets|queues|hyperdrive)\]\]|workers_paid\s*=\s*true/i);
  const pages = readFileSync(new URL('../wrangler.pages.toml', import.meta.url), 'utf8');
  assert.match(pages, /pages_build_output_dir = "\.\/dist-pages"/);
  assert.match(pages, /binding = "API_WORKER"/);
  const api = readFileSync(new URL('../api.js', import.meta.url), 'utf8');
  assert.doesNotMatch(api, /setItem\("nexus_session", data\.sessionToken\)/);
  // Zero-local: no stored session flag/token; volatile RAM + cookie only.
  assert.doesNotMatch(api, /nexus_session_present|localStorage\.|sessionStorage\./);
  assert.match(api, /probeSession/);
});
