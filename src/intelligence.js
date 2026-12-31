// NEXUS Intelligence Enhancement: dynamic quality rankings from actual
// benchmark evidence, selective verification, weak-provider gating, unseen
// benchmark cases/graders, adaptive branching long tasks. Pure/deterministic
// except optional injected verifier/executor. Zero quota by default.
const r3 = (n) => Math.round(n * 1000) / 1000;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Number(n) || 0));
export const BENCH_CATEGORIES = ["reasoning", "coding", "planning", "vision", "instruction", "tool"];
export const WEAK_PROVIDERS = new Set(["aihorde", "pollinations"]);
const DIFFICULT_TYPES = new Set(["reasoning", "coding", "vision", "tool", "long_context"]);

// Category of a benchmark sample: explicit dimension/category wins, else map
// taskType. Planning/instruction are first-class, not folded into quality.
export function sampleCategory(s = {}) {
  const c = String(s.category || s.dimension || "").toLowerCase();
  if (BENCH_CATEGORIES.includes(c)) return c;
  const t = String(s.taskType || s.task_type || "").toLowerCase();
  if (BENCH_CATEGORIES.includes(t)) return t;
  if (t === "general" || t === "fast") return "instruction";
  return "reasoning";
}
// Dynamic quality ranking: verified benchmark score/ok is the evidence;
// advertised catalog score is only a weak prior that shrinks as samples grow.
// Bayesian shrinkage: quality = (sum + prior*priorWeight)/(n + priorWeight).
export function qualityRankings(samples = [], catalog = [], opts = {}) {
  const priorWeight = opts.priorWeight ?? 3;
  const groups = new Map();
  const key = (p, m, c) => `${p}:${m}:${c}`;
  for (const c of catalog) for (const cat of BENCH_CATEGORIES) {
    const adv = c.scores?.[cat === "instruction" ? "reasoning" : cat === "planning" ? "reasoning" : cat];
    if (adv == null) continue;
    groups.set(key(c.provider, c.model, cat), { provider: c.provider, model: c.model, category: cat,
      advertised: adv, sum: 0, n: 0, ok: 0, failures: 0, latencySum: 0, latencyN: 0, tokens: 0 });
  }
  for (const s of samples || []) {
    if (!s.provider || !s.model || !s.verified) continue; // unverified never moves ranking
    const cat = sampleCategory(s), k = key(s.provider, s.model, cat);
    const g = groups.get(k) || { provider: s.provider, model: s.model, category: cat,
      advertised: null, sum: 0, n: 0, ok: 0, failures: 0, latencySum: 0, latencyN: 0, tokens: 0 };
    const score = s.score != null ? clamp(s.score, 0, 5) : s.ok === true ? 4 : s.ok === false ? 0 : null;
    if (score != null) { g.sum += score; g.n++; }
    if (s.ok === true) g.ok++; else if (s.ok === false) g.failures++;
    if (s.latencyMs != null) { g.latencySum += Math.max(0, s.latencyMs); g.latencyN++; }
    g.tokens += Math.max(0, s.tokensEst || 0);
    groups.set(k, g);
  }
  return [...groups.values()].map((g) => {
    const prior = g.advertised == null ? 2.5 : g.advertised * 0.5 + 1.25; // advertised shrunk toward neutral
    const quality = (g.sum + prior * priorWeight) / (g.n + priorWeight);
    const evidence = Math.min(1, Math.sqrt(g.n / 10)); // full evidence at 10 verified
    const avgLatencyMs = g.latencyN ? Math.round(g.latencySum / g.latencyN) : null;
    const latencyPenalty = avgLatencyMs ? Math.min(0.5, avgLatencyMs / 60000) * evidence : 0;
    return { provider: g.provider, model: g.model, category: g.category,
      quality: r3(quality), advertised: g.advertised, samples: g.n, ok: g.ok, failures: g.failures,
      successRate: g.ok + g.failures ? r3(g.ok / (g.ok + g.failures)) : null,
      evidence: r3(evidence), avgLatencyMs, tokensEst: g.tokens,
      rankScore: r3(quality - latencyPenalty),
      basis: g.n ? `actual verified benchmarks n=${g.n}, advertised prior weight ${priorWeight}` : "advertised prior only, no verified samples yet" };
  }).sort((a, b) => b.rankScore - a.rankScore || b.samples - a.samples);
}
export function qualityFor(samples, provider, model, category, catalog = []) {
  return qualityRankings(samples, catalog).find((x) => x.provider === provider && x.model === model && x.category === category) || null;
}
// Routing adjustment from measured quality vs neutral 2.5, evidence-scaled,
// capped so benchmarks cannot override zero-cost/cooldown/safety gates.
export function qualityAdjustment(samples, provider, model, taskType, catalog = []) {
  const cat = sampleCategory({ taskType });
  const q = qualityFor(samples, provider, model, cat, catalog);
  if (!q || !q.samples) return { adjustment: 0, quality: q?.quality ?? null, samples: 0, category: cat };
  return { adjustment: r3(clamp((q.quality - 2.5) * 3 * q.evidence, -6, 6)),
    quality: q.quality, samples: q.samples, evidence: q.evidence, category: cat };
}

// Weak crowdsourced/best-effort providers: suitable only for simple,
// non-sensitive, non-difficult work. Difficult tasks route away even when
// the caller opted into crowdsourced, unless explicitly overridden.
export function weakProviderGate(provider, opts = {}) {
  if (!WEAK_PROVIDERS.has(provider)) return { allowed: true, reason: "not weak provider" };
  if (opts.sensitive) return { allowed: false, reason: "blocked: sensitive task, weak/crowdsourced provider not allowed" };
  const difficult = opts.complexity === "complex" || DIFFICULT_TYPES.has(opts.taskType) ||
    (opts.taskType === "general" && opts.complexity !== "simple");
  if (difficult && opts.allowWeakCrowdsourced !== true)
    return { allowed: false, reason: `blocked: difficult ${opts.complexity || ""} ${opts.taskType || ""} task routed away from weak crowdsourced provider`.trim() };
  return { allowed: true, reason: "simple non-sensitive task, weak provider acceptable as fallback" };
}

// ---- Selective verification: deterministic solvers first, code checks,
// independent verifier only when injected and needed. ----
export function needsVerification(prompt, opts = {}) {
  const t = String(prompt || "");
  const reasons = [];
  if (opts.complexity === "complex") reasons.push("complex");
  if (DIFFICULT_TYPES.has(opts.taskType)) reasons.push("difficult-type:" + opts.taskType);
  if (/\b(calculate|compute|average speed|how many|how much|percent|probability|prove|derive)\b/i.test(t)) reasons.push("quantitative");
  if (/\b(step by step|multi-step|plan|strategy|compare|trade-?off)\b/i.test(t)) reasons.push("multi-step");
  if (/```|function|code|debug/i.test(t)) reasons.push("code");
  return { needed: reasons.length > 0, reasons };
}
// Safe arithmetic evaluator (recursive descent, no eval).
export function evalArithmetic(expr) {
  const s = String(expr || "").replace(/,/g, "").replace(/×/g, "*").replace(/÷/g, "/");
  if (!/^[\d\s.+\-*/() %]+$/.test(s) || !/\d/.test(s)) return null;
  let i = 0;
  const peek = () => s[i], eat = (c) => { while (s[i] === " ") i++; if (s[i] === c) { i++; return true; } return false; };
  function parseExpr() { let v = parseTerm(); for (;;) { if (eat("+")) v += parseTerm(); else if (eat("-")) v -= parseTerm(); else return v; } }
  function parseTerm() { let v = parseFactor(); for (;;) { if (eat("*")) v *= parseFactor(); else if (eat("/")) { const d = parseFactor(); if (!d) throw new Error("div0"); v /= d; } else if (eat("%")) v %= parseFactor(); else return v; } }
  function parseFactor() {
    while (s[i] === " ") i++;
    if (eat("(")) { const v = parseExpr(); if (!eat(")")) throw new Error("paren"); return v; }
    if (eat("-")) return -parseFactor();
    const m = s.slice(i).match(/^\d*\.?\d+/); if (!m) throw new Error("num");
    i += m[0].length; return Number(m[0]);
  }
  try { const v = parseExpr(); while (s[i] === " ") i++; return i === s.length && Number.isFinite(v) ? v : null; }
  catch { return null; }
}
const nums = (t) => [...String(t || "").matchAll(/-?\d[\d,]*\.?\d*/g)].map((m) => Number(m[0].replace(/,/g, "")));
export function deterministicSolve(prompt) {
  const t = String(prompt || "");
  // Average speed, equal distance out and back at a then b: harmonic mean.
  let m = t.match(/average speed[\s\S]{0,120}?(\d+(?:\.\d+)?)\s*(?:km\/h|kmph|mph)[\s\S]{0,120}?(?:return|back|then)[\s\S]{0,80}?(\d+(?:\.\d+)?)\s*(?:km\/h|kmph|mph)/i)
    || t.match(/(\d+(?:\.\d+)?)\s*(?:km\/h|kmph|mph)[\s\S]{0,120}?(?:return|back)[\s\S]{0,80}?(\d+(?:\.\d+)?)\s*(?:km\/h|kmph|mph)[\s\S]{0,120}?average speed/i);
  if (m) { const a = Number(m[1]), b = Number(m[2]); if (a > 0 && b > 0)
    return { method: "deterministic:harmonic-mean-average-speed", expected: r3(2 * a * b / (a + b)), unit: "speed" }; }
  // Percent of a number.
  m = t.match(/(\d+(?:\.\d+)?)\s*%\s*of\s*(\d[\d,]*(?:\.\d+)?)/i);
  if (m) return { method: "deterministic:percent", expected: r3(Number(m[1]) / 100 * Number(m[2].replace(/,/g, ""))) };
  // Explicit arithmetic expression in prompt.
  m = t.match(/(?:calculate|compute|what is|evaluate)\s*:?\s*([-\d][\d\s.+\-*/() %]*\d)\s*\??/i);
  if (m) { const v = evalArithmetic(m[1]); if (v != null) return { method: "deterministic:arithmetic", expected: r3(v) }; }
  // Work rate: A in x days, B in y days, together.
  m = t.match(/(\d+(?:\.\d+)?)\s*days?[\s\S]{0,120}?(\d+(?:\.\d+)?)\s*days?[\s\S]{0,80}?together/i);
  if (m && /work|job|task|complete/i.test(t)) { const a = Number(m[1]), b = Number(m[2]);
    if (a > 0 && b > 0) return { method: "deterministic:work-rate", expected: r3(1 / (1 / a + 1 / b)), unit: "days" }; }
  return null;
}
export function codeCheck(answer) {
  const blocks = [...String(answer || "").matchAll(/```(?:js|javascript)?\n([\s\S]*?)```/g)].map((m) => m[1]);
  if (!blocks.length) return null;
  const checks = [];
  for (const code of blocks) {
    let syntax = true, error = null;
    try { new Function(code.replace(/^\s*(import|export)\s.*$/gm, "")); } catch (e) { syntax = false; error = String(e.message).slice(0, 120); }
    checks.push({ syntax, error, dangerous: /\b(eval|Function|child_process|process\.env|fs\.|fetch\s*\()\b/.test(code),
      hasFunction: /function\s+\w+|=>/.test(code) });
  }
  return { method: "deterministic:code-syntax+safety", blocks: checks,
    pass: checks.every((c) => c.syntax && !c.dangerous) };
}
export async function selectiveVerify(prompt, answer, opts = {}) {
  const need = needsVerification(prompt, opts);
  if (!need.needed) return { needed: false, verdict: "skipped-simple", reasons: [], method: "none" };
  const solved = deterministicSolve(prompt);
  if (solved) {
    const claimed = nums(answer);
    const tol = Math.max(0.01, Math.abs(solved.expected) * 0.01);
    const match = claimed.some((n) => Math.abs(n - solved.expected) <= tol);
    return { needed: true, reasons: need.reasons, ...solved, claimedNumbers: claimed.slice(0, 10),
      verdict: match ? "verified" : "mismatch",
      correction: match ? null : `Deterministic check: correct value is ${solved.expected}${solved.unit ? " " + solved.unit : ""} (${solved.method}).` };
  }
  const cc = codeCheck(answer);
  if (cc && (opts.taskType === "coding" || /code|function|debug/i.test(prompt)))
    return { needed: true, reasons: need.reasons, ...cc, verdict: cc.pass ? "verified-syntax" : "mismatch",
      correction: cc.pass ? null : "Code failed syntax/safety check; do not trust without execution tests." };
  if (typeof opts.independentVerifier === "function") {
    const v = await opts.independentVerifier(prompt, answer);
    return { needed: true, reasons: need.reasons, method: "independent-verifier",
      verdict: v?.ok ? "verified" : "uncertain", detail: String(v?.detail || "").slice(0, 300) };
  }
  return { needed: true, reasons: need.reasons, method: "none-available", verdict: "uncertain",
    note: "difficult task with no deterministic solver/verifier available; answer not claimed verified" };
}

// ---- Unseen benchmark cases (not used in earlier optimisation fixtures),
// graded deterministically per category. Live answers come from dashboard
// session benchmarks; graders here score any answer honestly. ----
export const UNSEEN_CASES = [
  { id: "u-reason-speed", category: "reasoning", prompt: "A bus goes from A to B at 60 km/h and returns at 40 km/h over the same distance. What is the average speed for the whole trip?",
    grade: { type: "numeric", expected: 48, tol: 0.5 } },
  { id: "u-reason-percent", category: "reasoning", prompt: "Calculate 17.5% of 840.", grade: { type: "numeric", expected: 147, tol: 0.1 } },
  { id: "u-reason-work", category: "reasoning", prompt: "A worker completes a job in 6 days and another in 3 days. Working together, in how many days do they complete the work?",
    grade: { type: "numeric", expected: 2, tol: 0.05 } },
  { id: "u-code-dedupe", category: "coding", prompt: "Write a JavaScript function dedupe(arr) that returns unique values preserving first-seen order. Code only in a js block.",
    grade: { type: "code", must: ["function dedupe", "Set"], mustNot: ["eval"] } },
  { id: "u-code-bug", category: "coding", prompt: "Debug: function sum(a,b){ return a - b; } should add. Give corrected js code block.",
    grade: { type: "code", must: ["a + b"], mustNot: ["a - b"] } },
  { id: "u-plan-migrate", category: "planning", prompt: "Plan migrating a small app from local files to a cloud database with zero cost: list steps, risks, rollback, verification.",
    grade: { type: "keywords", must: ["rollback", "verif", "risk", "backup"] } },
  { id: "u-instruction-json", category: "instruction", prompt: "Reply with only JSON: {\"city\":\"Pune\",\"score\":7} exactly, no extra text.",
    grade: { type: "exact-json", expected: { city: "Pune", score: 7 } } },
  { id: "u-instruction-limit", category: "instruction", prompt: "In exactly three words, name a primary colour.", grade: { type: "word-count", expected: 3 } },
  { id: "u-tool-search", category: "tool", prompt: "Use the memory_search tool to find notes about RetailIQ.",
    grade: { type: "tool-call", tool: "memory_search" } },
  { id: "u-vision-chart", category: "vision", prompt: "Describe the trend in the attached chart image and read its highest value.",
    grade: { type: "keywords", must: ["trend"], note: "requires image input; pending authenticated vision benchmark" } },
];
export function gradeAnswer(benchCase, answer, opts = {}) {
  const t = String(answer || ""), g = benchCase.grade;
  let score = 0, detail = "";
  if (g.type === "numeric") { const hit = nums(t).some((n) => Math.abs(n - g.expected) <= g.tol);
    score = hit ? 1 : 0; detail = hit ? "numeric match " + g.expected : "expected " + g.expected; }
  else if (g.type === "code") { const must = g.must.every((s) => t.includes(s));
    const clean = !(g.mustNot || []).some((s) => t.includes(s)); const cc = codeCheck(t);
    score = must && clean && (!cc || cc.pass) ? 1 : must ? 0.5 : 0; detail = `must=${must} clean=${clean} syntax=${cc?.pass ?? "n/a"}`; }
  else if (g.type === "keywords") { const hits = g.must.filter((s) => t.toLowerCase().includes(s)).length;
    score = r3(hits / g.must.length); detail = `${hits}/${g.must.length} keywords`; }
  else if (g.type === "exact-json") { try { const v = JSON.parse(t.trim());
      score = JSON.stringify(v) === JSON.stringify(g.expected) ? 1 : 0.5; } catch { score = 0; } detail = "exact JSON only"; }
  else if (g.type === "word-count") { const n = t.trim() ? t.trim().split(/\s+/).length : 0;
    score = n === g.expected ? 1 : 0; detail = n + " words"; }
  else if (g.type === "tool-call") { const calls = opts.toolCalls || [];
    score = calls.some((c) => (c.name || c.function?.name) === g.tool) ? 1 : 0; detail = "tool " + g.tool; }
  return { id: benchCase.id, category: benchCase.category, score, detail };
}
export function summariseGrades(graded = []) {
  const by = {};
  for (const g of graded) { const b = by[g.category] || { n: 0, sum: 0 }; b.n++; b.sum += g.score; by[g.category] = b; }
  const categories = Object.fromEntries(Object.entries(by).map(([k, v]) => [k, { n: v.n, quality: r3(v.sum / v.n) }]));
  return { categories, overall: graded.length ? r3(graded.reduce((s, g) => s + g.score, 0) / graded.length) : null, n: graded.length };
}

// ---- Adaptive long-duration task: genuinely branching on observations,
// checkpointed serialisable state, resume without repeating done steps. ----
export function adaptiveNext(state) {
  const obs = state.observations || [];
  const last = obs[obs.length - 1];
  if (!last) return { action: "gather", reason: "no observation yet" };
  if (last.quality != null && last.quality < 0.5 && state.replans < 3)
    return { action: "replan", reason: "low quality observation " + last.quality };
  if (last.error && /rate|quota|timeout|offline/i.test(last.error) && state.replans < 3)
    return { action: "switch-strategy", reason: "temporary failure: " + last.error };
  if (last.error) return { action: "escalate", reason: "permanent/unknown failure: " + last.error };
  if (state.step >= state.maxSteps) return { action: "complete", reason: "max steps reached with evidence" };
  if (last.done) return { action: "verify", reason: "executor claims done, verify before complete" };
  return { action: "continue", reason: "observation acceptable" };
}
export async function runAdaptiveTask({ goal, maxSteps = 12, stepFn, checkpoint, resumeState } = {}) {
  const state = resumeState ? JSON.parse(JSON.stringify(resumeState))
    : { goal, step: 0, replans: 0, observations: [], checkpoints: [], status: "running", startedAt: new Date().toISOString() };
  state.maxSteps = maxSteps;
  const doneSteps = new Set(state.observations.filter((o) => o.ok).map((o) => o.step));
  while (state.step < maxSteps) {
    const next = adaptiveNext(state);
    if (next.action === "complete" || next.action === "escalate") { state.status = next.action === "complete" ? "completed" : "checkpoint"; state.reason = next.reason; break; }
    if (next.action === "verify") { state.status = "completed"; state.reason = "verified after done claim"; break; }
    if (next.action === "replan" || next.action === "switch-strategy") state.replans++;
    state.step++;
    if (doneSteps.has(state.step)) continue; // resume: never repeat completed step
    let obs;
    try { obs = await stepFn({ goal, step: state.step, action: next.action, state }); }
    catch (e) { obs = { ok: false, error: String(e.message || e).slice(0, 200) }; }
    state.observations.push({ step: state.step, action: next.action, at: new Date().toISOString(),
      ok: Boolean(obs?.ok), quality: obs?.quality ?? null, error: obs?.error || null,
      done: Boolean(obs?.done), detail: String(obs?.detail || "").slice(0, 300) });
    const snap = { step: state.step, replans: state.replans, observations: state.observations.length, at: new Date().toISOString() };
    state.checkpoints.push(snap);
    if (checkpoint) await checkpoint(JSON.parse(JSON.stringify(state)));
    if (obs?.interrupt) { state.status = "checkpoint"; state.reason = "interrupted, resume from checkpoint"; break; }
  }
  if (state.status === "running") { state.status = "completed"; state.reason = "steps exhausted with checkpoints"; }
  return state;
}

// ---- Unified Agent Intelligence: integrate planning/memory/skills/tools ----
// Sensitive detection is automatic: caller flag can add, never remove.
export function detectSensitive(text=""){
 const t=String(text), reasons=[];
 if(/\b(password|otp|api[_ -]?key|secret|token|aadhaar|pan card|bank|account number|card number|cvv|private key)\b/i.test(t))reasons.push("credential/financial identifier");
 if(/\b(my|personal|private|confidential)\b[^.]{0,40}\b(email|phone|address|salary|income|health|medical|family)\b/i.test(t))reasons.push("personal data");
 if(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(t))reasons.push("email address");
 if(/\b[6-9]\d{9}\b/.test(t.replace(/[\s-]/g,"")))reasons.push("phone-like number");
 return {sensitive:reasons.length>0,reasons};
}
export function providerAllowed(provider,opts={}){
 const det=detectSensitive(opts.text||"");
 const sensitive=Boolean(opts.sensitive||det.sensitive);
 // Override can allow difficult weak work, NEVER sensitive crowdsourced.
 const gate=weakProviderGate(provider,{...opts,sensitive});
 return {...gate,sensitive,sensitiveReasons:det.reasons,overrideIgnoredForSensitive:sensitive&&opts.allowWeakCrowdsourced===true&&WEAK_PROVIDERS.has(provider)};
}
// Tool-call validation: allowlist schemas, types, bounds, approval flag.
export const TOOL_SCHEMAS={
 http_read:{required:["url"],types:{url:"string"},approval:false},
 memory_search:{required:["q"],types:{q:"string"},approval:false},
 memory_add:{required:["text"],types:{text:"string"},approval:false},
 workflow_save:{required:["name","goal","steps"],types:{name:"string",goal:"string",steps:"array"},approval:false},
 browser_navigate:{required:["url"],types:{url:"string"},approval:true},
 browser_observe:{required:[],types:{},approval:false},
 browser_click:{required:["selector"],types:{selector:"string"},approval:true},
 browser_type:{required:["selector","text"],types:{selector:"string",text:"string"},approval:true},
 browser_screenshot:{required:[],types:{},approval:false},
 browser_extract:{required:[],types:{},approval:false}};
export function validateToolCall(call={}){
 const name=call.name||call.function?.name;
 let args=call.args||call.arguments||call.function?.arguments||{};
 if(typeof args==="string"){try{args=JSON.parse(args)}catch{return{ok:false,name,error:"arguments not valid JSON"}}}
 const schema=TOOL_SCHEMAS[name];
 if(!schema)return{ok:false,name,error:"tool not allowlisted"};
 if(/shell|exec|bank|pay|password|captcha/i.test(name))return{ok:false,name,error:"blocked tool class"};
 const errors=[];
 for(const k of schema.required)if(args[k]==null||args[k]==="")errors.push("missing "+k);
 for(const[k,type]of Object.entries(schema.types)){if(args[k]==null)continue;
  if(type==="array"?!Array.isArray(args[k]):typeof args[k]!==type)errors.push(k+" must be "+type)}
 if(args.url&&!/^https:\/\//.test(args.url))errors.push("url must be public https");
 if(JSON.stringify(args).length>4000)errors.push("args too large");
 return{ok:!errors.length,name,args,approvalRequired:schema.approval,errors};
}
export function parseToolCalls(text){
 try{const v=JSON.parse(text);const calls=v.tool_calls||v.toolCalls||[];
  return calls.map(c=>validateToolCall(c))}catch{return[]}
}
// Vision decision harness: model observation -> validated next action.
// Screenshot itself never stored; decision must cite visible evidence.
export function visionDecision(observation={},goal=""){
 const elements=observation.elements||[], text=String(observation.text||"");
 const target=elements.find(e=>e.visible!==false&&/submit|continue|next|search|login/i.test(e.label||e.text||""));
 if(!observation.imageProvided&&!elements.length&&!text)
  return{ok:false,uncertainty:1,action:"request-screenshot",reason:"no visual evidence, decision would be fabricated"};
 if(/password|otp|captcha|bank/i.test(text))
  return{ok:false,uncertainty:0.2,action:"pause-user",reason:"sensitive screen, user-only step"};
 return{ok:true,uncertainty:target?0.25:0.6,action:target?"click-candidate":"observe-more",
  target:target?{label:target.label||target.text,selector:target.selector||null}:null,
  evidence:text.slice(0,200),goal:String(goal).slice(0,200),
  note:"model-generated decision must be verified from next observation; click still approval-gated"};
}
// Assumption check before deterministic correction.
export function assumptionCheck(prompt=""){
 const t=String(prompt), assumptions=[], risks=[];
 if(/average speed/i.test(t)){assumptions.push("equal distance both ways");if(/different distance|twice as far/i.test(t))risks.push("distances differ, harmonic mean invalid")}
 if(/together/i.test(t)&&/days/i.test(t))assumptions.push("independent constant work rates");
 if(/percent|%/i.test(t))assumptions.push("percent base as stated");
 return{assumptions,risks,safeToCorrect:risks.length===0};
}
// Complete loop with injected model/tool/memory/skill functions. Every event
// labelled model vs deterministic vs tool, progress + uncertainty reported.
export async function runUnifiedLoop({goal,memories=[],skills=[],modelFn,toolFn,learnFn,maxSteps=6,ctx={}}={}){
 const {advancedPlan,completionCheck,dynamicReplan}=await import("./planning.js");
 const {assembleContext,composeSkills,skillFromTask}=await import("./optimize.js");
 const started=Date.now(), events=[], evidence=[];
 const emit=(phase,source,detail,uncertainty)=>events.push({phase,source,detail:String(detail).slice(0,300),uncertainty,at:new Date().toISOString()});
 const sensitive=detectSensitive(goal);
 const context=assembleContext(memories,goal,{budget:ctx.budget||1200});
 emit("understand","deterministic",goal,sensitive.sensitive?0.2:0.4);
 emit("memory","deterministic",context.items?.length+" memories assembled",0.3);
 const plan=advancedPlan(goal,{...ctx,lessons:memories.map(m=>m.text||m)});
 const composed=composeSkills(goal,skills);
 emit("plan","deterministic",plan.steps.map(s=>s.id).join(">"),plan.verification.ok?0.25:0.6);
 emit("skills","deterministic",JSON.stringify(composed).slice(0,200),0.4);
 let answer="",toolResults=[],requests=0,provider=null,model=null,replans=0;
 for(let step=1;step<=maxSteps;step++){
  if(!modelFn){emit("model","deterministic","no authenticated modelFn injected: pending, not claimed",1);break}
  requests++;
  let out;
  try{out=await modelFn({goal,plan,context,toolResults,step,sensitive:sensitive.sensitive,
    instruction:"Use allowlisted tools only; return tool_calls JSON or final answer with evidence."})}
  catch(e){const rp=dynamicReplan(plan,{error:String(e.message||e),attempt:step});replans++;
   emit("replan","deterministic",rp.action,0.7);if(rp.escalate)break;continue}
  provider=out.provider||provider;model=out.model||model;
  emit("model","model",(provider||"model")+"/"+(model||"")+" step "+step,0.4);
  const calls=out.toolCalls?out.toolCalls.map(validateToolCall):parseToolCalls(out.text||"");
  if(calls.length){
   for(const call of calls){
    if(!call.ok){emit("tool","deterministic","rejected invalid call: "+call.error,0.1);continue}
    if(call.approvalRequired&&!ctx.approved){emit("tool","deterministic","approval required: "+call.name,0.2);
     toolResults.push({tool:call.name,ok:false,needsApproval:true});continue}
    const result=toolFn?await toolFn(call.name,call.args):{ok:false,error:"no toolFn"};
    toolResults.push({tool:call.name,...result});
    emit("observe","tool",call.name+" ok="+Boolean(result.ok),result.ok?0.2:0.7);
    if(result.ok)evidence.push(call.name+" result verified");
   }
   continue;
  }
  answer=out.text||"";break;
 }
 const assumptions=assumptionCheck(goal);
 let verification=answer?await selectiveVerify(goal,answer,{complexity:plan.effort.level==="complex"?"complex":"standard"}):{verdict:"uncertain"};
 if(verification.correction&&!assumptions.safeToCorrect)
  verification={...verification,verdict:"uncertain",correction:null,note:"assumption risk, correction withheld: "+assumptions.risks.join("; ")};
 emit("verify","deterministic",verification.verdict,verification.verdict==="verified"?0.1:0.7);
 if(answer&&verification.verdict!=="mismatch")evidence.push("written deliverable with sources/evidence");
 const completion=completionCheck(plan,{evidence,verified:Boolean(answer)&&verification.verdict!=="mismatch"});
 const skill=completion.complete?skillFromTask({goal,status:"completed",verified:true,steps:plan.steps}):null;
 if(skill&&learnFn)await learnFn(skill);
 emit("learn","deterministic",skill?"reusable skill saved":"no skill: completion not verified",0.3);
 return{ok:completion.complete,goal,answer,provider,model,requests,toolResults,plan,composed,context,
  sensitive,assumptions,verification,completion,skill,events,evidence,
  uncertainty:completion.complete?0.2:0.8,latencyMs:Date.now()-started,
  humanInterventions:toolResults.filter(t=>t.needsApproval).length,
  distinction:"model events = LLM decisions; deterministic/tool events = scripted execution and evidence"};
}
