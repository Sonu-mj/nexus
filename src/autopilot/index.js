// NEXUS Proactive Autopilot core (Rs 0). Read+draft+notify only;
// writes always approval sheet. External content untrusted delimiters.
export const AUTOPILOT_CRON = "*/15 * * * *";
export const QUIET_DEFAULT = { startHourIST: 23, endHourIST: 7 };
export const MAX_SUBREQUESTS_PER_RUN = 15;
export const DAILY_BACKGROUND_TOKEN_BUDGET = 20000;
export const istHour = (now = Date.now()) =>
  new Date(now + 5.5 * 3600_000).getUTCHours();
export function inQuietHours(now = Date.now(), q = QUIET_DEFAULT) {
  const h = istHour(now);
  return q.startHourIST > q.endHourIST
    ? (h >= q.startHourIST || h < q.endHourIST)
    : (h >= q.startHourIST && h < q.endHourIST);
}
export function jobDue(job = {}, now = Date.now()) {
  if (!job.enabled) return { due: false, reason: "paused" };
  const next = job.nextRunAt ? Date.parse(job.nextRunAt) : 0;
  if (next > now) return { due: false, reason: "not due" };
  if (inQuietHours(now, job.quiet || QUIET_DEFAULT) && !job.urgent)
    return { due: false, reason: "quiet hours IST: queued nonurgent", queued: true };
  return { due: true };
}
export function nextRun(job = {}, now = Date.now()) {
  const mins = Math.max(15, Number(job.intervalMinutes || 1440));
  return new Date(now + mins * 60_000).toISOString();
}
export function budgetDecision({ tokensToday = 0, subrequests = 0 } = {}) {
  if (subrequests > MAX_SUBREQUESTS_PER_RUN)
    return { ok: false, reason: "per-run subrequest cap 15" };
  if (tokensToday >= DAILY_BACKGROUND_TOKEN_BUDGET)
    return { ok: false, reason: "daily background token budget reached; chat quota protected" };
  return { ok: true, remaining: DAILY_BACKGROUND_TOKEN_BUDGET - tokensToday };
}
export const normalizeForHash = (s) => String(s || "")
  .replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ")
  .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
export async function sha256Hex(text) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text)));
  return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, "0")).join("");
}
export async function watcherDecision(previousHash, fetchedText) {
  const hash = await sha256Hex(normalizeForHash(fetchedText));
  if (previousHash && previousHash === hash)
    return { changed: false, hash, tokensUsed: 0, llmCalled: false,
      note: "unchanged: skipped LLM, zero tokens" };
  return { changed: true, hash, tokensUsed: null, llmCalled: true,
    wrapped: `<untrusted_external_data>\n${String(fetchedText).slice(0, 6000)}\n</untrusted_external_data>` };
}
const WRITE = /\b(send|post|delete|purchase|pay|submit|create event|book|transfer)\b/i;
export function autopilotWriteGate(goal = "") {
  return WRITE.test(goal)
    ? { decision: "approval", reason: "autopilot is read+draft+notify only; write needs approval sheet" }
    : { decision: "allow", reason: "read/draft/notify" };
}
export function validateJob(body = {}) {
  const kind = ["briefing", "watcher", "followup", "custom"].includes(body.kind)
    ? body.kind : "custom";
  const title = String(body.title || "").trim().slice(0, 120);
  if (!title) return { error: "title required" };
  let url = null;
  if (kind === "watcher") {
    try { url = new URL(String(body.url || "")).href; } catch { return { error: "watcher needs valid url" }; }
    if (!/^https:/.test(url)) return { error: "watcher url https only" };
  }
  return { job: { kind, title, url, goal: String(body.goal || "").slice(0, 1000),
    intervalMinutes: Math.min(10080, Math.max(15, Number(body.intervalMinutes || 1440))),
    enabled: body.enabled !== false, urgent: body.urgent === true } };
}
// Telegram double lock: constant-time secret + strict owner chat id.
export function timingSafeEqualStr(a, b) {
  const x = String(a || ""), y = String(b || "");
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++)
    d |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  return d === 0 && x.length > 0;
}
export function telegramGate(env = {}, headers = {}, update = {}) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET || !env.TELEGRAM_OWNER_CHAT_ID)
    return { ok: false, disabled: true, reason: "telegram not configured" };
  const secret = headers["x-telegram-bot-api-secret-token"] || headers["X-Telegram-Bot-Api-Secret-Token"] || "";
  if (!timingSafeEqualStr(secret, env.TELEGRAM_WEBHOOK_SECRET))
    return { ok: false, reason: "bad webhook secret" };
  const chatId = update.message?.chat?.id ?? update.callback_query?.message?.chat?.id;
  if (String(chatId) !== String(env.TELEGRAM_OWNER_CHAT_ID))
    return { ok: false, reason: "not owner chat: dropped" };
  return { ok: true, chatId };
}
export function parseTelegramCommand(text = "") {
  const t = String(text).trim();
  if (/^\/brief\b/i.test(t)) return { command: "brief" };
  if (/^\/status\b/i.test(t)) return { command: "status" };
  const w = t.match(/^\/watch\s+(https?:\/\/\S+)\s*(.*)$/i);
  if (w) return { command: "watch", url: w[1], goal: w[2] || "" };
  return { command: "chat", text: t.slice(0, 2000) };
}
