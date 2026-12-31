import test from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs";
import worker from "../worker-single.js";
import { jobDue, inQuietHours, budgetDecision, watcherDecision,
  autopilotWriteGate, telegramGate, parseTelegramCommand } from "../src/autopilot/index.js";
const T = "test-admin-token-123456";
const call = async (path, method = "GET", body, auth = true, env = {}) => {
  const r = await worker.fetch(new Request("https://x" + path, { method,
    headers: { "content-type": "application/json",
      ...(auth ? { Authorization: "Bearer " + T } : {}) },
    body: body && method !== "GET" ? JSON.stringify(body) : undefined }),
    { NEXUS_ADMIN_TOKEN: T, ...env });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};
test("scheduler due, quiet hours IST, budget guard", () => {
  const noonIST = Date.UTC(2027, 0, 1, 6, 30); // 12:00 IST
  const nightIST = Date.UTC(2027, 0, 1, 19, 30); // 01:00 IST next day
  assert.equal(inQuietHours(noonIST), false);
  assert.equal(inQuietHours(nightIST), true);
  assert.equal(jobDue({ enabled: true, nextRunAt: new Date(noonIST - 1000).toISOString() }, noonIST).due, true);
  assert.equal(jobDue({ enabled: true, nextRunAt: new Date(nightIST - 1000).toISOString() }, nightIST).queued, true);
  assert.equal(budgetDecision({ subrequests: 16 }).ok, false);
  assert.equal(budgetDecision({ tokensToday: 99999 }).ok, false);
});
test("watcher unchanged zero LLM, changed wrapped untrusted", async () => {
  const first = await watcherDecision(null, "<html><body>Hello   World</body></html>");
  assert.equal(first.changed, true);
  assert.match(first.wrapped, /<untrusted_external_data>/);
  const again = await watcherDecision(first.hash, "<html><body>hello world</body></html>");
  assert.equal(again.changed, false); assert.equal(again.tokensUsed, 0);
  assert.equal(again.llmCalled, false);
});
test("write forced approval, telegram double lock, vapid reuse", () => {
  assert.equal(autopilotWriteGate("send email to team").decision, "approval");
  assert.equal(autopilotWriteGate("summarize inbox").decision, "allow");
  const env = { TELEGRAM_BOT_TOKEN: "x", TELEGRAM_WEBHOOK_SECRET: "s3cret", TELEGRAM_OWNER_CHAT_ID: "42" };
  assert.equal(telegramGate({}, {}, {}).disabled, true);
  assert.equal(telegramGate(env, { "x-telegram-bot-api-secret-token": "wrong" },
    { message: { chat: { id: 42 } } }).ok, false);
  assert.equal(telegramGate(env, { "x-telegram-bot-api-secret-token": "s3cret" },
    { message: { chat: { id: 99 } } }).ok, false);
  assert.equal(telegramGate(env, { "x-telegram-bot-api-secret-token": "s3cret" },
    { message: { chat: { id: 42 } } }).ok, true);
  assert.equal(parseTelegramCommand("/watch https://example.com price").command, "watch");
  const push = fs.readFileSync("src/push.js", "utf8");
  assert.match(push, /vapid/i);
  const sw = fs.readFileSync("sw.js", "utf8");
  assert.match(sw, /nexus-api\.crazzyjadu\.workers\.dev/);
});
test("autopilot APIs 401, CRUD run, zero localStorage mobile UI", async () => {
  for (const [m, p] of [["GET", "/api/autopilot/jobs"], ["POST", "/api/autopilot/jobs"],
    ["GET", "/api/autopilot/runs"], ["POST", "/api/push/subscribe"]])
    assert.equal((await call(p, m, {}, false)).s, 401, p);
  const created = await call("/api/autopilot/jobs", "POST",
    { kind: "briefing", title: "Daily 8 AM briefing", intervalMinutes: 1440 });
  assert.equal(created.s, 201);
  const id = created.j.job.id;
  const run = await call("/api/autopilot/jobs/" + id + "/run", "POST", {});
  assert.equal(run.s, 200); assert.equal(run.j.run.status, "done");
  const paused = await call("/api/autopilot/jobs/" + id, "PATCH", { enabled: false });
  assert.equal(paused.j.job.enabled, false);
  assert.equal((await call("/api/autopilot/jobs/" + id, "DELETE")).s, 200);
  const ws = fs.readFileSync("workspaces.js", "utf8");
  assert.match(ws, /Autopilot/);
  assert.ok(!/localStorage/.test(ws.split("Autopilot")[1]?.slice(0, 4000) || ""));
  const css = fs.readFileSync("styles.css", "utf8");
  assert.match(css, /max-width:min\(92vw/); // 390x844 zero overflow contract
});
