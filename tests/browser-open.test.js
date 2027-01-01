import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = f => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");

test("popup opens side panel synchronously with cached windowId (gesture-safe)", () => {
  const popup = read("chrome-extension/popup.js");
  assert.match(popup, /let cachedWindowId = null;/);
  assert.match(popup, /chrome\.windows\.getCurrent\(\)\.then\(win => \{ cachedWindowId/);
  const handler = popup.slice(popup.indexOf('$("opensidepanel").onclick'));
  assert.doesNotMatch(handler, /async|await/);
  assert.match(handler, /chrome\.sidePanel\.open\(\{ windowId: cachedWindowId \}\)/);
});

test("+ Browser task opens the browser workspace, not only composer mode", () => {
  const app = read("app.js");
  assert.match(app, /if \(mode === "browser" && !sidepanel && innerWidth > 768\) ctx\.open\("browser"\);/);
});

test("clear mode and chip toggle strip the chip prefix, keep user text", () => {
  const app = read("app.js");
  assert.match(app, /const CHIP_PREFIXES = \["Browser task: ", "Research: ", "Build app: "\];/);
  assert.match(app, /composerInput\.value = composerInput\.value\.slice\(prefix\.length\);/);
  assert.equal((app.match(/clearComposerPrefix\(\);/g) || []).length, 2);
});
