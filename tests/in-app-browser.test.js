import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pagePreview, openResultText, inAppTimeline, secondaryLink,
  isInteractiveGoal, interactiveOfflineText, hasTapInstruction,
  fetchPagePreview } from "../src/browser/in-app.js";
import { phoneFallbackPlan } from "../src/device/android.js";
import { routeComposerPrompt } from "../companion-core.js";
const read = f => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const HTML = `<html><head><title>Wikipedia, the free encyclopedia</title>
<meta name="description" content="Wikipedia is a free online encyclopedia.">
</head><body><h1>Welcome to Wikipedia</h1><h2>Featured article</h2>
<p>The free encyclopedia that anyone can edit, with millions of articles.</p>
<script>alert(1)</script></body></html>`;

test("pure open: preview card + tap-free result inside NEXUS", async () => {
  const preview = pagePreview(HTML, "https://en.wikipedia.org/");
  assert.equal(preview.title, "Wikipedia, the free encyclopedia");
  assert.match(preview.summary, /free online encyclopedia/);
  assert.deepEqual(preview.headings, ["Welcome to Wikipedia", "Featured article"]);
  const text = openResultText(preview, "https://en.wikipedia.org/");
  assert.match(text, /NEXUS ke andar khul gaya/);
  assert.equal(hasTapInstruction(text), false);
  const fetched = await fetchPagePreview({ url: "https://en.wikipedia.org/",
    fetchFn: async () => ({ ok: true, status: 200, url: "https://en.wikipedia.org/",
      text: async () => HTML }) });
  assert.equal(fetched.domain, "en.wikipedia.org");
  // bot-blocked homepage: honest, still no tap instruction
  const blocked = await fetchPagePreview({ url: "https://www.youtube.com/",
    fetchFn: async () => ({ ok: true, status: 200,
      text: async () => "Our systems have detected unusual traffic. CAPTCHA" }) });
  assert.equal(blocked, null);
  assert.equal(hasTapInstruction(
    openResultText(null, "https://www.youtube.com/")), false);
});

test("timeline + secondary-only link, never primary", () => {
  const tl = inAppTimeline("open", "Wikipedia");
  assert.equal(tl.length, 3);
  assert.match(tl[0].label, /NEXUS ke andar browser khola/);
  assert.ok(tl.every(x => x.status === "done"));
  const link = secondaryLink("https://en.wikipedia.org/");
  assert.equal(link.secondary, true);
  assert.match(link.label, /Bahir kholna hai to/);
  const app = read("app.js");
  assert.match(app, /class="secondary-link"/);
  assert.match(app, /live-browser-frame/);
  assert.doesNotMatch(app, /button par tap|neeche wale button/i);
  const worker = read("worker-single.js");
  assert.match(worker, /inApp: true/);
  assert.match(worker, /openLink: secondaryLink/);
  assert.doesNotMatch(worker, /tappable phone|button par tap/i);
});

test("routing: open/search/read auto-execute in-app; interactive offline honest", () => {
  assert.equal(routeComposerPrompt({ text: "YouTube kholo" }).route, "cloud_open");
  assert.equal(routeComposerPrompt({ text: "Open Wikipedia" }).route, "cloud_open");
  assert.equal(phoneFallbackPlan("YouTube kholo").kind, "in_app_open");
  assert.equal(isInteractiveGoal("login karke form fill karo"), true);
  assert.equal(isInteractiveGoal("Open Wikipedia"), false);
  const t = interactiveOfflineText("Public result yaha hai.");
  assert.match(t, /offline hain/);
  assert.match(t, /Public result/);
  assert.equal(hasTapInstruction(t), false);
});

test("live browser view: URL bar, frame, timeline, honest cloud label", () => {
  const app = read("app.js"), ws = read("workspaces.js"), css = read("styles.css");
  assert.match(app, /live-browser-bar/);
  assert.match(app, /live-browser-url/);
  assert.match(app, /live-browser-frame/);
  assert.match(app, /Cloud preview/);
  assert.match(app, /Live driver/);
  assert.match(app, /nexus-cloud-preview/);
  assert.match(app, /liveView: \{ url: openLinkPlan\(goal\)/);
  assert.match(ws, /id="cloudPreview"/);
  assert.match(ws, /id="stageUrl"/);
  assert.match(ws, /Cloud preview - NEXUS ke andar chal raha hai/);
  assert.doesNotMatch(ws, /link phone par khulega/);
  assert.match(css, /\.live-browser-frame/);
});

test("exact owner phrase: open youtube in browser -> in-app live, no tap", () => {
  for (const phrase of ["open youtube in browser",
      "browser me youtube kholo", "youtube ko browser me kholo",
      "browser me kholo youtube", "Open Wikipedia in browser"]) {
    assert.equal(routeComposerPrompt({ text: phrase }).route, "cloud_open", phrase);
    assert.equal(phoneFallbackPlan(phrase).kind, "in_app_open", phrase);
  }
  assert.match(phoneFallbackPlan("open youtube in browser").url, /youtube\.com/);
  // No tap-button path anywhere in shipped shell assets.
  for (const f of ["app.js", "companion-core.js", "worker-assets/app.js",
      "worker-assets/companion-core.js", "index.html"])
    assert.doesNotMatch(read(f), /tap karo|button par tap|Instant open link/i, f);
  // Cache bumped so installed PWA drops the stale shell; update reloads once.
  assert.match(read("sw.js"), /nexus-shell-v26-youtube-search/);
  assert.match(read("index.html"), /controllerchange/);
  assert.match(read("index.html"), /updateViaCache:"none"/);
});
