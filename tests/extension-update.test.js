import test from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs";
import worker from "../worker-single.js";
import { compareVersions, validateUpdateManifest, updateStatus,
  LATEST_EXTENSION, RELOAD_STEPS } from "../src/extension-update.js";
const ADMIN = "test-admin-token-123456";
async function call(pathname, method = "GET", body, headers = {}) {
  const r = await worker.fetch(new Request("https://nexus-api.crazzyjadu.workers.dev" + pathname, {
    method, headers: { "content-type": "application/json", authorization: "Bearer " + ADMIN, ...headers },
    body: body == null ? undefined : JSON.stringify(body) }), { NEXUS_ADMIN_TOKEN: ADMIN });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
test("version compare + update status", () => {
  assert.equal(compareVersions("1.2.0", "1.3.0"), -1);
  assert.equal(compareVersions("1.3.0", "1.3.0"), 0);
  assert.equal(compareVersions("2.0.0", "1.9.9"), 1);
  assert.equal(compareVersions("x", "1.0.0"), null);
  const st = updateStatus("1.2.0", { version: "1.3.0",
    downloadUrl: "https://sonu-mj.github.io/nexus/chrome-extension/nexus-companion.zip" });
  assert.equal(st.updateAvailable, true);
  assert.equal(updateStatus("1.3.0", { version: "1.3.0",
    downloadUrl: "https://sonu-mj.github.io/x.zip" }).updateAvailable, false);
});
test("manifest validation refuses untrusted download origins", () => {
  assert.equal(validateUpdateManifest({ version: "9.9.9",
    downloadUrl: "https://evil.example/x.zip" }), null);
  assert.equal(validateUpdateManifest({ version: "9.9.9",
    downloadUrl: "http://sonu-mj.github.io/x.zip" }), null);
  assert.equal(validateUpdateManifest({ version: "latest",
    downloadUrl: "https://sonu-mj.github.io/x.zip" }), null);
  assert.ok(validateUpdateManifest({ version: "1.3.0",
    downloadUrl: "https://sonu-mj.github.io/nexus/chrome-extension/nexus-companion.zip" }));
});
test("hosted manifest + extension manifest agree on version", () => {
  const hosted = JSON.parse(fs.readFileSync("extension-version.json", "utf8"));
  const ext = JSON.parse(fs.readFileSync("chrome-extension/manifest.json", "utf8"));
  assert.equal(hosted.version, ext.version);
  assert.equal(hosted.version, LATEST_EXTENSION.version);
  assert.ok(validateUpdateManifest(hosted));
  assert.ok(ext.host_permissions.includes("https://sonu-mj.github.io/*"));
  const bg = fs.readFileSync("chrome-extension/background.js", "utf8");
  assert.match(bg, /extension-version\.json/);
  assert.match(bg, /setBadgeText/);
  assert.match(bg, /extensionVersion: EXT_VERSION/);
  const popup = fs.readFileSync("chrome-extension/popup.html", "utf8");
  assert.match(popup, /Download update zip/);
  assert.ok(RELOAD_STEPS.length >= 3);
});
test("heartbeat reports version; dashboard devices flag outdated", async () => {
  const pair = await call("/api/devices", "POST", { name: "Chrome laptop",
    kind: "chrome-extension", capabilities: ["dom", "navigate", "extract"] });
  assert.equal(pair.status, 201);
  const tok = pair.body.deviceToken;
  const hb = await call("/api/devices/heartbeat", "POST",
    { capabilities: ["dom"], extensionVersion: "1.2.0" },
    { authorization: "Bearer " + tok });
  assert.equal(hb.body.online, true);
  assert.equal(hb.body.extension.reported, "1.2.0");
  assert.equal(hb.body.extension.updateAvailable, true);
  assert.match(hb.body.extension.downloadUrl, /nexus-api\.crazzyjadu\.workers\.dev/);
  const list = await call("/api/devices");
  const dev = list.body.devices.find((d) => d.id === pair.body.device.id);
  assert.equal(dev.extensionVersion, "1.2.0");
  assert.equal(dev.extensionUpdateAvailable, true);
  assert.equal(list.body.extensionUpdate.version, LATEST_EXTENSION.version);
  // bad version string ignored, heartbeat still ok
  const hb2 = await call("/api/devices/heartbeat", "POST",
    { extensionVersion: "hacked" }, { authorization: "Bearer " + tok });
  assert.equal(hb2.body.extension.reported, null);
});
