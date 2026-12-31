// Deterministic read-only Gmail workflow. Private email content must never
// reach an AI provider: intent parse, job orchestration, verification and
// the final answer are all deterministic code. The paired extension only
// navigates, types into Gmail's own search field, and extracts result-row
// metadata (sender/subject/date). Send/delete/modify verbs are refused
// before any job is queued and before any model call.
const MAIL_CTX = /\b(emails?|e-mails?|gmail|inbox|mail|messages?)\b/i;
const MUTATION = /\b(send|sending|delete|deleting|trash|archive|reply|forward|compose|draft|mark|star|unstar|move|snooze|unsubscribe|block|spam|report)\b/i;
const SENSITIVE_TERM = /\b(password|otp|one[- ]time code|cvv|pin|secret|token|bank|card number)\b/i;

function cleanTerm(raw) {
  let t = String(raw || "").trim()
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .replace(/\s+and\s+(tell|show|report|list|give|summari[sz]e|verify|extract)\b.*$/i, "")
    .replace(/\s+(in|on|from)\s+(my\s+)?(gmail|email|e-mail|inbox|mail)\b.*$/i, "")
    .replace(/[?.!,;:]+$/, "").replace(/\s+/g, " ").trim();
  return t.slice(0, 100);
}
function validTerm(t) {
  return t.length >= 2 && !/^(email|gmail|inbox|mail|message|messages|the|a|an)$/i.test(t)
    && !/[<>\n\r]/.test(t) && !SENSITIVE_TERM.test(t);
}
export function parseGmailIntent(goal) {
  const g = String(goal || "").trim();
  if (!g || !MAIL_CTX.test(g)) return null;
  if (MUTATION.test(g))
    return { blocked: true, reason: "read-only Gmail workflow: send/delete/modify actions are refused, no job queued, no model called" };
  const patterns = [
    /\bsearch(?:\s+in)?\s+(?:my\s+)?(?:gmail|email|e-mail|inbox|mail)\s+for\s+(.+)$/i,
    /\bsearch\s+for\s+(.+?)\s+in\s+(?:my\s+)?(?:gmail|email|e-mail|inbox|mail)\b/i,
    /\b(?:open|go to|visit)\s+(?:my\s+)?(?:gmail|email|e-mail|inbox|mail)\b.*?\bsearch\s+(?:for\s+)?(.+)$/i,
    /\bfind\s+(?:emails?|messages?|mail)\s+(?:about|from|containing|with|matching|for)\s+(.+)$/i,
    /\bsearch\s+(?:for\s+)?["'“]([^"'”]+)["'”]/i,
    /\bsearch\s+(.+?)\s+in\s+(?:my\s+)?(?:gmail|email|e-mail|inbox|mail)\b/i,
  ];
  for (const re of patterns) {
    const m = g.match(re);
    if (!m) continue;
    const query = cleanTerm(m[1]);
    if (validTerm(query))
      return { action: "gmail_search", query, url: "https://mail.google.com/",
        label: "Gmail", readOnly: true, simple: true, source: "gmail-search" };
    return { blocked: true, reason: "search term missing or sensitive; specify a plain term, e.g. search gmail for NEXUS" };
  }
  return null;
}
export function parseGmailObservation(job) {
  const raw = typeof job?.result === "string" ? job.result
    : job?.result && typeof job.result === "object" ? JSON.stringify(job.result) : "";
  try {
    const j = JSON.parse(raw);
    if (!j || typeof j !== "object") return null;
    const results = (Array.isArray(j.results) ? j.results : []).slice(0, 10).map((r) => ({
      sender: String(r.sender || "").slice(0, 120),
      subject: String(r.subject || "").slice(0, 200),
      date: String(r.date || "").slice(0, 60),
    })).filter((r) => r.sender || r.subject);
    return { query: String(j.query || "").slice(0, 100),
      searchFieldValue: String(j.searchFieldValue || "").slice(0, 100),
      url: String(j.url || ""), title: String(j.title || "").slice(0, 200),
      count: Number.isFinite(j.count) ? j.count : results.length,
      noResults: j.noResults === true, readOnly: j.readOnly === true, results };
  } catch { return null; }
}
export function verifyGmailResult(intent, obs) {
  const checks = [];
  const q = intent.query.toLowerCase();
  checks.push({ name: "search-field-or-url-echoes-query",
    pass: Boolean(obs) && (obs.searchFieldValue.toLowerCase() === q
      || obs.query.toLowerCase() === q
      || decodeURIComponent(obs.url || "").toLowerCase().includes(q)) });
  checks.push({ name: "results-or-explicit-no-results",
    pass: Boolean(obs) && (obs.results.length > 0 || obs.noResults) });
  checks.push({ name: "read-only-confirmed", pass: Boolean(obs) && obs.readOnly === true });
  checks.push({ name: "gmail-origin",
    pass: Boolean(obs) && /^https:\/\/mail\.google\.com\//.test(obs.url || "") });
  const passed = checks.filter((c) => c.pass).length;
  return { score: passed / checks.length, checks,
    verdict: passed === checks.length ? "verified" : "not-verified" };
}
export function gmailFinalText(intent, obs) {
  if (obs.noResults && !obs.results.length)
    return `Searched Gmail for "${intent.query}" in your paired Chrome (read-only, nothing sent/deleted/modified). No messages matched.`;
  const lines = obs.results.slice(0, 5).map((r, i) =>
    `${i + 1}. ${r.sender || "unknown sender"} - ${r.subject || "(no subject)"}${r.date ? " (" + r.date + ")" : ""}`);
  return `Searched Gmail for "${intent.query}" in your paired Chrome (read-only, nothing sent/deleted/modified). ` +
    `${obs.count} result row(s) observed, top ${lines.length}:\n` + lines.join("\n");
}
