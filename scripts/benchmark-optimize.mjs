// Before/after capability benchmark on labelled fixtures (deterministic,
// zero quota, no provider calls). "Before" = previous production logic,
// replicated exactly; "after" = src/optimize.js. Fixture results measure
// ranking/classification quality, not live provider quality.
import { rankMemory, classifyTaskV2, modelUsageAdjustment, refinePlan,
  recoveryPlan, skillFromTask, matchSkills, proactiveSuggestions } from "../src/optimize.js";
import { decomposeGoal } from "../src/brain.js";

// --- memory retrieval precision@5 ---
const now = Date.now();
const relevant = [
  "Bangalore startup internship outreach: remote data roles, genuine startups first",
  "Internship outreach email style for Bangalore startups, professional and short",
  "Startup internship target: data analyst roles in Bangalore, remote preferred",
  "Outreach drafts must mention proof from RetailIQ and MARGIN projects",
  "Bangalore startups list researched, Airbound top scored for internship",
].map((text, i) => ({ id: "rel" + i, text, tags: "internship", at: new Date(now - (20 + i) * 86400e3).toISOString() }));
const distractors = Array.from({ length: 25 }, (_, i) => ({
  id: "dis" + i, tags: "misc", at: new Date(now - i * 3600e3).toISOString(),
  text: ["Bangalore weather and traffic notes", "Startup movie night plan", "Internship certificate file location",
    "Outreach for meetup community coffee", "Data structures class notes"][i % 5] + " entry " + i,
}));
const corpus = [...distractors, ...relevant]; // recency order: distractors first
const query = "Bangalore startup internship outreach";
const oldMemory = (q) => { const terms = q.toLowerCase().split(/\s+/);
  return corpus.filter((m) => terms.some((t) => m.text.toLowerCase().includes(t))).slice(0, 5); };
const prec = (rows) => rows.filter((r) => r.id.startsWith("rel")).length / 5;
const memBefore = prec(oldMemory(query)), memAfter = prec(rankMemory(corpus, query, { limit: 5, now }));

// --- task classification accuracy ---
const cases = [
  ["debug this python function, stack trace attached", "coding"],
  ["describe this screenshot image", "vision"],
  ["quick classify this ticket", "fast"],
  ["what is the pricing of this API free tier", "general"],
  ["research API pricing and compare free tiers", "reasoning"],
  ["write a SQL query to join orders and customers", "coding"],
  ["fill the form on the website and submit the form", "tool"],
  ["why did churn increase, evaluate root cause", "reasoning"],
  ["translate this sentence to Hindi", "fast"],
  ["build a dashboard app with charts", "coding"],
  ["compare Germany and Ireland for masters, strategy", "reasoning"],
  ["click the apply button in the browser", "tool"],
  ["extract names from this list", "fast"],
  ["write a function to debounce input in javascript", "coding"],
  ["analyse this chart image and tell values", "vision"],
  ["plan my study roadmap for data engineering", "reasoning"],
  ["hello, how are you", "general"],
  ["summarize this long research report in detail and evaluate it", "reasoning"],
  ["automate the workflow with a function call", "tool"],
  ["define photosynthesis", "fast"],
];
function oldClassify(text) { const t = text.toLowerCase();
  if (/\b(image|screenshot|photo|picture|vision|ocr|chart image|diagram)\b/.test(t)) return "vision";
  if (/\b(code|debug|function|bug|python|javascript|typescript|sql|api|script|program|regex|stack trace)\b/.test(t)) return "coding";
  if (/\b(tool|function call|agent|workflow|automate|browse|click|form)\b/.test(t)) return "tool";
  if (t.length > 8000) return "long_context";
  if (/\b(why|analyse|analyze|reason|plan|strategy|compare|evaluate|prove|logic|research|decision)\b/.test(t)) return "reasoning";
  if (t.length < 240 && /\b(classify|summarise|summarize|translate|extract|list|yes or no|quick)\b/.test(t)) return "fast";
  return "general"; }
const acc = (fn) => cases.filter(([t, want]) => fn(t) === want).length / cases.length;
const clsBefore = acc(oldClassify), clsAfter = acc((t) => classifyTaskV2(t).taskType);

// --- model selection: lucky 1/1 slow vs proven 48/50 fast ---
const lucky = { requests: 1, success: 1, totalLatencyMs: 800, lastLatencyMs: 800 };
const proven = { requests: 50, success: 48, totalLatencyMs: 50 * 800, lastLatencyMs: 800 };
const oldAdj = (u) => (u.requests ? (u.success / u.requests) * 4 : 0) - Math.min(4, (u.lastLatencyMs || 0) / 4000);
const modelBefore = oldAdj(proven) > oldAdj(lucky) ? 1 : 0;
const modelAfter = modelUsageAdjustment(proven).adjustment > modelUsageAdjustment(lucky).adjustment ? 1 : 0;

// --- plan completeness (evidence/approval/device/criteria/observe) ---
const goal = "Research Bangalore startups and submit the internship application form on the website";
const planScore = (p) => [p.steps.every((s) => s.evidence), p.approvalRequired === true,
  Boolean(p.deviceCapability), (p.successCriteria || []).length >= 3,
  p.steps.some((s) => s.id === "observe"), (p.risks || []).length >= 2].filter(Boolean).length / 6;
const planBefore = planScore(decomposeGoal(goal)), planAfter = planScore(refinePlan(goal));

// --- error recovery strategy accuracy ---
const errors = [
  [{ status: 429, message: "rate limited" }, "rate_limit"],
  [{ status: 401, message: "invalid api key" }, "auth"],
  [{ status: 402, message: "payment required" }, "paid_or_balance"],
  [{ status: 504, message: "provider timeout" }, "timeout"],
  [{ message: "structured_invalid: schema" }, "structured_invalid"],
  [{ message: "loop guard: repeated" }, "loop"],
  [{ message: "no capable device online" }, "device_offline"],
  [{ status: 400, message: "invalid input" }, "invalid_input"],
  [{ status: 503, message: "upstream unavailable" }, "upstream"],
  [{ message: "oauth token refresh failed" }, "auth"],
];
const recAfter = errors.filter(([e, want]) => recoveryPlan(e).category === want).length / errors.length;

// --- skill reuse + proactive explicit-only ---
const task = { id: "t1", status: "completed", goal: "Research Bangalore startups with source links",
  result: { verified: true, verification: { score: 1 } },
  steps: [{ phase: "plan", detail: "plan" }, { phase: "execute", tool: "http_read", detail: "read sources" }] };
const skill = skillFromTask(task);
const skillMatch = matchSkills("Research Bangalore startups for internship outreach", [skill]).length ? 1 : 0;
const proactive = proactiveSuggestions({ learnings: [
  { id: "g1", source: "explicit", key: "goal-europe", learned: "Goal: masters in Germany 2028" },
  { id: "c1", source: "inference", key: "goal-casual", learned: "Goal: maybe travel" }] });
const proactiveOk = proactive.length === 1 && proactive[0].kind === "explicit-goal" ? 1 : 0;

const rows = [
  ["memory precision@5", memBefore, memAfter],
  ["task classification accuracy (20 cases)", clsBefore, clsAfter],
  ["proven model beats lucky 1-sample model", modelBefore, modelAfter],
  ["plan completeness (6 checks)", planBefore, planAfter],
  ["error recovery category accuracy (10 cases)", 0, recAfter],
  ["verified task -> reusable skill matched", 0, skillMatch],
  ["proactive explicit-goal only (no inference)", 0, proactiveOk],
];
console.log("NEXUS capability benchmark (labelled fixtures, zero quota)");
for (const [name, b, a] of rows) console.log(`- ${name}: before ${b.toFixed(2)} -> after ${a.toFixed(2)}`);
console.log(JSON.stringify(Object.fromEntries(rows.map(([n, b, a]) => [n, { before: b, after: a }]))));
