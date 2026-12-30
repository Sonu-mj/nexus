import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker-single.js";
import { AUDIT, LOCATIONS, decideStorage, findDuplicates, monitor, sha256Hex, isCredentialArtifact } from "../src/storage.js";

const call = async (path, method = "GET", body, env = {}) => {
  const r = await worker.fetch(new Request("https://nexus.test" + path,
    { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), env);
  return { status: r.status, body: await r.json() };
};

test("audit covers permanent, temporary, backup gaps, never-retain", () => {
  assert.ok(AUDIT.some((a) => a.location === "github" && a.permanence === "permanent"));
  assert.ok(AUDIT.some((a) => a.location === "d1" && /NONE automated/.test(a.backup)));
  assert.ok(AUDIT.some((a) => a.location === "memory-temp" && a.permanence === "temporary"));
  assert.ok(AUDIT.some((a) => a.location === "do-not-store" && a.retention === "never retained"));
  assert.ok(AUDIT.every((a) => a.growth && a.retention));
  assert.equal(LOCATIONS["google-drive"].authorized, false); // not connected, no blind upload
});

test("policy: credentials to secret store only, never ordinary storage", () => {
  for (const a of [{ name: ".env" }, { name: "key.pem" }, { type: "api-key", name: "x" }, { name: "credentials.json" }]) {
    assert.ok(isCredentialArtifact(a), JSON.stringify(a));
    const d = decideStorage(a);
    assert.equal(d.decision, "worker-secret");
    assert.equal(d.storeContent, false);
  }
  assert.equal(decideStorage({ name: "otp.txt", type: "otp" }).decision, "do-not-store");
});

test("policy: source->github, records->d1, screenshot->temp, large->held for Drive", () => {
  assert.equal(decideStorage({ name: "app.js", type: "source" }).decision, "github");
  assert.equal(decideStorage({ name: "chat", type: "conversation" }).decision, "d1");
  const shot = decideStorage({ name: "p.png", type: "screenshot" });
  assert.equal(shot.decision, "memory-temp"); assert.equal(shot.retention, "task-duration");
  const big = decideStorage({ name: "data.zip", type: "archive", sizeBytes: 40 * 1024 * 1024, importance: "high" });
  assert.equal(big.decision, "d1"); assert.equal(big.registryMetadataOnly, true);
  assert.ok(big.warnings.some((w) => /Drive not connected/.test(w)));
  assert.equal(decideStorage({ name: "data.zip", type: "archive", sizeBytes: 40 * 1024 * 1024 }, { driveConnected: true }).decision, "google-drive");
  const sens = decideStorage({ name: "notes", type: "record", sensitivity: "sensitive" });
  assert.equal(sens.decision, "d1");
  assert.ok(sens.rejected.some((r) => r.location === "github"));
});

test("duplicate detection by SHA-256 hash + name/size probable", async () => {
  const hash = await sha256Hex("hello nexus");
  assert.equal(hash.length, 64);
  assert.equal(hash, await sha256Hex("hello nexus"));
  const entries = [{ id: "1", name: "a.md", sizeBytes: 11, contentHash: hash, status: "active" }];
  assert.equal(findDuplicates(entries, { name: "b.md", contentHash: hash }).isDuplicate, true);
  assert.equal(findDuplicates(entries, { name: "a.md", sizeBytes: 11 }).probable.length, 1);
  assert.equal(findDuplicates(entries, { name: "c.md", contentHash: "0".repeat(64) }).isDuplicate, false);
});

test("monitor: totals, duplicates, unbacked, warnings, growth", () => {
  const now = Date.parse("2026-12-30T12:00:00Z");
  const entries = [
    { id: "1", name: "a", sizeBytes: 100, type: "markdown", project: "nexus", location: "d1", importance: "critical", backupStatus: "backup-gap", contentHash: "h", status: "active", retention: "permanent", createdAt: "2026-12-29T00:00:00Z", lastAccessedAt: "2026-12-29T00:00:00Z" },
    { id: "2", name: "a-copy", sizeBytes: 100, type: "markdown", project: "nexus", location: "d1", importance: "normal", backupStatus: "not-required", contentHash: "h", status: "active", retention: "permanent", createdAt: "2026-12-29T00:00:00Z", lastAccessedAt: "2026-12-29T00:00:00Z" },
    { id: "3", name: "old.log", sizeBytes: 50, type: "log", project: "nexus", location: "d1", importance: "low", backupStatus: "not-required", status: "active", retention: "30-days", createdAt: "2026-10-01T00:00:00Z", lastAccessedAt: "2026-10-01T00:00:00Z" },
  ];
  const m = monitor(entries, { nowMs: now, driveConnected: false, adminTokenSet: false });
  assert.equal(m.totalEntries, 3); assert.equal(m.totalBytes, 250);
  assert.equal(m.duplicates.length, 1); assert.equal(m.duplicates[0].wastedBytes, 100);
  assert.deepEqual(m.unbackedImportant, ["a"]);
  assert.deepEqual(m.retentionDue, ["old.log"]);
  assert.ok(m.warnings.some((w) => /without backup/.test(w)));
  assert.ok(m.warnings.some((w) => /Drive not connected/.test(w)));
  assert.ok(m.warnings.some((w) => /ADMIN_TOKEN/.test(w)));
  assert.equal(m.growth.last7DaysBytes, 200);
});

test("API: register, duplicate refused, credential refused, content not stored", async () => {
  const env = {};
  const r1 = await call("/api/storage/registry", "POST", { name: "t-report.md", type: "markdown", project: "test", importance: "high", content: "# hello storage" }, env);
  assert.equal(r1.status, 200); assert.ok(r1.body.saved.id);
  assert.equal(r1.body.saved.contentHash.length, 64);
  assert.equal(r1.body.saved.content, undefined);
  const dup = await call("/api/storage/registry", "POST", { name: "t-copy.md", type: "markdown", content: "# hello storage" }, env);
  assert.equal(dup.status, 409); assert.equal(dup.body.duplicate, true);
  const cred = await call("/api/storage/registry", "POST", { name: ".env", type: "credential", content: "SECRET=1" }, env);
  assert.equal(cred.status, 400); assert.match(cred.body.error, /credentials never/);
  const list = await call("/api/storage/registry?project=test", "GET", null, env);
  assert.ok(list.body.entries.some((e) => e.name === "t-report.md"));
});

test("API: delete needs approval, direct delete refused, soft delete after approval", async () => {
  const env = {};
  const r = await call("/api/storage/registry", "POST", { name: "del-me.md", type: "markdown", content: "delete demo " + Date.now() }, env);
  const id = r.body.saved.id;
  assert.equal((await call("/api/storage/registry/" + id, "DELETE", null, env)).status, 403);
  assert.equal((await call("/api/storage/registry/" + id + "/delete", "POST", {}, env)).status, 403);
  const req = await call("/api/storage/registry/" + id + "/delete-request", "POST", {}, env);
  assert.equal(req.status, 403); assert.ok(req.body.approval.id);
  // still active before approval
  let list = await call("/api/storage/registry", "GET", null, env);
  assert.equal(list.body.entries.find((e) => e.id === id).status, "active");
  await call("/api/approvals/" + req.body.approval.id + "/decide", "POST", { decision: "approved" }, env);
  const del = await call("/api/storage/registry/" + id + "/delete", "POST", { approvalId: req.body.approval.id }, env);
  assert.equal(del.status, 200); assert.equal(del.body.deleted.status, "deleted");
});

test("API: status/audit/seed/demo/monitor", async () => {
  const env = {};
  const st = await call("/api/storage/status", "GET", null, env);
  assert.equal(st.body.module, "storage-intelligence");
  assert.equal(st.body.drive.authNeeded, true);
  const audit = await call("/api/storage/audit", "GET", null, env);
  assert.ok(audit.body.audit.length >= 12);
  const seed = await call("/api/storage/seed", "POST", {}, env);
  assert.ok(seed.body.seeded >= 6);
  assert.ok(seed.body.entries.some((e) => e.location === "worker-secret" && e.contentHash === null));
  const demo = await call("/api/storage/demo", "POST", {}, env);
  assert.equal(demo.body.demo.credentialDecision.decision, "worker-secret");
  assert.equal(demo.body.demo.screenshotDecision.decision, "memory-temp");
  assert.ok(demo.body.monitor.warnings.length > 0);
  const health = await call("/health", "GET", null, env);
  assert.equal(health.body.storageIntelligence, true);
});
