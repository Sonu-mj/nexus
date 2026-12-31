// Agent Optimization Engine mocked tests.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker, { __resetSchemaForTest } from "../worker-single.js";
import { complexityGate, parallelPrefetch, pruneTools,
  maskObservation, AntiLoop, MemoCache, subrequestBudget } from
  "../src/agent/optimizer.js";
import { compilePrompt, splitRolling } from
  "../src/agent/prompt-compiler.js";
import { TOOLS } from "../src/tools/index.js";

test("fastpath skip + prefetch timeout", async () => {
  const g = complexityGate("ok");
  assert.equal(g.fastPath, true);
  assert.ok(g.skip.includes("reranker"));
  assert.equal(complexityGate("explain this architecture in depth")
    .fastPath, false);
  const r = await parallelPrefetch({
    fast: async () => 1,
    slow: () => new Promise(res => setTimeout(() => res(2), 2000)),
  }, 100);
  assert.equal(r.results.fast.value, 1);
  assert.equal(r.results.slow.ok, false);
});

test("ZoneA byte identical, budget keeps previous", () => {
  const a = compilePrompt({ persona: "P", security: "S", tier1: "T",
    style: "short", ist: "10:00", memories: "m" });
  const b = compilePrompt({ persona: "P", security: "S", tier1: "T",
    style: "short", ist: "11:00", memories: "other" });
  assert.equal(a.zoneA, b.zoneA);
  const history = Array.from({ length: 30 }, (_, i) => ({
    role: "user", content: "msg" + i + " " + "x".repeat(2000) }));
  const c = compilePrompt({ persona: "P", history });
  assert.equal(c.history[c.history.length - 1].content,
    history[29].content);
  const split = splitRolling(history);
  assert.equal(split.verbatim.length, 10);
});

test("pruning 0 QA, <=6 targeted, masking 50KB", () => {
  assert.equal(pruneTools(TOOLS, "hi").tools.length, 0);
  assert.ok(pruneTools(TOOLS, "check gmail email calendar schedule")
    .tools.length <= 6);
  const big = "head\n" + "x".repeat(50000) + "\nError: boom\ntail";
  const masked = maskObservation(big);
  assert.ok(masked.length < 6000);
  assert.match(masked, /masked/);
});

test("anti-loop, memoization invalidate, subrequest guard", () => {
  const loop = new AntiLoop();
  assert.equal(loop.check("http_read", { url: "x" }).blocked, false);
  assert.equal(loop.check("http_read", { url: "x" }).blocked, true);
  loop.record("fs_read", false); loop.record("fs_read", false);
  assert.equal(loop.check("fs_read", { path: "a" }).blocked, true);
  const memo = new MemoCache();
  memo.set("k", 1); assert.equal(memo.get("k"), 1);
  memo.invalidateWrites(); assert.equal(memo.get("k"), null);
  assert.equal(subrequestBudget(44).ok, true);
  assert.equal(subrequestBudget(45).ok, false);
});

test("optimization APIs 401, UI, zero localStorage", async () => {
  __resetSchemaForTest?.();
  for (const [path, method] of [["/api/optimization/metrics", "GET"],
    ["/api/optimization/benchmark", "POST"]]) {
    const res = await worker.fetch(new Request("https://x" + path,
      { method }), { NEXUS_ADMIN_TOKEN: "a".repeat(48) },
      { waitUntil() {} });
    assert.equal(res.status, 401, path);
  }
  const ws = readFileSync(new URL("../workspaces.js", import.meta.url),
    "utf8");
  assert.match(ws, /Run Benchmark/);
  assert.match(ws, /Latency waterfall/);
  assert.ok(!/localStorage\.setItem\([^)]*optim/i.test(ws));
});
