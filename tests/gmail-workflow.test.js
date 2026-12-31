import test from "node:test"; import assert from "node:assert/strict";
import worker from "../worker-single.js";
import { parseGmailIntent, verifyGmailResult, parseGmailObservation } from "../src/gmail-workflow.js";
import { validateDeviceJob } from "../src/optimize.js";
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
async function serveDevice(until, responder) {
  const token = await pair(); const seen = [];
  let done = false; until.then(() => { done = true; }, () => { done = true; });
  while (!done) {
    const poll = await call("/api/devices/jobs/poll", "POST", {}, { authorization: "Bearer " + token });
    const job = poll.body.job;
    if (!job) { await new Promise((r) => setTimeout(r, 20)); continue; }
    seen.push(job);
    await call("/api/devices/jobs/" + job.id + "/result", "POST",
      { ok: true, detail: responder(job) }, { authorization: "Bearer " + token });
  }
  return seen;
}
const gmailResponder = (job) => {
  if (job.action === "navigate")
    return JSON.stringify({ title: "Inbox (3) - user@gmail.com - Gmail",
      url: "https://mail.google.com/mail/u/0/#inbox", headings: [], text: "" });
  assert.equal(job.action, "gmail_search");
  assert.equal(job.payload.query, "NEXUS");
  return JSON.stringify({ query: "NEXUS", searchFieldValue: "NEXUS",
    url: "https://mail.google.com/mail/u/0/#search/NEXUS",
    title: "Search results - user@gmail.com - Gmail", count: 2, noResults: false,
    readOnly: true, results: [
      { sender: "Cloudflare", subject: "Your NEXUS worker deployed", date: "31 Dec" },
      { sender: "GitHub", subject: "nexus push succeeded", date: "30 Dec" }] });
};

test("gmail intent parse: search variants, mutation blocked, sensitive blocked", () => {
  assert.equal(parseGmailIntent("search gmail for NEXUS").query, "NEXUS");
  assert.equal(parseGmailIntent("search for NEXUS in my inbox").query, "NEXUS");
  assert.equal(parseGmailIntent("open email and search NEXUS and tell me results").query, "NEXUS");
  assert.equal(parseGmailIntent("find emails about internship").query, "internship");
  assert.equal(parseGmailIntent("open email and tell me the page title"), null);
  assert.equal(parseGmailIntent("delete emails about NEXUS").blocked, true);
  assert.equal(parseGmailIntent("send email to x about NEXUS").blocked, true);
  assert.equal(parseGmailIntent("search gmail for otp").blocked, true);
  assert.equal(parseGmailIntent("what is my email address"), null);
});

test("gmail job validation: approval required, query sanitized", () => {
  assert.match(validateDeviceJob({ action: "gmail_search", payload: { query: "NEXUS" } }).error, /approved/);
  assert.ok(validateDeviceJob({ action: "gmail_search", approved: true, payload: { query: "NEXUS" } }).job);
  assert.match(validateDeviceJob({ action: "gmail_search", approved: true, payload: { query: "otp" } }).error, /sensitive/);
  const j = validateDeviceJob({ action: "gmail_search", approved: true, payload: { query: "NEXUS" } }).job;
  assert.equal(j.capability, "extract"); assert.equal(j.consequential, false);
  assert.equal(j.payload.query, "NEXUS");
});

test("verify gmail result: all four checks required", () => {
  const intent = parseGmailIntent("search gmail for NEXUS");
  const good = parseGmailObservation({ result: gmailResponder({ action: "gmail_search", payload: { query: "NEXUS" } }) });
  assert.equal(verifyGmailResult(intent, good).score, 1);
  assert.ok(verifyGmailResult(intent, { ...good, readOnly: false }).score < 1);
  assert.ok(verifyGmailResult(intent, { ...good, results: [], noResults: false }).score < 1);
  assert.equal(verifyGmailResult(intent, { ...good, results: [], noResults: true, count: 0 }).score, 1);
});

test("search gmail for NEXUS: navigate then gmail_search, verified, no model", async () => {
  const taskP = call("/api/tasks", "POST", { goal: "search gmail for NEXUS and tell me the results",
    browserWaitMs: 8000, browserPollMs: 25 });
  const seen = await serveDevice(taskP, gmailResponder);
  const t = (await taskP).body.task;
  assert.deepEqual(seen.map((j) => j.action), ["navigate", "gmail_search"]);
  assert.equal(seen[0].payload.url, "https://mail.google.com/");
  assert.equal(seen[1].payload.query, "NEXUS");
  assert.equal(t.status, "completed");
  assert.equal(t.result.verified, true);
  assert.equal(t.result.readOnly, true);
  assert.equal(t.result.privateContentToProviders, false);
  assert.equal(t.result.provider.provider, "paired-chrome-extension");
  assert.match(t.result.text, /Cloudflare/);
  assert.match(t.result.text, /nothing sent\/deleted\/modified/);
  assert.ok(t.result.observations >= 1);
});

test("gmail no-results completes verified", async () => {
  const taskP = call("/api/tasks", "POST", { goal: "search gmail for NEXUS",
    browserWaitMs: 8000, browserPollMs: 25 });
  await serveDevice(taskP, (job) => job.action === "navigate" ? gmailResponder(job)
    : JSON.stringify({ query: "NEXUS", searchFieldValue: "NEXUS",
        url: "https://mail.google.com/mail/u/0/#search/NEXUS", title: "Search results",
        count: 0, noResults: true, readOnly: true, results: [] }));
  const t = (await taskP).body.task;
  assert.equal(t.status, "completed");
  assert.match(t.result.text, /No messages matched/);
});

test("mutation goal refused deterministically, zero jobs queued", async () => {
  const before = (await call("/api/devices/jobs")).body.jobs?.length ?? 0;
  const r = await call("/api/tasks", "POST", { goal: "delete emails about NEXUS in gmail",
    browserWaitMs: 100, browserPollMs: 25 });
  const t = r.body.task;
  assert.equal(t.status, "completed");
  assert.match(t.result.text, /Refused/);
  assert.equal(t.result.provider.provider, "deterministic-policy");
  const after = (await call("/api/devices/jobs")).body.jobs?.length ?? 0;
  assert.equal(after, before);
});

test("timeout checkpoints; navigate result queues gmail_search; search result finalizes", async () => {
  const r = await call("/api/tasks", "POST", { goal: "search gmail for NEXUS",
    browserWaitMs: 60, browserPollMs: 25 });
  const t = r.body.task;
  assert.equal(t.status, "checkpoint");
  assert.equal(t.result.pending, true);
  const token = await pair();
  const poll1 = await call("/api/devices/jobs/poll", "POST", {}, { authorization: "Bearer " + token });
  assert.equal(poll1.body.job.action, "navigate");
  const res1 = await call("/api/devices/jobs/" + poll1.body.job.id + "/result", "POST",
    { ok: true, detail: gmailResponder(poll1.body.job) }, { authorization: "Bearer " + token });
  assert.equal(res1.body.taskFinalized.status, "checkpoint");
  const poll2 = await call("/api/devices/jobs/poll", "POST", {}, { authorization: "Bearer " + token });
  assert.equal(poll2.body.job.action, "gmail_search");
  assert.equal(poll2.body.job.payload.query, "NEXUS");
  const res2 = await call("/api/devices/jobs/" + poll2.body.job.id + "/result", "POST",
    { ok: true, detail: gmailResponder(poll2.body.job) }, { authorization: "Bearer " + token });
  assert.equal(res2.body.taskFinalized.status, "completed");
  const got = await call("/api/tasks/" + t.id);
  assert.equal(got.body.status, "completed");
  assert.match(got.body.result.text, /Cloudflare/);
  assert.equal(got.body.result.privateContentToProviders, false);
});

test("model-invented device_gmail_search without user goal is approval-gated", async () => {
  const r = await call("/api/tools/run", "POST", { tool: "device_gmail_search", args: { query: "NEXUS" } });
  assert.equal(r.status, 403);
  assert.equal(r.body.result.needsApproval, true);
});
