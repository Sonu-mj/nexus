import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker-single.js";
import { extractLearnings, resolveConflicts, applicableLearnings, enforceLearnings,
  approvalCovers, performanceOf, containsSecret, normalizeEntry } from "../src/learning.js";

const call = async (path, method = "GET", body, env = {}) => { env = { NEXUS_ADMIN_TOKEN: "test-admin-token-123456", ...env };
  const r = await worker.fetch(new Request("https://nexus.test" + path,
    { method, headers: { "content-type": "application/json", Authorization: "Bearer test-admin-token-123456" }, body: body ? JSON.stringify(body) : undefined }), env);
  return { status: r.status, body: await r.json() };
};

test("extraction: explicit correction + preference, ordinary chat learns nothing", () => {
  const a = extractLearnings("Never use em dash, use hyphen. Keep answers short.");
  assert.ok(a.some((e) => e.system === "correction" && e.key === "dash-style" && e.source === "explicit" && e.confidence > 0.9));
  assert.ok(a.some((e) => e.key === "answer-length"));
  assert.equal(extractLearnings("what is the capital of France?").length, 0);
  assert.equal(extractLearnings("okay thanks bro").length, 0);
  const lang = extractLearnings("from now reply in Hinglish");
  assert.equal(lang[0].key, "language");
});

test("secrets/OTPs/passwords never stored", () => {
  assert.ok(containsSecret("my api key = sk-1234567890abcdefghij"));
  assert.ok(containsSecret("otp is 482913"));
  assert.equal(extractLearnings("remember my password = hunter2secret").length, 0);
  assert.ok(normalizeEntry({ learned: "key sk-1234567890abcdefghij" }, new Date().toISOString()).error);
});

test("conflicts: latest explicit wins, inference never overrides explicit", () => {
  const base = { system: "preference", key: "language", status: "active", risk: "low", confidence: 0.9, context: "conversation" };
  const old = { ...base, id: "1", learned: "English", source: "explicit", updatedAt: "2026-12-30T10:00:00Z" };
  const inf = { ...base, id: "2", learned: "Hindi (guessed)", source: "inference", updatedAt: "2026-12-30T12:00:00Z" };
  let r = resolveConflicts([old, inf]);
  assert.equal(r.find((e) => e.id === "1").status, "active");
  assert.equal(r.find((e) => e.id === "2").status, "superseded");
  const newer = { ...base, id: "3", learned: "Hinglish", source: "explicit", updatedAt: "2026-12-30T13:00:00Z" };
  r = resolveConflicts([old, inf, newer]);
  assert.equal(r.find((e) => e.id === "3").status, "active");
  assert.equal(applicableLearnings(r).length, 1);
});

test("approval scope: one-time, expiring, never transfers to sensitive", () => {
  const now = Date.parse("2026-12-30T12:00:00Z");
  const entry = { system: "approval", decision: "approved", scope: "browser_click", oneTime: true,
    expiresAt: "2026-12-31T12:00:00Z", status: "active" };
  assert.equal(approvalCovers(entry, "browser_click", "", now).allowed, true);
  assert.equal(approvalCovers(entry, "deploy", "", now).allowed, false);
  assert.equal(approvalCovers({ ...entry, consumedAt: "2026-12-30T12:30:00Z" }, "browser_click", "", now).allowed, false);
  assert.equal(approvalCovers(entry, "browser_click", "", now + 48 * 3600e3).allowed, false);
  const permanent = { ...entry, oneTime: false, expiresAt: null };
  assert.equal(approvalCovers(permanent, "browser_click", "", now).allowed, false); // sensitive, no expiry
});

test("performance learning verdicts", () => {
  assert.equal(performanceOf({ confidence: 0.8, appliedCount: 5, successCount: 5, failureCount: 0 }).verdict.startsWith("helping"), true);
  assert.equal(performanceOf({ confidence: 0.8, appliedCount: 5, successCount: 0, failureCount: 5 }).verdict.startsWith("hurting"), true);
  assert.ok(performanceOf({ confidence: 0.8, successCount: 5, failureCount: 0 }).suggestedConfidence > 0.8);
});

test("enforce: learned dash correction applied deterministically", () => {
  const entries = extractLearnings("Never use em dash, use hyphen").map((e, i) => ({ ...e, id: "e" + i, status: "active", updatedAt: "2026-12-30T10:00:00Z" }));
  const r = enforceLearnings("plan — research — apply", entries);
  assert.ok(!r.text.includes("—")); assert.equal(r.applied.length, 1);
});

test("API: observe, status five systems, correct, remove, secret refused", async () => {
  let r = await call("/api/learn/observe", "POST", { message: "Never use em dash, use hyphen" });
  assert.equal(r.body.ok, true); assert.ok(r.body.learned.length >= 1);
  r = await call("/api/learn/observe", "POST", { message: "hello, how are you" });
  assert.equal(r.body.learned.length, 0);
  r = await call("/api/learn/entries", "POST", { system: "preference", learned: "api key = sk-1234567890abcdefghij" });
  assert.equal(r.status, 400);
  r = await call("/api/learn/status");
  assert.equal(r.body.ok, true);
  assert.deepEqual(Object.keys(r.body.systems).sort(), ["approval", "correction", "experience", "performance", "preference"]);
  assert.ok(r.body.systems.correction >= 1);
  r = await call("/api/learn/entries?system=correction");
  const id = r.body.entries[0].id;
  assert.ok(r.body.entries[0].evidence && r.body.entries[0].confidence && r.body.entries[0].updatedAt);
  r = await call(`/api/learn/entries/${id}/correct`, "POST", { learned: "Use plain hyphen, never em dash (corrected by user)" });
  assert.equal(r.body.saved.source, "explicit");
  r = await call("/api/learn/feedback", "POST", { type: "approved", action: "browser_click", detail: "click apply once" });
  assert.equal(r.body.saved.system, "approval"); assert.equal(r.body.saved.oneTime, true); assert.ok(r.body.saved.expiresAt);
  r = await call("/api/learn/approval-check", "POST", { action: "deploy" });
  assert.equal(r.body.allowed, false);
  r = await call("/api/learn/approval-check", "POST", { action: "browser_click", consume: true });
  assert.equal(r.body.allowed, true);
  r = await call("/api/learn/approval-check", "POST", { action: "browser_click" });
  assert.equal(r.body.allowed, false); // consumed one-time
  r = await call(`/api/learn/entries/${id}`, "DELETE");
  assert.equal(r.body.ok, true);
});

test("DEMO: correction remembered and applied in a brand-new session", async () => {
  const r = await call("/api/learn/demo", "POST", {
    correction: "Never use em dash, use hyphen. Keep answers short.",
    draft: "Here is the plan — research first — then apply — then follow up." });
  assert.equal(r.body.ok, true);
  assert.ok(r.body.session1.learned.length >= 1);
  assert.equal(r.body.session2.history.includes("empty"), true);
  assert.ok(r.body.session2.before.includes("—"));
  assert.ok(!r.body.session2.after.includes("—"), r.body.session2.after);
  assert.equal(r.body.session2.improved, true);
  assert.ok(r.body.session2.promptInjected.includes("dash-style"));
  // and it persists for later applicable queries (new session, no history passed)
  const a = await call("/api/learn/applicable?context=conversation");
  assert.ok(a.body.applicable.some((e) => e.key === "dash-style"));
});
