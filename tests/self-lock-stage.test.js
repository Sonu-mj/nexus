// Self-lock / focus-steal / blank-stage regression. Mocked evidence.
import test from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs";
import { runBrowserAgentLoop, validateBrowserPlan, isSelfUrl }
  from "../browser-agent.js";
import { classifyBrowserAction, isSelfOriginUrl }
  from "../src/browser/auto-browse.js";
import { validatePreviewFrame } from "../src/browser/visual-cinema.js";
import worker, { NexusBrain } from "../worker-single.js";
const read = f => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
const SELF = "https://nexus-api.crazzyjadu.workers.dev/?view=browser&mode=split";

test("self-lock guard: worker policy + plan validation block NEXUS/chrome", () => {
  for (const url of [SELF, "chrome://extensions", "chrome-extension://abc/page.html"])
    for (const action of ["set_overlay_state", "click_ref", "type_ref", "scroll_ref", "navigate"])
      assert.equal(classifyBrowserAction({ action, url }).decision, "block", action + " " + url);
  assert.equal(isSelfOriginUrl(SELF), true);
  assert.equal(isSelfUrl("https://en.wikipedia.org/"), false);
  assert.equal(validateBrowserPlan({ action: "navigate",
    payload: { url: SELF, callerSurface: "split" } }).ok, false);
  const bg = read("chrome-extension/background.js");
  assert.match(bg, /SELF_LOCK_BLOCKED/);
  assert.match(bg, /assertAutomatable\(await resolveTab\(p0\.tabId\), "set_overlay_state"\)/);
  assert.match(bg, /overlay needs an explicit non-NEXUS target tabId/);
  assert.match(read("chrome-extension/content/visual-overlay.js"), /blocked-self/);
  const manifest = JSON.parse(read("chrome-extension/manifest.json"));
  assert.ok(manifest.host_permissions.includes("https://*/*"));
  assert.ok(manifest.host_permissions.includes("http://*/*"));
});

test("split navigate transfers lease to Wikipedia tab/window, overlay only there", async () => {
  const overlays = [], plans = [];
  const out = await runBrowserAgentLoop({ goal: "Open Wikipedia",
    context: { callerSurface: "split", leasedTabId: 1, leasedUrl: SELF },
    overlay: async (s, label, tabId) => overlays.push([s, tabId]),
    execute: async plan => { plans.push(plan);
      if (plan.action === "list_tabs") return { tabs: [
        { tabId: 1, windowId: 10, active: true, self: true, title: "NEXUS", url: SELF }] };
      if (plan.action === "navigate") return { tabId: 5, windowId: 99,
        title: "Wikipedia", url: plan.payload.url, text: "free encyclopedia" };
      return { tabId: 5, windowId: 99, title: "Wikipedia",
        url: "https://en.wikipedia.org/", text: "free encyclopedia", elements: [] }; } });
  const nav = plans.find(p => p.action === "navigate");
  assert.equal(nav.payload.callerSurface, "split");
  assert.equal(out.targetTabId, 5); assert.equal(out.targetWindowId, 99);
  assert.ok(overlays.length >= 2);
  assert.ok(overlays.every(([, id]) => id === 5), JSON.stringify(overlays));
  assert.equal(overlays.at(-1)[0], "off");
});

test("automation window focused:false, capture target window, no focus steal", () => {
  const bg = read("chrome-extension/background.js");
  assert.match(bg, /chrome\.windows\.create\(\{ url: u\.href, type: "normal",\s+focused: false, width: 1280, height: 800 \}\)/);
  assert.match(bg, /nexusAutomationWindowId/);
  assert.match(bg, /captureVisibleTab\(fresh\.windowId/);
  assert.match(bg, /bindTargetTab\(loaded, p\.callerSurface\)/);
  assert.match(bg, /hideOverlaysExcept\(created\.id\)/);
  assert.ok(!/windows\.update\([^)]*focused:\s*true/.test(bg));
  assert.ok(!/tabs\.create\(\{ url: u\.href, active: true \}\)/.test(
    bg.slice(bg.indexOf('p.callerSurface === "split"'),
      bg.indexOf("Side panel / phone"))));
  assert.match(bg, /OffscreenCanvas fallback/);
  assert.match(bg, /emitCaptureError/);
  assert.match(bg, /const tab = await targetTab\(\);/);
});

test("stage relay: frame validation, BRAIN late-joiner cache, telemetry UI", async () => {
  const raw = Buffer.from("jpegbytes").toString("base64");
  const v = validatePreviewFrame({ type: "preview-frame", image: raw,
    telemetry: { type: "navigate", url: "https://en.wikipedia.org/",
      host: "en.wikipedia.org", frameSeq: 4 } });
  assert.equal(v.ok, true);
  assert.ok(v.frame.image.startsWith("data:image/jpeg;base64,"));
  assert.equal(v.frame.telemetry.frameSeq, 4);
  const err = validatePreviewFrame({ type: "preview-error",
    error: "tab not visible", telemetry: { host: "en.wikipedia.org" } });
  assert.equal(err.frame.type, "preview-error");
  const red = validatePreviewFrame({ type: "preview-frame", redacted: true,
    telemetry: { url: "https://vault.bitwarden.com/" } });
  assert.equal(red.frame.image, null);
  // BRAIN: device frame cached RAM-only, late owner subscriber replays it.
  const sent = { owner: [], device: [] };
  const mkWs = tag => ({ send: m => sent[tag].push(JSON.parse(m)),
    serializeAttachment() {}, close() {} });
  const sockets = { owner: [mkWs("owner")], device: [mkWs("device")] };
  const ctx = { setWebSocketAutoResponse() {}, acceptWebSocket() {},
    getWebSockets: t => sockets[t] || [],
    getTags: ws => ws === sockets.device[0] ? ["device"] : ["owner"],
    storage: { getAlarm: async () => null, setAlarm: async () => {},
      deleteAlarm: async () => {} } };
  const brain = new NexusBrain(ctx, { NEXUS_ADMIN_TOKEN: "test-admin-token-123456" });
  await brain.webSocketMessage(sockets.device[0], JSON.stringify(
    { type: "preview-frame", image: raw,
      telemetry: { type: "navigate", host: "en.wikipedia.org", frameSeq: 4 } }));
  assert.equal(sent.owner.at(-1).type, "preview-frame");
  sent.owner.length = 0;
  await brain.webSocketMessage(sockets.owner[0],
    JSON.stringify({ type: "preview-subscribe" }));
  assert.ok(sent.owner.some(m => m.type === "preview-frame" &&
    m.telemetry.frameSeq === 4), "late joiner replays cached frame");
  const ws = read("workspaces.js"), css = read("styles.css");
  assert.match(ws, /stageStatus/);
  assert.match(ws, /Live · Frame #/);
  assert.match(ws, /Capture blocked: /);
  assert.match(ws, /\[blocked - human takeover\]/);
  assert.match(css, /\.live-stage-view img\{position:absolute;inset:0\}/);
  assert.ok(!/localStorage/.test(read("browser-agent.js")));
});

test("browser action route fail-closed 401, self navigate blocked when authed", async () => {
  const env = { NEXUS_ADMIN_TOKEN: "test-admin-token-123456" };
  const unauth = await worker.fetch(new Request("https://x/api/browser/action",
    { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "navigate", payload: { url: SELF } }) }), env);
  assert.equal(unauth.status, 401);
  const authed = await worker.fetch(new Request("https://x/api/browser/action",
    { method: "POST", headers: { "content-type": "application/json",
      Authorization: "Bearer test-admin-token-123456" },
      body: JSON.stringify({ action: "navigate",
        payload: { url: SELF, callerSurface: "split" } }) }), env);
  assert.equal(authed.status, 403);
  assert.match((await authed.json()).error, /SELF_LOCK_BLOCKED/);
});
