// Regression: owner in thin-shell side panel (Wikipedia active) typed
// "show the title of the page" and plain chat answered his profile name.
// Side panel must default to Browser task on the active tab; explicit
// chat choice and non-sidepanel chat stay unchanged. Mocked evidence.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isSidepanelSearch, hasPageIntent, routeComposerPrompt,
  browserSnapshotAnswer } from "../companion-core.js";

const read = f => readFileSync(new URL("../" + f, import.meta.url), "utf8");

test("sidepanel detection + page intent", () => {
  assert.equal(isSidepanelSearch("?mode=sidepanel&view=browser"), true);
  assert.equal(isSidepanelSearch("?mode=split&view=browser"), false);
  assert.equal(isSidepanelSearch(""), false);
  assert.equal(hasPageIntent("show the title of the page"), true);
  assert.equal(hasPageIntent("scroll down and click Submit"), true);
  assert.equal(hasPageIntent("is page ka heading batao"), true);
  assert.equal(hasPageIntent("write a poem about rain"), false);
});

test("sidepanel defaults to browser, page intent or not", () => {
  const title = routeComposerPrompt(
    { text: "show the title of the page", sidepanel: true });
  assert.equal(title.route, "browser");
  assert.equal(title.reason, "sidepanel-browser-intent");
  assert.equal(routeComposerPrompt(
    { text: "hello there", sidepanel: true }).route, "browser");
  assert.equal(routeComposerPrompt(
    { text: "hello there", sidepanel: true }).reason, "sidepanel-default");
});

test("explicit chat choice inside sidepanel is preserved", () => {
  // Browser intent dispatches to Driver even after pill cleared;
  // only chat: prefix / non-browser prompts stay plain chat.
  assert.equal(routeComposerPrompt({ text: "show the title of the page",
    sidepanel: true, explicitMode: "chat" }).route, "browser");
  assert.equal(routeComposerPrompt({ text: "write a poem",
    sidepanel: true, explicitMode: "chat" }).route, "chat");
  const prefixed = routeComposerPrompt(
    { text: "chat: show the title of the page", sidepanel: true });
  assert.equal(prefixed.route, "chat");
  assert.equal(prefixed.goal, "show the title of the page");
});

test("non-sidepanel chat unchanged, explicit browser still routes", () => {
  assert.equal(routeComposerPrompt(
    { text: "show the title of the page" }).route, "chat");
  assert.equal(routeComposerPrompt(
    { text: "hello" }).reason, "normal-chat");
  assert.equal(routeComposerPrompt({ text: "read it",
    explicitMode: "browser" }).route, "browser");
  const prefixed = routeComposerPrompt({ text: "Browser task: read it" });
  assert.equal(prefixed.route, "browser");
  assert.equal(prefixed.goal, "read it");
});

test("title/heading answered deterministically from snapshot", () => {
  const snap = { title: "Wikipedia", url: "https://wikipedia.org/",
    headings: ["Wikipedia"] };
  assert.match(browserSnapshotAnswer("show the title of the page", snap),
    /Page title: Wikipedia/);
  assert.match(browserSnapshotAnswer("main heading batao", snap),
    /Main heading: Wikipedia/);
  assert.equal(browserSnapshotAnswer("summarise this page", snap), null);
  assert.equal(browserSnapshotAnswer("show the title", null), null);
});

test("cloud wiring: bridge active tab, pipeline, state, no reload needed", () => {
  const app = read("app.js"), api = read("api.js");
  assert.match(app, /isSidepanelSearch\(location\.search\)/);
  assert.match(app, /composerMode: sidepanel \? "browser" : null/);
  assert.match(app, /routeComposerPrompt\(\{ text, sidepanel/);
  assert.match(app, /driverCommand\("list_tabs"\)/);
  assert.match(app, /nexus-driver-command/);
  assert.match(app, /runBrowserAgentLoop/);
  assert.match(app, /NEXUS ke andar browser khol raha hu/);
  assert.match(app, /explicitChat: sidepanel/);
  // mode=sidepanel must survive syncUrl or a panel reload loses routing
  assert.match(app, /sidepanel \? "sidepanel" : state\.mode/);
  assert.match(api, /browserAction:.*\/api\/browser\/action/s);
  assert.match(api, /browserJobs:.*\/api\/devices\/jobs/s);
});

import { tabLeaseChip } from "../companion-core.js";
test("control chip: sidepanel only, grant then release states", () => {
  const tab = { tabId: 7, title: "Wikipedia", url: "https://wikipedia.org/" };
  assert.equal(tabLeaseChip({ sidepanel: false, activeTab: tab }).visible, false);
  const grant = tabLeaseChip({ sidepanel: true, activeTab: tab });
  assert.equal(grant.visible, true);
  assert.equal(grant.label, "Let NEXUS control this tab");
  assert.equal(grant.title, "Wikipedia");
  assert.equal(grant.action, "grant");
  const leased = tabLeaseChip({ sidepanel: true, activeTab: tab, leasedTab: tab });
  assert.equal(leased.label, "NEXUS can use this tab");
  assert.equal(leased.action, "release");
  assert.equal(leased.button, "Stop");
});

test("chip wiring: render, grant lease, release stop, leased routing", () => {
  const app = read("app.js"), css = read("styles.css");
  assert.match(app, /tab-lease-chip/);
  assert.match(app, /leaseChip\.hidden = !sidepanel/);
  assert.match(app, /state\.leasedTab = \{ \.\.\.state\.activeTab \}/);
  assert.match(app, /nexus-task-control/);
  assert.match(app, /leasedTabId: state\.leasedTab\?\.tabId/);
  assert.match(css, /\.tab-lease-chip\{/);
});
