// Live token usage & free-quota telemetry mocked tests.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker, { __resetSchemaForTest } from "../worker-single.js";
import { extractUsage, parseRateLimitHeaders, usageSummary } from
  "../src/telemetry/usage.js";
import { estimateNeurons, neuronGuard, nextNeuronReset } from
  "../src/telemetry/neurons.js";

test("exact extraction Gemini/Groq/OpenRouter/WorkersAI shapes", () => {
  assert.deepEqual(extractUsage("gemini", { usageMetadata: {
    promptTokenCount: 412, candidatesTokenCount: 168,
    totalTokenCount: 580 } }),
    { inputTokens: 412, outputTokens: 168, totalTokens: 580,
      accuracy: "exact" });
  assert.equal(extractUsage("groq", { usage: { prompt_tokens: 10,
    completion_tokens: 5, total_tokens: 15 } }).accuracy, "exact");
  assert.equal(extractUsage("openrouter", { usage: { prompt_tokens: 7,
    completion_tokens: 3 } }).totalTokens, 10);
  assert.equal(extractUsage("cloudflare", { usage: { input_tokens: 9,
    output_tokens: 1 } }).totalTokens, 10);
});

test("estimated fallback labelled char/4", () => {
  const u = extractUsage("x", {}, { inputText: "a".repeat(40),
    outputText: "b".repeat(20) });
  assert.deepEqual(u, { inputTokens: 10, outputTokens: 5,
    totalTokens: 15, accuracy: "estimated" });
});

test("header parsing snapshots + neuron 80/95 guard + IST reset", () => {
  const h = parseRateLimitHeaders({
    "x-ratelimit-remaining-requests": "42",
    "x-ratelimit-limit-requests": "50",
    "x-ratelimit-remaining-tokens": "9000",
    "x-ratelimit-limit-tokens": "10000", "retry-after": "60" });
  assert.equal(h.remainingRequests, 42);
  assert.ok(h.resetAt && h.hasData);
  assert.equal(neuronGuard(5000).level, "ok");
  assert.equal(neuronGuard(8500).level, "soft-guard");
  assert.equal(neuronGuard(9600).skipWorkersAI, true);
  assert.ok(estimateNeurons("@cf/openai/gpt-oss-120b", 1000, 1000) >
    estimateNeurons("@cf/baai/bge-reranker-base", 1000, 1000));
  assert.equal(nextNeuronReset(new Date("2027-01-01T10:00:00Z"))
    .resetAtIst, "05:30 IST");
});

test("summary aggregation sorted, exact/estimated badges data", () => {
  const s = usageSummary([
    { provider: "groq", model: "a", input_tokens: 10,
      output_tokens: 5, total_tokens: 15, source_accuracy: "exact" },
    { provider: "gemini", model: "b", input_tokens: 100,
      output_tokens: 50, total_tokens: 150,
      source_accuracy: "estimated" }], []);
  assert.equal(s.totalTokens, 165);
  assert.equal(s.byModel[0].provider, "gemini");
  assert.equal(s.activeProviders, 2);
});

test("summary/thread 401 unauthenticated", async () => {
  __resetSchemaForTest?.();
  for (const path of ["/api/usage/summary?range=today",
    "/api/usage/thread/conv1"]) {
    const res = await worker.fetch(new Request("https://x" + path),
      { NEXUS_ADMIN_TOKEN: "a".repeat(48) }, { waitUntil() {} });
    assert.equal(res.status, 401, path);
  }
});

test("UI Usage tab + message meta, zero localStorage", () => {
  const ws = readFileSync(new URL("../workspaces.js", import.meta.url),
    "utf8");
  const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  assert.match(ws, /Usage & Quotas/);
  assert.match(ws, /data-usage-range/);
  assert.match(ws, /Neurons \/ 10000/);
  assert.match(app, /msg-usage/);
  assert.match(app, /~est/);
  assert.ok(!/localStorage\.setItem\([^)]*usage/i.test(ws + app));
});
