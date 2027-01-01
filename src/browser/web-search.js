// Zero-CAPTCHA web search: Gemini google_search grounding -> official
// feeds/APIs -> DDG lite. NEVER scrapes google.com/search (datacenter IPs
// always get CAPTCHA). Blocked fetches are discarded, never shown. Rs 0.
const clean = (v, n = 300) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
export const decodeEntities = s => String(s || "")
  .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ")
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)));
export const stripTags = s => clean(decodeEntities(String(s || "")
  .replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ")
  .replace(/<[^>]+>/g, " ")), 12000);

export function isBotBlockedOrCaptcha(text, status = 200) {
  if ([403, 429].includes(Number(status))) return true;
  const t = String(text || "").toLowerCase();
  return /unusual traffic|please enable javascript|verify you are human|verify that you are not a robot|solving the above captcha|are you a robot|attention required|just a moment\.\.\.|checking your browser|cf-challenge|challenge-platform|bot detection/.test(t);
}
export const isGoogleSearchUrl = u => {
  try { const x = new URL(u); return /(^|\.)google\.[a-z.]+$/i.test(x.hostname) && x.pathname.startsWith("/search"); }
  catch { return false; }
};

// "Open Google and search for today's news" -> {site:"google",query:"today's news"}
export function extractSearchQuery(goal) {
  let g = clean(goal, 500).replace(/[?.!]+$/, "");
  let m = g.match(/^(?:open|go to|visit)\s+(google|wikipedia|youtube|github|reddit)\b\s*(?:and\s+)?(?:search|find|look up)?\s*(?:for\s+)?(.+)$/i);
  if (m && m[2] && !/^(it|that|this)$/i.test(m[2]))
    return { site: m[1].toLowerCase(), query: clean(m[2].replace(/^and\s+/i, "")) };
  m = g.match(/^search\s+(.+?)\s+on\s+(google|wikipedia|youtube|github)$/i);
  if (m) return { site: m[2].toLowerCase(), query: clean(m[1]) };
  m = g.match(/^(?:google|search(?:\s+for)?|find|look up)\s+(.+)$/i);
  if (m) return { site: "google", query: clean(m[1].replace(/^for\s+/i, "")) };
  m = g.match(/^(?:latest|today'?s|breaking)\s+news\b.*$/i) ||
      g.match(/\b(today'?s news|latest news|breaking news|news today)\b/i);
  if (m) return { site: "google", query: "today's news", news: true };
  return { site: null, query: g };
}
export const isNewsQuery = q => /\b(news|headlines?|latest|today|breaking|score|price|weather)\b/i.test(q || "");

async function fetchText(fetchFn, url, ms = 2500) {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetchFn(url, { signal: ctrl.signal,
      headers: { "User-Agent": "NEXUS/1.0 (+personal agent)", Accept: "application/json,application/rss+xml,text/html" } });
    const text = (await r.text()).slice(0, 400000);
    if (isBotBlockedOrCaptcha(text, r.status)) return { blocked: true, status: r.status };
    return { ok: r.ok, status: r.status, text };
  } catch (e) { return { error: String(e.message || e).slice(0, 120) }; }
  finally { clearTimeout(t); }
}
const domainOf = u => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
const source = (title, url, snippet = "", publisher = "") =>
  ({ title: clean(title, 160), url: String(url || ""), snippet: clean(snippet, 240),
     publisher: clean(publisher || domainOf(url), 80), domain: domainOf(url) });

// Tier 1: Gemini native google_search grounding (real Google, no CAPTCHA).
export async function geminiGroundedSearch({ query, apiKey, model, fetchFn = fetch }) {
  if (!apiKey || !model) return null;
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 12000);
  try {
    const r = await fetchFn("https://generativelanguage.googleapis.com/v1beta/models/" +
      model + ":generateContent", { method: "POST", signal: ctrl.signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text:
        "Search the web and answer crisply with key facts and dates: " + query }] }],
        tools: [{ google_search: {} }],
        generationConfig: { maxOutputTokens: 900 } }) });
    if (!r.ok) return null;
    const j = await r.json().catch(() => ({}));
    const cand = j.candidates?.[0] || {};
    const text = (cand.content?.parts || []).map(p => p.text || "").join("").trim();
    const chunks = cand.groundingMetadata?.groundingChunks || [];
    const sources = chunks.map(c => source(c.web?.title, c.web?.uri)).filter(s => s.url);
    if (!text || isBotBlockedOrCaptcha(text)) return null;
    return { tier: "gemini-grounding", text: clean(text, 4000), sources };
  } catch { return null; } finally { clearTimeout(t); }
}
// Tier 2a: Google News RSS (official feed, zero CAPTCHA).
export function parseNewsRss(xml) {
  const items = [...String(xml || "").matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 8);
  return items.map(([, b]) => {
    const pick = tag => decodeEntities((b.match(new RegExp("<" + tag + ">(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</" + tag + ">")) || [])[1] || "");
    const title = clean(pick("title"), 180), link = clean(pick("link"), 500);
    const pub = clean(pick("pubDate"), 60);
    const publisher = clean(pick("source"), 80);
    return { ...source(title, link, pub, publisher), publishedAt: pub };
  }).filter(s => s.title && s.url);
}
export async function googleNewsSearch({ query, fetchFn = fetch }) {
  const top = /today'?s news|latest news|breaking news|news today/i.test(query);
  const url = top ? "https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en"
    : "https://news.google.com/rss/search?q=" + encodeURIComponent(query) + "&hl=en-IN&gl=IN&ceid=IN:en";
  const r = await fetchText(fetchFn, url);
  if (!r.ok || r.blocked) return null;
  const sources = parseNewsRss(r.text);
  return sources.length ? { tier: "google-news-rss", sources } : null;
}
// Tier 2b: Wikipedia official JSON API.
export async function wikipediaSearch({ query, fetchFn = fetch }) {
  const r = await fetchText(fetchFn, "https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=5&srsearch=" + encodeURIComponent(query));
  if (!r.ok || r.blocked) return null;
  let hits = []; try { hits = JSON.parse(r.text)?.query?.search || []; } catch {}
  if (!hits.length) return null;
  const sources = hits.map(h => source(h.title,
    "https://en.wikipedia.org/wiki/" + encodeURIComponent(h.title.replace(/\s+/g, "_")),
    stripTags(h.snippet), "Wikipedia"));
  const sum = await fetchText(fetchFn, "https://en.wikipedia.org/api/rest_v1/page/summary/" +
    encodeURIComponent(hits[0].title.replace(/\s+/g, "_")));
  let text = "";
  if (sum.ok && !sum.blocked) { try { text = clean(JSON.parse(sum.text)?.extract, 1500); } catch {} }
  return { tier: "wikipedia-api", text, sources };
}
// Tier 3: DuckDuckGo lite, bot-guarded.
export async function ddgSearch({ query, fetchFn = fetch }) {
  const r = await fetchText(fetchFn, "https://lite.duckduckgo.com/lite/?q=" + encodeURIComponent(query));
  if (!r.ok || r.blocked) return null;
  const sources = [...r.text.matchAll(/<a[^>]+href="([^"]+)"[^>]*class='result-link'[^>]*>([\s\S]*?)<\/a>/g)]
    .slice(0, 6).map(([, href, title]) => {
      let url = decodeEntities(href);
      const uddg = url.match(/uddg=([^&]+)/); if (uddg) url = decodeURIComponent(uddg[1]);
      return source(stripTags(title), url);
    }).filter(s => /^https:\/\//.test(s.url) && !isGoogleSearchUrl(s.url));
  return sources.length ? { tier: "ddg-lite", sources } : null;
}

export async function zeroCaptchaSearch({ goal, query: q0, site: s0, apiKey, model,
  fetchFn = fetch, synthesize = null } = {}) {
  const started = Date.now();
  const { site, query } = q0 ? { site: s0 || null, query: q0 } : extractSearchQuery(goal);
  let result = null;
  if (site === "wikipedia") result = await wikipediaSearch({ query, fetchFn });
  if (!result) result = await geminiGroundedSearch({ query, apiKey, model, fetchFn });
  let news = null;
  if (isNewsQuery(query)) news = await googleNewsSearch({ query, fetchFn });
  if (!result && news) result = news;
  else if (result && news?.sources?.length)
    result.sources = [...(result.sources || []), ...news.sources].slice(0, 8);
  if (!result) result = await ddgSearch({ query, fetchFn });
  if (!result) return { ok: false, query, site, latencyMs: Date.now() - started,
    text: "Search sources abhi jawab nahi de rahe. Thodi der me phir try karo.",
    sources: [] };
  let text = result.text || "";
  if (!text && result.sources?.length) {
    const fenced = "<untrusted_webpage>\n" + result.sources.map((s, i) =>
      (i + 1) + ". " + s.title + (s.snippet ? " - " + s.snippet : "")).join("\n") +
      "\n</untrusted_webpage>";
    if (synthesize) { try { text = clean(await synthesize(query, fenced), 3000); } catch {} }
    if (!text || isBotBlockedOrCaptcha(text))
      text = result.sources.slice(0, 6).map((s, i) =>
        (i + 1) + ". " + s.title + (s.publisher ? " (" + s.publisher + ")" : "")).join("\n");
  }
  if (isBotBlockedOrCaptcha(text)) text = "Sources mil gaye hain, neeche cards se padho.";
  return { ok: true, query, site, tier: result.tier, text,
    sources: (result.sources || []).slice(0, 8), latencyMs: Date.now() - started };
}

// In-App Reader: sanitized readable text, RAM only, XSS-safe (text only).
export function sanitizeReaderHtml(html, url = "") {
  const raw = String(html || "");
  const title = clean(decodeEntities((raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || ""), 200);
  const body = raw.replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ").replace(/<header[\s\S]*?<\/header>/gi, " ");
  const paras = [...body.matchAll(/<(?:p|h1|h2|h3|li)[^>]*>([\s\S]*?)<\/(?:p|h1|h2|h3|li)>/gi)]
    .map(m => stripTags(m[1])).filter(x => x.length > 30).slice(0, 60);
  const text = (paras.length ? paras.join("\n\n") : stripTags(body)).slice(0, 12000);
  return { title: title || domainOf(url), domain: domainOf(url), url,
    text, paragraphs: text.split(/\n\n+/).filter(Boolean).slice(0, 60) };
}
export async function readWebPage({ url, fetchFn = fetch }) {
  let u; try { u = new URL(url); } catch { return { ok: false, error: "invalid url" }; }
  if (u.protocol !== "https:") return { ok: false, error: "https only" };
  if (isGoogleSearchUrl(u.href)) return { ok: false, error: "google search scraping banned", blocked: true };
  const r = await fetchText(fetchFn, u.href, 6000);
  if (r.blocked) return { ok: false, blocked: true, error: "source blocked automated read; open in browser" };
  if (!r.ok) return { ok: false, error: r.error || ("HTTP " + r.status) };
  return { ok: true, ...sanitizeReaderHtml(r.text, u.href) };
}
