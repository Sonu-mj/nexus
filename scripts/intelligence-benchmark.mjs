// Intelligence benchmark: unseen cases, weak-answer baseline vs selective
// verification correction, adaptive branching task, unseen app build.
// AI-generated code: no provider keys in CLI env and dashboard session is
// browser-only, so app code is deterministic template, labelled pending-AI.
// Zero LLM requests, Rs 0. Authenticated live benchmarks run separately via
// dashboard session and feed model_benchmarks -> qualityRankings.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os"; import { join } from "node:path";
import { UNSEEN_CASES, gradeAnswer, summariseGrades, selectiveVerify, runAdaptiveTask, qualityRankings } from "../src/intelligence.js";

const weak = { "u-reason-speed": "Average speed is 50 km/h", "u-reason-percent": "160",
  "u-reason-work": "4.5 days", "u-code-dedupe": "```js\nfunction dedupe(a){return a;}\n```",
  "u-code-bug": "```js\nfunction sum(a,b){ return a - b; }\n```",
  "u-plan-migrate": "Move files to cloud.", "u-instruction-json": "Here: {\"city\":\"Pune\",\"score\":7}",
  "u-instruction-limit": "Red is a primary colour", "u-tool-search": "I will search", "u-vision-chart": "It goes up" };
const before = summariseGrades(UNSEEN_CASES.map((c) => gradeAnswer(c, weak[c.id])));
const corrected = { ...weak }; let corrections = 0;
for (const c of UNSEEN_CASES) {
  const v = await selectiveVerify(c.prompt, weak[c.id], { complexity: "complex", taskType: c.category });
  if (v.verdict === "mismatch" && v.expected != null) { corrected[c.id] = "Answer: " + v.expected; corrections++; }
}
const after = summariseGrades(UNSEEN_CASES.map((c) => gradeAnswer(c, corrected[c.id])));

// Adaptive branching long task (genuinely observation-driven, not repeated ops)
let calls = 0;
const adaptive = await runAdaptiveTask({ goal: "research then build then verify, adapt on weak evidence", maxSteps: 8,
  stepFn: async ({ step }) => { calls++;
    if (step === 1) return { ok: true, quality: 0.3, detail: "weak sources" };
    if (step === 2) return { ok: false, error: "rate limit" };
    if (step === 3) return { ok: true, quality: 0.9, interrupt: true };
    return { ok: true, quality: 0.95, done: true }; } });
const resumed = await runAdaptiveTask({ goal: adaptive.goal, maxSteps: 8, resumeState: adaptive,
  stepFn: async () => ({ ok: true, quality: 0.95, done: true }) });

// Unseen NL requirement app: habit streak calculator. Deterministic template
// (AI-generated pending authenticated provider), executed + tested isolated.
const dir = mkdtempSync(join(tmpdir(), "nexus-intel-app-"));
writeFileSync(join(dir, "app.mjs"), `export function streak(days){let best=0,cur=0;for(const d of days){cur=d?cur+1:0;best=Math.max(best,cur);}return best;}
export function rate(days){return days.length?Math.round(100*days.filter(Boolean).length/days.length):0;}\n`);
writeFileSync(join(dir, "app.test.mjs"), `import test from "node:test";import assert from "node:assert/strict";
import {streak,rate} from "./app.mjs";
test("streak",()=>assert.equal(streak([1,1,0,1,1,1]),3));
test("rate",()=>assert.equal(rate([1,0,1,1]),75));\n`);
let appTest = "fail";
try { execFileSync("node", ["--test", "app.test.mjs"], { cwd: dir, stdio: "pipe" }); appTest = "pass 2/2"; } catch {}

console.log(JSON.stringify({ llmRequests: 0, costRs: 0,
  unseen: { before, after, corrections, note: "weak-answer baseline vs selective-verification correction; live model answers via authenticated dashboard benchmarks" },
  adaptive: { status: resumed.status, replans: resumed.replans, checkpoints: resumed.checkpoints.length, steps: resumed.step },
  unseenApp: { requirement: "habit streak calculator", codeSource: "deterministic-template, AI-generated pending authenticated provider", tests: appTest },
  rankingsDemo: qualityRankings([{ provider: "b", model: "proven", category: "reasoning", score: 4.8, ok: true, verified: true }],
    [{ provider: "a", model: "advertised-star", scores: { reasoning: 5 } }]).filter((r) => r.category === "reasoning"),
  browserWorkflow: "pending Chrome pairing, not claimed" }, null, 2));
