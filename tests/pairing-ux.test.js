import test from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs";
import worker from "../worker-single.js";
const read = p => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");
const T = "test-admin-token-123456";
const call = async (path, method = "GET", body, auth = true) => {
  const r = await worker.fetch(new Request("https://x" + path, { method,
    headers: { "content-type": "application/json",
      ...(auth ? { Authorization: "Bearer " + T } : {}) },
    body: body && method !== "GET" ? JSON.stringify(body) : undefined }),
    { NEXUS_ADMIN_TOKEN: T });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};

test("My Space Devices can mint a Chrome extension token, shown once", async () => {
  const ws = read("workspaces.js"), api = read("api.js");
  assert.match(ws, /Pair Chrome extension/);
  assert.match(ws, /id="extPairMint"/);
  assert.match(ws, /id="extTokenField" readonly/);
  assert.match(ws, /id="extTokenCopy"/);
  assert.match(ws, /Save pairing \+ heartbeat/);
  assert.match(ws, /Sign in first/);
  assert.match(ws, /err\.status === 401/);
  assert.match(api, /pairChromeExtension: \(\) => api\("\/api\/devices"/);
  assert.match(api, /name: "Chrome laptop", kind: "chrome-extension"/);
  // Token is RAM-only: no web storage anywhere near the pairing flow.
  for (const src of [ws, api])
    assert.ok(!/(localStorage|sessionStorage|indexedDB)[^\n]*extToken/.test(src));
  assert.ok(!/extToken[^\n]*(localStorage|sessionStorage|indexedDB)/.test(ws));
  // Server: unauth mint refused, authed mint returns token once and the
  // device list never echoes it back.
  assert.equal((await call("/api/devices", "POST",
    { name: "Chrome laptop", kind: "chrome-extension" }, false)).s, 401);
  const mint = await call("/api/devices", "POST",
    { name: "Chrome laptop", kind: "chrome-extension" });
  assert.equal(mint.s, 201); assert.ok(mint.j.deviceToken);
  const list = await call("/api/devices");
  assert.ok(!JSON.stringify(list.j).includes(mint.j.deviceToken));
});

test("thin-shell side panel embeds cloud UI, version 2.4.1", () => {
  const html = read("chrome-extension/sidepanel.html");
  const js = read("chrome-extension/sidepanel-host.js");
  assert.match(html, /nexus-api\.crazzyjadu\.workers\.dev\/\?mode=sidepanel/);
  assert.match(js, /event\.origin !== WORKER_ORIGIN/);
  const manifest = JSON.parse(read("chrome-extension/manifest.json"));
  assert.equal(manifest.version, "2.4.1");
  assert.match(read("src/extension-update.js"), /version: "2.4.1"/);
});
