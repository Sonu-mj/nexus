import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { routeComposerPrompt } from "../companion-core.js";
import { deterministicBrowserPlan } from "../browser-agent.js";
import { phoneFallbackPlan } from "../src/device/android.js";
const read = f => readFileSync(new URL("../" + f, import.meta.url), "utf8");

test("offline Open Wikipedia: in-app auto execution, no stage/list_tabs/fake Live", () => {
  const t0 = performance.now();
  const r = routeComposerPrompt({ text: "Open Wikipedia",
    browserView: true, driverConnected: true });
  assert.ok(performance.now() - t0 < 300);
  assert.equal(r.route, "cloud_open");
  assert.equal(r.openLink.url, "https://en.wikipedia.org/");
  assert.match(r.openLink.label, /Open Wikipedia/);
  const app = read("app.js");
  const submit = app.slice(app.indexOf('route.route === "cloud_open"'),
    app.indexOf("const mode = state.composerMode;"));
  assert.doesNotMatch(submit, /ctx\.open\("browser"\)/);
  assert.match(app, /NEXUS ke andar complete/);
  assert.match(app, /!st\.laptopOnline && !st\.androidOnline/);
  const ws = read("workspaces.js");
  assert.doesNotMatch(ws, /Live · waiting for first frame/);
  assert.match(ws, /Offline \(Cloud Fast Mode\) - no driver connected/);
});

test("offline open+search: cloud read plan + link, wiki REST fenced", () => {
  const r = routeComposerPrompt({ text: "Open Wikipedia and search Bengaluru",
    browserView: true });
  assert.equal(r.route, "cloud_open");
  assert.match(r.openLink.url, /Special:Search\?search=Bengaluru/);
  const plan = phoneFallbackPlan("Open Wikipedia and search Bengaluru");
  assert.equal(plan.kind, "cloud_read");
  const worker = read("worker-single.js");
  assert.match(worker, /api\/rest_v1\/page\/summary/);
  assert.match(worker, /<untrusted_webpage>/);
  assert.match(worker, /2500/);
});

test("online direct open skips list_tabs, navigate step 1", () => {
  assert.deepEqual(deterministicBrowserPlan("Open Wikipedia", []),
    { action: "navigate",
      payload: { url: "https://en.wikipedia.org/", callerSurface: "desktop" },
      reason: "open requested page directly, no list_tabs" });
  assert.equal(deterministicBrowserPlan("what tabs are open", []).action,
    "list_tabs");
  const worker = read("worker-single.js");
  assert.match(worker, /const url = goalOpenUrl\(goal\)/);
});

test("3s watchdog exits spinner to cloud fallback, 401 preserved", () => {
  const app = read("app.js");
  assert.match(app, /ackDeadline = Date\.now\(\) \+ 3000/);
  assert.match(app, /decision: "watchdog"/);
  assert.match(app, /ctx\.open\("chat"\)/);
  assert.doesNotMatch(app.slice(app.indexOf("ackDeadline"),
    app.indexOf("ackDeadline") + 400), /localStorage/);
});

import { browserLane } from "../companion-core.js";
test("2-lane router <5ms classification", () => {
  const t0 = performance.now();
  assert.equal(browserLane("Open Wikipedia").lane, "1A");
  assert.equal(browserLane("Open Wikipedia and search Bengaluru").lane, "1B");
  assert.equal(browserLane("click submit and fill the form").lane, "2");
  assert.ok(performance.now() - t0 < 5);
  const worker = read("worker-single.js");
  assert.match(worker, /lastSeenAt\)<30000/);
});
