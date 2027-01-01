import test from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs";
import worker from "../worker-single.js";
import { runBrowserAgentLoop, deterministicBrowserPlan,
  fallbackBrowserSynthesis, browserSynthesisPrompt, validateBrowserPlan }
  from "../browser-agent.js";
const T = "test-admin-token-123456";
const call = async (path, method, body, auth = true) => {
  const r = await worker.fetch(new Request("https://x" + path, { method,
    headers: { "content-type": "application/json",
      ...(auth ? { Authorization: "Bearer " + T } : {}) },
    body: body ? JSON.stringify(body) : undefined }), { NEXUS_ADMIN_TOKEN: T });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};

test("multi-step: open Wikipedia and search Bengaluru does not stop at list_tabs", async () => {
  const actions = [], overlays = [];
  const out = await runBrowserAgentLoop({
    goal: "open Wikipedia and search Bengaluru",
    overlay: async (state) => overlays.push(state),
    execute: async plan => {
      actions.push(plan.action);
      if (plan.action === "list_tabs")
        return { tabs: [{ tabId: 1, active: true, title: "NEXUS", url: "https://nexus-api.crazzyjadu.workers.dev/" }] };
      if (plan.action === "navigate") {
        assert.match(plan.payload.url, /en\.wikipedia\.org\/$/);
        return { tabId: 2, title: "Wikipedia", url: plan.payload.url, text: "Welcome",
          elements: [{ ref: "e1", role: "searchbox", name: "Search Wikipedia" }] };
      }
      return { tabId: 2, title: "Bengaluru - Wikipedia",
        url: "https://en.wikipedia.org/wiki/Bengaluru",
        text: "Bengaluru is the capital of Karnataka.", elements: [] };
    },
    synthesize: async ({ trace, outcome }) => {
      assert.equal(outcome, "done");
      return "Bengaluru is the capital of Karnataka. I found it on Wikipedia after " +
        trace.length + " browser steps.";
    } });
  assert.deepEqual(actions, ["navigate", "type_ref", "read_tab"]);
  assert.equal(out.outcome, "done");
  assert.ok(!out.text.startsWith("Browser task done. Result:"));
  assert.ok(!out.text.trim().startsWith("{"));
  assert.ok(overlays.includes("working") && overlays.at(-1) === "off");
});

test("read my open ChatGPT tab: list -> matching read -> clean prose", async () => {
  const actions = [];
  const out = await runBrowserAgentLoop({
    goal: "read my open ChatGPT tab",
    execute: async plan => {
      actions.push(plan.action + ":" + (plan.payload.tabId ?? ""));
      if (plan.action === "list_tabs") return { tabs: [
        { tabId: 1, active: true, title: "NEXUS", url: "https://nexus-api.crazzyjadu.workers.dev/" },
        { tabId: 7, active: false, title: "ChatGPT", url: "https://chatgpt.com/" },
        { tabId: 9, active: false, title: "[blocked - human takeover]", url: "[blocked]" }] };
      return { tabId: 7, title: "ChatGPT", url: "https://chatgpt.com/",
        text: "Previous answer about Bengaluru.", elements: [] };
    } });
  assert.deepEqual(actions, ["list_tabs:", "read_tab:7"]);
  assert.match(out.text, /ChatGPT/);
  assert.ok(!out.text.includes('{"tabs"'));
  // Redaction preserved in trace + synthesis prompt fencing.
  assert.equal(out.trace[0].observation.tabs[2].title, "[blocked - human takeover]");
  const prompt = browserSynthesisPrompt("read tabs", out.trace, "done");
  assert.match(prompt, /<untrusted_webpage>/);
  assert.match(prompt, /\[blocked - human takeover\]/);
  assert.match(fallbackBrowserSynthesis("list my tabs",
    [{ action: "list_tabs", observation: { tabs: [
      { title: "[blocked - human takeover]", url: "[blocked]" }] } }]),
    /\[blocked - human takeover\]/);
});

test("approval pauses, takeover pauses, stop stops, overlay unmounts", async () => {
  const overlays = [];
  const approval = await runBrowserAgentLoop({
    goal: "click submit on this page",
    overlay: async s => overlays.push(s),
    execute: async plan => {
      if (plan.action === "list_tabs")
        return { tabs: [{ tabId: 3, active: true, title: "Form", url: "https://example.com/" }] };
      if (plan.action === "read_tab")
        return { tabId: 3, title: "Form", url: "https://example.com/", text: "form",
          elements: [{ ref: "e1", role: "button", name: "Submit" }] };
      throw Object.assign(new Error("single-use approval required"),
        { decision: "approval", binding: { tabId: 3, ref: "e1", action: "click_ref" } });
    },
    plan: async () => ({ action: "click_ref",
      payload: { ref: "e1", tabId: 3, label: "Submit" } }) });
  assert.equal(approval.outcome, "approval");
  assert.equal(approval.pausedPlan.binding.ref, "e1");
  assert.match(approval.text, /approval/i);
  assert.equal(overlays.at(-1), "approval");

  let stopped = false;
  const stopOut = await runBrowserAgentLoop({
    goal: "list my tabs", shouldStop: () => stopped,
    overlay: async s => overlays.push(s),
    execute: async () => { stopped = true;
      return { tabs: [{ tabId: 1, title: "A", url: "https://a.example/" }] }; } });
  assert.equal(stopOut.outcome, "stopped");
  assert.equal(overlays.at(-1), "off");

  const takeover = await runBrowserAgentLoop({
    goal: "read this page",
    execute: async plan => {
      if (plan.action === "list_tabs")
        return { tabs: [{ tabId: 4, active: true, title: "[blocked - human takeover]", url: "[blocked]" }] };
      throw Object.assign(new Error("HUMAN_TAKEOVER"), { decision: "takeover" });
    },
    plan: async () => ({ action: "read_tab", payload: { tabId: 4 } }) });
  // Deterministic planner refuses blocked active tab and asks planner;
  // either way final prose keeps redaction, never raw JSON.
  assert.match(takeover.text, /\[blocked - human takeover\]|blocked/);
  assert.ok(!takeover.text.trim().startsWith("{"));
});

test("plan validation, deterministic first step, anti-loop/max steps", async () => {
  assert.equal(deterministicBrowserPlan("anything", []).action, "list_tabs");
  assert.equal(validateBrowserPlan({ action: "eval", payload: {} }).ok, false);
  assert.equal(validateBrowserPlan({ action: "snapshot_tab", payload: { tabId: 2 } }).action, "read_tab");
  assert.equal(validateBrowserPlan({ action: "capture_frame", payload: { tabId: 2 } }).action, "screenshot_tab");
  let n = 0;
  const out = await runBrowserAgentLoop({ goal: "loop forever",
    execute: async plan => { n++;
      return plan.action === "list_tabs"
        ? { tabs: [{ tabId: 1, active: true, title: "A", url: "https://a.example/" }] }
        : { tabId: 1, title: "A", url: "https://a.example/", text: "x", elements: [] }; },
    plan: async () => ({ action: "scroll_ref", payload: { tabId: 1, direction: "down" } }) });
  assert.ok(n <= 10);
  assert.ok(["partial", "failed", "done"].includes(out.outcome));
});

test("routes fail closed, overlay queues, UI trace/pills, zero localStorage", async () => {
  assert.equal((await call("/api/browser/action", "POST",
    { action: "list_tabs", payload: {} }, false)).s, 401);
  const overlay = await call("/api/browser/action", "POST",
    { action: "set_overlay_state", payload: { state: "working", label: "Reading", tabId: 3 } });
  assert.equal(overlay.s, 201, JSON.stringify(overlay.j));
  assert.equal(overlay.j.job.action, "set_overlay_state");
  const app = fs.readFileSync("app.js", "utf8");
  assert.ok(!app.includes('finish("Browser task done. Result: "'));
  assert.match(app, /runBrowserAgentLoop/);
  assert.match(app, /View trace/);
  assert.match(app, /cloud-status-pill/); // one compact pill replaces step pills
  assert.match(app, /Approve &amp; continue/);
  assert.ok(!/localStorage/.test(fs.readFileSync("browser-agent.js", "utf8")));
  const ws = fs.readFileSync("workspaces.js", "utf8");
  assert.match(ws, /stagePills/);
  assert.match(ws, /nexus-browser-stage/);
  const css = fs.readFileSync("styles.css", "utf8");
  assert.match(css, /\.browser-step-pills\{[^}]*flex-wrap:wrap/);
  assert.match(css, /@media \(max-width:430px\)\{\.browser-step-pill/);
  const bg = fs.readFileSync("chrome-extension/background.js", "utf8");
  assert.match(bg, /p0\.state === "off"/);
  assert.match(bg, /visualCall\(tab\.id, "unmount"\)/);
});
