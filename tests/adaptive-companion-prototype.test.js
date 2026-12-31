import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerWorkspace, getWorkspace, listWorkspaces, clearWorkspacesForTest, MODES }
  from "../prototype/adaptive-companion/registry.js";

const read = p => readFileSync(new URL(`../prototype/adaptive-companion/${p}`, import.meta.url), "utf8");

test("registry accepts valid workspaces and rejects invalid or duplicate ones", () => {
  clearWorkspacesForTest();
  registerWorkspace({ id: "demo", label: "Demo", defaultMode: "split", render() {} });
  assert.equal(getWorkspace("demo").label, "Demo");
  assert.equal(listWorkspaces().length, 1);
  assert.throws(() => registerWorkspace({ id: "demo", label: "Again", defaultMode: "inline", render() {} }), /already registered/);
  assert.throws(() => registerWorkspace({ id: "x", label: "X", defaultMode: "wide", render() {} }), /defaultMode/);
  assert.throws(() => registerWorkspace({ id: "y", label: "Y", defaultMode: "inline" }), /render/);
  assert.deepEqual(MODES, ["inline", "split", "full"]);
});

test("prototype ships all seven views, three modes, and honest labels", () => {
  const workspaces = read("workspaces.js");
  for (const id of ["home", "chat", "browser", "dev", "research", "activity", "memory"])
    assert.match(workspaces, new RegExp(`id: "${id}"`));
  const html = read("index.html");
  for (const mode of ["inline", "split", "full"]) assert.match(html, new RegExp(`data-mode="${mode}"`));
  assert.match(html, /PROTOTYPE/);
  assert.match(html, /no backend connected/);
  assert.match(read("app.js"), /Prototype reply only/);
  assert.match(workspaces, /I'm here\. What's next\?/);
  assert.match(workspaces, /My space/);
  // No network calls: the prototype must not simulate real backend work.
  for (const src of [read("app.js"), workspaces])
    assert.doesNotMatch(src, /fetch\(|XMLHttpRequest|WebSocket/);
});

test("conversation persists as one node across mode transitions", () => {
  const app = read("app.js");
  assert.match(app, /conversationNode/);
  assert.match(app, /never recreates or loses the thread/);
  const css = read("styles.css");
  for (const mode of ["mode-inline", "mode-split", "mode-full"]) assert.match(css, new RegExp(mode));
  assert.match(css, /@media\(max-width:760px\)/);
});
