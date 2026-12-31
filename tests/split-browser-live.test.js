// Split-view/side-panel live bugs: browser intent routing, stage
// overlay/frames, active-tab context, provider failover dedupe.
// Mocked evidence.
import test from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs";
import { runBrowserAgentLoop } from "../browser-agent.js";
import { routeComposerPrompt, hasBrowserIntent, browserChatContext }
  from "../companion-core.js";
import worker, { dedupeFailoverCandidates, groqPayload,
  browserContextPrompt } from "../worker-single.js";
const read = f => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");

test("Open Wikipedia (no URL) navigates, overlays, snapshots, clean prose", async () => {
  const actions = [], overlays = [];
  const out = await runBrowserAgentLoop({ goal: "Open Wikipedia.",
    overlay: async (s, label, tabId) => overlays.push([s, tabId]),
    execute: async plan => { actions.push(plan.action + ":" + (plan.payload.url || plan.payload.tabId || ""));
      if (plan.action === "list_tabs") return { tabs: [{ tabId: 1, active: true, title: "NEXUS", url: "https://nexus-api.crazzyjadu.workers.dev/" }] };
      if (plan.action === "navigate") return { tabId: 5, title: "Wikipedia", url: plan.payload.url, text: "Wikipedia free encyclopedia" };
      return { tabId: 5, title: "Wikipedia", url: "https://en.wikipedia.org/", text: "Wikipedia free encyclopedia", elements: [] }; } });
  assert.deepEqual(actions, ["list_tabs:", "navigate:https://en.wikipedia.org/", "read_tab:5"]);
  assert.ok(overlays.some(([s, id]) => s === "working" && id === 5));
  assert.equal(overlays.at(-1)[0], "off");
  assert.match(out.text, /Wikipedia/);
  assert.ok(!out.text.startsWith("Browser task done. Result:"));
  assert.ok(!out.text.trim().startsWith("{"));
});

test("browser intent routes in browser view + sidepanel, never plain chat", () => {
  for (const text of ["open wikipedia", "go to github", "click search",
      "scroll down", "show the title of the page", "check my open tabs"])
    assert.equal(hasBrowserIntent(text), true, text);
  assert.equal(routeComposerPrompt({ text: "open wikipedia",
    browserView: true, explicitMode: "chat" }).route, "browser");
  assert.equal(routeComposerPrompt({ text: "open wikipedia",
    sidepanel: true, explicitMode: "chat" }).route, "browser");
  assert.equal(routeComposerPrompt({ text: "chat: open wikipedia",
    sidepanel: true }).route, "chat");
  assert.equal(routeComposerPrompt({ text: "write a poem",
    browserView: true }).route, "chat");
});

test("active-tab context injected, blocked tab redacted", () => {
  const ctx = browserChatContext({ sidepanel: true,
    activeTab: { tabId: 3, title: "Wikipedia", url: "https://en.wikipedia.org/" } });
  const prompt = browserContextPrompt({ browserContext: ctx });
  assert.match(prompt, /Driver v1 is CONNECTED/);
  assert.match(prompt, /Wikipedia/);
  assert.match(prompt, /never say you cannot open/);
  const blocked = browserChatContext({ sidepanel: true,
    activeTab: { title: "Bitwarden", url: "https://vault.bitwarden.com/" } });
  assert.equal(blocked.activeTab.title, "[blocked - human takeover]");
  assert.match(browserContextPrompt({ browserContext: blocked }),
    /\[blocked - human takeover\]/);
  assert.equal(browserContextPrompt({}), "");
});

test("provider failover dedupes same provider, Groq payload clean", () => {
  const ranked = ["gemini/a", "gemini/b", "gemini/c", "gemini/d", "gemini/e",
    "groq/openai/gpt-oss-20b", "groq/openai/gpt-oss-120b", "openrouter/x:free"]
    .map(x => { const [provider, model] = x.split(/\/(.+)/); return { provider, model }; });
  assert.deepEqual(dedupeFailoverCandidates(ranked).map(e => e.provider),
    ["gemini", "groq", "openrouter"]);
  const p = groqPayload({ model: "openai/gpt-oss-20b", maxOutputTokens: 512,
    reasoningEffort: "low" }, [{ role: "user", content: "hi" }], { stream: true });
  assert.equal(p.max_completion_tokens, 512);
  assert.equal(p.max_tokens, undefined);
  assert.equal(p.reasoning_effort, "low");
  assert.equal(p.stream, true);
  const q = groqPayload({ model: "qwen/qwen3.8-27b", maxOutputTokens: 512 }, []);
  assert.equal(q.reasoning_effort, undefined);
});

test("stage/extension wiring: frames, overlay state, overflow, 401, no localStorage", async () => {
  const app = read("app.js"), ws = read("workspaces.js"),
    bg = read("chrome-extension/background.js"), css = read("styles.css"),
    workerSrc = read("worker-single.js");
  assert.match(app, /browserView: state\.view === "browser"/);
  assert.match(app, /browserContext: browserChatContext/);
  assert.match(ws, /nexus-preview-frame/);
  assert.match(ws, /nexus-browser-stage/);
  assert.match(bg, /tabId: created\.id/);
  assert.match(bg, /setTaskState\(\{ state: "running" \}\)/);
  assert.match(bg, /capturePreview\(tab, telemetryFor\("navigate"/);
  assert.match(workerSrc, /preview-viewers/);
  assert.match(css, /\.msg\{[^}]*overflow-wrap:anywhere/);
  assert.ok(!/localStorage/.test(read("browser-agent.js")));
  const r = await worker.fetch(new Request("https://x/api/browser/action",
    { method: "POST", headers: { "content-type": "application/json" },
      body: "{}" }), { NEXUS_ADMIN_TOKEN: "test-admin-token-123456" });
  assert.equal(r.status, 401);
});
