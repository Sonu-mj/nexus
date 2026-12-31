import test from "node:test"; import assert from "node:assert/strict";
import worker from "../worker-single.js";
import { parseBrowserIntent, parseJobObservation } from "../src/browser-intent.js";
const ADMIN = "test-admin-token-123456";
async function call(pathname, method = "GET", body, headers = {}) {
  const r = await worker.fetch(new Request("https://nexus-api.crazzyjadu.workers.dev" + pathname, {
    method, headers: { "content-type": "application/json", authorization: "Bearer " + ADMIN, ...headers },
    body: body == null ? undefined : JSON.stringify(body) }), { NEXUS_ADMIN_TOKEN: ADMIN });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
let deviceToken = null;
async function pair() {
  if (deviceToken) return deviceToken;
  const pair = await call("/api/devices", "POST", { name: "Chrome laptop", kind: "chrome-extension",
    capabilities: ["dom", "accessibility", "screenshot", "click", "type", "scroll", "navigate", "extract"] });
  assert.equal(pair.status, 201); deviceToken = pair.body.deviceToken; return deviceToken;
}
// Simulated paired extension: poll and answer jobs until `until` resolves.
async function serveDevice(until, responder) {
  const token = await pair(); const seen = [];
  let done = false; until.then(() => { done = true; }, () => { done = true; });
  while (!done) {
    const poll = await call("/api/devices/jobs/poll", "POST", {}, { authorization: "Bearer " + token });
    const job = poll.body.job;
    if (!job) { await new Promise((r) => setTimeout(r, 20)); continue; }
    seen.push(job);
    const detail = responder(job);
    await call("/api/devices/jobs/" + job.id + "/result", "POST",
      { ok: true, detail }, { authorization: "Bearer " + token });
  }
  return seen;
}
const titles = (job) => {
  if (job.action === "snapshot")
    return JSON.stringify({ title: "Example Domain", url: "https://example.com/", headings: ["Example Domain"], text: "Example Domain" });
  const url = job.payload.url;
  const title = url.includes("mail.google.com") ? "Inbox (3) - user@gmail.com - Gmail" : "Example Domain";
  return JSON.stringify({ title, url, headings: [title], text: title });
};

test("browser intent: email/example/domain parsed, read-summarize not hijacked", () => {
  assert.equal(parseBrowserIntent("open email and tel me the page title").url, "https://mail.google.com/");
  assert.equal(parseBrowserIntent("open gmail").label, "Gmail");
  assert.equal(parseBrowserIntent("Open example.com and tell me the page title").url, "https://example.com/");
  assert.equal(parseBrowserIntent("go to news.ycombinator.com").url, "https://news.ycombinator.com/");
  assert.equal(parseBrowserIntent("open https://example.com/page and tell me the title").url, "https://example.com/page");
  assert.equal(parseBrowserIntent("Research https://example.com and summarize"), null);
  assert.equal(parseBrowserIntent("what is my email address"), null);
  assert.equal(parseJobObservation({ result: "navigated to https://example.com/", payload: {} }).legacy, true);
});

test("open email queues navigate job to paired extension, waits, verifies title", async () => {
  const taskP = call("/api/tasks", "POST", { goal: "open email and tel me the page title",
    browserWaitMs: 8000, browserPollMs: 25 });
  const seen = await serveDevice(taskP, titles);
  const r = await taskP; const t = r.body.task;
  assert.equal(seen.length, 1);
  assert.equal(seen[0].action, "navigate");
  assert.equal(seen[0].payload.url, "https://mail.google.com/");
  assert.equal(seen[0].taskId, t.id);
  assert.equal(t.status, "completed");
  assert.ok(t.result.observations >= 1);
  assert.equal(t.result.verified, true);
  assert.match(t.result.text, /Inbox \(3\)/);
  assert.ok(t.checkpoint.observations.some((o) => o.tool === "device_navigate" && o.ok));
  assert.ok(!/provide the URL/i.test(t.result.text));
});

test("open example.com queues navigate and reports Example Domain title", async () => {
  const taskP = call("/api/tasks", "POST", { goal: "Open example.com and tell me the page title",
    browserWaitMs: 8000, browserPollMs: 25 });
  const seen = await serveDevice(taskP, titles);
  const t = (await taskP).body.task;
  assert.equal(seen[0].payload.url, "https://example.com/");
  assert.equal(t.status, "completed");
  assert.match(t.result.text, /Example Domain/);
  assert.ok(t.result.observations >= 1);
});

test("legacy extension without title falls back to snapshot job", async () => {
  const taskP = call("/api/tasks", "POST", { goal: "open example.com and tell me the page title",
    browserWaitMs: 8000, browserPollMs: 25 });
  const seen = await serveDevice(taskP, (job) =>
    job.action === "navigate" ? "navigated to https://example.com/" : titles(job));
  const t = (await taskP).body.task;
  assert.deepEqual(seen.map((j) => j.action), ["navigate", "snapshot"]);
  assert.equal(t.status, "completed");
  assert.match(t.result.text, /Example Domain/);
});

test("wait timeout checkpoints pending; job result finalizes task later", async () => {
  const r = await call("/api/tasks", "POST", { goal: "open email and tell me the page title",
    browserWaitMs: 60, browserPollMs: 25 });
  const t = r.body.task;
  assert.equal(t.status, "checkpoint");
  assert.equal(t.result.pending, true);
  assert.ok(t.result.jobId);
  const token = await pair();
  const poll = await call("/api/devices/jobs/poll", "POST", {}, { authorization: "Bearer " + token });
  assert.equal(poll.body.job.id, t.result.jobId);
  const res = await call("/api/devices/jobs/" + t.result.jobId + "/result", "POST",
    { ok: true, detail: titles(poll.body.job) }, { authorization: "Bearer " + token });
  assert.equal(res.body.taskFinalized.status, "completed");
  const got = await call("/api/tasks/" + t.id);
  assert.equal(got.body.status, "completed");
  assert.ok(got.body.result.observations >= 1);
  assert.match(got.body.result.text, /Inbox \(3\)/);
});

// Live bug 2026-12-31: Gmail navigate result JSON (title+headings+text)
// overflowed the 2000-char detail cap, stored truncated mid-JSON. Title
// parse failed, snapshot fallback truncated the same way, task stuck at
// checkpoint despite the Gmail title sitting in the navigate result.
const truncatedGmail = (job) => JSON.stringify({ title: "Inbox (3) - user@gmail.com - Gmail",
  url: "https://mail.google.com/mail/u/0/#inbox",
  headings: Array.from({ length: 30 }, (_, i) => "heading " + i + " " + "x".repeat(60)),
  text: "y".repeat(3000) }).slice(0, 2000);

test("truncated JSON job result still yields title (tolerant parse)", () => {
  const obs = parseJobObservation({ result: truncatedGmail({}), payload: { url: "https://mail.google.com/" } });
  assert.equal(obs.title, "Inbox (3) - user@gmail.com - Gmail");
  assert.match(obs.url, /mail\.google\.com/);
});

test("open email with truncated Gmail result completes, no snapshot fallback", async () => {
  const taskP = call("/api/tasks", "POST", { goal: "open email and tel me the page title",
    browserWaitMs: 8000, browserPollMs: 25 });
  const seen = await serveDevice(taskP, truncatedGmail);
  const t = (await taskP).body.task;
  assert.deepEqual(seen.map((j) => j.action), ["navigate"]);
  assert.equal(t.status, "completed");
  assert.ok(t.result.observations >= 1);
  assert.match(t.result.text, /Inbox \(3\)/);
});

test("checkpoint snapshot fallback finalizes from truncated snapshot title", async () => {
  const r = await call("/api/tasks", "POST", { goal: "open email and tel me the page title",
    browserWaitMs: 60, browserPollMs: 25 });
  const t = r.body.task;
  assert.equal(t.status, "checkpoint");
  const token = await pair();
  const poll1 = await call("/api/devices/jobs/poll", "POST", {}, { authorization: "Bearer " + token });
  assert.equal(poll1.body.job.action, "navigate");
  // Legacy navigate: no title, finalize queues snapshot fallback.
  const res1 = await call("/api/devices/jobs/" + poll1.body.job.id + "/result", "POST",
    { ok: true, detail: "navigated to https://mail.google.com/" }, { authorization: "Bearer " + token });
  assert.equal(res1.body.taskFinalized.status, "checkpoint");
  const poll2 = await call("/api/devices/jobs/poll", "POST", {}, { authorization: "Bearer " + token });
  assert.equal(poll2.body.job.action, "snapshot");
  const res2 = await call("/api/devices/jobs/" + poll2.body.job.id + "/result", "POST",
    { ok: true, detail: truncatedGmail(poll2.body.job) }, { authorization: "Bearer " + token });
  assert.equal(res2.body.taskFinalized.status, "completed");
  const got = await call("/api/tasks/" + t.id);
  assert.equal(got.body.status, "completed");
  assert.ok(got.body.result.observations >= 1);
  assert.match(got.body.result.text, /Inbox \(3\)/);
});

test("model-invented device_navigate without user goal is approval-gated", async () => {
  const r = await call("/api/tools/run", "POST", { tool: "device_navigate", args: { url: "https://example.com/" } });
  assert.equal(r.status, 403);
  assert.equal(r.body.result.needsApproval, true);
});
