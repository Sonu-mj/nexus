import test from "node:test";
import assert from "node:assert/strict";
import { qualityRankings, qualityAdjustment, weakProviderGate, selectiveVerify,
  deterministicSolve, evalArithmetic, UNSEEN_CASES, gradeAnswer, summariseGrades,
  runAdaptiveTask, BENCH_CATEGORIES } from "../src/intelligence.js";
import { rankModels } from "../worker-single.js";

test("dynamic quality: actual benchmarks beat advertised prior", () => {
  const catalog = [
    { provider: "a", model: "advertised-star", scores: { reasoning: 5 } },
    { provider: "b", model: "proven", scores: { reasoning: 2 } }];
  const samples = Array.from({ length: 10 }, () => ({ provider: "b", model: "proven",
    category: "reasoning", score: 4.8, ok: true, verified: true, latencyMs: 1000 }));
  const r = qualityRankings(samples, catalog).filter((x) => x.category === "reasoning");
  assert.equal(r[0].model, "proven");
  assert.ok(r[0].samples === 10 && r[0].evidence === 1);
  const adj = qualityAdjustment(samples, "b", "proven", "reasoning", catalog);
  assert.ok(adj.adjustment > 3);
  // unverified opinions never move ranking
  const r2 = qualityRankings([{ provider: "a", model: "advertised-star", category: "reasoning", score: 0, verified: false }], catalog);
  assert.equal(r2.find((x) => x.model === "advertised-star" && x.category === "reasoning").samples, 0);
});
test("categories evaluated separately", () => {
  assert.deepEqual(BENCH_CATEGORIES, ["reasoning","coding","planning","vision","instruction","tool"]);
  const samples = [{ provider: "p", model: "m", category: "coding", score: 5, ok: true, verified: true },
    { provider: "p", model: "m", category: "vision", score: 0, ok: false, verified: true }];
  const r = qualityRankings(samples, []);
  assert.ok(r.find((x) => x.category === "coding").quality > r.find((x) => x.category === "vision").quality);
});
test("weak crowdsourced gate: difficult/sensitive blocked, simple allowed", () => {
  assert.equal(weakProviderGate("aihorde", { complexity: "complex", taskType: "reasoning" }).allowed, false);
  assert.equal(weakProviderGate("aihorde", { complexity: "simple", taskType: "fast" }).allowed, true);
  assert.equal(weakProviderGate("pollinations", { sensitive: true, complexity: "simple", taskType: "fast" }).allowed, false);
  assert.equal(weakProviderGate("groq", { complexity: "complex", taskType: "reasoning" }).allowed, true);
  assert.equal(weakProviderGate("aihorde", { complexity: "complex", taskType: "reasoning", allowWeakCrowdsourced: true }).allowed, true);
});
test("selective verification catches acceptance reasoning failure", async () => {
  const prompt = "A car goes at 60 km/h and returns at 120 km/h over same distance. What is average speed?";
  const bad = await selectiveVerify(prompt, "Average speed is 120 km/h", { complexity: "complex", taskType: "reasoning" });
  assert.equal(bad.verdict, "mismatch"); assert.equal(bad.expected, 80);
  const good = await selectiveVerify(prompt, "Average speed is 80 km/h", { complexity: "complex", taskType: "reasoning" });
  assert.equal(good.verdict, "verified");
  const simple = await selectiveVerify("Say hello", "hello", { complexity: "simple", taskType: "fast" });
  assert.equal(simple.verdict, "skipped-simple");
});
test("deterministic solvers: arithmetic, percent, work rate, safe eval", () => {
  assert.equal(evalArithmetic("(3+4)*5"), 35);
  assert.equal(evalArithmetic("1; process.exit()"), null);
  assert.equal(deterministicSolve("Calculate 17.5% of 840").expected, 147);
  assert.equal(deterministicSolve("A completes work in 6 days, B in 3 days, together how long?").expected, 2);
});
test("unseen cases graded per category, before/after correction", async () => {
  const weak = { "u-reason-speed": "Average speed is 50 km/h", "u-reason-percent": "160",
    "u-reason-work": "4.5 days", "u-code-dedupe": "```js\nfunction dedupe(a){return a;}\n```",
    "u-code-bug": "```js\nfunction sum(a,b){ return a - b; }\n```",
    "u-plan-migrate": "Move files to cloud.", "u-instruction-json": "Here: {\"city\":\"Pune\",\"score\":7}",
    "u-instruction-limit": "Red is a primary colour", "u-tool-search": "I will search", "u-vision-chart": "It goes up" };
  const before = summariseGrades(UNSEEN_CASES.map((c) => gradeAnswer(c, weak[c.id])));
  // After: selective verification correction applied to numeric answers
  const corrected = { ...weak };
  for (const c of UNSEEN_CASES) {
    const v = await selectiveVerify(c.prompt, weak[c.id], { complexity: "complex", taskType: c.category });
    if (v.verdict === "mismatch" && v.expected != null) corrected[c.id] = "Answer: " + v.expected;
  }
  const after = summariseGrades(UNSEEN_CASES.map((c) => gradeAnswer(c, corrected[c.id])));
  assert.ok(after.overall > before.overall, `${before.overall} -> ${after.overall}`);
  assert.equal(after.categories.reasoning.quality, 1);
});
test("adaptive long task branches, checkpoints, resumes without repeat", async () => {
  const seen = [];
  const stepFn = async ({ step, action }) => { seen.push(step + ":" + action);
    if (step === 1) return { ok: true, quality: 0.3, detail: "weak first pass" };
    if (step === 2) return { ok: false, error: "rate limit", quality: 0 };
    if (step === 3) return { ok: true, quality: 0.9, interrupt: true, detail: "interrupted" };
    return { ok: true, quality: 0.95, done: true, detail: "finished" }; };
  const s1 = await runAdaptiveTask({ goal: "adaptive", maxSteps: 8, stepFn });
  assert.equal(s1.status, "checkpoint"); assert.ok(s1.replans >= 2);
  assert.ok(s1.checkpoints.length >= 3);
  const s2 = await runAdaptiveTask({ goal: "adaptive", maxSteps: 8, stepFn, resumeState: s1 });
  assert.equal(s2.status, "completed");
  assert.ok(!seen.filter((x) => x.startsWith("1:")).length || seen.filter((x) => x.startsWith("1:")).length === 1);
});
test("rankModels exposes quality and weak providers ranked last for complex", () => {
  const ranked = rankModels("reasoning", {}, Date.now(), { complexity: "complex" });
  assert.ok(ranked.every((m) => m.quality && "adjustment" in m.quality));
  const horde = ranked.find((m) => m.provider === "aihorde");
  if (horde) assert.ok(ranked.indexOf(horde) > ranked.length / 2);
});

import { detectSensitive, providerAllowed, validateToolCall, visionDecision, runUnifiedLoop, assumptionCheck } from "../src/intelligence.js";
test("unified: sensitive never crowdsourced even override",()=>{
 assert.equal(detectSensitive("my email a@b.com password").sensitive,true);
 assert.equal(providerAllowed("aihorde",{text:"my salary and email a@b.com",allowWeakCrowdsourced:true,complexity:"simple",taskType:"general"}).allowed,false);
 assert.equal(providerAllowed("groq",{text:"my email a@b.com"}).allowed,true);});
test("unified: tool validation allowlist params approval",()=>{
 assert.equal(validateToolCall({name:"memory_search",args:{q:"x"}}).ok,true);
 assert.equal(validateToolCall({name:"shell",args:{}}).ok,false);
 assert.equal(validateToolCall({name:"http_read",args:{url:"http://x"}}).ok,false);
 assert.equal(validateToolCall({name:"browser_click",args:{selector:"#a"}}).approvalRequired,true);});
test("unified: vision decision evidence or pause",()=>{
 assert.equal(visionDecision({},"goal").action,"request-screenshot");
 assert.equal(visionDecision({imageProvided:true,text:"Enter password",elements:[]},"login").action,"pause-user");
 assert.equal(visionDecision({imageProvided:true,text:"Dashboard",elements:[{label:"Continue",selector:"#c"}]},"go").action,"click-candidate");});
test("unified: complete loop model tool observe verify learn",async()=>{
 let n=0;const learned=[];
 const r=await runUnifiedLoop({goal:"Research and summarise report on RetailIQ",
  memories:[{id:"1",text:"RetailIQ report preference short"}],skills:[],
  modelFn:async()=>{n++;return n===1?{provider:"groq",model:"gpt-oss-120b",toolCalls:[{name:"memory_search",args:{q:"RetailIQ"}}]}:{provider:"groq",model:"gpt-oss-120b",text:"Report summary with evidence."}},
  toolFn:async()=>({ok:true,results:[{text:"found"}]}),learnFn:async s=>learned.push(s)});
 assert.equal(r.requests,2);assert.equal(r.toolResults[0].ok,true);
 assert.ok(r.events.some(e=>e.source==="model"));assert.ok(r.events.some(e=>e.source==="tool"));
 assert.ok(r.uncertainty<=0.8);});
test("unified: assumption risk withholds correction",()=>{
 assert.equal(assumptionCheck("average speed 60 km/h return 40 km/h different distance twice as far").safeToCorrect,false);});
