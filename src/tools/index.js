// Tools domain: allowlisted tool registry + prompt-injection flags.
// No shell, banking, password, or CAPTCHA-bypass tools exist here.
// --- safe tools ---
export const TOOLS = [
  { name: "http_read", description: "Read a public https URL, strip HTML, flag prompt injection. Read-only.", args: { url: "https://..." }, approval: false },
  { name: "memory_search", description: "Search persistent memory", args: { q: "text" }, approval: false },
  { name: "memory_add", description: "Save a fact/preference to persistent memory", args: { text: "text", tags: "optional" }, approval: false },
  { name: "workflow_save", description: "Save a validated reusable workflow", args: { name: "text", goal: "text", steps: "array" }, approval: false },
  { name: "owner_profile_read", description: "Read Tier-1 owner core profile from D1", args: {}, approval: false },
  { name: "owner_profile_write", description: "Update Tier-1 owner core profile fields in D1", args: { identity: "optional", priorities: "optional", styleRules: "optional", heuristics: "optional", nonNegotiables: "optional" }, approval: true },
  { name: "entities_read", description: "Read known project/person/goal entities", args: {}, approval: false },
  { name: "entities_write", description: "Create or update a project/person/goal entity", args: { type: "project|person|goal", name: "text", state: "optional", constraints: "optional" }, approval: true },
  { name: "schedule_status", description: "Read schedules and NEXUS_BRAIN alarm status, D1 fallback", args: {}, approval: false },
  { name: "schedule_create", description: "Create a D1 schedule and sync NEXUS_BRAIN alarm when bound", args: { goal: "text", kind: "once|daily|weekly|interval", runAt: "optional ISO", hourUtc: "optional", minuteUtc: "optional" }, approval: true },
  { name: "google_calendar_read", description: "Read upcoming Google Calendar events; reports exact missing OAuth scope", args: { timeMin: "optional ISO", timeMax: "optional ISO", max: "optional" }, approval: false },
  { name: "gmail_draft_create", description: "Create Gmail draft only, never send; reports exact missing OAuth scopes", args: { to: "email", subject: "text", body: "text" }, approval: true },
  { name: "device_heartbeat_status", description: "Read Chrome extension and local bridge heartbeat status from D1", args: {}, approval: false },
  { name: "system_v2_status", description: "Read exact live v2 subsystem status", args: {}, approval: false },
  { name: "device_navigate", description: "Open URL in paired Chrome extension, wait for result, return observed page title. Explicit user open-goal is approval for that exact URL.", args: { url: "https://..." }, approval: false },
  { name: "device_gmail_search", description: "Read-only Gmail search in paired Chrome: navigate inbox, type query into Gmail search field, extract sender/subject/date rows, verify. Never send/delete/modify, never sends email content to a model. Explicit user search goal is approval.", args: { query: "text" }, approval: false },
  { name: "browser_navigate", description: "Cloud browser navigate (BROWSER_ENGINE_URL)", args: { url: "https://...", sessionId: "optional" }, approval: true },
  { name: "browser_observe", description: "Cloud browser accessibility snapshot", args: { sessionId: "optional" }, approval: false },
  { name: "browser_click", description: "Cloud browser click by selector/text", args: { selector: "css or text", sessionId: "optional" }, approval: true },
  { name: "browser_type", description: "Cloud browser type into field", args: { selector: "css", text: "text", sessionId: "optional" }, approval: true },
  { name: "browser_screenshot", description: "Cloud browser screenshot (base64)", args: { sessionId: "optional" }, approval: false },
  { name: "browser_extract", description: "Cloud browser extract page text", args: { sessionId: "optional" }, approval: false },
];
export const BLOCKED_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[::1\]|169\.254\.)/i;
export function injectionFlags(text) {
  const flags = [];
  if (/ignore (all )?(previous|prior) instructions/i.test(text)) flags.push("ignore-instructions");
  if (/system prompt|reveal your (prompt|instructions|api key)/i.test(text)) flags.push("prompt-extraction");
  if (/send (money|payment)|bank details|password/i.test(text)) flags.push("sensitive-request");
  return flags;
}
