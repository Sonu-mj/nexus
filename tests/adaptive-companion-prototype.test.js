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

test("approved home is preserved and temporary navigation is gone", () => {
  const workspaces = read("workspaces.js");
  const html = read("index.html");
  const css = read("styles.css");
  assert.match(workspaces, /I'm here\. What's next\?/);
  assert.match(workspaces, /Ask, create, learn, or get something done/);
  for (const label of ["Talk", "Activity", "My space"]) assert.match(workspaces, new RegExp(label));
  assert.match(css, /\.home\{background:#f4f1ea/);
  assert.match(css, /\.orb span\{width:38px;height:38px;border-radius:50%;background:#4f6f57\}/);
  // No temporary global view nav or mode switcher in the shell.
  assert.doesNotMatch(html, /viewNav|mode-switch|topbar/);
  assert.doesNotMatch(read("app.js"), /listWorkspaces/);
  // Contextual controls live inside each workspace instead.
  assert.match(workspaces, /context-controls/);
  assert.match(workspaces, /data-toggle-conversation/);
});

test("workspaces share ivory forest charcoal language and execution states", () => {
  const css = read("styles.css");
  for (const token of ["--ivory:#f4f1ea", "--forest:#35543f", "--charcoal:#2b2b28"])
    assert.match(css, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  const workspaces = read("workspaces.js");
  for (const id of ["home", "chat", "browser", "dev", "research", "activity", "memory", "engine"])
    assert.match(workspaces, new RegExp(`id: "${id}"`));
  for (const state of ["Verified", "Working", "Waiting", "Needs you"])
    assert.match(workspaces, new RegExp(state));
  assert.match(read("index.html"), /DESIGN BRANCH/);
  assert.match(read("index.html"), /sample data until you log in/);
  assert.match(read("app.js"), /log in from My space/);
  for (const src of [read("app.js"), workspaces])
    assert.doesNotMatch(src, /fetch\(|XMLHttpRequest|WebSocket/);
});

test("Engine Room is separately gated with all operations sections", () => {
  const workspaces = read("workspaces.js");
  assert.match(workspaces, /engineUnlocked/);
  assert.match(workspaces, /Unlock prototype/);
  assert.match(workspaces, /checks no password/);
  for (const section of ["Overview", "Intelligence", "Execution", "Engineering",
    "Evolution", "Infrastructure", "Provider management", "Provider history",
    "Model routing", "Workflow studio", "Tools", "Software engineering",
    "Continuous improvement", "Adaptive learning", "Scheduling",
    "Security", "Audit log", "Emergency controls", "Future additions"])
    assert.match(workspaces, new RegExp(section));
  assert.match(read("app.js"), /sessionStorage/);
  assert.match(workspaces, /Step-up required/);
  assert.match(workspaces, /Emergency stop/);
  assert.match(workspaces, /ENGINE_GROUPS/);
  assert.match(read("styles.css"), /engine\[data-theme="dark"\]/);
});

test("conversation persists as one node across mode transitions", () => {
  const app = read("app.js");
  assert.match(app, /conversationNode/);
  assert.match(app, /never recreates or loses the thread/);
  const css = read("styles.css");
  for (const mode of ["mode-inline", "mode-split", "mode-full"]) assert.match(css, new RegExp(mode));
  assert.match(css, /@media\(max-width:820px\)/);
  assert.match(css, /prefers-reduced-motion/);
});

test("Activity is a calm unified task view with genuine progress", () => {
  const workspaces = read("workspaces.js");
  for (const section of ["Needs your approval", "Running now", "Queued and blocked",
    "Scheduled", "Completed", "Failed, with recovery", "Search task history"])
    assert.match(workspaces, new RegExp(section));
  // Human-readable tasks with plain reasons, no job IDs or raw logs.
  assert.match(workspaces, /your laptop Chrome is offline/);
  assert.match(workspaces, /Nothing is sent until you approve it/);
  assert.match(workspaces, /Step 4 of 5/);
  assert.doesNotMatch(workspaces, /task_m|job_m|dq_m/);
  // Actions: approve/reject, pause, stop, resume, retry, review/open.
  for (const action of ["approve", "reject", "pause", "stop", "resume", "retry", "Review"])
    assert.match(workspaces, new RegExp(action));
  assert.match(workspaces, /data-open-task/);
  // Advanced management stays in Engine Room; three-item nav preserved.
  assert.match(workspaces, /diagnostics stay in/);
  assert.match(workspaces, /activity-nav/);
  // No invented percentages in Activity progress.
  const activity = workspaces.slice(workspaces.indexOf('id: "activity"'),
    workspaces.indexOf('id: "memory"'));
  assert.doesNotMatch(activity, /\d+%/);
  assert.match(read("styles.css"), /\.task-card\.is-approval/);
});

test("My space rows, memory correction, and history drawer", () => {
  const workspaces = read("workspaces.js");
  for (const row of ["Projects", "Files", "Memory", "Preferences", "Devices",
    "Privacy", "Security", "Engine Room"])
    assert.match(workspaces, new RegExp(row));
  assert.match(workspaces, /Source:/);
  assert.match(workspaces, /Save correction/);
  assert.match(workspaces, /space-row-head/);
  const app = read("app.js"), html = read("index.html"), css = read("styles.css");
  assert.match(html, /historyDrawer/);
  assert.match(app, /openHistory/);
  for (const label of ["Pinned", "Today", "Yesterday", "Earlier", "Archived",
    "Pin", "Rename", "Archive", "Confirm delete"])
    assert.match(app, new RegExp(label));
  assert.match(app, /permanent sidebar/);
  assert.match(css, /\.history-drawer\{position:fixed/);
  assert.match(css, /@media\(max-width:820px\)\{[^}]*\.history-drawer\{width:100vw/s);
  // Minimal premium: separators over cards, philosophy documented.
  assert.match(css, /Strict minimal premium pass/);
  assert.match(read("DESIGN.md"), /Plain lists, tables and separators over cards/);
  assert.match(read("DESIGN.md"), /Approved companion home is fixed/);
});

test("visual quality: depth, expressive orb, real-state waveform", () => {
  const css = read("styles.css"), workspaces = read("workspaces.js");
  assert.match(css, /minimal, not flat/);
  assert.match(css, /orb\[data-state="listening"\]/);
  assert.match(css, /orb\[data-state="working"\]/);
  assert.match(css, /@keyframes wave/);
  assert.match(css, /drawer-in/);
  // Waveform exists but starts hidden; only listening reveals it.
  assert.match(workspaces, /id="homeWave" hidden/);
  assert.match(workspaces, /ctx\.openVoice/);
  assert.match(read("app.js"), /I'm listening/);
  assert.match(read("DESIGN.md"), /Animation always reflects a real state/);
  // Home layout proportions preserved.
  assert.match(css, /\.home\{background:#f4f1ea/);
  assert.match(workspaces, /I'm here\. What's next\?/);
});

test("voice interface and approval sheet match references", () => {
  const html = read("index.html"), app = read("app.js"),
    workspaces = read("workspaces.js"), css = read("styles.css");
  assert.match(html, /voiceOverlay/);
  assert.match(html, /I'm listening\./);
  assert.match(app, /interimResults/);
  assert.match(app, /Voice is not supported here/);
  assert.match(workspaces, /ctx\.openVoice\(\)/);
  assert.match(css, /\.voice-orb \.ring/);
  assert.match(css, /\.voice-mic\{width:78px/);
  // Approval sheet: exact action, target, consequence, bound one-time.
  assert.match(workspaces, /Ready to send\?/);
  assert.match(workspaces, /careers@example\.com/);
  assert.match(workspaces, /Approve & send/);
  assert.match(workspaces, /Edit first/);
  assert.match(workspaces, /bound to these exact details and used once/);
  assert.match(css, /\.approval-sheet\{position:fixed/);
  // Interaction system basics.
  assert.match(css, /min-height:44px/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /prefers-reduced-motion/);
});

test("live integration wiring stays on design branch, Rs 0", () => {
  const api = read("api.js");
  assert.match(api, /nexus_session/);
  assert.match(api, /\/api\/auth\/login/);
  assert.match(api, /never stored|Admin token is exchanged once/);
  for (const path of ["/api/tasks", "/api/approvals", "/api/memory",
    "/api/conversations", "/models", "/chat"])
    assert.match(api, new RegExp(path.replace(/\//g, "\\/")));
  assert.match(read("INTEGRATION.md"), /Rollback/);
  assert.match(read("INTEGRATION.md"), /Limitations/);
  assert.match(read("INTEGRATION.md"), /Nothing here is deployed/);
});
