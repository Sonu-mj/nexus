import test from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs";
import { runBrowserAgentLoop, browserStepTimeline, BROWSER_AGENT_MAX_STEPS } from "../browser-agent.js";
import { classifyBrowserAction } from "../src/browser/auto-browse.js";
import { browserChatContext } from "../companion-core.js";
const read = p => fs.readFileSync(new URL("../"+p, import.meta.url),"utf8");
test("manifest tabGroups scripting host permissions", () => {
  const m = JSON.parse(read("chrome-extension/manifest.json"));
  for (const p of ["tabs","tabGroups","scripting","sidePanel","storage","alarms","activeTab"])
    assert.ok(m.permissions.includes(p), p);
  assert.ok(m.host_permissions.includes("https://*/*"));
  assert.ok(m.host_permissions.includes("http://*/*"));
  const bg = read("chrome-extension/background.js");
  assert.match(bg, /ensureNexusTabGroup/); assert.match(bg, /title: "NEXUS", color: "cyan"/);
  assert.match(bg, /ensureDriverInjected/); assert.match(bg, /__NEXUS_DRIVER_READY__/);
  assert.match(bg, /8000, "tab RPC"/); assert.match(bg, /setTimeout\(done, 5000\)/);
  assert.match(bg, /previewViewers\.phone/);
});
test("self-target ban all actions", () => {
  for (const action of ["read_tab","set_overlay_state","click_ref","type_ref","screenshot_tab","navigate","go_back"])
    assert.equal(classifyBrowserAction({action,url:"https://nexus-api.crazzyjadu.workers.dev/?view=browser"}).decision,"block",action);
  assert.equal(classifyBrowserAction({action:"read_tab",url:"chrome://extensions"}).decision,"block");
  const bg = read("chrome-extension/background.js");
  assert.match(bg, /SELF_LOCK_BLOCKED/);
  assert.ok(!read("browser-agent.js").includes("Expand sidebar"));
});
test("e2e wikipedia search navigate type pressEnter snapshot clean prose timeline", async () => {
  const calls = [];
  const out = await runBrowserAgentLoop({
    goal: "Open Wikipedia and search Bengaluru",
    context: { callerSurface: "sidepanel" },
    execute: async plan => { calls.push(plan.action + (plan.payload.pressEnter ? ":enter" : ""));
      if (plan.action === "list_tabs") return { tabs: [{tabId:1,active:true,self:true,title:"NEXUS",url:"https://nexus-api.crazzyjadu.workers.dev/"}] };
      if (plan.action === "navigate") return { tabId: 7, windowId: 2, title: "Wikipedia", url: "https://en.wikipedia.org/",
        elements: [{ref:"e1",role:"searchbox",name:"Search Wikipedia"}], domEpoch:"d1", urlHash:"h1", text:"Welcome" };
      if (plan.action === "type_ref") return { ok:true, tabId:7, url:"https://en.wikipedia.org/wiki/Bengaluru" };
      if (plan.action === "read_tab") return { tabId:7, title:"Bengaluru - Wikipedia", url:"https://en.wikipedia.org/wiki/Bengaluru",
        text:"Bengaluru is the capital of Karnataka.", elements:[] };
      return {}; },
    synthesize: async () => "Bengaluru is the capital of Karnataka, per the Wikipedia article I opened."
  });
  assert.deepEqual(calls, ["list_tabs","navigate","type_ref:enter","read_tab"]);
  assert.ok(!out.text.includes('{"captchaPresent"')); assert.ok(!out.text.includes('{"tabs"'));
  assert.match(out.text, /Bengaluru is the capital/);
  const tl = browserStepTimeline(out.trace);
  assert.match(tl[0], /Opened en\.wikipedia\.org/); assert.match(tl[1], /Typed "Bengaluru"/);
  assert.equal(BROWSER_AGENT_MAX_STEPS, 12);
});
test("sidepanel context title turn1 + attached tabs + blocked redaction", () => {
  const ctx = browserChatContext({ sidepanel:true, driverConnected:true,
    activeTab:{tabId:7,title:"Bengaluru - Wikipedia",url:"https://en.wikipedia.org/wiki/Bengaluru"},
    attachedTabs:[{tabId:8,title:"Bitwarden",url:"https://vault.bitwarden.com/"}] });
  assert.equal(ctx.activeTab.title, "Bengaluru - Wikipedia");
  assert.equal(ctx.attachedTabs[0].url, "[blocked]");
  const app = read("app.js");
  assert.match(app, /\+ Tabs/); assert.match(app, /nexus-active-tab/);
  assert.match(app, /Continue in Chrome Side Panel/);
  assert.match(read("chrome-extension/sidepanel-host.js"), /nexus-active-tab/);
  assert.match(read("chrome-extension/background.js"), /onActivated/);
});
test("takeover captcha blocked, overlay gradient, auth local layouts", () => {
  assert.equal(classifyBrowserAction({action:"click_ref",url:"https://vault.bitwarden.com/"}).decision,"takeover");
  assert.equal(classifyBrowserAction({action:"type_ref",label:"password"}).decision,"takeover");
  const ov = read("chrome-extension/content/visual-overlay.js");
  assert.match(ov, /linear-gradient\(120deg,#22d3ee/); assert.match(ov, /border\.done/);
  assert.match(ov, /Escape/); assert.match(ov, /Take Over/);
  const app = read("app.js");
  assert.ok(!/localStorage\.setItem/.test(app.split("browserTimeline")[0].slice(-2000)));
  assert.match(read("styles.css"), /max-width:480px/);
  // fail-closed route contract lives in worker auth gate (existing tests); assert route present
  assert.match(read("worker-single.js"), /seg\[2\] === "action"/);
});
