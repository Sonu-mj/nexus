// Browser intelligence + Firefox compatibility package.
// Evidence label: mocked/unit + static file checks only. Nothing here loads
// Chrome or Firefox; physical browser verification stays unverified.
import test from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs";
import {
  compactA11yRefs, implicitRole, elementFingerprint,
  scoreSelectorReliability, rankSelectorCandidates,
  selectorCandidatesForElement, assessReadiness, diffSnapshots,
  decideVisionFallback, planMultiTabCoordination, replanningTrigger,
  verifyPostAction, createSessionBinding, validateSessionBinding,
  guardStaleRef, guardExpiredAuth, guardUnrelatedTab, detectExpiredAuth,
} from "../src/browser/intelligence.js";
import { urlHashOf } from "../src/browser/auto-browse.js";
const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("a11y compact refs: bounded, sensitive never ref'd, duplicates marked", () => {
  const { refs, sensitivePresent, dropped } = compactA11yRefs([
    { tag: "BUTTON", name: "Save", bbox: [0, 0, 80, 32] },
    { tag: "BUTTON", name: "Save", bbox: [0, 40, 80, 32] },
    { tag: "INPUT", type: "password", name: "Password", value: "hunter2" },
    { tag: "INPUT", type: "text", ariaLabel: "Search", value: "shoes" },
    { tag: "A", href: "https://example.com/x", text: "Docs", bbox: [0, 0, 2, 2] },
    { tag: "INPUT", type: "checkbox", ariaLabel: "Agree", checked: true },
  ]);
  assert.equal(sensitivePresent, true);
  assert.ok(dropped >= 2); // password + too-small link
  assert.deepEqual(refs.map((r) => r.ref), ["e1", "e2", "e3", "e4"]);
  assert.equal(refs[1].nth, 2);
  assert.equal(refs[2].role, "textbox"); assert.equal(refs[2].value, "shoes");
  assert.equal(refs[3].checked, true);
  assert.ok(!JSON.stringify(refs).includes("hunter2"));
  assert.equal(implicitRole({ tag: "A", href: "/x" }), "link");
  assert.equal(implicitRole({ tag: "SELECT" }), "combobox");
  // Fingerprint is positional-ref independent.
  assert.equal(elementFingerprint({ role: "button", name: "Save" }),
    elementFingerprint({ tag: "BUTTON", name: "save" }));
  const many = compactA11yRefs(Array.from({ length: 100 },
    (_, i) => ({ tag: "BUTTON", name: "b" + i })), { maxRefs: 60 });
  assert.equal(many.refs.length, 60); assert.equal(many.truncated, true);
});

test("selector reliability: testid/aria/id beat positional/generated css", () => {
  assert.ok(scoreSelectorReliability('[data-testid="save"]').score >= 90);
  assert.ok(scoreSelectorReliability('[aria-label="Save"]').score >= 85);
  assert.ok(scoreSelectorReliability("#save-button").score >= 80);
  const nth = scoreSelectorReliability("div > ul > li:nth-child(3) > a");
  assert.ok(nth.score < 40); assert.match(nth.reasons.join(" "), /nth/);
  const gen = scoreSelectorReliability(".css-1a2b3c4d .x9f8e7d6");
  assert.ok(gen.score < 55); assert.match(gen.reasons.join(" "), /generated/);
  assert.equal(scoreSelectorReliability("#a", { matchCount: 0 }).grade, "reject");
  assert.ok(scoreSelectorReliability("#a", { matchCount: 5 }).score <
    scoreSelectorReliability("#a", { matchCount: 1 }).score);
  const ranked = rankSelectorCandidates([
    "div:nth-child(2)", '[data-testid="go"]', '[data-testid="go"]', "#go"]);
  assert.equal(ranked[0].strategy, "testid"); assert.equal(ranked.length, 3);
  const cands = selectorCandidatesForElement({ ref: "e3", testId: "save",
    role: "button", name: "Save", id: "saveBtn", cssPath: "div > button" });
  assert.equal(cands[0].strategy, "ref"); assert.equal(cands[0].score, 100);
  assert.equal(cands[1].strategy, "testid");
});

test("readiness: ready / loading-wait / timeout-degraded / takeover", () => {
  const ready = assessReadiness({ url: "https://example.com/",
    readyState: "complete", pendingRequests: 0, mutationQuietMs: 800,
    elementCount: 12, textLength: 900 });
  assert.equal(ready.ready, true); assert.equal(ready.next, "snapshot");
  const loading = assessReadiness({ url: "https://example.com/",
    readyState: "loading", spinnerPresent: true, waitedMs: 500 });
  assert.equal(loading.state, "loading"); assert.equal(loading.next, "wait");
  assert.ok(loading.retryAfterMs > 0);
  const degraded = assessReadiness({ url: "https://example.com/",
    readyState: "loading", spinnerPresent: true, waitedMs: 20000 });
  assert.equal(degraded.state, "timeout-degraded");
  assert.equal(degraded.ready, false); assert.equal(degraded.next, "snapshot");
  assert.equal(assessReadiness({ url: "https://example.com/",
    captchaPresent: true, readyState: "complete" }).next, "takeover");
  assert.equal(assessReadiness({ url: "https://bank.example.com/",
    readyState: "complete" }).state, "takeover");
  assert.equal(assessReadiness({
    url: "https://nexus-api.crazzyjadu.workers.dev/" }).state, "blocked");
});

test("incremental diff keys on fingerprint, not renumbered refs", () => {
  const before = { url: "https://example.com/", title: "A", domEpoch: "d1",
    text: "hello", elements: [
      { ref: "e1", role: "button", name: "Save" },
      { ref: "e2", role: "textbox", name: "Search", value: "" }] };
  const after = { url: "https://example.com/", title: "A", domEpoch: "d2",
    text: "hello\nError: save failed", elements: [
      { ref: "e1", role: "button", name: "Dismiss banner" },
      { ref: "e2", role: "button", name: "Save" },
      { ref: "e3", role: "textbox", name: "Search", value: "shoes" }] };
  const d = diffSnapshots(before, after);
  assert.equal(d.counts.added, 1); assert.equal(d.counts.removed, 0);
  assert.equal(d.counts.changed, 1);
  assert.deepEqual(d.changed[0].fields, ["value"]);
  assert.equal(d.epochChanged, true); assert.equal(d.material, true);
  assert.match(d.newErrorLines[0], /save failed/);
  const same = diffSnapshots(before, before);
  assert.equal(same.material, false); assert.equal(same.churnRatio, 0);
});

test("vision fallback: DOM first, canvas/sparse yes, sensitive never", () => {
  const rich = decideVisionFallback({ snapshot: {
    url: "https://example.com/", elements: Array(20).fill({}), text: "x".repeat(500) } });
  assert.equal(rich.useVision, false); assert.equal(rich.mode, "dom");
  assert.equal(decideVisionFallback({ canvasPresent: true,
    elementCount: 0, textLength: 0 }).mode, "vision");
  assert.equal(decideVisionFallback({ elementCount: 0, textLength: 0,
    visionAvailable: false }).mode, "replan"); // never paid fallback
  assert.equal(decideVisionFallback({ captchaPresent: true,
    elementCount: 0 }).mode, "takeover");
  assert.equal(decideVisionFallback({ sensitivePresent: true,
    canvasPresent: true }).mode, "takeover");
  assert.equal(decideVisionFallback({ readiness: { next: "wait" },
    elementCount: 0 }).mode, "wait");
  assert.equal(decideVisionFallback({ elementCount: 5, textLength: 300,
    refFailures: 2, visionAttempts: 2 }).mode, "replan");
});

test("multi-tab plan: primary-only writes, unrelated/self/blocked excluded", () => {
  const plan = planMultiTabCoordination([
    { tabId: 1, windowId: 1, url: "https://example.com/a", active: true },
    { tabId: 2, windowId: 1, url: "https://example.com/b" },
    { tabId: 3, windowId: 1, url: "https://other.example.net/c" },
    { tabId: 4, windowId: 1, url: "https://nexus-api.crazzyjadu.workers.dev/" },
    { tabId: 5, windowId: 1, url: "https://bank.example.com/" },
    { tabId: 2, windowId: 1, url: "https://example.com/b" },
  ], { primaryTabId: 1, allowedHosts: ["example.com"] });
  assert.equal(plan.ok, true);
  assert.equal(plan.primary.tabId, 1);
  assert.deepEqual(plan.writeTabIds, [1]);
  assert.deepEqual(plan.reads.map((r) => r.tabId), [2]);
  const reasons = Object.fromEntries(plan.excluded.map((e) => [e.tabId, e.reason]));
  assert.match(reasons[3], /unrelated/);
  assert.match(reasons[4], /self-lock/);
  assert.match(reasons[5], /sensitive/);
  assert.equal(planMultiTabCoordination([], {}).ok, false);
  const capped = planMultiTabCoordination(Array.from({ length: 20 },
    (_, i) => ({ tabId: i + 1, url: "https://example.com/" + i })), {});
  assert.ok(capped.reads.length + 1 <= 8);
});

test("replanning trigger: hard stops vs soft strategy changes", () => {
  assert.equal(replanningTrigger({}).replan, false);
  const stale = replanningTrigger({ errorCode: "BROWSER_PAGE_STALE", staleCount: 2 });
  assert.equal(stale.replan, true); assert.equal(stale.nextStrategy, "fresh_snapshot");
  assert.equal(replanningTrigger({ antiLoop: true }).nextStrategy, "different_ref");
  assert.equal(replanningTrigger({ stepsSinceProgress: 5 }).nextStrategy,
    "vision_or_replan");
  const hard = replanningTrigger({ authExpired: true, consecutiveFailures: 9 });
  assert.equal(hard.severity, "hard"); assert.equal(hard.nextStrategy, "takeover");
  assert.equal(replanningTrigger({ approvalDenied: true }).nextStrategy, "ask_user");
  assert.equal(replanningTrigger({ step: 20, maxSteps: 20 }).severity, "hard");
  assert.equal(replanningTrigger({ expectedOrigin: "https://a.com",
    currentOrigin: "https://b.com" }).replan, true);
});

test("post-action verification: expectation, unchanged is not success", () => {
  const before = { url: "https://example.com/form", text: "Name",
    elements: [{ ref: "e1", role: "textbox", name: "Name", value: "" }] };
  const typed = { url: "https://example.com/form", text: "Name",
    elements: [{ ref: "e1", role: "textbox", name: "Name", value: "Asha" }] };
  const ok = verifyPostAction(before, typed, { ref: "e1", expectedValue: "Asha" });
  assert.equal(ok.verified, true);
  assert.ok(!JSON.stringify(ok.checks).includes("Asha")); // value not echoed
  const noop = verifyPostAction(before, before, {});
  assert.equal(noop.status, "unchanged"); assert.equal(noop.verified, false);
  const changed = verifyPostAction(before, typed, {});
  assert.equal(changed.status, "changed_unverified");
  const nav = verifyPostAction(before,
    { url: "https://example.com/done", text: "Saved", elements: [] },
    { navigationExpected: true, expectedText: "Saved" });
  assert.equal(nav.verified, true);
  const err = verifyPostAction(before,
    { url: before.url, text: "Name\nError: invalid", elements: before.elements },
    { expectedText: "Saved" });
  assert.equal(err.status, "failed"); assert.equal(err.next, "replan");
});

test("session/site/tab binding + stale, expired-auth, unrelated guards", () => {
  const now = 1_700_000_000_000;
  const binding = createSessionBinding({ sessionId: "s1",
    url: "https://example.com/a", tabId: 7, windowId: 1,
    domEpoch: "d1", issuedAt: now, authExpiresAt: now + 60_000 });
  assert.equal(binding.origin, "https://example.com");
  assert.ok(binding.bindingId.startsWith("b"));
  const current = { tabId: 7, windowId: 1, url: "https://example.com/a",
    domEpoch: "d1", elements: [{ ref: "e1", role: "button", name: "Go" }] };
  assert.equal(validateSessionBinding(binding, current,
    { now: now + 1000, sessionId: "s1", ref: "e1" }).ok, true);
  // Unrelated tab never inherits the task.
  const unrelated = validateSessionBinding(binding,
    { ...current, tabId: 9 }, { now: now + 1000 });
  assert.equal(unrelated.code, "UNRELATED_TAB");
  assert.equal(unrelated.decision, "block");
  assert.equal(guardUnrelatedTab(binding, { tabId: 8 },
    { allowedTabIds: [8] }).decision, "allow-read-only");
  // Site change needs explicit re-bind; same-site navigation is flagged.
  assert.equal(validateSessionBinding(binding,
    { ...current, url: "https://other.com/a" }, { now: now + 1000 }).code,
    "SITE_MISMATCH");
  const nav = validateSessionBinding(binding,
    { ...current, url: "https://example.com/b" }, { now: now + 1000 });
  assert.equal(nav.ok, true); assert.equal(nav.navigatedSameSite, true);
  // Stale ref / epoch.
  assert.equal(guardStaleRef(binding, { ...current, domEpoch: "d2" }, "e1").code,
    "BROWSER_PAGE_STALE");
  assert.equal(guardStaleRef(binding, current, "e9").ok, false);
  assert.equal(validateSessionBinding(binding,
    { ...current, domEpoch: "d2" }, { now: now + 1000, ref: "e1" }).decision,
    "fresh_snapshot");
  // Expired auth / binding / session mismatch.
  assert.equal(guardExpiredAuth(binding, current, { now: now + 120_000 }).code,
    "AUTH_EXPIRED");
  assert.equal(validateSessionBinding(binding, current,
    { now: now + 120_000 }).decision, "takeover");
  assert.equal(validateSessionBinding(binding, current,
    { now: now + 31 * 60_000 }).code, "BINDING_EXPIRED");
  assert.equal(validateSessionBinding(binding, current,
    { now: now + 1000, sessionId: "s2" }).code, "SESSION_MISMATCH");
  assert.equal(detectExpiredAuth({ status: 401 }).expired, true);
  assert.equal(detectExpiredAuth({ url: "https://example.com/login",
    wasAuthenticated: true }).expired, true);
  assert.equal(detectExpiredAuth({ url: "https://example.com/login" }).expired,
    false); // a login page alone is not proof of expiry
  assert.equal(binding.urlHash, urlHashOf("https://example.com/a"));
});

test("firefox package: MV3 event page, sidebar, signing honesty, no remote code", () => {
  const manifest = JSON.parse(read("firefox-extension/manifest.json"));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.background.scripts, ["background.js"]);
  assert.equal(manifest.background.service_worker, undefined);
  assert.equal(manifest.sidebar_action.default_panel, "sidebar.html");
  assert.equal(manifest.side_panel, undefined);
  assert.ok(!manifest.permissions.includes("sidePanel"));
  assert.ok(!manifest.permissions.includes("tabGroups"));
  assert.ok(manifest.browser_specific_settings.gecko.id);
  assert.ok(manifest.browser_specific_settings.gecko.data_collection_permissions
    .required.includes("websiteContent"));
  assert.deepEqual(manifest.optional_host_permissions, ["http://*/*", "https://*/*"]);
  assert.match(manifest.content_security_policy.extension_pages,
    /script-src 'self'/);
  for (const f of ["background.js", "popup.js", "sidebar.js",
      "content/visual-overlay.js"]) {
    const src = read("firefox-extension/" + f);
    assert.ok(!/\beval\s*\(|new Function|importScripts\s*\(/.test(src), f);
    assert.ok(!/src\s*=\s*["']https?:/.test(src), f + " remote script");
    assert.ok(!/localStorage|sessionStorage/.test(src), f);
  }
  const bg = read("firefox-extension/background.js");
  assert.match(bg, /globalThis\.browser/);
  assert.match(bg, /BROWSER_PAGE_STALE/);
  assert.match(bg, /HUMAN_TAKEOVER/);
  assert.match(bg, /APPROVAL_REQUIRED/);
  assert.match(bg, /moz-extension:/);
  assert.match(bg, /sender\.id !== api\.runtime\.id/);
  for (const html of ["popup.html", "sidebar.html"])
    assert.ok(!/<script[^>]+src=["']https?:/.test(read("firefox-extension/" + html)),
      html);
  const readme = read("firefox-extension/README.md");
  assert.match(readme, /not.*physically tested/i);
  assert.match(readme, /addons\.mozilla\.org \(AMO\)/);
  assert.match(readme, /self-distribution/i);
  assert.match(readme, /Firefox for Android/);
  assert.match(readme, /GeckoView/);
  assert.match(readme, /No remote code/);
});
