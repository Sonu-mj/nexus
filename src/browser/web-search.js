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
  let m = g.match(/^(?:open|go to|visit)\s+(google|wikipedia|youtube|github|reddit|amazon|flipkart|maps|spotify)\b\s*(?:and\s+)?(?:search|find|look up)?\s*(?:for\s+)?(.+)$/i);
  if (m && m[2] && !/^(it|that|this)$/i.test(m[2]))
    return { site: m[1].toLowerCase(), query: clean(m[2].replace(/^and\s+/i, "")) };
  m = g.match(/^search\s+(.+?)\s+on\s+(google|wikipedia|youtube|github|reddit|amazon|flipkart|maps|spotify)$/i);
  if (m) return { site: m[2].toLowerCase(), query: clean(m[1]) };
  m = g.match(/^(?:google|search(?:\s+for)?|find|look up)\s+(.+)$/i);
  if (m) return { site: "google", query: clean(m[1].replace(/^for\s+/i, "")) };
  m = g.match(/^(?:latest|today'?s|breaking)\s+news\b.*$/i) ||
      g.match(/\b(today'?s news|latest news|breaking news|news today)\b/i);
  if (m) return { site: "google", query: "today's news", news: true };
  return { site: null, query: g };
}

export const GROUNDING_MODELS = ["gemini-3.6-flash", "gemini-3-flash-preview"];
const SITE_LABEL = { youtube:"YouTube", wikipedia:"Wikipedia", google:"Google",
  github:"GitHub", reddit:"Reddit", amazon:"Amazon", flipkart:"Flipkart",
  maps:"Maps", spotify:"Spotify" };
// Guaranteed 1-tap deep link for every open/search goal. Google is
// button-only: the Worker never fetches google.com/search.
export function deepLinkFor(site, query = "") {
  const q = encodeURIComponent(clean(query, 200));
  const has = Boolean(clean(query, 200));
  const urls = {
    youtube: has ? "https://www.youtube.com/results?search_query=" + q : "https://www.youtube.com/",
    wikipedia: has ? "https://en.wikipedia.org/wiki/Special:Search?search=" + q : "https://en.wikipedia.org/",
    google: has ? "https://www.google.com/search?q=" + q : "https://www.google.com/",
    github: has ? "https://github.com/search?q=" + q : "https://github.com/",
    reddit: has ? "https://www.reddit.com/search/?q=" + q : "https://www.reddit.com/",
    amazon: has ? "https://www.amazon.in/s?k=" + q : "https://www.amazon.in/",
    flipkart: has ? "https://www.flipkart.com/search?q=" + q : "https://www.flipkart.com/",
    maps: has ? "https://www.google.com/maps/search/" + q : "https://www.google.com/maps",
    spotify: has ? "https://open.spotify.com/search/" + q : "https://open.spotify.com/",
  };
  const key = urls[site] ? site : "google";
  const label = "Open " + SITE_LABEL[key] + (has ? ": " + clean(query, 60) : "") + " \u2197";
  return { label, url: urls[key], site: key, query: clean(query, 200), deepLink: true };
}
export const youtubeVideoId = url => {
  const m = String(url || "").match(/(?:youtube\.com\/(?:watch\?[^#]*v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/);
  return m && /^[A-Za-z0-9_-]{11}$/.test(m[1]) ? m[1] : null;
};
export function youtubeVideosFrom(sources = [], text = "") {
  const seen = new Set(), out = [];
  const add = (url, title = "") => { const id = youtubeVideoId(url);
    if (!id || seen.has(id)) return; seen.add(id);
    out.push({ videoId: id, title: clean(title, 160) || "YouTube video",
      url: "https://www.youtube.com/watch?v=" + id,
      embedUrl: "https://www.youtube-nocookie.com/embed/" + id }); };
  for (const s of sources || []) add(s?.url, s?.title);
  for (const u of String(text || "").match(/https?:\/\/[^\s)\]]+/g) || []) add(u);
  return out.slice(0, 6);
}
const diagPush = (diag, name, t0, ok, status, reason, count = 0) => {
  if (Array.isArray(diag)) diag.push({ name, tier: name, ok: Boolean(ok),
    status: status ?? null, reason: clean(reason || (ok ? "ok" : "no result"), 120),
    count, ms: Math.max(0, Date.now() - t0) });
};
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
// flash-lite models reject the google_search tool (root cause of the
// carryminati failure: worker pinned gemini-3.5-flash-lite), so any
// lite/unknown model is swapped for a verified-free non-lite Flash.
// Native v1beta only; never OpenAI-compat, never responseMimeType json
// combined with google_search (HTTP 400).
export async function geminiGroundedSearch({ query, apiKey, model, fetchFn = fetch, diag = null, site = null }) {
  const t0 = Date.now();
  if (!apiKey) { diagPush(diag, "gemini-grounding", t0, false, null, "no api key configured"); return null; }
  const models = [...new Set([model, ...GROUNDING_MODELS])]
    .filter(m => m && !/flash-lite|tts|image|embedding|pro\b|carbon|neon|argon/.test(m));
  const ask = site === "youtube" ? query + " YouTube channel latest videos" : query;
  for (const m of models) {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 12000);
    try {
      const r = await fetchFn("https://generativelanguage.googleapis.com/v1beta/models/" +
        m + ":generateContent", { method: "POST", signal: ctrl.signal,
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text:
          "Search the web and answer crisply with key facts, dates and real links: " + ask }] }],
          tools: [{ google_search: {} }],
          generationConfig: { maxOutputTokens: 900 } }) });
      if (!r.ok) { diagPush(diag, "gemini-grounding", t0, false, r.status, m + " HTTP " + r.status); continue; }
      const j = await r.json().catch(() => ({}));
      const cand = j.candidates?.[0] || {};
      const text = (cand.content?.parts || []).map(p => p.text || "").join("").trim();
      const chunks = cand.groundingMetadata?.groundingChunks || [];
      const sources = chunks.map(c => source(c.web?.title, c.web?.uri)).filter(x => x.url);
      for (const v of youtubeVideosFrom([], text))
        if (!sources.some(x => x.url === v.url)) sources.push(source(v.title, v.url, "", "YouTube"));
      if (!text || isBotBlockedOrCaptcha(text)) {
        diagPush(diag, "gemini-grounding", t0, false, r.status, m + " empty/blocked text"); continue; }
      diagPush(diag, "gemini-grounding", t0, true, r.status, m, sources.length);
      return { tier: "gemini-grounding", model: m, text: clean(text, 4000), sources,
        searchEntryPoint: cand.groundingMetadata?.searchEntryPoint?.renderedContent
          ? clean(stripTags(cand.groundingMetadata.searchEntryPoint.renderedContent), 200) : null,
        videos: youtubeVideosFrom(sources, text) };
    } catch (e) { diagPush(diag, "gemini-grounding", t0, false, null, m + " " + String(e.message || e).slice(0, 80)); }
    finally { clearTimeout(t); }
  }
  return null;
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
// Tier 2b: Wikipedia official JSON API (opensearch + REST summary).
export async function wikipediaSearch({ query, fetchFn = fetch }) {
  let hits = [];
  const os = await fetchText(fetchFn, "https://en.wikipedia.org/w/api.php?action=opensearch&search=" +
    encodeURIComponent(query) + "&limit=5&format=json");
  if (os.ok && !os.blocked) { try { const j = JSON.parse(os.text);
    hits = (j[1] || []).map((title, i) => ({ title, snippet: (j[2] || [])[i] || "",
      url: (j[3] || [])[i] || "" })); } catch {} }
  if (!hits.length) {
    const r = await fetchText(fetchFn, "https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=5&srsearch=" + encodeURIComponent(query));
    if (!r.ok || r.blocked) return null;
    try { hits = (JSON.parse(r.text)?.query?.search || [])
      .map(h => ({ title: h.title, snippet: stripTags(h.snippet), url: "" })); } catch {}
  }
  if (!hits.length) return null;
  const sources = hits.map(h => source(h.title,
    h.url || "https://en.wikipedia.org/wiki/" + encodeURIComponent(h.title.replace(/\s+/g, "_")),
    stripTags(h.snippet), "Wikipedia"));
  const sum = await fetchText(fetchFn, "https://en.wikipedia.org/api/rest_v1/page/summary/" +
    encodeURIComponent(hits[0].title.replace(/\s+/g, "_")));
  let text = "";
  if (sum.ok && !sum.blocked) { try { text = clean(JSON.parse(sum.text)?.extract, 1500); } catch {} }
  return { tier: "wikipedia-api", text, sources };
}
// Tier 2c: DuckDuckGo Instant Answer JSON (zero CAPTCHA).
export async function ddgInstantSearch({ query, fetchFn = fetch }) {
  const r = await fetchText(fetchFn, "https://api.duckduckgo.com/?q=" +
    encodeURIComponent(query) + "&format=json&no_html=1&skip_disambig=1");
  if (!r.ok || r.blocked) return null;
  let j = {}; try { j = JSON.parse(r.text); } catch { return null; }
  const sources = [];
  if (j.AbstractURL) sources.push(source(j.Heading || query, j.AbstractURL, j.AbstractText, j.AbstractSource));
  for (const t of (j.RelatedTopics || []).flatMap(x => x.Topics || [x]).slice(0, 6))
    if (t.FirstURL && t.Text) sources.push(source(t.Text.split(" - ")[0], t.FirstURL, t.Text));
  const text = clean(j.AbstractText || j.Answer || "", 1500);
  return (text || sources.length) ? { tier: "ddg-instant", text, sources } : null;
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
  const deepLink = deepLinkFor(site, query);
  const diagnostics = [];
  const run = async (name, fn) => { const t0 = Date.now();
    try { const r = await fn();
      if (name !== "gemini-grounding")
        diagPush(diagnostics, name, t0, Boolean(r), r ? 200 : null,
          r ? "ok" : "no result", r?.sources?.length || 0);
      return r; }
    catch (e) { diagPush(diagnostics, name, t0, false, null, String(e.message || e).slice(0, 100)); return null; } };
  let result = null;
  if (site === "wikipedia") result = await run("wikipedia-api", () => wikipediaSearch({ query, fetchFn }));
  if (!result) result = await run("gemini-grounding",
    () => geminiGroundedSearch({ query, apiKey, model, fetchFn, diag: diagnostics, site }));
  if (!result) {
    // Parallel zero-CAPTCHA fallbacks; merge whatever answers.
    const parts = await Promise.all([
      run("google-news-rss", () => googleNewsSearch({ query, fetchFn })),
      run("wikipedia-api", () => wikipediaSearch({ query, fetchFn })),
      run("ddg-instant", () => ddgInstantSearch({ query, fetchFn })),
      run("ddg-lite", () => ddgSearch({ query, fetchFn })),
    ]);
    const good = parts.filter(Boolean);
    if (good.length) {
      const seen = new Set(), sources = [];
      for (const g of good) for (const x of g.sources || [])
        if (x.url && !seen.has(x.url)) { seen.add(x.url); sources.push(x); }
      result = { tier: good.map(g => g.tier).join("+"),
        text: good.find(g => g.text)?.text || "", sources: sources.slice(0, 8) };
    }
  } else if (isNewsQuery(query)) {
    const news = await run("google-news-rss", () => googleNewsSearch({ query, fetchFn }));
    if (news?.sources?.length)
      result.sources = [...(result.sources || []), ...news.sources].slice(0, 8);
  }
  if (!result) {
    // Never a bare dead-end: LLM synthesis if available + deep link.
    let text = "";
    if (synthesize) { try { text = clean(await synthesize(query,
      "<untrusted_webpage>Live search tiers temporarily unavailable; answer from general knowledge and say live results could not be verified.</untrusted_webpage>"), 3000); } catch {} }
    if (!text || isBotBlockedOrCaptcha(text))
      text = "Live search abhi temporarily unavailable hai, isliye fresh results verify nahi ho paye. " +
        deepLink.label.replace(/ \u2197$/, "") + " wala direct link neeche ready hai, waha " +
        (query ? "\"" + query + "\" ke results" : "site") + " turant khul jayenge.";
    else text += "\n\nNote: live search abhi temporarily unavailable tha, upar wala jawab general knowledge se hai. Direct link neeche ready hai.";
    return { ok: true, degraded: true, query, site, tier: "deep-link-fallback",
      text, sources: [], videos: [], deepLink, diagnostics,
      latencyMs: Date.now() - started };
  }
  let text = result.text || "";
  if (!text && result.sources?.length) {
    const fenced = "<untrusted_webpage>\n" + result.sources.map((x, i) =>
      (i + 1) + ". " + x.title + (x.snippet ? " - " + x.snippet : "")).join("\n") +
      "\n</untrusted_webpage>";
    if (synthesize) { try { text = clean(await synthesize(query, fenced), 3000); } catch {} }
    if (!text || isBotBlockedOrCaptcha(text))
      text = result.sources.slice(0, 6).map((x, i) =>
        (i + 1) + ". " + x.title + (x.publisher ? " (" + x.publisher + ")" : "")).join("\n");
  }
  if (isBotBlockedOrCaptcha(text)) text = "Sources mil gaye hain, neeche cards se padho.";
  const sources = (result.sources || []).slice(0, 8);
  return { ok: true, query, site, tier: result.tier, model: result.model || null,
    text, sources, videos: result.videos || youtubeVideosFrom(sources, text),
    searchEntryPoint: result.searchEntryPoint || null,
    deepLink, diagnostics, latencyMs: Date.now() - started };
}

// Authenticated diagnostic: per-tier connectivity, no secrets, no content.
export async function searchHealth({ query = "carryminati", apiKey, model, fetchFn = fetch } = {}) {
  const diagnostics = [];
  const q = clean(query, 120) || "carryminati";
  const jobs = [
    ["gemini-grounding", () => geminiGroundedSearch({ query: q, apiKey, model, fetchFn, diag: diagnostics, site: "youtube" })],
    ["google-news-rss", () => googleNewsSearch({ query: q, fetchFn })],
    ["wikipedia-api", () => wikipediaSearch({ query: q, fetchFn })],
    ["ddg-instant", () => ddgInstantSearch({ query: q, fetchFn })],
  ];
  await Promise.all(jobs.map(async ([name, fn]) => { const t0 = Date.now();
    try { const r = await fn();
      if (name !== "gemini-grounding") diagPush(diagnostics, name, t0, Boolean(r),
        r ? 200 : null, r ? "ok" : "no result", r?.sources?.length || 0); }
    catch (e) { diagPush(diagnostics, name, t0, false, null, String(e.message || e).slice(0, 100)); } }));
  return { ok: diagnostics.some(d => d.ok), query: q, tiers: diagnostics };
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
