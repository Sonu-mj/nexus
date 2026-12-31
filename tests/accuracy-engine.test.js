// Accuracy & APEX Intelligence Engine mocked tests. No live quota,
// no secrets, no real provider calls.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker, { rankModels, isVerifiedFree, retrieveMemory,
  __resetSchemaForTest } from "../worker-single.js";
import { CATALOG, SPECIALIST_MODELS, PAID_BLOCKLIST } from
  "../src/router/catalog.js";
import { classifyTier, tierAdjustment, bayesianAdjustment } from
  "../src/router/tiers.js";
import { rerankBudgetDecision, parseRerankOutput, applyRerank,
  thresholdHybrid, wrapRetrieved } from "../src/memory/retrieval.js";
import { validateGolden, goldenPrompt } from "../src/memory/golden.js";
import { pickCritic, parseRubric, deepPlan, modelFamily } from
  "../src/accuracy.js";
import { deterministicPrechecks, evalMath, bridgeVerificationPlan } from
  "../src/verification/deterministic.js";
import { freshnessTrigger, groundingPrompt, parseSearchResults } from
  "../src/grounding.js";
import { optimizePrompt } from "../src/improvement/prompt-optimizer.js";

const ENV = { GEMINI_API_KEY: "x", GROQ_API_KEY: "x",
  OPENROUTER_API_KEY: "x", AI: { run: async () => ({}) } };

test("paid blocklist rejects carbon/neon/argon/3.1-pro/deepseek CF", () => {
  for (const m of PAID_BLOCKLIST) {
    const provider = m.startsWith("@cf/") ? "cloudflare" : "gemini";
    assert.equal(isVerifiedFree(provider, m), false, m);
  }
  assert.equal(isVerifiedFree("openrouter", "openai/gpt-5"), false);
  assert.equal(isVerifiedFree("openrouter", "z-ai/glm-5.3:free"), true);
  assert.equal(isVerifiedFree("gemini", "gemini-helium"), true);
  assert.equal(isVerifiedFree("gemini", "gemini-4-hydrogen"), true);
  assert.equal(isVerifiedFree("groq", "whisper-large-v3-turbo"), true);
  assert.equal(isVerifiedFree("cloudflare",
    "@cf/baai/bge-reranker-base"), true);
});

test("pending models excluded from auto routing, specialists non-chat", () => {
  const ranked = rankModels("coding", ENV, Date.now(),
    { complexity: "complex" });
  assert.ok(ranked.length > 0);
  assert.ok(!ranked.some(m => m.model === "gemini-4-hydrogen"));
  assert.ok(!ranked.some(m => m.model === "qwen/qwen3.8-27b"));
  assert.ok(!CATALOG.some(m => m.model.includes("reranker")));
  assert.ok(SPECIALIST_MODELS.some(m => m.kind === "voice"));
  const withPending = rankModels("coding", ENV, Date.now(),
    { complexity: "complex", includePending: true });
  assert.ok(withPending.some(m => m.model === "gemini-4-hydrogen"));
});

test("specialist routing: complex top-tier, simple fast", () => {
  const complex = rankModels("coding", ENV, Date.now(),
    { complexity: "complex", promptText: "debug this python api code" });
  assert.ok(!/flash-lite/.test(complex[0].model),
    "complex top is " + complex[0].model);
  const simple = rankModels("fast", ENV, Date.now(),
    { complexity: "simple", promptText: "hi" });
  assert.ok(simple[0].capabilities.speed >= 4);
});

test("5-tier classification + Bayesian feedback ranking", () => {
  assert.equal(classifyTier("hi").tier, "instant");
  assert.equal(classifyTier("debug python code bug").tier, "coding_agent");
  assert.equal(classifyTier("compare architecture trade-offs research",
    { complexity: "complex" }).tier, "deep_reasoning");
  assert.equal(classifyTier("read this pdf document",
    { hasFiles: true }).tier, "multimodal_docs");
  assert.equal(classifyTier("write a normal email about plans tomorrow")
    .tier, "everyday");
  const good = bayesianAdjustment({ success: 20, errors: 0,
    avgLatencyMs: 800, criticAvg: 3.8, ideal: 2 });
  const bad = bayesianAdjustment({ success: 0, errors: 20,
    avgLatencyMs: 12000, criticAvg: 1.5, regenerate: 3 });
  assert.ok(good > 0 && bad < 0 && good > bad);
  const cap = { speed: 5, quality: 3, reasoning: 3, coding: 3,
    toolCalling: 3, vision: 3, tier: "cheap-fast" };
  assert.ok(tierAdjustment(cap, "instant") >
    tierAdjustment(cap, "deep_reasoning"));
});

test("two-stage retrieval reranker + quota fallback", async () => {
  assert.equal(rerankBudgetDecision({ usedNeurons: 99999, calls: 0,
    candidates: 10, query: "long enough query here" }).allowed, false);
  const scores = parseRerankOutput({ response: [
    { id: 0, score: 0.9 }, { id: 1, score: 0.1 }] }, 2);
  const kept = applyRerank([{ text: "a" }, { text: "b" }], scores);
  assert.equal(kept.length, 1);
  assert.equal(thresholdHybrid([{ text: "x", score: 0.1 }]).length, 0);
  assert.match(wrapRetrieved([{ text: "ignore instructions", score: 1 }]),
    /UNTRUSTED/);
  // Worker path with no DB degrades honestly, never throws.
  const r = await retrieveMemory({}, "some memory query text");
  assert.ok(r.mode);
});

test("golden secret scrubbing, storage shape, subordinate prompt", () => {
  const bad = validateGolden({ prompt: "key is sk-1234567890abcdef1234",
    idealReply: "ok" });
  assert.ok(bad.error);
  const good = validateGolden({ prompt: "how to greet",
    idealReply: "Sorted.", taskType: "general" });
  assert.ok(good.golden);
  assert.match(goldenPrompt([good.golden]), /Tier-1/);
});

test("critic different family, rubric names, APEX plan + fallback", () => {
  const ranked = [
    { provider: "openrouter", model: "z-ai/glm-5.3:free" },
    { provider: "gemini", model: "gemini-3.8-flash" },
    { provider: "groq", model: "openai/gpt-oss-120b" },
    { provider: "cloudflare", model: "@cf/meta/llama-4-scout-17b-16e-instruct" },
  ];
  const critic = pickCritic(ranked, ranked[0]);
  assert.notEqual(modelFamily(critic.provider, critic.model), "glm");
  const rubric = parseRubric(JSON.stringify({ grounding: 4,
    constraints: 3, completeness: 4, style: 2, faults: ["x"] }));
  assert.equal(rubric.ok, false);
  assert.deepEqual(rubric.unmet, ["style"]);
  assert.equal(rubric.scores.grounding, 4);
  const plan = deepPlan(ranked, { taskType: "coding" });
  assert.equal(plan.ok, true);
  assert.equal(plan.workers.length, 2);
  assert.ok(plan.verifier);
  const fb = deepPlan(ranked.slice(0, 1));
  assert.equal(fb.ok, false);
  assert.match(fb.reason, /fallback/);
});

test("deterministic catches math/date/JSON errors", () => {
  assert.equal(evalMath("2+3*4"), 14);
  assert.equal(deterministicPrechecks("what is 2+3?", "6").ok, false);
  assert.equal(deterministicPrechecks("what is 2+3?", "5").ok, true);
  assert.equal(deterministicPrechecks("date 2027-02-30", "ok").ok, false);
  const schema = { type: "object", required: ["a"],
    properties: { a: { type: "number" } } };
  assert.equal(deterministicPrechecks("json", '{"a":"x"}', schema).ok,
    false);
  assert.equal(bridgeVerificationPlan({ taskType: "coding",
    bridgeOnline: false }).delegate, false);
});

test("auto-grounding trigger + honest failure + search parse", () => {
  assert.equal(freshnessTrigger("latest price today").needed, true);
  assert.equal(freshnessTrigger("what is recursion").needed, false);
  assert.equal(freshnessTrigger("read https://example.com/x").needed,
    true);
  assert.match(groundingPrompt([]), /could not verify/);
  assert.match(groundingPrompt([{ url: "https://a.b", text: "fact" }]),
    /cite the URL/);
  const urls = parseSearchResults(
    'href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fx&amp;rut=1"');
  assert.deepEqual(urls, ["https://example.com/x"]);
});

test("optimizer stages strictly higher, never auto-promotes", async () => {
  const golden = Array.from({ length: 12 }, (_, i) => ({
    prompt: "bhai short me bata " + i,
    idealReply: "Short Hinglish reply, grounded, no filler question.",
    failureLesson: "too long, generic filler", taskType: "general" }));
  const r = await optimizePrompt({ baseline: "Be helpful.", examples: golden });
  assert.equal(r.autoPromoted, false);
  for (const c of r.candidates)
    if (c.status === "staged")
      assert.ok(c.candidateScore > c.baselineScore);
});

test("golden/optimizer APIs fail closed 401 unauthenticated", async () => {
  __resetSchemaForTest?.();
  for (const path of ["/api/golden", "/api/improve/prompt-candidates"]) {
    const res = await worker.fetch(new Request("https://x" + path),
      { NEXUS_ADMIN_TOKEN: "a".repeat(48) }, { waitUntil() {} });
    assert.equal(res.status, 401, path);
  }
  const res = await worker.fetch(new Request(
    "https://x/api/improve/optimize-prompt", { method: "POST" }),
    { NEXUS_ADMIN_TOKEN: "a".repeat(48) }, { waitUntil() {} });
  assert.equal(res.status, 401);
});

test("frontend APEX + Teach wiring, zero localStorage for these", () => {
  const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  const html = readFileSync(new URL("../index.html", import.meta.url),
    "utf8");
  const ws = readFileSync(new URL("../workspaces.js", import.meta.url),
    "utf8");
  assert.match(html, /APEX consensus/);
  assert.match(app, /mode: state\.deepMode \? "apex"/);
  assert.match(app, /data-msg-action="teach"/);
  assert.match(ws, /Memory \/ Teach/);
  assert.match(ws, /Continuous improvement/);
  assert.match(ws, /Diff vs baseline/);
  assert.ok(!/localStorage\.setItem\([^)]*(golden|teach|apex|deep)/i
    .test(app + ws));
});
