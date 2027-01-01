// Self-snapshot + raw-JSON dump regression. Mocked evidence.
import test from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs";
import { runBrowserAgentLoop, validateBrowserPlan, compactObservation,
  fallbackBrowserSynthesis, isForbiddenSelfUrl, looksLikeRawJsonDump }
  from "../browser-agent.js";
import { classifyBrowserAction } from "../src/browser/auto-browse.js";
const read = f => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
const SELF = "https://nexus-api.crazzyjadu.workers.dev/?view=browser&mode=split";
const SIDEBAR = [{ ref: "e1", role: "button", name: "Expand sidebar" },
  { ref: "e2", role: "button", name: "New chat" },
  { ref: "e4", role: "button", name: "Workspaces" }];

test("isForbiddenSelfUrl + every handler rejects self on worker policy", () => {
  for (const url of [SELF, "chrome://extensions", "chrome-extension://x/p.html",
      "edge://settings", "about:blank"])
    assert.equal(isForbiddenSelfUrl(url), true, url);
  assert.equal(isForbiddenSelfUrl("https://en.wikipedia.org/"), false);
  for (const action of ["snapshot_tab", "read_tab", "click_ref", "type_ref",
      "scroll_ref", "upload_ref", "set_overlay_state", "capture_frame",
      "screenshot_tab", "read_page_diagnostics", "navigate", "snapshot"])
    assert.equal(classifyBrowserAction({ action, url: SELF }).decision,
      "block", action);
  // Planner cannot aim at a known self tabId either.
  assert.equal(validateBrowserPlan({ action: "read_tab", payload: { tabId: 1 } },
    { selfTabIds: [1] }).ok, false);
  const bg = read("chrome-extension/background.js");
  assert.match(bg, /function isForbiddenSelfUrl/);
  assert.match(bg, /is NEXUS\/chrome itself; never snapshot/);
  assert.ok(!/active: true, currentWindow: true/.test(bg),
    "no active-tab fallback in extension");
  assert.match(bg, /mostRecentTargetTab/);
  assert.match(bg, /never slice JSON mid-string/);
});

test("self snapshot is discarded whole, sidebar never surfaces", () => {
  const obs = compactObservation("read_tab", { tabId: 1, windowId: 10,
    title: "NEXUS", url: SELF, text: "Expand sidebar New chat",
    elements: SIDEBAR, captchaPresent: false, domEpoch: "17qw9vj" });
  assert.equal(obs.self, true);
  assert.deepEqual(obs.elements, []); assert.equal(obs.text, "");
  const text = fallbackBrowserSynthesis("read this page",
    [{ action: "read_tab", observation: obs }], "done");
  assert.ok(!/Expand sidebar|New chat|Workspaces|captchaPresent/.test(text));
});

test("truncated/double-encoded snapshot JSON never dumps into chat", async () => {
  const snap = JSON.stringify({ captchaPresent: false, domEpoch: "x",
    elements: SIDEBAR, title: "Wikipedia", url: "https://en.wikipedia.org/",
    text: "free encyclopedia" });
  for (const result of [snap.slice(0, 120), JSON.stringify(snap),
      { text: snap }, { result: snap }]) {
    const obs = compactObservation("read_tab", result);
    assert.ok(!looksLikeRawJsonDump(obs.text), JSON.stringify(obs));
    assert.ok(!/captchaPresent/.test(JSON.stringify(obs.elements)));
  }
  const out = await runBrowserAgentLoop({ goal: "Open Wikipedia",
    context: { callerSurface: "split" },
    synthesize: async () => 'I opened/read the page. {"captchaPresent":false,"elements":[]}',
    execute: async plan => plan.action === "list_tabs"
      ? { tabs: [{ tabId: 1, windowId: 10, active: true, self: true,
          title: "NEXUS", url: SELF }] }
      : plan.action === "navigate"
        ? { tabId: 5, windowId: 99, title: "Wikipedia",
            url: "https://en.wikipedia.org/", text: "free encyclopedia" }
        : snap.slice(0, 160) });
  assert.ok(!/\{"captchaPresent"|\{"tabs":|Expand sidebar/.test(out.text), out.text);
  assert.match(out.text, /Wikipedia/);
});

test("lease binds to target and explicit tabId/windowId ride every step", async () => {
  const plans = [], overlays = [];
  const out = await runBrowserAgentLoop({ goal: "Open Wikipedia and scroll down",
    context: { callerSurface: "split", leasedTabId: 1, leasedUrl: SELF },
    overlay: async (s, label, tabId, windowId) => overlays.push([s, tabId, windowId]),
    execute: async plan => { plans.push(plan);
      if (plan.action === "list_tabs") return { tabs: [
        { tabId: 1, windowId: 10, active: true, self: true, title: "NEXUS", url: SELF }] };
      if (plan.action === "navigate") return { tabId: 5, windowId: 99,
        title: "Wikipedia", url: "https://en.wikipedia.org/", text: "hi" };
      return { tabId: 5, windowId: 99, title: "Wikipedia",
        url: "https://en.wikipedia.org/", text: "hi", elements: [] }; } });
  const afterNav = plans.slice(plans.findIndex(p => p.action === "navigate") + 1);
  assert.ok(afterNav.length >= 1);
  for (const p of afterNav) {
    assert.equal(p.payload.tabId, 5, p.action);
    assert.equal(p.payload.windowId, 99, p.action);
  }
  assert.ok(overlays.every(([, id]) => id === 5), JSON.stringify(overlays));
  assert.equal(out.targetTabId, 5); assert.equal(out.targetWindowId, 99);
});

test("read current page picks most recent non-NEXUS tab, else asks", async () => {
  const plans = [];
  await runBrowserAgentLoop({ goal: "show the title of the page",
    execute: async plan => { plans.push(plan);
      if (plan.action === "list_tabs") return { tabs: [
        { tabId: 1, windowId: 10, active: true, self: true, lastAccessed: 300,
          title: "NEXUS", url: SELF },
        { tabId: 7, windowId: 10, active: false, lastAccessed: 100,
          title: "Old", url: "https://example.com/" },
        { tabId: 8, windowId: 11, active: false, lastAccessed: 200,
          title: "Recent", url: "https://en.wikipedia.org/" }] };
      return { tabId: 8, windowId: 11, title: "Recent",
        url: "https://en.wikipedia.org/", text: "hi" }; } });
  assert.equal(plans.find(p => p.action === "read_tab").payload.tabId, 8);
  const ask = await runBrowserAgentLoop({ goal: "summarize this page",
    execute: async () => ({ tabs: [{ tabId: 1, windowId: 10, active: true,
      self: true, title: "NEXUS", url: SELF }] }) });
  assert.equal(ask.outcome, "ask");
  assert.match(ask.text, /Which site should I open/);
});

test("no raw JSON templates remain in user-facing browser code", () => {
  for (const f of ["browser-agent.js", "app.js", "src/browser-intent.js"])
    assert.ok(!read(f).includes("I opened/read"), f);
  assert.ok(!read("app.js").includes('finish("Browser task done. Result: "'));
  assert.ok(!/localStorage/.test(read("browser-agent.js")));
});
