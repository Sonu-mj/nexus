// Regression: owner Side Panel log "job read_tab failed: read_tab needs
// string tabId". Chrome tab ids are numbers; server sent Number(tabId),
// extension validation demanded string. Both boundaries now normalize.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { validateCommand } from "../src/extension-protocol.js";

const TAB = 1304851673; // numeric Chrome tab id, as the server sends it
const PRIMS = [
  ["read_tab", {}], ["click_ref", { ref: "e1" }],
  ["type_ref", { ref: "e1", text: "hi" }],
  ["select_ref", { ref: "e1", value: "x" }],
  ["wait_for", { text: "Done" }], ["screenshot_tab", {}],
  ["read_page_diagnostics", {}], ["scroll_ref", { direction: "down" }],
  ["upload_ref", { ref: "e1", fileName: "a.pdf", fileDataUrl: "data:application/pdf;base64,AA==" }],
];

test("server validateCommand accepts numeric and numeric-string tabId for every primitive", () => {
  for (const [action, extra] of PRIMS) {
    const num = validateCommand({ action, payload: { ...extra, tabId: TAB } });
    assert.equal(num.ok, true, action + " numeric: " + num.error);
    assert.equal(num.payload.tabId, TAB);
    const str = validateCommand({ action, payload: { ...extra, tabId: String(TAB) } });
    assert.equal(str.ok, true, action + " string: " + str.error);
    assert.equal(str.payload.tabId, TAB, action + " coerced to number");
    const bad = validateCommand({ action, payload: { ...extra, tabId: "abc" } });
    assert.ok(bad.error, action + " rejects non-numeric tabId");
  }
  const multi = validateCommand({ action: "read_multiple_tabs", payload: { tabIds: [TAB, 42] } });
  assert.equal(multi.ok, true, multi.error);
  assert.equal(multi.payload.tabIds, TAB + ",42");
});

// Execute the extension's own validateCommand extracted from background.js
// (mocked: no chrome APIs needed, it is pure validation).
function extensionValidate() {
  const bg = fs.readFileSync("chrome-extension/background.js", "utf8");
  const fields = bg.match(/const ACTION_FIELDS = \{[\s\S]*?\};/)[0];
  const optional = bg.match(/const OPTIONAL_FIELDS = new Set\(\[[^\]]*\]\);/)[0];
  const fn = bg.match(/function validateCommand\(job\) \{[\s\S]*?\n\}/)[0];
  return new Function(fields + optional + fn + "; return validateCommand;")();
}

test("extension validateCommand accepts numeric tabId end-to-end (owner bug)", () => {
  const v = extensionValidate();
  // Exact owner payload shape: server job read_tab {tabId: <number>}
  const p = v({ action: "read_tab", payload: { tabId: TAB } });
  assert.equal(p.tabId, String(TAB));
  for (const [action, extra] of PRIMS) {
    const out = v({ action, payload: { ...extra, tabId: TAB } });
    assert.equal(out.tabId, String(TAB), action);
    const outStr = v({ action, payload: { ...extra, tabId: String(TAB) } });
    assert.equal(outStr.tabId, String(TAB), action + " string still ok");
  }
  assert.equal(v({ action: "read_multiple_tabs", payload: { tabIds: [TAB, 42] } }).tabIds, TAB + ",42");
  assert.equal(v({ action: "read_multiple_tabs", payload: { tabIds: TAB + ",42" } }).tabIds, TAB + ",42");
  assert.throws(() => v({ action: "read_tab", payload: { tabId: "abc" } }), /numeric tabId/);
  assert.throws(() => v({ action: "read_tab", payload: { tabId: 1.5 } }), /numeric tabId/);
  // Epoch/approval binding fields untouched by normalization
  const bound = v({ action: "click_ref", payload: { ref: "e1", tabId: TAB, urlHash: "h", domEpoch: "7", approved: "1" } });
  assert.deepEqual([bound.urlHash, bound.domEpoch, bound.approved], ["h", "7", "1"]);
});

test("HUD Pause/Take Over/Stop are clickable above the input-lock shield", () => {
  const ov = fs.readFileSync("chrome-extension/content/visual-overlay.js", "utf8");
  // Host disables pointer events; shield re-enables to block the page.
  assert.match(ov, /host\.style\.cssText = "[^"]*pointer-events:none"/);
  assert.match(ov, /\.shield\{[^}]*pointer-events:auto/);
  // HUD and its buttons MUST re-enable pointer events and sit above shield.
  const hud = ov.match(/\.hud\{([^}]*)\}/)[1];
  assert.match(hud, /pointer-events:auto/, "HUD re-enables pointer events");
  assert.match(hud, /z-index:2147483647/, "HUD above shield z 2147483645");
  assert.match(ov, /\.hud button\{pointer-events:auto/, "buttons clickable");
  // Real handlers wired to task control for all three actions.
  for (const a of ["pause", "takeover", "stop"])
    assert.match(ov, new RegExp('"' + a + '"'), a + " wired");
  assert.match(ov, /b\.onclick = e => \{ e\.stopPropagation\(\);/);
  assert.match(ov, /send\(action\)/);
  // Escape unlocks and hands control back; shield never traps.
  assert.match(ov, /e\.key === "Escape" && locked\) \{ unlock\(\); send\("takeover"\)/);
  assert.match(ov, /els\.shield\.style\.display = "none"/);
});
