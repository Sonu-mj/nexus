import test from 'node:test'; import assert from 'node:assert';
import worker, { TOOLS, runTool, personalContext, parseTier1SaveCommand } from '../worker-single.js';
const TOKEN='test-admin-token-123456';
const env=()=>({NEXUS_ADMIN_TOKEN:TOKEN,GEMINI_API_KEY:'x',GROQ_API_KEY:'x',OPENROUTER_API_KEY:'x',COHERE_API_KEY:'x',ZAI_API_KEY:'x',GIT_SHA:'abc123'});
const req=(path,method='GET',body,auth=true)=>new Request('https://nexus-api.crazzyjadu.workers.dev'+path,{method,headers:{'content-type':'application/json',...(auth?{Authorization:'Bearer '+TOKEN}:{})},body:body===undefined?undefined:JSON.stringify(body)});

test('v2 wiring: tool groups exposed',()=>{
  for(const n of ['owner_profile_read','owner_profile_write','entities_read','entities_write','schedule_status','schedule_create','google_calendar_read','gmail_draft_create','device_heartbeat_status','system_v2_status'])
    assert.ok(TOOLS.some(t=>t.name===n),n);
});
test('v2 wiring: Tier1 save command parse + chat deterministic persist',async()=>{
  assert.equal(parseTier1SaveCommand('Save this as my Tier-1 Core Profile: identity: student; priorities: NEXUS').patch.identity,'student');
  const out=await (await worker.fetch(req('/chat','POST',{prompt:'Save this as my Tier-1 Core Profile: identity: Jadhav Srinivas Maruti; priorities: NEXUS daily driver'}),env())).json();
  assert.equal(out.ok,true); assert.match(out.text,/Saved to Tier-1/);
  const ctx=await personalContext(env(),'hi');
  assert.equal(ctx.profileInjected,true); assert.match(ctx.prompt,/Jadhav Srinivas Maruti/);
});
test('v2 wiring: chat payload injects profile and tools (mocked provider)',async()=>{
  const seen=[]; const real=globalThis.fetch;
  globalThis.fetch=async(url,opt)=>{seen.push({url:String(url),body:JSON.parse(opt.body)});
    return {ok:true,status:200,headers:{get:()=>null},json:async()=>String(url).includes('generativelanguage')?{candidates:[{content:{parts:[{text:'hello answer'}]}}]}:{choices:[{message:{content:'hello answer'}}],message:{content:[{text:'hello answer'}]}}};};
  try{
    const out=await (await worker.fetch(req('/chat','POST',{prompt:'check my profile, schedule, calendar, gmail draft and device heartbeat'}),env())).json();
    assert.equal(out.ok,true); assert.equal(out.personalMemory.profileInjected,true);
    const payload=JSON.stringify(seen[0].body);
    assert.match(payload,/Jadhav Srinivas Maruti|Tier-1 Core Profile/);
    // Gemini has no tools field; OpenAI-compatible payloads must carry all groups.
    if(seen[0].body.tools) for(const n of ['owner_profile_read','schedule_create','google_calendar_read','gmail_draft_create','device_heartbeat_status'])
      assert.ok(seen[0].body.tools.some(t=>t.function.name===n),n);
    assert.ok(out.tools.includes('gmail_draft_create'));
  }finally{globalThis.fetch=real;}
});
test('v2 wiring: task payload/tools via scripted agent + status endpoint auth',async()=>{
  const unauth=await worker.fetch(req('/api/system/v2-status','GET',undefined,false),env());
  assert.equal(unauth.status,401);
  const st=await (await worker.fetch(req('/api/system/v2-status'),env())).json();
  assert.equal(st.ok,true); assert.equal(st.gitSha,'abc123');
  assert.equal(st.ownerProfile.populated,true);
  assert.ok(st.google.calendar.requiredScopes[0].includes('calendar.events'));
  assert.ok(Array.isArray(st.heartbeats.extension));
  const task=await (await worker.fetch(req('/api/tasks','POST',{goal:'Save this as my Tier-1 Core Profile: priorities: ship NEXUS'}),env())).json();
  assert.equal(task.task.status,'completed'); assert.match(task.task.result.text,/Saved to Tier-1/);
});
test('v2 wiring: google/device/schedule tools honest missing state',async()=>{
  const cal=await runTool(env(),'google_calendar_read',{});
  assert.equal(cal.ok,false); assert.match(cal.error,/calendar\.events/);
  const draft=await runTool(env(),'gmail_draft_create',{to:'a@example.com',subject:'x',body:'y'});
  assert.equal(draft.needsApproval,true); // approval before OAuth execution
  const hb=await runTool(env(),'device_heartbeat_status',{});
  assert.equal(hb.ok,true); assert.ok(Array.isArray(hb.extension));
  const sch=await runTool(env(),'schedule_status',{});
  assert.equal(sch.ok,true); assert.match(sch.alarm,/fallback|alarm/);
});
test('v2 self-check: chat deterministic exact states, no provider guess',async()=>{
  const real=globalThis.fetch; let calls=0;
  globalThis.fetch=async()=>{calls++; throw new Error('provider must not be called');};
  try{
    const out=await (await worker.fetch(req('/chat','POST',{prompt:'Run v2 live self-verification for all 4 subsystems: Memory & Critic Loop, Durable Workflow & Schedule, Google Workspace, Extension & Local Bridge'}),env())).json();
    assert.equal(calls,0); assert.equal(out.provider,'deterministic');
    assert.match(out.text,/Memory & Critic Loop \| (ready|accessible-empty)/);
    assert.match(out.text,/Durable Workflow & Schedule \| ready/);
    assert.match(out.text,/calendar\.events/); assert.match(out.text,/gmail\.readonly/);
    assert.match(out.text,/Extension .*not paired|Extension .*offline|Extension online/);
    assert.doesNotMatch(out.text,/Tier-1 Core Profile not accessible|NEXUS_BRAIN scheduler unavailable/);
    assert.equal(out.subsystemStatus.subsystems.length,4);
  }finally{globalThis.fetch=real;}
});
test('v2 self-check: task deterministic + stream chat',async()=>{
  const task=await (await worker.fetch(req('/api/tasks','POST',{goal:'Verify all 4 subsystems status table'}),env())).json();
  assert.equal(task.task.status,'completed');
  assert.equal(task.task.result.deterministic,'v2-self-check');
  assert.match(task.task.result.text,/oauth-not-configured|Google Workspace \| configured/);
  const res=await worker.fetch(req('/chat','POST',{prompt:'v2 subsystem self-check',stream:true}),env());
  const body=await res.text();
  assert.match(body,/deterministic backend v2 self-check/i);
  assert.match(body,/v2-self-check/);
});
