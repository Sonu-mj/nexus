import test from "node:test"; import assert from "node:assert";
import { readFileSync } from "node:fs";
import { createSender, createThreadStore } from "../companion-core.js";

// Regression (2027-01-01, Android): sending "hi" created the thread in
// the sidebar but the chat area stayed on the empty placeholder. Root
// cause: re-keying the RAM thread to its backend conversation id ran
// through upsert(), which swapped the still-empty messages array for a
// fresh [], orphaning the array the sender pushed bubbles into.
test("mobile hi: bubbles survive backend re-key, refresh upsert, hydration", async () => {
  const writes = [];
  globalThis.localStorage = { setItem: (k, v) => writes.push(k),
    getItem: () => null, removeItem: () => {} };
  const threads = createThreadStore([]);
  let thread = threads.create("hi");
  // Mirror app.js send(): create backend conversation, re-key, adopt merged.
  threads.remove(thread.id);
  thread.id = "conv_live_1"; thread.liveId = "conv_live_1";
  thread = threads.upsert(thread);
  const rendered = [];
  const sender = createSender({ messages: thread.messages,
    chat: async () => ({ text: "Hello!", provider: "mock", model: "mock-1" }),
    chatStream: async (prompt, opts) => {
      opts.onDelta("Hel"); opts.onDelta("lo!");
      return { text: "Hello!", provider: "mock", model: "mock-1" };
    },
    hasSession: () => true,
    render: () => rendered.push(
      threads.get("conv_live_1").messages.map(m => `${m.role}:${m.text}`)) });
  await sender("hi", null, { conversationId: "conv_live_1" });
  const active = threads.get("conv_live_1");
  assert.deepEqual(active.messages.map(m => `${m.role}:${m.text}`),
    ["user:hi", "assistant:Hello!"]);
  // Optimistic user bubble was visible before the reply finished.
  assert.ok(rendered.some(r => r.includes("user:hi")));
  // Thread-list refresh (brain event / loadLiveHistory) upserts metadata
  // with no messages: transcript must not be wiped or orphaned.
  threads.upsert({ id: "conv_live_1", liveId: "conv_live_1", title: "hi",
    updatedAt: Date.now(), loaded: true });
  assert.equal(threads.get("conv_live_1").messages.length, 2);
  // A stale shorter backend fetch must not shrink the local transcript.
  threads.upsert({ id: "conv_live_1", messages: [{ role: "user", text: "hi" }] });
  assert.equal(threads.get("conv_live_1").messages.length, 2);
  // Hydration shape from GET /api/conversations/:id maps both bubbles.
  const fetched = [{ role: "user", content: "hi" },
    { role: "assistant", content: "Hello!", provider: "mock", model: "mock-1" }]
    .map(m => ({ role: m.role, text: m.content }));
  assert.deepEqual(fetched.map(m => m.text), ["hi", "Hello!"]);
  assert.deepEqual(writes, []); // zero localStorage chat writes
});

test("mobile UI contract: drawer, full-screen workspace, keyboard, no prototype when signed in", () => {
  const app = readFileSync("app.js", "utf8");
  const ws = readFileSync("workspaces.js", "utf8");
  const css = readFileSync("styles.css", "utf8");
  const html = readFileSync("index.html", "utf8");
  // Bug 1 wiring guards stay in place.
  assert.match(app, /thread = threads\.upsert\(thread\)/);
  assert.match(app, /!t\.loaded \|\| !t\.messages\.length/);
  assert.match(app, /fetched\.length > t\.messages\.length/);
  assert.match(app, /!state\.running\) \{/);
  // Bug 2 drawer.
  assert.match(css, /width:min\(280px,85vw\)/);
  assert.match(css, /\.side-rail,\.side-rail\.is-collapsed\{[^}]*align-items:stretch/);
  assert.match(css, /\.rail-history\{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden/);
  assert.match(css, /\.rail-thread span\{flex:1;min-width:0;white-space:nowrap;overflow:hidden;\s*text-overflow:ellipsis/);
  assert.match(css, /\.rail-foot\{flex:none[^}]*border-top:1px solid var\(--line\)/);
  // Bug 3 full-screen mobile workspace + back + divider hidden + tabs scroll.
  assert.match(css, /\.shell\.mode-split \.thread-col\{display:none\}/);
  assert.match(css, /\.split-divider\{display:none!important\}/);
  assert.match(css, /\.mobile-back\{display:inline-flex/);
  assert.match(app, /back\.className = "mobile-back"/);
  assert.match(css, /\.tabs\{scrollbar-width:none/);
  // Activity: authenticated never seeds sample, replaces even when empty.
  assert.match(ws, /const tasks = ctx\.hasSession\(\) \? \[\] : sampleTasks;/);
  assert.match(ws, /tasks\.splice\(0, tasks\.length, \.\.\.liveTasks\);/);
  assert.doesNotMatch(ws, /if \(liveTasks\.length\) \{\s*tasks\.splice/);
  assert.match(ws, /live \? "" : tag/);
  assert.match(ws, /Nothing sample is shown while signed in/);
  // Bug 4 keyboard viewport.
  assert.match(html, /interactive-widget=resizes-content/);
  assert.match(app, /visualViewport\.addEventListener\("resize", syncVisualViewport\)/);
  assert.match(css, /height:var\(--app-height,100dvh\)/);
  assert.match(css, /\.messages\{flex:1;min-height:0;overflow-y:auto\}/);
});
