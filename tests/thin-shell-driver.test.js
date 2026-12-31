import test from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs";
import worker from "../worker-single.js";
import { extensionConfig, validateExtensionConfig, driverCompatible,
  FRAME_ANCESTORS_CSP, DRIVER_PRIMITIVES } from "../src/browser/driver-policy.js";
const T = "test-admin-token-123456";
const call = async (path, auth = true) => {
  const r = await worker.fetch(new Request("https://x" + path, {
    headers: auth ? { Authorization: "Bearer " + T } : {} }),
    { NEXUS_ADMIN_TOKEN: T });
  return { s: r.status, h: r.headers, j: await r.json().catch(() => ({})) };
};
test("config 401 fail-closed, authed pure JSON policy, CSP framing", async () => {
  assert.equal((await call("/api/extension/config", false)).s, 401);
  const ok = await call("/api/extension/config");
  assert.equal(ok.s, 200);
  assert.equal(ok.j.protocolVersion, 1);
  assert.equal(ok.j.workerOrigin, "https://nexus-api.crazzyjadu.workers.dev");
  assert.ok(ok.j.blockedDomains.includes("bitwarden"));
  assert.ok(!JSON.stringify(ok.j).match(/function|=>|eval/));
  assert.equal(ok.h.get("content-security-policy"), FRAME_ANCESTORS_CSP);
  assert.match(FRAME_ANCESTORS_CSP, /chrome-extension:/);
  assert.ok(!/https:/.test(FRAME_ANCESTORS_CSP), "evil https framing blocked");
  assert.equal(ok.h.get("x-frame-options"), null);
  assert.match(fs.readFileSync("_headers", "utf8"), /frame-ancestors 'self' chrome-extension:/);
});
test("config validation + compatibility badge logic", () => {
  assert.ok(validateExtensionConfig(extensionConfig()));
  assert.equal(validateExtensionConfig({ ...extensionConfig(), workerOrigin: "https://evil.example" }), null);
  assert.equal(driverCompatible(1, extensionConfig()), true);
  assert.equal(driverCompatible(1, { ...extensionConfig(), minProtocolVersion: 2 }), false);
  assert.deepEqual(DRIVER_PRIMITIVES.length, 12);
});
test("thin shell origin lock, frozen primitives, unknown command, zero localStorage", () => {
  const host = fs.readFileSync("chrome-extension/sidepanel-host.js", "utf8");
  const html = fs.readFileSync("chrome-extension/sidepanel.html", "utf8");
  const bg = fs.readFileSync("chrome-extension/background.js", "utf8");
  assert.match(html, /mode=sidepanel/);
  assert.match(host, /event\.origin !== WORKER_ORIGIN/);
  assert.match(bg, /UNSUPPORTED_DRIVER_COMMAND/);
  assert.match(bg, /nexusDriverConfig/);
  assert.match(bg, /chrome\.storage\.session\.set\(\{ nexusDriverConfig/);
  assert.match(bg, /dynamicBlocked/);
  for (const p of DRIVER_PRIMITIVES) assert.ok(bg.includes(p), p);
  for (const src of [host, bg]) {
    assert.ok(!/localStorage/.test(src));
    assert.ok(!/\beval\s*\(/.test(src));
  }
  assert.ok(!fs.existsSync("chrome-extension/sidepanel.js"));
});
test("sensitive probe false positives do not fence read-only tasks", () => {
  const bg = fs.readFileSync("chrome-extension/background.js", "utf8");
  assert.match(bg, /VISIBLE \+ FOCUSED/);
  assert.ok(!bg.includes('[class*="captcha" i]\');\n  const r = el'),
    "generic captcha class probe removed");
  assert.match(bg, /probe failed: skip this frame, never fence/);
  assert.match(bg, /redact this frame only/);
  // true positives still fence: blocked domain takeover + act-ref gate
  assert.match(bg, /BLOCKED_RE\.test\(tab\.url/);
  assert.match(bg, /password\/OTP\/CAPTCHA\/payment element: human must do this step/);
});
