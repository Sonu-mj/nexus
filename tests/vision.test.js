import test from "node:test"; import assert from "node:assert";
import { readFileSync } from "node:fs";
import { parseImageDataUrl, visionMessages, gradeBenchmark, visionPlan, BENCHMARK_PROMPT } from "../src/vision.js";

const png = "data:image/png;base64," + readFileSync(new URL("../vision-benchmark.png", import.meta.url)).toString("base64");

test("real benchmark screenshot validates", () => {
  const r = parseImageDataUrl(png); assert.equal(r.ok, true); assert.equal(r.mimeType, "image/png");
  assert.ok(r.bytes > 1000 && r.bytes < 1500000);
});
test("fake / oversized / wrong-type images refused", () => {
  assert.equal(parseImageDataUrl("data:image/png;base64," + Buffer.from("not a png at all, padding padding").toString("base64")).ok, false);
  assert.equal(parseImageDataUrl("data:image/gif;base64,R0lGODlh").ok, false);
  assert.equal(parseImageDataUrl("https://example.com/x.png").ok, false);
});
test("provider message builders, crowdsourced kinds unsupported", () => {
  const img = parseImageDataUrl(png);
  assert.equal(visionMessages("gemini", "q", img).contents[0].parts[1].inlineData.mimeType, "image/png");
  assert.equal(visionMessages("openai", "q", img)[0].content[1].type, "image_url");
  assert.equal(visionMessages("cohere", "q", img)[0].content[1].type, "image_url");
  assert.equal(visionMessages("responses", "q", img)[0].content[1].type, "input_image");
  assert.equal(visionMessages("aihorde", "q", img), null);
  assert.equal(visionMessages("pollinations", "q", img), null);
});
test("benchmark grading text/button/layout/error/action", () => {
  const good = gradeBenchmark("Order Status. Payment failed: card declined, banner below the heading. Click Retry Payment to retry.");
  assert.equal(good.score, 1); assert.equal(good.passed, 5);
  assert.equal(gradeBenchmark("I cannot see anything").score, 0);
  assert.match(BENCHMARK_PROMPT, /Retry|button/i);
});
test("DOM first spends zero quota; sensitive pauses; benchmark forces vision", () => {
  const obs = { text: "Payment failed: card declined", elements: [{ label: "Retry Payment", visible: true }] };
  const img = parseImageDataUrl(png);
  assert.equal(visionPlan({ observation: obs, goal: "retry", image: img }).visionNeeded, false);
  assert.equal(visionPlan({ observation: obs, image: img, forceVision: true }).action, "vision-model");
  assert.equal(visionPlan({ observation: { text: "Enter password and OTP" }, image: img, forceVision: true }).action, "pause-user");
  assert.equal(visionPlan({ observation: {}, image: null }).action, "request-image");
});
test("dashboard has image upload UI wired to /api/vision", () => {
  const html = readFileSync(new URL("../legacy.html", import.meta.url), "utf8");
  assert.match(html, /id="visionfile" accept="image\/png,image\/jpeg,image\/webp"/);
  assert.match(html, /api\('\/api\/vision'/);
  assert.match(html, /vision-benchmark\.png/);
});
