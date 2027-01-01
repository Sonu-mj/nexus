// MOCKED unseen-task benchmark (evidence label: mocked).
//
// What this is: a deterministic, offline simulation over generated
// "unseen" tasks (seeded combinations that appear in no fixture or
// test), measuring the REAL local router/protocol code
// (classifyTaskV2 + classifyTier + validateCommand + jobCompatibility)
// against a replicated naive baseline, with a MOCKED model layer that
// only counts calls. No network, no provider, no quota, Rs 0.
//
// What this is NOT: live provider quality, live latency, or proof any
// real task succeeds. Latency below is local CPU time for routing and
// protocol validation only. Model-call counts follow the stated mock
// policy, not measured production traffic. Success = agreement with
// the template label each generated task was built from.
//
// Before (naive baseline, replicated): first-match keyword router,
// length-only tier, protocol check = "action name is known" (fields,
// forbidden keys and sensitive selectors unchecked), and a mocked
// model called 3x per task (classify + plan + answer).
// After (current code): deterministic router/tier/protocol first;
// mocked model called 0x for deterministic fast/tool tasks, 1x
// otherwise, +1 escalation when router confidence is low (<0.6).
import { classifyTaskV2 } from "../src/optimize.js";
import { classifyTier } from "../src/router/tiers.js";
import { validateCommand, jobCompatibility, ACTION_LIBRARY }
  from "../src/extension-protocol.js";
import { pathToFileURL } from "node:url";

// Seeded PRNG (mulberry32): same unseen set on every run/machine.
const rng = seed => () => {
  seed |= 0; seed = seed + 0x6D2B79F5 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
};
const pick = (r, xs) => xs[Math.floor(r() * xs.length)];

const LANGS = ["python", "javascript", "typescript", "rust", "golang"];
const DOMAINS = ["billing", "inventory", "onboarding", "logistics",
  "attendance", "pricing", "support tickets", "warehouse stock"];
const THINGS = ["a lighthouse keeper", "a monsoon train ride",
  "a small bakery", "a mountain observatory", "a river ferry"];
const LABELS = ["Apply", "Continue", "Save draft", "Next step", "Confirm"];

const TASK_BUILDERS = [
  r => ({ text: `debug the ${pick(r, LANGS)} function that drops ${pick(r, DOMAINS)} rows, stack trace attached`,
    taskType: "coding", tier: "coding_agent" }),
  r => ({ text: `write a SQL query to join ${pick(r, DOMAINS)} orders with customers and count repeats`,
    taskType: "coding", tier: "coding_agent" }),
  r => ({ text: `describe this screenshot image of the ${pick(r, DOMAINS)} dashboard and tell values`,
    taskType: "vision", tier: "multimodal_docs" }),
  r => ({ text: `analyse this chart image of ${pick(r, DOMAINS)} totals and check the values`,
    taskType: "vision", tier: "multimodal_docs" }),
  r => ({ text: `why did ${pick(r, DOMAINS)} churn increase, evaluate the root cause and compare channels vs regions`,
    taskType: "reasoning", tier: "deep_reasoning" }),
  r => ({ text: `research the strategy trade-offs for ${pick(r, DOMAINS)} automation, in-depth`,
    taskType: "reasoning", tier: "deep_reasoning" }),
  r => ({ text: `click the ${pick(r, LABELS)} button on the website and fill the form for ${pick(r, DOMAINS)}`,
    taskType: "tool", tier: "everyday" }),
  r => ({ text: `open the website, navigate to the ${pick(r, DOMAINS)} page and submit the form`,
    taskType: "tool", tier: "everyday" }),
  r => ({ text: `translate good morning to Hindi`,
    taskType: "fast", tier: "instant" }),
  r => ({ text: `define ${pick(r, ["photosynthesis", "entropy", "inflation", "osmosis"])}`,
    taskType: "fast", tier: "instant" }),
  r => ({ text: `hello, tell me a short story about ${pick(r, THINGS)} and how their day ended`,
    taskType: "general", tier: "everyday" }),
  r => ({ text: `good evening, tell me something cheerful about ${pick(r, DOMAINS)} errands and a slow Sunday`,
    taskType: "general", tier: "everyday" }),
];

// Protocol commands: half valid, half invalid in ways a name-only
// check misses (forbidden field, missing required, sensitive selector,
// unknown action). Expected = validateCommand should accept.
const COMMAND_BUILDERS = [
  () => ({ cmd: { action: "snapshot", payload: {} }, ok: true }),
  r => ({ cmd: { action: "click_ref",
    payload: { ref: "e" + (1 + Math.floor(r() * 40)), tabId: 7 } }, ok: true }),
  r => ({ cmd: { action: "wait_for",
    payload: { text: pick(r, LABELS), tabId: 3 } }, ok: true }),
  r => ({ cmd: { action: "type_ref",
    payload: { ref: "e9", text: pick(r, DOMAINS), tabId: 3 } }, ok: true }),
  () => ({ cmd: { action: "click", payload: { selector: "#apply" } }, ok: true }),
  () => ({ cmd: { action: "click",
    payload: { selector: "#x", script: "alert(1)" } }, ok: false }),
  () => ({ cmd: { action: "navigate", payload: {} }, ok: false }),
  () => ({ cmd: { action: "type",
    payload: { selector: "input[name=password]", text: "hunter2" } }, ok: false }),
  () => ({ cmd: { action: "run_anything", payload: {} }, ok: false }),
  () => ({ cmd: { action: "som_click", payload: { index: 999 } }, ok: false }),
];

export function generateTasks(n = 240, seed = 20270101) {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => {
    const task = TASK_BUILDERS[i % TASK_BUILDERS.length](r);
    const { cmd, ok } = COMMAND_BUILDERS[i % COMMAND_BUILDERS.length](r);
    return { id: "unseen-" + i, ...task, cmd, cmdOk: ok };
  });
}

// --- naive baseline (before), replicated simple logic ---
function naiveRoute(text) {
  const t = text.toLowerCase();
  const taskType = /\b(image|screenshot|photo)\b/.test(t) ? "vision"
    : /\b(code|debug|function|python|javascript|sql)\b/.test(t) ? "coding"
    : /\b(click|form|website)\b/.test(t) ? "tool"
    : /\b(why|compare|research|strategy)\b/.test(t) ? "reasoning"
    : /\b(translate|define)\b/.test(t) ? "fast" : "general";
  return { taskType, tier: t.trim().length <= 40 ? "instant" : "everyday",
    confidence: 0.5 };
}
const naiveProtocolOk = cmd => Boolean(ACTION_LIBRARY[cmd.action]);
const NAIVE_MODEL_CALLS = 3; // mocked: classify + plan + answer

// --- current deterministic path (after) + mocked model policy ---
function currentRoute(text) {
  const c = classifyTaskV2(text);
  const { tier } = classifyTier(text, { taskType: c.taskType });
  return { taskType: c.taskType, tier, confidence: c.confidence };
}
const currentProtocolOk = cmd => validateCommand(cmd).ok === true
  && jobCompatibility(
    { extensionVersion: "2.5.1", protocolVersion: 2 }, cmd).compatible;
function mockedModelCalls(route) {
  if (route.taskType === "fast" || route.taskType === "tool") return 0;
  return 1 + (route.confidence < 0.6 ? 1 : 0);
}

const pct = (a, b) => b ? Math.round(1000 * a / b) / 10 : 0;
function timePerTask(fn, tasks, rounds) {
  fn(tasks[0]); // warmup, unmeasured
  const samples = [];
  for (let round = 0; round < rounds; round++) {
    const t0 = performance.now();
    for (const task of tasks) fn(task);
    samples.push((performance.now() - t0) / tasks.length);
  }
  samples.sort((a, b) => a - b);
  const at = q => samples[Math.min(samples.length - 1,
    Math.floor(q * samples.length))];
  return { medianMs: Math.round(at(0.5) * 1000) / 1000,
    p95Ms: Math.round(at(0.95) * 1000) / 1000 };
}

export function runBenchmark({ n = 240, rounds = 20, seed = 20270101 } = {}) {
  const tasks = generateTasks(n, seed);
  const score = (route, protocolOk, modelCalls) => {
    let router = 0, tier = 0, protocol = 0, overall = 0, calls = 0;
    for (const task of tasks) {
      const r = route(task.text);
      const pOk = protocolOk(task.cmd) === task.cmdOk;
      const rOk = r.taskType === task.taskType;
      router += rOk; tier += r.tier === task.tier; protocol += pOk;
      overall += rOk && pOk; calls += modelCalls(r);
    }
    return { routerAccuracyPct: pct(router, n), tierAccuracyPct: pct(tier, n),
      protocolAccuracyPct: pct(protocol, n),
      overallSuccessPct: pct(overall, n),
      modelCallsTotal: calls,
      modelCallsPerTask: Math.round(100 * calls / n) / 100 };
  };
  const before = { ...score(naiveRoute, naiveProtocolOk,
      () => NAIVE_MODEL_CALLS),
    latency: timePerTask(t => { naiveRoute(t.text); naiveProtocolOk(t.cmd); },
      tasks, rounds) };
  const after = { ...score(currentRoute, currentProtocolOk, mockedModelCalls),
    latency: timePerTask(t => { currentRoute(t.text); currentProtocolOk(t.cmd); },
      tasks, rounds) };
  return { evidence: "mocked", mocked: true, network: false,
    providerCalls: 0, tasks: n, rounds, seed,
    note: "Generated unseen tasks, template labels, mocked model-call "
      + "policy; latency is local router/protocol CPU only. Not live "
      + "provider quality or production success.",
    before, after };
}

if (process.argv[1]
    && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = runBenchmark();
  console.log("NEXUS universal benchmark - MOCKED (offline, generated "
    + `unseen tasks, no provider calls)`);
  console.log(`tasks=${r.tasks} rounds=${r.rounds} seed=${r.seed}`);
  for (const [name, s] of [["before (naive+mock model)", r.before],
      ["after (deterministic+mock model)", r.after]])
    console.log(`- ${name}: router ${s.routerAccuracyPct}% `
      + `tier ${s.tierAccuracyPct}% protocol ${s.protocolAccuracyPct}% `
      + `overall ${s.overallSuccessPct}% `
      + `modelCalls/task ${s.modelCallsPerTask} (total ${s.modelCallsTotal}) `
      + `latency median ${s.latency.medianMs}ms p95 ${s.latency.p95Ms}ms`);
  console.log(JSON.stringify(r));
}
