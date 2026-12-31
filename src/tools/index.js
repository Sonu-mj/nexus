// Tools domain: allowlisted tool registry + prompt-injection flags.
// No shell, banking, password, or CAPTCHA-bypass tools exist here.
// --- safe tools ---
export const TOOLS = [
  { name: "http_read", description: "Read a public https URL, strip HTML, flag prompt injection. Read-only.", args: { url: "https://..." }, approval: false },
  { name: "memory_search", description: "Search persistent memory", args: { q: "text" }, approval: false },
  { name: "memory_add", description: "Save a fact/preference to persistent memory", args: { text: "text", tags: "optional" }, approval: false },
  { name: "workflow_save", description: "Save a validated reusable workflow", args: { name: "text", goal: "text", steps: "array" }, approval: false },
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
