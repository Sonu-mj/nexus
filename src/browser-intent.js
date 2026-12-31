// Deterministic browser intent: explicit "open X" goals must execute on the
// paired Chrome extension, never fall through to a model that asks for a URL
// the user already implied. Pure logic, zero quota.
const OPEN_VERB = /\b(open|visit|go to|goto|browse to|launch|load)\b/i;
const READ_ONLY = /\b(read|summari[sz]e|research|fetch|download|scrape)\b/i;
const KNOWN = [
  { re: /\b(email|e-mail|gmail|inbox|mail)\b/i, url: "https://mail.google.com/", label: "Gmail" },
  { re: /\bexample\.com\b/i, url: "https://example.com/", label: "example.com" },
  { re: /\byoutube\b/i, url: "https://www.youtube.com/", label: "YouTube" },
  { re: /\bgithub\b/i, url: "https://github.com/", label: "GitHub" },
  { re: /\blinkedin\b/i, url: "https://www.linkedin.com/", label: "LinkedIn" },
];
export function parseBrowserIntent(goal) {
  const g = String(goal || "").trim();
  if (!g || !OPEN_VERB.test(g)) return null;
  // "read/summarize https://..." stays on the cheaper http_read layer.
  if (READ_ONLY.test(g) && !/\btitle\b/i.test(g)) return null;
  const wantsTitle = /\b(title|heading|what (page|site)|which page)\b/i.test(g);
  const explicit = g.match(/https:\/\/[^\s)]+/i)?.[0]?.replace(/[.,;]+$/, "");
  if (explicit) {
    let u; try { u = new URL(explicit); } catch { return null; }
    if (/bank|payment|checkout|paypal|wallet/i.test(u.hostname + u.pathname)) return null;
    return { action: "navigate", url: u.href, label: u.hostname, wantsTitle,
      simple: isSimple(g), source: "explicit-url" };
  }
  for (const k of KNOWN) if (k.re.test(g))
    return { action: "navigate", url: k.url, label: k.label, wantsTitle,
      simple: isSimple(g), source: "known-site" };
  const domain = g.match(/\b(?:open|visit|go to|goto|browse to|launch|load)\s+(?:the\s+)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:\/[^\s]*)?/i);
  if (domain) {
    const host = domain[1].toLowerCase();
    if (/bank|payment|checkout|paypal|wallet/.test(host)) return null;
    return { action: "navigate", url: "https://" + host + "/", label: host,
      wantsTitle, simple: isSimple(g), source: "domain" };
  }
  return null;
}
function isSimple(g) {
  // Simple = open + optional title ask only. Anything more (summarize unread,
  // click, fill, send) continues through the model loop with the observation.
  const rest = g.toLowerCase()
    .replace(/\b(open|visit|go to|goto|browse to|launch|load|please|the|my|and|tell me|show me|what is|what's|page|site|title|heading|email|e-mail|gmail|inbox|mail|example\.com|youtube|github|linkedin)\b/g, " ")
    .replace(/https:\/\/[^\s)]+/g, " ").replace(/[^a-z ]/g, " ").trim();
  return rest.split(/\s+/).filter(Boolean).length <= 2;
}
export function parseJobObservation(job) {
  // Extension navigate/snapshot results are JSON {title,url,...}; legacy
  // navigate returned plain "navigated to <url>" with no title.
  const raw = typeof job?.result === "string" ? job.result : "";
  try { const j = JSON.parse(raw);
    if (j && (j.title || j.url)) return { title: String(j.title || "").slice(0, 300),
      url: String(j.url || job?.payload?.url || ""), headings: j.headings || [], legacy: false };
  } catch { /* legacy plain text */ }
  const m = raw.match(/navigated to (\S+)/);
  return { title: "", url: m ? m[1] : String(job?.payload?.url || ""), headings: [], legacy: true };
}
export function browserFinalText(intent, obs) {
  return `Opened ${intent?.label || obs.url} in your paired Chrome. Page title: "${obs.title}" (${obs.url})`;
}
