import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { studioGenerateImage, studioEditImage, studioNeuronDecision,
  decodeBase64Image, imageMagic } from "../src/studio.js";

const PNG = Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1,2,3]);
const PNG_B64 = Buffer.from(PNG).toString("base64");

test("studio image generate: flux base64, guard, usage log", async () => {
  const logs = [];
  const env = { AI: { run: async (model) => {
    assert.match(model, /flux-1-schnell/);
    return { image: PNG_B64 };
  } } };
  const out = await studioGenerateImage(env,
    { prompt: "a clean desk", ratio: "1:1", style: "Photoreal" },
    { usedToday: 100, logUsage: async (r) => logs.push(r) });
  assert.equal(out.mime, "image/png");
  assert.equal(out.imageBase64, PNG_B64);
  assert.equal(logs[0].taskType, "studio-image-generate");
  assert.ok(logs[0].estimatedNeurons > 0);
});

test("studio neuron guard: 80 warn, 95 projected hard skip, no AI call", async () => {
  assert.equal(studioNeuronDecision(8100, 10).warn, true);
  assert.equal(studioNeuronDecision(9400, 200).allowed, false);
  let calls = 0;
  await assert.rejects(studioGenerateImage(
    { AI: { run: async () => { calls++; return { image: PNG_B64 }; } } },
    { prompt: "x" }, { usedToday: 9900 }), /Neuron guard/);
  assert.equal(calls, 0);
});

test("studio image edit: magic bytes, mask model, invalid upload refused", async () => {
  assert.equal(imageMagic(PNG).type, "png");
  assert.throws(() => decodeBase64Image(Buffer.from("not image").toString("base64")),
    /magic-byte/);
  const env = { AI: { run: async (model, input) => {
    assert.match(model, /inpainting/);
    assert.ok(Array.isArray(input.image) && Array.isArray(input.mask));
    return PNG;
  } } };
  const out = await studioEditImage(env, { prompt: "remove object",
    imageBase64: PNG_B64, maskBase64: PNG_B64 }, { usedToday: 0 });
  assert.equal(out.masked, true);
});

test("studio routes fail closed and no local persistence/CDN in studio code", () => {
  const worker = readFileSync(new URL("../worker-single.js", import.meta.url), "utf8");
  assert.match(worker, /seg\[1\] === "studio"/);
  // Studio sits inside authenticated /api handling, after authorize gate.
  assert.ok(worker.indexOf('seg[1] === "studio"') >
    worker.indexOf("authorize"));
  for (const f of ["../src/studio.js", "../studio/studio-ui.js"]) {
    const src = readFileSync(new URL(f, import.meta.url), "utf8");
    assert.doesNotMatch(src, /localStorage|indexedDB|sessionStorage/);
    assert.doesNotMatch(src, /https:\/\/(cdn|unpkg|jsdelivr)/);
  }
});
