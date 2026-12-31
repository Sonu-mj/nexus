// Regression: Windows bridge startup died with ENOENT on
// C:\C:\Users\...\bridge.config.json because bridge.mjs used
// new URL(import.meta.url).pathname ("/C:/...") instead of
// fileURLToPath. Mocked/pure evidence: Windows path semantics are
// exercised via path.win32 + fileURLToPath windows mode on any OS.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { bridgeModuleDir, isPathWithinRoot, resolveWindowsInRoot }
  from "../local-bridge/bridge-lib.js";

test("regression: Windows file URL resolves without doubled drive", () => {
  const dir = bridgeModuleDir(
    "file:///C:/Users/sonim/nexus/local-bridge/bridge.mjs",
    { windows: true });
  assert.equal(dir, "C:\\Users\\sonim\\nexus\\local-bridge");
  assert.equal(path.win32.join(dir, "bridge.config.json"),
    "C:\\Users\\sonim\\nexus\\local-bridge\\bridge.config.json");
  // Percent-encoded spaces decode like a real filesystem path.
  assert.equal(bridgeModuleDir(
    "file:///C:/Users/My%20Projects/nexus/local-bridge/bridge.mjs",
    { windows: true }),
    "C:\\Users\\My Projects\\nexus\\local-bridge");
  const src = fs.readFileSync(
    new URL("../local-bridge/bridge.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /new URL\(import\.meta\.url\)\.pathname/);
  assert.match(src, /bridgeModuleDir\(import\.meta\.url\)/);
});

test("Windows roots: C:/ and C:\\ equivalent, traversal refused", () => {
  const root = "C:/Users/sonim/nexus";
  assert.deepEqual(resolveWindowsInRoot(root, "src\\a.txt"),
    { ok: true, root: "C:\\Users\\sonim\\nexus",
      path: "C:\\Users\\sonim\\nexus\\src\\a.txt", rel: "src/a.txt" });
  assert.equal(resolveWindowsInRoot("C:\\Users\\sonim\\nexus",
    "src/a.txt").ok, true);
  // Absolute target inside the root (either separator/case) is fine.
  assert.equal(resolveWindowsInRoot(root,
    "c:\\users\\sonim\\nexus\\src\\a.txt").ok, true);
  assert.equal(resolveWindowsInRoot(root, ".").rel, "");
  assert.equal(resolveWindowsInRoot(root, "..foo\\a.txt").ok, true);
  // Escapes: relative, absolute sibling-prefix, other drive, UNC,
  // root-relative, and ambiguous drive-relative all refused.
  for (const bad of ["..\\secret.txt", "sub\\..\\..\\secret.txt",
    "C:\\Users\\sonim\\nexus2\\a.txt", "D:\\Users\\sonim\\nexus\\a.txt",
    "\\\\server\\share\\a.txt", "\\Windows\\win.ini", "C:nexus\\a.txt",
    ".env", "sub\\.env.local"])
    assert.ok(resolveWindowsInRoot(root, bad).error, bad);
  assert.equal(isPathWithinRoot("C:\\a\\b", "C:\\a\\b2", path.win32),
    false);
  assert.equal(isPathWithinRoot("C:\\a\\b", "C:\\a\\b", path.win32), true);
});
