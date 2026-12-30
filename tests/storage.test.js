import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker-single.js";
import { AUDIT, LOCATIONS, decideStorage, findDuplicates, monitor, sha256Hex, isCredentialArtifact } from "../src/storage.js";

const call = async (path, method = "GET", body, env = {}) => { env = { NEXUS_ADMIN_TOKEN: "test-admin-token-123456", ...env };
  const r = await worker.fetch(new Request("https://nexus.test" + path,
    { method, headers: { "content-type": "application/json", Authorization: "Bearer test-admin-token-123456" }, body: body ? JSON.stringify(body) : undefined }), env);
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

import { STORAGE_POLICY, classifyFile, verifiedCapacity, admissionCheck, storagePolicyReport,
  compressionPlan, compressLossless, selectiveBackupPlan, tempExpiryPlan, screenshotDecision,
  incrementalVersion, summarizeLogs, growthForecast, savingsReport, projectBudgets } from "../src/storage.js";

const ACCT = [{ id: "d1", provider: "d1", authorized: true, quotaBytes: 10000, usedBytes: 0, verifiedAt: "2026-12-30" },
              { id: "drive-x", provider: "google-drive", authorized: false, quotaBytes: 15e9 }];
const E = (o) => ({ status: "active", project: "nexus", createdAt: "2026-12-29T00:00:00Z", lastAccessedAt: "2026-12-29T00:00:00Z", ...o });

test("30% policy: verified capacity only, nominal ignored, reserve 70%", () => {
  const cap = verifiedCapacity(ACCT);
  assert.equal(cap.verifiedAvailableBytes, 10000);
  assert.equal(cap.targetBytes, 3000); assert.equal(cap.reserveBytes, 7000);
  assert.equal(cap.ignoredAccounts.length, 1);
  assert.equal(verifiedCapacity([{ id: "x", authorized: true, quotaBytes: 999 }]).verifiedAvailableBytes, 0);
  assert.equal(STORAGE_POLICY.targetUtilization, 0.3);
});

test("classes + project budgets", () => {
  assert.equal(classifyFile({ type: "source" }), "Permanent");
  assert.equal(classifyFile({ type: "screenshot" }), "Temporary");
  assert.equal(classifyFile({ type: "archive" }), "Archive");
  assert.equal(classifyFile({ type: "backup" }), "Backup");
  assert.equal(classifyFile({ type: "markdown", importance: "normal" }), "Active");
  const b = projectBudgets([E({ name: "a", sizeBytes: 4000 })], 10000);
  assert.equal(b[0].budgetBytes, 750); assert.match(b[0].status, /over-budget/);
});

test("admission: >30 justify, >50 approval, >100 block", () => {
  const entries = [E({ name: "a", sizeBytes: 2500 })];
  assert.equal(admissionCheck(entries, ACCT, { sizeBytes: 100, project: "other" }).verdict, "allow");
  assert.equal(admissionCheck(entries, ACCT, { sizeBytes: 1000, project: "other" }).verdict, "justification-required");
  assert.equal(admissionCheck(entries, ACCT, { sizeBytes: 1000, project: "other" }, { justification: "demo" }).verdict, "allow-justified");
  assert.equal(admissionCheck(entries, ACCT, { sizeBytes: 3000, project: "other" }).verdict, "approval-required");
  assert.equal(admissionCheck(entries, ACCT, { sizeBytes: 3000, project: "other" }, { approved: true }).verdict, "allow-approved");
  assert.equal(admissionCheck(entries, ACCT, { sizeBytes: 9000, project: "other" }).verdict, "block");
});

test("compression lossless real gzip + plan skips binary", async () => {
  const text = "nexus storage ".repeat(200);
  const gz = await compressLossless(text);
  assert.equal(gz.ok, true); assert.ok(gz.compressedBytes < gz.originalBytes / 5);
  assert.equal(compressionPlan({ name: "a.zip", type: "archive", sizeBytes: 1000 }).compressible, false);
  assert.ok(compressionPlan({ name: "a.log", type: "log", sizeBytes: 1000 }).estimatedSavedBytes > 800);
});

test("selective backup, temp expiry consent, screenshot retention", () => {
  const entries = [E({ id: "1", name: "core.js", type: "source", sizeBytes: 500, importance: "critical", backupStatus: "backup-gap", contentHash: "h1" }),
    E({ id: "2", name: "core-copy.js", type: "source", sizeBytes: 500, importance: "critical", contentHash: "h1" }),
    E({ id: "3", name: "shot.png", type: "screenshot", sizeBytes: 200, retention: "task-duration" }),
    E({ id: "4", name: "user-report.md", type: "markdown", sizeBytes: 300, retention: "7-days", lastAccessedAt: "2026-12-01T00:00:00Z" })];
  const bp = selectiveBackupPlan(entries);
  assert.equal(bp.include.length, 1); assert.equal(bp.gapBytes, 500);
  const noRule = tempExpiryPlan(entries, { nowMs: Date.parse("2026-12-30T00:00:00Z") });
  assert.equal(noRule.autoExpire.length, 0); assert.ok(noRule.needsConsent.length >= 2);
  const rule = tempExpiryPlan(entries, { nowMs: Date.parse("2026-12-30T00:00:00Z"), approvedRetentionRule: true });
  assert.deepEqual(rule.autoExpire.map((x) => x.name), ["shot.png"]); // user file never auto-expires
  assert.equal(screenshotDecision({}).keep, false);
  assert.equal(screenshotDecision({ useful: true }).keep, true);
});

test("incremental version, log summary, forecast, savings, report", async () => {
  const prev = Array.from({ length: 100 }, (_, i) => "line " + i).join("\n");
  const delta = incrementalVersion(prev, prev + "\nnew line");
  assert.equal(delta.store, "delta"); assert.ok(delta.savedBytes > 0);
  const logs = Array.from({ length: 50 }, (_, i) => ({ event: i % 5 ? "chat_ok" : "error", detail: "x".repeat(100), at: "2026-12-30" }));
  const sum = await summarizeLogs(logs);
  assert.equal(sum.summary.count, 50); assert.ok(sum.savedBytes > 0);
  const entries = [E({ name: "a", sizeBytes: 1000, type: "log", contentHash: "h" }), E({ name: "b", sizeBytes: 1000, type: "log", contentHash: "h" })];
  const fc = growthForecast(entries, 10000, { nowMs: Date.parse("2026-12-30T00:00:00Z") });
  assert.ok(fc.bytesPerDay > 0); assert.ok(fc.forecast30DaysBytes > 2000);
  const sav = savingsReport(entries);
  assert.equal(sav.duplicateWastedBytes, 1000); assert.ok(sav.totalSavedBytes > 1000);
  const rep = storagePolicyReport(entries, ACCT);
  assert.equal(rep.utilizationPct, 20); assert.equal(rep.status, "within-30-target"); assert.equal(rep.reserveIntact, true);
});

test("API: account verified capacity, policy-report, admission gate on register", async () => {
  const env = {};
  const ac = await call("/api/storage/accounts", "POST", { id: "test-acct", provider: "d1", authorized: true, verifiedAvailableBytes: 10000000, verifiedAt: "2026-12-30" }, env);
  assert.equal(ac.status, 200); assert.equal(ac.body.report.capacity.verifiedAvailableBytes, 10000000);
  const tok = await call("/api/storage/accounts", "POST", { id: "bad", token: "secret" }, env);
  assert.equal(tok.status, 400);
  const rep = await call("/api/storage/policy-report", "GET", null, env);
  assert.equal(rep.body.report.policy.targetUtilization, 0.3);
  const big = await call("/api/storage/registry", "POST", { name: "gate-" + Date.now() + ".md", type: "markdown", sizeBytes: 6000000, project: "gate-test", content: "gate " + Date.now() }, env);
  assert.equal(big.status, 403); assert.match(big.body.error, /storage-first/);
  const ok = await call("/api/storage/registry", "POST", { name: "gate-ok-" + Date.now() + ".md", type: "markdown", sizeBytes: 6000000, project: "gate-test", storageApproved: true, content: "gate ok " + Date.now() }, env);
  assert.equal(ok.status, 200); assert.equal(ok.body.saved.storageClass, "Active");
  const opt = await call("/api/storage/optimize", "POST", {}, env);
  assert.ok(opt.body.savings); assert.match(opt.body.note, /nothing deleted/);
});
