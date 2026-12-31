import test from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import crypto from "node:crypto";
import worker from "../worker-single.js";
import { validateCommand, normalizeHeartbeat, jobCompatibility, classifyChange,
  migrateStorage, validateArchivePaths, permissionDiff, verifyRelease,
  updaterRecovery, rollbackPlan, actionsForVersion, PROTOCOL_VERSION }
  from "../src/extension-protocol.js";
const ADMIN = "test-admin-token-123456";
async function call(pathname, method = "GET", body, headers = {}) {
  const r = await worker.fetch(new Request("https://nexus-api.crazzyjadu.workers.dev" + pathname, {
    method, headers: { "content-type": "application/json", authorization: "Bearer " + ADMIN, ...headers },
    body: body == null ? undefined : JSON.stringify(body) }), { NEXUS_ADMIN_TOKEN: ADMIN });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
async function pair(version) {
  const p = await call("/api/devices", "POST", { name: "Chrome laptop",
    kind: "chrome-extension", capabilities: ["dom","accessibility","screenshot","click","type","scroll","navigate","extract"] });
  const tok = p.body.deviceToken;
  await call("/api/devices/heartbeat", "POST",
    { extensionVersion: version, protocolVersion: version >= "1.4.0" ? 1 : 0,
      supportedActions: actionsForVersion(version),
      grantedPermissions: ["storage","alarms","activeTab","scripting","tabs"],
      pendingPermissions: version >= "1.4.0" ? ["notifications"] : [] },
    { authorization: "Bearer " + tok });
  return { id: p.body.device.id, tok };
}
test("stable action library: strict JSON commands only, no remote code", () => {
  assert.equal(validateCommand({ action: "navigate", payload: { url: "https://example.com" } }).ok, true);
  assert.match(validateCommand({ action: "eval", payload: { code: "1+1" } }).error, /unsupported action/);
  assert.match(validateCommand({ action: "click", payload: { selector: "#a", script: "x" } }).error, /not allowed/);
  assert.match(validateCommand({ action: "type", payload: { selector: "#a", text: 5 } }).error, /must be string/);
  const bg = fs.readFileSync("chrome-extension/background.js", "utf8");
  assert.doesNotMatch(bg, /\beval\s*\(|new Function/);
  assert.match(bg, /validateCommand\(job\)/);
  assert.match(bg, /TRUSTED_CONTEXTS/);
});
test("cloud workflow + model change need no extension reload", () => {
  assert.equal(classifyChange({ kind: "workflow" }).extensionUpdateRequired, false);
  assert.equal(classifyChange({ kind: "model" }).layer, "cloud-only");
  assert.equal(classifyChange({ kind: "new-action" }).extensionUpdateRequired, true);
  assert.equal(classifyChange({ kind: "permission" }).extensionUpdateRequired, true);
});
test("heartbeat carries version/protocol/actions/permissions; legacy compatible", async () => {
  const { id } = await pair("1.4.1");
  const list = await call("/api/devices");
  const dev = list.body.devices.find((d) => d.id === id);
  assert.equal(dev.extensionVersion, "1.4.1");
  assert.equal(dev.protocolVersion, 1); // v1.4.1 device, server is v2
  assert.ok(dev.supportedActions.includes("gmail_search"));
  assert.deepEqual(dev.pendingPermissions, ["notifications"]);
  assert.equal(list.body.protocol.serverProtocol, PROTOCOL_VERSION);
  const legacy = normalizeHeartbeat({ extensionVersion: "1.1.0" });
  assert.equal(legacy.protocolVersion, 0);
  assert.ok(!legacy.supportedActions.includes("gmail_search")); // added 1.2
  assert.ok(!actionsForVersion("1.4.0").includes("gmail_search")); // pre-1.4.1 lacks Gmail host permission
  assert.ok(actionsForVersion("1.4.1").includes("gmail_search"));
});
test("unsupported command safely rejected and queued with explanation", async () => {
  const old = await pair("1.1.0");
  const job = await call("/api/devices/jobs", "POST",
    { action: "gmail_search", approved: true, payload: { query: "NEXUS" } });
  assert.equal(job.status, 201);
  // poll as the old device: gmail_search must not be assigned to it
  const poll = await call("/api/devices/jobs/poll", "POST", {},
    { authorization: "Bearer " + old.tok });
  assert.ok(!poll.body.job || poll.body.job.id !== job.body.job.id);
  const incompat = (poll.body.queuedIncompatible || []).find((x) => x.jobId === job.body.job.id);
  assert.ok(incompat && incompat.updateRequired);
  assert.match(incompat.reason, /stays queued/);
  const c = jobCompatibility({ extensionVersion: "1.1.0" }, { action: "gmail_search" });
  assert.equal(c.compatible, false);
  // unknown action rejected at queue time outright
  const bad = await call("/api/devices/jobs", "POST", { action: "eval", payload: {} });
  assert.equal(bad.status, 400);
});
test("maintenance pause assigns nothing; consequential never duplicated", async () => {
  const dev = await pair("1.4.0");
  await call("/api/devices/maintenance", "POST", { paused: true });
  const job = await call("/api/devices/jobs", "POST",
    { action: "navigate", approved: true, payload: { url: "https://example.com" },
      idempotencyKey: "maint-test-1" });
  const poll = await call("/api/devices/jobs/poll", "POST", {},
    { authorization: "Bearer " + dev.tok });
  assert.equal(poll.body.job, null); assert.equal(poll.body.paused, true);
  await call("/api/devices/maintenance", "POST", { paused: false });
  const dup = await call("/api/devices/jobs", "POST",
    { action: "navigate", approved: true, payload: { url: "https://example.com" },
      idempotencyKey: "maint-test-1" });
  assert.equal(dup.body.duplicate, true);
  assert.equal(dup.body.job.id, job.body.job.id);
});
test("pairing survives migration/update; credentials never overwritten", () => {
  const stored = { api: "https://nexus-api.crazzyjadu.workers.dev", token: "dev-token-xyz" };
  const m = migrateStorage(stored);
  assert.equal(m.credentialsPreserved, true);
  assert.equal(m.storage.token, "dev-token-xyz");
  assert.equal(m.storage.schemaVersion, 2);
  const rb = rollbackPlan({ backupVersion: "1.3.0" });
  assert.equal(rb.ok, true); assert.equal(rb.restoreCredentials, false);
});
test("tampered/untrusted release rejected; signed release verifies", async () => {
  const hosted = JSON.parse(fs.readFileSync("extension-version.json", "utf8"));
  const pub = crypto.createPublicKey(fs.readFileSync("extension-release-public-key.pem", "utf8"));
  const jwk = pub.export({ format: "jwk" });
  const zip = fs.readFileSync("chrome-extension/nexus-companion.zip");
  const sha = crypto.createHash("sha256").update(zip).digest("hex");
  assert.equal(hosted.sha256, sha);
  assert.equal((await verifyRelease(hosted, { publicKeyJwk: jwk, sha256Hex: sha })).ok, true);
  const tampered = { ...hosted, version: "9.9.9" };
  assert.equal((await verifyRelease(tampered, { publicKeyJwk: jwk, sha256Hex: sha })).ok, false);
  assert.equal((await verifyRelease(hosted, { publicKeyJwk: jwk, sha256Hex: "0".repeat(64) })).ok, false);
  assert.equal((await verifyRelease({ ...hosted, downloadUrl: "https://evil.example/x.zip" },
    { publicKeyJwk: jwk })).ok, false);
  assert.equal(validateArchivePaths(["../evil.js"]).ok, false);
  assert.equal(validateArchivePaths(["manifest.json","background.js","popup.html","popup.js","README.md","extra.exe"]).ok, false);
});
test("interrupted update recoverable; permission changes user-controlled", () => {
  const rec = updaterRecovery({ stage: "copying", backupVersion: "1.3.0" });
  assert.equal(rec.recoverable, true); assert.equal(rec.credentialsTouched, false);
  assert.equal(updaterRecovery({ stage: "awaiting-reload" }).action, "verify-after-reload");
  const diff = permissionDiff({ permissions: ["storage"] },
    { permissions: ["storage"], optional_permissions: ["notifications"] });
  assert.deepEqual(diff.optionalAdded, ["notifications"]);
  const manifest = JSON.parse(fs.readFileSync("chrome-extension/manifest.json", "utf8"));
  assert.deepEqual(manifest.optional_permissions, ["notifications"]);
  assert.ok(!manifest.permissions.includes("notifications")); // not silently granted
  const popup = fs.readFileSync("chrome-extension/popup.js", "utf8");
  assert.match(popup, /chrome\.permissions\.request/); // explicit click only
  const ps1 = fs.readFileSync("Update-Nexus.ps1", "utf8");
  assert.match(ps1, /PinnedPublicKeyPem/);
  assert.match(ps1, /SHA-256 mismatch/);
  assert.match(ps1, /Unsafe archive path/);
  assert.match(ps1, /Rollback/);
  assert.match(ps1, /No silent auto-update was claimed/);
});

test("gmail claimed/queued loop regression: v1.4.0 advertised gmail_search never assigned; permanent error checkpoints", async () => {
  const { jobResultTransition } = await import("../src/optimize.js");
  const c = jobCompatibility({ extensionVersion: "1.4.0", protocolVersion: 1,
    supportedActions: ["snapshot","gmail_search"] }, { action: "gmail_search" });
  assert.equal(c.compatible, false); assert.match(c.reason, /host permission/);
  const t = jobResultTransition({ id: "j", action: "gmail_search", attempts: 0 },
    { ok: false, error: "Cannot access contents of url https://mail.google.com/" });
  assert.equal(t.status, "checkpoint"); assert.equal(t.attempts, 1);
  const manifest = JSON.parse(fs.readFileSync("chrome-extension/manifest.json", "utf8"));
  assert.ok(manifest.host_permissions.includes("https://mail.google.com/*"));
});
