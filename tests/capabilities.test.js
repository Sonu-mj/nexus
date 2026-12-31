import test from 'node:test'; import assert from 'node:assert';
import worker, { CATALOG, rankModels } from '../worker-single.js';
import { capabilityFor, classifyComplexity, complexityAdjustment,
  sanitizeDriveQueuePayload, driveQueueDedupeKey, driveQueueRetry } from '../src/capabilities.js';

const env = { NEXUS_ADMIN_TOKEN:'test-admin-token-123456', GEMINI_API_KEY:'g', GROQ_API_KEY:'q',
  OPENROUTER_API_KEY:'o', COHERE_API_KEY:'c', ZAI_API_KEY:'z' };
const req = (path, body, method) => new Request('https://nexus-api.crazzyjadu.workers.dev'+path, {
  method: method || (body ? 'POST' : 'GET'),
  headers:{'content-type':'application/json', Authorization:'Bearer test-admin-token-123456', Origin:'https://sonu-mj.github.io'},
  body: body ? JSON.stringify(body) : undefined });

test('capability registry: every catalog model has all fields, Rs 0 quota', () => {
  for (const m of CATALOG) {
    const c = capabilityFor(m, { quota:'free tier', quotaReset:'daily' });
    for (const f of ['reasoning','coding','vision','toolCalling','contextWindow','speed','quality','tier','quotaCostClass'])
      assert.ok(c[f] !== undefined && c[f] !== null, m.model+' missing '+f);
    assert.equal(c.freeQuota.costRs, 0); assert.equal(c.freeQuota.verifiedFree, true);
    assert.equal(c.visionCapable, c.vision > 0);
    assert.ok(['cheap-fast','balanced','strongest'].includes(c.tier));
  }
  const strong = capabilityFor(CATALOG.find(m=>m.model==='openai/gpt-oss-120b'), {});
  assert.equal(strong.tier, 'strongest');
  const cheap = capabilityFor(CATALOG.find(m=>m.model==='gemini-3.5-flash-lite'), {});
  assert.equal(cheap.tier, 'cheap-fast'); assert.equal(cheap.quotaCostClass, 'low');
});

test('complexity classifier: simple vs complex', () => {
  assert.equal(classifyComplexity('translate hello to Hindi').complexity, 'simple');
  assert.equal(classifyComplexity('hi').complexity, 'simple');
  assert.equal(classifyComplexity('design a system architecture and compare trade-offs for scaling').complexity, 'complex');
  assert.equal(classifyComplexity('x'.repeat(2000)).complexity, 'complex');
  assert.equal(classifyComplexity('explain photosynthesis in detail please').complexity, 'standard');
  assert.equal(classifyComplexity('anything', 'complex').complexity, 'complex');
});

test('routing: simple picks cheap-fast, complex picks strongest (configured only)', () => {
  const simple = rankModels('fast', env, Date.now(), { complexity:'simple' }).filter(m=>m.keyConfigured && !m.cooldown);
  assert.equal(simple[0].capabilities.tier, 'cheap-fast', simple[0].provider+'/'+simple[0].model);
  const complex = rankModels('reasoning', env, Date.now(), { complexity:'complex' }).filter(m=>m.keyConfigured && !m.cooldown);
  assert.equal(complex[0].capabilities.tier, 'strongest', complex[0].provider+'/'+complex[0].model);
  assert.ok(complex[0].capabilities.quality >= 4.2);
  // adjustment direction checks
  const cheap = capabilityFor(CATALOG.find(m=>m.model==='gemini-3.5-flash-lite'), {});
  const strong = capabilityFor(CATALOG.find(m=>m.model==='openai/gpt-oss-120b'), {});
  assert.ok(complexityAdjustment(cheap,'simple') > complexityAdjustment(strong,'simple'));
  assert.ok(complexityAdjustment(strong,'complex') > complexityAdjustment(cheap,'complex'));
});

test('GET /models exposes capabilities, complexity, performance; prompt classifies', async () => {
  const out = await (await worker.fetch(req('/models?prompt=' + encodeURIComponent('translate hi to Hindi')), env)).json();
  assert.equal(out.ok, true); assert.equal(out.complexity, 'simple'); assert.equal(out.taskType, 'fast');
  assert.ok(out.ranked[0].capabilities.freeQuota.costRs === 0);
  assert.ok(out.ranked[0].performance && 'routingWeight' in out.ranked[0].performance);
  assert.ok(out.catalog.every(m => m.capabilities && m.capabilities.quality != null));
  const hard = await (await worker.fetch(req('/models?prompt=' + encodeURIComponent('design a system architecture, compare trade-offs')), env)).json();
  assert.equal(hard.complexity, 'complex');
});

test('user feedback records verified benchmark and moves routing weight', async () => {
  const before = await (await worker.fetch(req('/api/router/status'), env)).json();
  assert.equal(before.ok, true); assert.ok(before.tiers.strongest >= 1);
  let last;
  for (let i=0;i<10;i++)
    last = await (await worker.fetch(req('/api/router/feedback',
      { provider:'groq', model:'openai/gpt-oss-20b', taskType:'general', rating:5 }), env)).json();
  assert.equal(last.ok, true);
  assert.ok(last.performance[0].routingWeight > 0, JSON.stringify(last.performance));
  const bad = await worker.fetch(req('/api/router/feedback', { provider:'openrouter', model:'openai/gpt-5', rating:5 }), env);
  assert.equal(bad.status, 400); // paid/non-registry feedback refused
});

test('timeout falls back, sets cooldown, provider recovers after cooldown expiry', async () => {
  const realFetch = globalThis.fetch; let calls = 0;
  globalThis.fetch = async (url) => { calls++;
    if (calls === 1) { const e = new Error('provider timeout 30000ms'); e.name='AbortError'; throw e; }
    return { ok:true, status:200, headers:{get:()=>null},
      json: async () => String(url).includes('generativelanguage')
        ? { candidates:[{content:{parts:[{text:'recovered ok'}]}}] }
        : { choices:[{message:{content:'recovered ok'}}], message:{content:[{text:'recovered ok'}]} } };
  };
  try {
    const out = await (await worker.fetch(req('/chat', { prompt:'explain gravity simply for a school student please' }), env)).json();
    assert.equal(out.ok, true); assert.ok(calls >= 2);
    assert.ok(out.attempts.some(a => a.status === 'error' && a.cooldownUntil), JSON.stringify(out.attempts));
    assert.ok(out.complexity && out.routing.includes('Rs 0'));
    // recovery: ranking far in the future shows no cooldown for that model
    const future = rankModels('general', env, Date.now() + 2*3600_000, { complexity:'standard' });
    assert.ok(future.every(m => !m.cooldown));
  } finally { globalThis.fetch = realFetch; }
});

test('drive queue: sanitize, dedupe, backoff, secret refusal, deferred process', async () => {
  assert.throws(() => sanitizeDriveQueuePayload('upload', { name:'.env', contentBase64:'x' }), /secret-like/);
  const big = sanitizeDriveQueuePayload('upload', { name:'big.zip', contentBase64:'x'.repeat(300000) });
  assert.equal(big.needsPayload, true); assert.ok(!big.contentBase64);
  assert.equal(driveQueueDedupeKey('backup', {}, '2026-12-30'), 'backup:2026-12-30');
  assert.equal(driveQueueRetry(1, 0).nextRetryAt, new Date(3600_000).toISOString());
  assert.equal(driveQueueRetry(5).status, 'dead_letter');

  const noDrive = { ...env }; // no GOOGLE_DRIVE_* secrets: OAuth deferred/unconfigured
  const q1 = await worker.fetch(req('/api/drive/queue', { op:'backup', note:'test' }), noDrive);
  assert.equal(q1.status, 202); const q1b = await q1.json();
  assert.equal(q1b.queued, true); assert.equal(q1b.item.status, 'queued');
  const q2 = await (await worker.fetch(req('/api/drive/queue', { op:'backup' }), noDrive)).json();
  assert.equal(q2.deduped, true); // one queued backup per day
  const proc = await (await worker.fetch(req('/api/drive/queue/process', {}), noDrive)).json();
  assert.equal(proc.deferred, true); assert.equal(proc.processed, 0); // no attempts burned
  const list = await (await worker.fetch(req('/api/drive/queue'), noDrive)).json();
  assert.ok(list.items.some(i => i.op === 'backup' && i.status === 'queued' && i.attempts === 0));
  // backup run failure queues instead of dropping work
  const run = await worker.fetch(req('/api/backup/run', {}), noDrive);
  assert.equal(run.status, 202);
  const runBody = await run.json();
  assert.equal(runBody.queued, true); assert.equal(runBody.deferred, true);
});

test('drive queue force process bypasses backoff and clears stale error', async () => {
  const driveEnv = { ...env, GOOGLE_DRIVE_CLIENT_ID:'cid', GOOGLE_DRIVE_CLIENT_SECRET:'sec',
    GOOGLE_DRIVE_REFRESH_TOKEN:'rt', NEXUS_BACKUP_KEY:'backup-secret-123456' };
  const realFetch = globalThis.fetch;
  // First force attempt fails at token refresh -> backoff set
  globalThis.fetch = async () => ({ ok:false, status:400, headers:{get:()=>null},
    json: async () => ({ error:'invalid_grant' }), text: async () => '{"error":"invalid_grant"}' });
  try {
    const f1 = await (await worker.fetch(req('/api/drive/queue/process', { force:true }), driveEnv)).json();
    assert.ok(f1.processed >= 1, JSON.stringify(f1));
    const normal = await (await worker.fetch(req('/api/drive/queue/process', {}), driveEnv)).json();
    assert.equal(normal.processed, 0); // backoff respected without force
    // Now Google succeeds: token + dedupe search (none) + upload
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com')) return { ok:true, status:200, headers:{get:()=>null},
        json: async () => ({ access_token:'at', expires_in:3600 }) };
      if (u.includes('/upload/')) return { ok:true, status:200, headers:{get:()=>null},
        json: async () => ({ id:'file123', name:'nexus-backup.json.enc', size:'10' }) };
      return { ok:true, status:200, headers:{get:()=>null}, json: async () => ({ files: [] }) };
    };
    const f2 = await (await worker.fetch(req('/api/drive/queue/process', { force:true }), driveEnv)).json();
    assert.equal(f2.forced, true); assert.ok(f2.processed >= 1, JSON.stringify(f2));
    assert.ok(f2.results.some(r => r.op === 'backup' && r.status === 'done'), JSON.stringify(f2));
    const list = await (await worker.fetch(req('/api/drive/queue'), driveEnv)).json();
    const done = list.items.find(i => i.op === 'backup' && i.status === 'done');
    assert.ok(done && done.lastError === null && done.nextRetryAt === null, JSON.stringify(list.items));
  } finally { globalThis.fetch = realFetch; }
});
