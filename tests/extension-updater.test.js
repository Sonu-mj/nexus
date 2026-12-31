import test from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs";
import { LATEST_EXTENSION, RELOAD_STEPS, EXTENSION_UPDATER_BAT_URL,
  EXTENSION_UPDATER_PS1_URL, EXTENSION_FIXED_FOLDER }
  from "../src/extension-update.js";
const read = p => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("one-click updater: fixed folder, canonical URL, version verify", () => {
  const ps1 = read("chrome-extension/update-nexus-companion.ps1");
  // One canonical fixed folder - the whole point of the fix.
  assert.match(ps1, /Join-Path \$env:USERPROFILE "nexus-companion"/);
  assert.match(ps1, /%USERPROFILE%\\nexus-companion/);
  // Canonical live app only, https.
  assert.match(ps1, /https:\/\/nexus-api\.crazzyjadu\.workers\.dev/);
  assert.match(ps1, /extension-version\.json/);
  assert.match(ps1, /chrome-extension\/nexus-companion\.zip/);
  assert.ok(!/http:\/\/(?!localhost)/.test(ps1));
  // Verifies before installing: SHA-256 + manifest version, fails loudly.
  assert.match(ps1, /Get-FileHash.*SHA256/);
  assert.match(ps1, /SHA-256 mismatch/);
  assert.match(ps1, /stagedVersion -ne \$release\.version/);
  assert.match(ps1, /installedVersion -ne \$release\.version/);
  assert.match(ps1, /UPDATE FAILED/);
  assert.match(ps1, /exit 1/);
  // Exact next click + first-time migration, pairing preserved.
  assert.match(ps1, /chrome:\/\/extensions/);
  assert.match(ps1, /reload icon on NEXUS Companion/);
  assert.match(ps1, /Load unpacked/);
  assert.match(ps1, /never Remove/);
  // No admin, no secrets, never touches pairing storage.
  assert.ok(!/RunAs|Start-Process.*Verb/.test(ps1));
  assert.ok(!/(token|password|api[_-]?key|secret)\s*=/i.test(ps1));
  assert.ok(!/Local Extension Settings|Remove-Item.*TargetDir/.test(ps1));

  const bat = read("chrome-extension/update-nexus-companion.bat");
  assert.match(bat, /update-nexus-companion\.ps1/);
  assert.match(bat, /nexus-api\.crazzyjadu\.workers\.dev\/chrome-extension\/update-nexus-companion\.ps1/);
  assert.match(bat, /ExecutionPolicy Bypass/);
  assert.ok(!/(token|password|api[_-]?key|secret)\s*=/i.test(bat));
});

test("updater served from live app: Devices UI, popup, build allowlist", () => {
  assert.equal(EXTENSION_UPDATER_BAT_URL,
    "https://nexus-api.crazzyjadu.workers.dev/chrome-extension/update-nexus-companion.bat");
  assert.equal(EXTENSION_UPDATER_PS1_URL,
    "https://nexus-api.crazzyjadu.workers.dev/chrome-extension/update-nexus-companion.ps1");
  assert.equal(EXTENSION_FIXED_FOLDER, "%USERPROFILE%\\nexus-companion");
  assert.equal(LATEST_EXTENSION.updaterBatUrl, EXTENSION_UPDATER_BAT_URL);
  assert.match(LATEST_EXTENSION.notes, /one-click updater/);
  assert.ok(RELOAD_STEPS.length >= 3);
  assert.match(RELOAD_STEPS.join(" "), /fixed folder/);
  assert.match(RELOAD_STEPS.join(" "), /never Remove/);

  const ws = read("workspaces.js");
  assert.match(ws, /Download one-click updater/);
  assert.match(ws, /update-nexus-companion\.bat/);
  assert.match(ws, /update-nexus-companion\.ps1/);
  assert.match(ws, /never\s*\n?\s*Remove it again/);

  const popupHtml = read("chrome-extension/popup.html");
  const popupJs = read("chrome-extension/popup.js");
  assert.match(popupHtml, /id="downloadupdater"/);
  assert.match(popupHtml, /Download one-click updater/);
  assert.match(popupHtml, /fixed folder %USERPROFILE%\\nexus-companion/);
  assert.match(popupJs, /downloadupdater/);
  assert.match(popupJs, /update-nexus-companion\.bat/);

  const build = read("scripts/build-pages.mjs");
  assert.match(build, /update-nexus-companion\.bat/);
  assert.match(build, /update-nexus-companion\.ps1/);
  // Built static assets carry the scripts (what Workers actually serves).
  for (const f of ["update-nexus-companion.bat", "update-nexus-companion.ps1"])
    assert.ok(fs.existsSync(new URL("../worker-assets/chrome-extension/" + f,
      import.meta.url)), "worker-assets missing " + f);
});

import worker from "../worker-single.js";
test("BRAIN WS: extension path exists in worker routing, no 404", async () => {
  const bg = read("chrome-extension/background.js");
  const src = read("worker-single.js");
  // Extension dials /api/brain/ws with device-token subprotocol auth.
  assert.match(bg, /\/api\/brain\/ws",\s*\n?\s*\["nexus-device", c\.token\]/);
  assert.ok(!/type: "auth", token/.test(bg));
  // Worker routes that exact path and forwards to the DO's /ws route
  // (forwarding the public path was the live 404 handshake bug).
  assert.match(src, /seg\[1\] === "brain" && seg\[2\] === "ws"/);
  assert.match(src, /url\.pathname = "\/ws"/);
  assert.match(src, /deviceTokenFromWsProtocols/);

  const forwarded = [];
  const env = { NEXUS_ADMIN_TOKEN: "test-admin-token-123456",
    NEXUS_BRAIN: { idFromName: () => "owner",
      get: () => ({ fetch: async (req) => {
        forwarded.push({ url: req.url,
          tag: req.headers.get("x-nexus-ws-tag"),
          auth: req.headers.get("authorization"),
          proto: req.headers.get("sec-websocket-protocol"),
          cookie: req.headers.get("cookie") });
        return { status: 101, headers: new Headers(), webSocket: {} }; } }) } };
  const call = (path, method = "GET", headers = {}, body) =>
    worker.fetch(new Request("https://nexus-api.crazzyjadu.workers.dev" + path,
      { method, headers: { "content-type": "application/json", ...headers },
        body: body ? JSON.stringify(body) : undefined }), env, {});
  const upgrade = { Upgrade: "websocket", Connection: "Upgrade" };

  // Unauthenticated handshake: 401, never 404, never forwarded.
  assert.equal((await call("/api/brain/ws", "GET", upgrade)).status, 401);
  assert.equal(forwarded.length, 0);

  // Paired device via subprotocol: forwarded to DO /ws, tag=device,
  // token/auth/protocol/cookie stripped, subprotocol echoed.
  const mint = await call("/api/devices", "POST",
    { Authorization: "Bearer test-admin-token-123456" },
    { name: "Chrome laptop", kind: "chrome-extension" });
  const tok = (await mint.json()).deviceToken;
  assert.ok(tok);
  const dev = await call("/api/brain/ws", "GET", { ...upgrade,
    "Sec-WebSocket-Protocol": "nexus-device, " + tok,
    "x-nexus-ws-tag": "owner" }); // spoof attempt must be overwritten
  assert.equal(dev.status, 101);
  assert.equal(dev.headers.get("sec-websocket-protocol"), "nexus-device");
  assert.equal(forwarded.length, 1);
  assert.equal(new URL(forwarded[0].url).pathname, "/ws");
  assert.equal(forwarded[0].tag, "device");
  assert.equal(forwarded[0].auth, null);
  assert.equal(forwarded[0].proto, null);
  assert.equal(forwarded[0].cookie, null);
  assert.ok(!JSON.stringify(forwarded).includes(tok));

  // Bad device token: 401 fail-closed, not forwarded.
  assert.equal((await call("/api/brain/ws", "GET", { ...upgrade,
    "Sec-WebSocket-Protocol": "nexus-device, nxs_invalidtokeninvalidtoken" })).status, 401);
  assert.equal(forwarded.length, 1);

  // Owner session bearer: forwarded tag=owner to /ws.
  const owner = await call("/api/brain/ws", "GET", { ...upgrade,
    Authorization: "Bearer test-admin-token-123456" });
  assert.equal(owner.status, 101);
  assert.equal(forwarded[1].tag, "owner");
  assert.equal(new URL(forwarded[1].url).pathname, "/ws");
});
