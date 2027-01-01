// In-app auto browser execution (owner order 2027-01-01): browser /
// open / search / read goals execute automatically inside NEXUS via
// cloud fetch/search/reader. The result is synthesized in chat with a
// step timeline; an external open link is only a small secondary
// option, never the primary instruction and never "tap to continue".
// Interactive click/type needs a live driver; offline it falls back
// honestly to public-fetch results. Rs 0, untrusted fencing upstream.
import { decodeEntities, stripTags, isBotBlockedOrCaptcha }
  from "./web-search.js";

const clean = (v, n = 400) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
export const domainOf = u => {
  try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; }
};
export const siteNameOf = u => {
  const host = domainOf(u);
  const first = host.split(".")[0];
  const name = ({ en: "wikipedia", www: "site" })[first] || first || "site";
  return name.charAt(0).toUpperCase() + name.slice(1);
};

// Secondary-only external link: small, optional, never primary.
export const secondaryLink = url => url && /^https:\/\//.test(url)
  ? { label: "Bahir kholna hai to ↗", url, secondary: true } : null;

const INTERACTIVE_RE = /\b(click|tap|press|fill|type into|type in|scroll|book|log ?in|sign in|submit the|select|control my|add to cart|checkout)\b/i;
export const isInteractiveGoal = goal => INTERACTIVE_RE.test(String(goal || ""));

// Live step timeline shown inside chat while the task runs in NEXUS.
export function inAppTimeline(kind, label = "") {
  const steps = {
    open: ["NEXUS ke andar browser khola", "Page load kiya" +
      (label ? ": " + label : ""), "Page padhkar result banaya"],
    search: ["NEXUS ke andar search chalaya", "Sources padhe",
      "Result banaya"],
    read: ["NEXUS ke andar page khola", "Page padha", "Result banaya"],
    interactive_offline: ["Driver check kiya", "Public page cloud se padha",
      "Result banaya"],
  }[kind] || ["NEXUS ke andar kaam chalaya", "Result banaya"];
  return steps.map(label2 => ({ label: label2, status: "done" }));
}
export const runningTimeline = label =>
  [{ label: label || "NEXUS ke andar browser khol raha hu...", status: "running" }];

// Screenshot-like preview card data from homepage HTML: title, meta
// description, top headings, first readable lines. Text only, XSS-safe
// (frontend escapes; nothing here is injected as HTML).
export function pagePreview(html, url = "") {
  const raw = String(html || "");
  if (isBotBlockedOrCaptcha(raw)) return null;
  const title = clean(decodeEntities(
    (raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || ""), 160);
  const meta = clean(decodeEntities(
    (raw.match(/<meta[^>]+(?:name|property)=["'](?:description|og:description)["'][^>]+content=["']([^"']*)["']/i) || [])[1] ||
    (raw.match(/<meta[^>]+content=["']([^"']*)["'][^>]+(?:name|property)=["'](?:description|og:description)["']/i) || [])[1] || ""), 300);
  const headings = [...raw.matchAll(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/gi)]
    .map(m => clean(stripTags(m[1]), 120)).filter(x => x.length > 3).slice(0, 5);
  const lines = [...raw.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
    .map(m => clean(stripTags(m[1]), 300)).filter(x => x.length > 40).slice(0, 4);
  const summary = meta || lines[0] || headings[0] || "";
  if (!title && !summary && !headings.length) return null;
  return { title: title || siteNameOf(url), domain: domainOf(url), url,
    summary, headings, lines };
}

// Tap-free result text for a pure open goal: page already opened and
// read inside NEXUS; user does nothing.
export function openResultText(preview, url) {
  const name = siteNameOf(url);
  if (!preview)
    return name + " NEXUS ke andar kholne ki koshish ki, lekin site ne " +
      "cloud se page padhne nahi diya (bot block ya slow). Koi tap nahi " +
      "chahiye tha, ye site ki taraf se roka gaya hai. Dusra kaam bolo, " +
      "search karke jawab de dunga.";
  const parts = [name + " NEXUS ke andar khul gaya. Page: " + preview.title];
  if (preview.summary) parts.push(preview.summary);
  if (preview.headings.length)
    parts.push("Page par ye hai:\n" +
      preview.headings.map((h, i) => (i + 1) + ". " + h).join("\n"));
  parts.push("Bolo to isi page par search ya koi topic padhkar dunga, " +
    "sab yahi NEXUS ke andar hoga.");
  return parts.join("\n\n");
}

export function interactiveOfflineText(foundText) {
  const base = "Click/type wala kaam live driver (laptop Chrome ya phone " +
    "companion) online hone par hi hota hai, abhi dono offline hain. " +
    "Tab tak public page cloud se padhkar result de raha hu, koi tap " +
    "nahi chahiye:";
  return foundText ? base + "\n\n" + foundText : base;
}

// Guard: result text must never instruct the user to tap a button as
// the way to complete the task.
export const hasTapInstruction = text =>
  /button par tap|tap karo|tap kar|neeche wale button|button se .*khol|khol lo/i
    .test(String(text || ""));

// Fetch homepage and build preview inside NEXUS (bot-guarded, timed).
export async function fetchPagePreview({ url, fetchFn = fetch, timeoutMs = 6000 }) {
  let u; try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetchFn(u.href, { signal: ctrl.signal, redirect: "follow",
      headers: { "User-Agent": "NEXUS/1.0 (+personal agent)",
        Accept: "text/html,application/xhtml+xml" } });
    const html = (await r.text()).slice(0, 400000);
    if (!r.ok || isBotBlockedOrCaptcha(html, r.status)) return null;
    return pagePreview(html, r.url || u.href);
  } catch { return null; } finally { clearTimeout(t); }
}
