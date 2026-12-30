import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cacheable, cacheLookup, Dedupe, validateStructured, verifyResponse,
  decomposeGoal, selectDevice, resourceReport, BENCHMARKS } from "../src/brain.js";

test("semantic cache: safe prompts only, similarity hit, expiry respected", () => {
  assert.equal(cacheable([{ role: "user", content: "Explain photosynthesis in simple words" }]).ok, true);
  assert.equal(cacheable([{ role: "user", content: "What is the weather today" }]).ok, false);
  assert.equal(cacheable([{ role: "user", content: "hi" }, { role: "assistant", content: "x" },
    { role: "user", content: "Explain photosynthesis in simple words" }]).ok, false);
  const entries = [{ id: "1", key: "explain photosynthesis simple words",
    prompt: "Explain photosynthesis in simple words", response: "Plants make food from sunlight.",
    expiresAt: new Date(Date.now() + 3600e3).toISOString() }];
  assert.equal(cacheLookup(entries, "Explain photosynthesis in simple words please").similarity >= 0.92, true);
  assert.equal(cacheLookup(entries, "Explain gravity and orbits in detail"), null);
  entries[0].expiresAt = new Date(Date.now() - 1000).toISOString();
  assert.equal(cacheLookup(entries, "Explain photosynthesis in simple words"), null);
});
test("dedupe: identical concurrent requests share one call", async () => {
  const d = new Dedupe(); let calls = 0;
  const fn = async () => { calls++; await new Promise((r) => setTimeout(r, 10)); return 42; };
  const [a, b] = await Promise.all([d.run("k", fn), d.run("k", fn)]);
  assert.equal(calls, 1); assert.equal(a.value, 42); assert.equal(b.deduped, true);
});
test("structured validation + deterministic verification", () => {
  const schema = { type: "object", required: ["name", "score"],
    properties: { name: { type: "string", minLength: 2 }, score: { type: "number" } } };
  assert.equal(validateStructured('{"name":"nexus","score":9}', schema).ok, true);
  assert.equal(validateStructured('{"name":"n"}', schema).ok, false);
  assert.equal(validateStructured("not json", schema).ok, false);
  assert.equal(verifyResponse("research startups with source links", "See https://example.com list").verdict, "verified");
  assert.equal(verifyResponse("research startups with source links", "trust me").score < 0.8, true);
  assert.equal(verifyResponse("q", "").verdict, "weak");
});
test("decomposition has dependencies, lifecycle, loop guard", () => {
  const d = decomposeGoal("Research Bangalore startups and build a dashboard app");
  assert.deepEqual(d.lifecycle, ["Understand","Plan","Execute","Observe","Verify","Correct","Complete","Learn"]);
  const exec = d.steps.find((s) => s.id === "execute");
  assert.ok(exec.dependsOn.includes("research") && exec.dependsOn.includes("build"));
  assert.match(d.loopGuard, /twice/);
});
test("device selection: online capable only, offline checkpoints", () => {
  const now = Date.now();
  const devices = [
    { id: "a", name: "old", capabilities: ["dom"], lastSeenAt: new Date(now - 3600e3).toISOString() },
    { id: "b", name: "chrome", capabilities: ["dom", "click"], lastSeenAt: new Date(now - 5000).toISOString() },
  ];
  assert.equal(selectDevice(devices, { capability: "click" }, now).device.id, "b");
  assert.equal(selectDevice(devices, { capability: "vision" }, now).device, null);
  assert.match(selectDevice([], {}, now).note, /resume when/);
});
test("resource optimiser: 30% target, conserve/pause modes, Rs 0", () => {
  const r = resourceReport({ workerRequests: 1000, storageUsedBytes: 1e9, verifiedAvailableBytes: 5e12, devicesOnline: 1 });
  assert.equal(r.costRs, 0); assert.equal(r.mode, "normal"); assert.equal(r.policy.boundedConcurrency, 3);
  assert.equal(resourceReport({ workerRequests: 95000 }).mode, "pause-nonessential");
  assert.equal(resourceReport({ storageUsedBytes: 6e9, verifiedAvailableBytes: 1e10 }).mode, "conserve");
});
test("benchmarks labelled mocked vs real; extension manifest MV3 safe", () => {
  assert.ok(BENCHMARKS.every((b) => b.kind && b.measure.length));
  assert.ok(BENCHMARKS.some((b) => b.kind === "mocked") && BENCHMARKS.some((b) => b.kind === "real"));
  const manifest = JSON.parse(readFileSync(new URL("../chrome-extension/manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(!JSON.stringify(manifest).includes("<all_urls>"));
  const popup = readFileSync(new URL("../chrome-extension/popup.js", import.meta.url), "utf8");
  assert.match(popup, /password/); assert.match(popup, /refused: password field/);
});
