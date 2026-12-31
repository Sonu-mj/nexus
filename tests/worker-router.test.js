import test from 'node:test'; import assert from 'node:assert';
import worker, { CATALOG, classifyTask, rankModels, assertFree } from '../worker-single.js';

const env = { NEXUS_ADMIN_TOKEN:'test-admin-token-123456', GEMINI_API_KEY:'g', GROQ_API_KEY:'q', OPENROUTER_API_KEY:'o', COHERE_API_KEY:'c', ZAI_API_KEY:'z' , FREEMODEL_API_KEY:'fm-test', NABH_API_KEY:'nabh-test' };
const req = (path, body) => new Request('https://nexus-api.crazzyjadu.workers.dev'+path, body
  ? { method:'POST', headers:{'content-type':'application/json', Authorization:'Bearer test-admin-token-123456', Origin:'https://sonu-mj.github.io'}, body: JSON.stringify(body) }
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
  assert.equal(h.providers.length, 16); // blaze removed
  assert.ok(h.providers.filter(p=>!['cloudflare','pollinations','aihorde','nvidia','nabh','meldport','dreamprompting','jamai','aclide','waterfall'].includes(p.id)).every(p => p.keyConfigured && p.models.length >= 2));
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
      taskType:'auto', simulate:{ rateLimitProviders:['gemini','groq','openrouter','cohere','nabh','cloudflare'] } // speed-first lane exhausted first,
    }), env);
    const out = await r.json();
    assert.equal(out.ok, true); assert.equal(out.provider, 'zai'); assert.equal(out.taskType, 'coding');
    assert.ok(out.attempts.some(a => a.status === 'rate_limited' && a.simulated));
    assert.equal(typeof out.latencyMs, 'number');
    // only zai got a real (mocked) HTTP call, with full conversation preserved
    assert.equal(seen.length, 1); assert.ok(seen[0].url.includes('z.ai'));
    assert.ok(seen[0].body.messages.length >= 4);
    assert.match(seen[0].body.messages[0].content, /You are NEXUS/); assert.doesNotMatch(seen[0].body.messages[0].content, /not populated yet/);
    assert.ok(seen[0].body.messages.some(m => m.content === 'first'));
    assert.ok(out.providerUsage.find(p => p.id === 'zai').models.some(m => m.usage.success >= 1));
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

import { isVerifiedFree, detectCapabilities, refreshRegistry, registryModels, CATALOG as CAT2 } from '../worker-single.js';
test('expanded registry: many free models, open-weight families, cloudflare included', () => {
  assert.ok(CAT2.length >= 35, 'seed catalog >=35, got '+CAT2.length);
  const fams = new Set(CAT2.map(m=>m.family).filter(Boolean));
  for (const f of ['Llama','Qwen','DeepSeek','Mistral','Gemma']) assert.ok(fams.has(f), f);
  assert.ok(CAT2.filter(m=>m.provider==='cloudflare').length >= 10);
  assert.ok(CAT2.every(m=>isVerifiedFree(m.provider,m.model)));
});
test('free evidence gate rejects paid patterns', () => {
  assert.equal(isVerifiedFree('openrouter','openai/gpt-5'), false);
  assert.equal(isVerifiedFree('openrouter','x/y:free'), true);
  assert.equal(isVerifiedFree('openrouter','x/y:free',{pricing:{prompt:'0',completion:'0'}}), true);
  assert.equal(isVerifiedFree('openrouter','x/y',{pricing:{prompt:'0',completion:'0'}}), false);
  assert.equal(isVerifiedFree('openrouter','x/y:free',{pricing:{prompt:'-1',completion:'-1'}}), false);
  assert.equal(isVerifiedFree('gemini','gemini-2.5-pro'), false);
  assert.equal(isVerifiedFree('gemini','gemini-2.5-flash'), false); // retired live 404 2026-12-30
  assert.equal(isVerifiedFree('gemini','gemini-3.5-flash-lite'), true);
  assert.equal(isVerifiedFree('gemini','gemini-3.8-flash-tts'), false);
  assert.equal(isVerifiedFree('zai','glm-4.6'), false);
  assert.equal(isVerifiedFree('zai','glm-4.7-flash'), true);
  assert.equal(isVerifiedFree('cloudflare','@cf/openai/gpt-oss-20b'), true);
  assert.equal(isVerifiedFree('cloudflare','@cf/baai/bge-large-en-v1.5'), false);
  assert.equal(isVerifiedFree('mistral','mistral-large'), false);
  assert.equal(isVerifiedFree('freemodel','deepseek-v4.1-flash-1017'), true);
  assert.equal(isVerifiedFree('freemodel','claude-sonnet-5'), false); // premium, upgrade_required on free plan
  assert.equal(isVerifiedFree('nabh','gpt-oss-20b'), true);
  assert.equal(isVerifiedFree('nabh','gpt-oss-120b'), false); // free plan is 20B only
  assert.equal(isVerifiedFree('nabh','openai/gpt-oss-20b'), false); // exact id only
  assert.equal(isVerifiedFree('meldport','mistral-medium-3.5:free'), true);
  assert.equal(isVerifiedFree('meldport','mistral-medium-3.5'), false); // paid wallet model blocked
  assert.equal(isVerifiedFree('meldport','gpt-6-luna:free',{pricing:{prompt:1,completion:1}}), false);
  assert.equal(isVerifiedFree('blaze','free/qwen3.8-27b'), false); // blaze removed 2026-12-31
  assert.equal(isVerifiedFree('blaze','claude-sonnet-5'), false); // paid id blocked
  assert.equal(isVerifiedFree('blaze','free/gpt-image-1.5'), false); // image model blocked
  assert.equal(isVerifiedFree('blaze','free/x',{tags:'paid'}), false);
  assert.equal(isVerifiedFree('dreamprompting','groq/openai/gpt-oss-120b'), true);
  assert.equal(isVerifiedFree('dreamprompting','auto'), false); // auto chain includes trial-credit routes
  assert.equal(isVerifiedFree('dreamprompting','openai/gpt-5'), false);
  assert.equal(isVerifiedFree('jamai','ellm/Qwen/Qwen3.6-35B-A3B'), true);
  assert.equal(isVerifiedFree('jamai','openai/gpt-4o-mini'), false); // third-party paid blocked
  assert.equal(isVerifiedFree('jamai','ellm/BAAI/bge-m3'), false); // embedding blocked
  assert.equal(isVerifiedFree('waterfall','waterfall/free-smart'), true);
  assert.equal(isVerifiedFree('waterfall','auto'), false); // bare auto not explicit free-only
  assert.equal(isVerifiedFree('waterfall','openai/gpt-5'), false); // paid id blocked
  assert.equal(isVerifiedFree('aclide','aclide'), true); // only documented routed id
  assert.equal(isVerifiedFree('aclide','claude-sonnet-5'), false); // other names 403/404 per docs
  assert.equal(isVerifiedFree('aclide','gpt-5'), false);
});
test('capability detection', () => {
  const c = detectCapabilities('cloudflare','@cf/qwen/qwen2.5-coder-32b-instruct');
  assert.equal(c.family,'Qwen'); assert.ok(c.scores.coding>=4); assert.equal(c.openWeight,true);
  assert.ok(detectCapabilities('groq','meta-llama/llama-4-scout-17b-16e-instruct').scores.vision>0);
});
test('discovery refresh filters free only, caches, workers AI chat works', async () => {
  const realFetch = globalThis.fetch; const calls=[];
  globalThis.fetch = async (url) => { calls.push(String(url));
    const u=String(url);
    const body = u.includes('openrouter') ? {data:[{id:'new/model-x:free',context_length:999000,architecture:{input_modalities:['text','image']}},{id:'openai/gpt-5',pricing:{prompt:'1',completion:'2'}}]}
      : u.includes('groq') ? {data:[{id:'openai/gpt-oss-120b',active:true,context_window:131072},{id:'llama-3.3-70b-versatile',active:true},{id:'whisper-large-v3',active:true}]}
      : u.includes('generativelanguage') ? {models:[{name:'models/gemini-3.6-flash',supportedGenerationMethods:['generateContent'],inputTokenLimit:1000000},{name:'models/gemini-3.6-pro',supportedGenerationMethods:['generateContent']}]}
      : u.includes('freemodel.in') ? {data:[{id:'glm-5.3-flash',context_length:1000000},{id:'claude-sonnet-5'}]}
      : u.includes('api.nabh.cloud') ? {data:[{id:'gpt-oss-20b',context_length:131072},{id:'gpt-oss-120b'}]}
      : {models:[{name:'command-new-2026',context_length:128000}]};
    return { ok:true, status:200, headers:{get:()=>null}, json: async()=>body };
  };
  try {
    const env2 = { ...env, AI:{ run: async (model)=>({ response:'workers ai ok via '+model }) } };
    const reg = await refreshRegistry(env2, true);
    const ids = reg.models.map(m=>m.provider+':'+m.model);
    assert.ok(ids.includes('openrouter:new/model-x:free'));
    assert.ok(!ids.includes('openrouter:openai/gpt-5'));
    assert.ok(ids.includes('gemini:gemini-3.6-flash') && !ids.some(i=>i.includes('gemini-3.6-pro')));
    assert.ok(!ids.some(i=>i.includes('whisper'))); assert.ok(!ids.some(i=>i.includes('llama-3.3-70b-versatile')));
    assert.ok(ids.includes('cohere:command-new-2026'));
    assert.ok(ids.includes('freemodel:glm-5.3-flash')); assert.ok(!ids.includes('freemodel:claude-sonnet-5')); assert.ok(calls.some(u=>u.includes('freemodel.in/v1/models')));
    assert.ok(ids.includes('nabh:gpt-oss-20b')); assert.ok(!ids.includes('nabh:gpt-oss-120b')); assert.ok(calls.some(u=>u.includes('api.nabh.cloud/v1/models')));
    const before=calls.length; await refreshRegistry(env2); assert.equal(calls.length,before,'cached');
    const m = await (await worker.fetch(req('/models?task=coding'), env2)).json();
    assert.ok(m.registry.total>=38); assert.ok(m.registry.disabledUnverified.length>=5);
    const h = await (await worker.fetch(req('/health'), env2)).json();
    assert.equal(h.providers.length,16) // blaze removed;
    assert.ok(h.providers.find(p=>p.id==='cloudflare').keyConfigured);
    const out = await (await worker.fetch(req('/chat',{prompt:'hi',model:'@cf/openai/gpt-oss-20b'}), env2)).json();
    assert.equal(out.ok,true); assert.equal(out.provider,'cloudflare'); assert.match(out.text,/workers ai ok/);
  } finally { globalThis.fetch = realFetch; }
});

test('aclide Responses adapter: exact model, input format, output_text, 402 quota fallback', async () => {
  const realFetch = globalThis.fetch; const seen = [];
  globalThis.fetch = async (url, opt) => { seen.push({ url: String(url), body: JSON.parse(opt.body) });
    if (String(url).includes('aclide.com/v1/responses'))
      return { ok:true, status:200, headers:{get:()=>null}, json: async()=>({ model:'aclide', output_text:'aclide ok', usage:{input_tokens:5,output_tokens:2} }) };
    return { ok:true, status:200, headers:{get:()=>null}, json: async()=>({ choices:[{message:{content:'other'}}] }) };
  };
  try {
    const r = await worker.fetch(req('/chat', { prompt:'hello aclide', model:'aclide' }), { ...env, ACLIDE_API_KEY:'test-key' });
    const out = await r.json();
    assert.equal(out.ok, true); assert.equal(out.provider, 'aclide'); assert.equal(out.text, 'aclide ok');
    assert.equal(seen.length, 1); assert.ok(seen[0].url.endsWith('/v1/responses'));
    assert.equal(seen[0].body.model, 'aclide'); assert.ok(Array.isArray(seen[0].body.input));
    assert.equal(seen[0].body.messages, undefined); // Responses, not Chat Completions
  } finally { globalThis.fetch = realFetch; }
});

test('dreamprompting temporarily disabled: no catalog/routing/discovery/call, secret+registry pending kept', async () => {
  assert.equal(CATALOG.some(m => m.provider === 'dreamprompting'), false);
  const env2 = { ...env }; env2['DREAMPROMPTING' + '_API_KEY'] = 'x';
  assert.equal(rankModels('general', env2).some(m => m.provider === 'dreamprompting'), false);
  assert.equal(isVerifiedFree('dreamprompting','groq/openai/gpt-oss-20b'), true); // free evidence kept for re-enable
  const calls = []; const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => { calls.push(String(url));
    return { ok:true, status:200, headers:{get:()=>null}, json: async()=>({data:[]}) }; };
  try {
    const reg = await refreshRegistry(env2, true);
    assert.equal(reg.models.some(m => m.provider === 'dreamprompting'), false);
    assert.equal(calls.some(u => u.includes('dreamprompting.com')), false);
    const h = await (await worker.fetch(req('/health'), env2)).json();
    const dp = h.providers.find(x => x.id === 'dreamprompting');
    assert.equal(dp.disabled, true); assert.equal(dp.health, 'disabled');
    assert.equal(dp.modelCount, 0); assert.deepEqual(dp.models, []);
    assert.equal(dp.secretConfigured, true); assert.equal(dp.keyConfigured, false);
    assert.match(dp.connection, /disabled temporarily/);
    const r = await worker.fetch(req('/api/router/test',
      { provider:'dreamprompting', model:'groq/openai/gpt-oss-20b' }),
      env2);
    const out = await r.json();
    assert.equal(r.status, 503); assert.equal(out.ok, false);
    assert.match(out.error, /temporarily disabled/); assert.deepEqual(out.attempts, []);
    assert.equal(calls.some(u => u.includes('dreamprompting.com')), false);
    assert.ok(!JSON.stringify(out).includes('test-dream-key'));
  } finally { globalThis.fetch = realFetch; }
});
test('explicit provider test failure is not disguised by fallback', async () => {
  const calls = []; const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => { const u = String(url);
    if (u.includes('/models')) return { ok:true, status:200, headers:{get:()=>null}, json: async()=>({data:[]}) };
    calls.push(u);
    return { ok:false, status:429, headers:{get:()=>'60'}, json: async()=>({error:{message:'rate limited'}}) }; };
  try {
    const r = await worker.fetch(req('/api/router/test', { provider:'aclide', model:'aclide' }),
      { ...env, ACLIDE_API_KEY:'test-aclide-key' });
    const out = await r.json();
    assert.equal(out.ok, false); assert.equal(out.fallback, false);
    assert.equal(out.provider, 'aclide'); assert.equal(out.model, 'aclide');
    assert.ok(out.error); assert.equal(out.attempts.length, 1);
    assert.equal(calls.length, 1); assert.ok(calls[0].includes('aclide.com'));
    assert.ok(!JSON.stringify(out).includes('test-aclide-key'));
  } finally { globalThis.fetch = realFetch; }
});
test('explicit provider test is auth-only and free-gated', async () => {
  const unauth = await worker.fetch(new Request('https://nexus-api.crazzyjadu.workers.dev/api/router/test',
    { method:'POST', headers:{'content-type':'application/json', Origin:'https://sonu-mj.github.io'},
      body: JSON.stringify({provider:'aclide',model:'aclide'}) }), env);
  assert.equal(unauth.status, 401);
  const h = await (await worker.fetch(req('/health?compact=1'), env)).json();
  assert.equal(h.features.routerTest, true); // deploy marker: live health proves route build
  const paid = await worker.fetch(req('/api/router/test', { provider:'openrouter', model:'openai/gpt-5' }), env);
  assert.equal(paid.status, 400);
  assert.match((await paid.json()).error, /zero-cost guard/);
});

test('explicit waterfall test: free-smart only, one call, no fallback', async () => {
  const calls=[]; const realFetch=globalThis.fetch;
  globalThis.fetch=async(url,opt)=>{const u=String(url);
    if(u.includes('/models')) return {ok:true,status:200,headers:{get:()=>null},json:async()=>({data:[{id:'waterfall/free-smart'},{id:'openai/gpt-5'}]})};
    calls.push({u,body:JSON.parse(opt.body)});
    return {ok:true,status:200,headers:{get:()=>null},json:async()=>({model:'waterfall/free-smart',choices:[{message:{content:'NEXUS OK'}}],usage:{total_tokens:5}})};};
  try{
    const reg=await refreshRegistry({...env,WATERFALL_API_KEY:'test-waterfall-key'},true);
    const ids=reg.models.filter(m=>m.provider==='waterfall').map(m=>m.model);
    assert.deepEqual(ids,['waterfall/free-smart']); // discovery gate drops paid ids
    const r=await worker.fetch(req('/api/router/test',{provider:'waterfall',model:'waterfall/free-smart'}),{...env,WATERFALL_API_KEY:'test-waterfall-key'});
    const out=await r.json();
    assert.equal(out.ok,true); assert.equal(out.provider,'waterfall'); assert.equal(out.text,'NEXUS OK');
    assert.equal(calls.length,1); assert.ok(calls[0].u.includes('api.getwaterfall.org/v1/chat/completions'));
    assert.equal(calls[0].body.model,'waterfall/free-smart');
    assert.ok(!JSON.stringify(out).includes('test-waterfall-key'));
  } finally { globalThis.fetch=realFetch; }
});
