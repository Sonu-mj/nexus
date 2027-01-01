import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { zeroCaptchaSearch, deepLinkFor, youtubeVideoId,
  youtubeVideosFrom, searchHealth } from "../src/browser/web-search.js";
import { pagePreview, openResultText, compactStatus, deepLinkButton }
  from "../src/browser/in-app.js";
const read = f => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const VID = "dQw4w9WgXcQ";
const geminiOk = {
  candidates: [{ content: { parts: [{ text:
    "CarryMinati latest video https://www.youtube.com/watch?v=" + VID }] },
    groundingMetadata: {
      groundingChunks: [{ web: { title: "CarryMinati - YouTube",
        uri: "https://www.youtube.com/watch?v=" + VID } }],
      searchEntryPoint: { renderedContent: "<div>Google Search</div>" } } }] };

test("carryminati: native v1beta google_search, no lite, no json mime, deep link", async () => {
  const calls = [];
  const fetchFn = async (url, opts = {}) => { calls.push({ url: String(url), opts });
    return { ok: true, status: 200, json: async () => geminiOk,
      text: async () => JSON.stringify(geminiOk) }; };
  // Worker historically passed flash-lite; engine must swap it out.
  const r = await zeroCaptchaSearch({ goal: "open youtube and search carryminati",
    apiKey: "fake-test-key", model: "gemini-3.5-flash-lite", fetchFn });
  assert.equal(r.query, "carryminati");
  assert.match(calls[0].url,
    /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.6-flash:generateContent/);
  assert.ok(!calls.some(c => c.url.includes("flash-lite")));
  const body = JSON.parse(calls[0].opts.body);
  assert.deepEqual(body.tools, [{ google_search: {} }]);
  assert.ok(!JSON.stringify(body).includes("responseMimeType"));
  assert.match(body.contents[0].parts[0].text,
    /carryminati YouTube channel latest videos/);
  assert.equal(r.sources[0].url, "https://www.youtube.com/watch?v=" + VID);
  assert.equal(r.videos[0].videoId, VID);
  assert.equal(r.deepLink.label, "Open YouTube: carryminati ↗");
  assert.equal(r.deepLink.url,
    "https://www.youtube.com/results?search_query=carryminati");
  assert.ok(r.diagnostics.some(d => d.name === "gemini-grounding" && d.ok));
});

test("all tiers 500/429: still deep-link button, never bare dead-end", async () => {
  const fetchFn = async () => ({ ok: false, status: 500,
    json: async () => ({}), text: async () => "error" });
  const r = await zeroCaptchaSearch({ goal: "open youtube and search carryminati",
    apiKey: "fake-test-key", model: "gemini-3.6-flash", fetchFn,
    synthesize: async () => "CarryMinati is a YouTube creator." });
  assert.equal(r.deepLink.url,
    "https://www.youtube.com/results?search_query=carryminati");
  assert.match(r.text, /CarryMinati is a YouTube creator/);
  assert.match(r.text, /live search abhi temporarily unavailable/i);
  assert.ok(!r.text.includes("Search sources abhi jawab nahi de rahe"));
  const r2 = await zeroCaptchaSearch({ goal: "open youtube and search carryminati",
    fetchFn });
  assert.match(r2.text, /direct link neeche ready hai/);
  assert.equal(r2.deepLink.label, "Open YouTube: carryminati ↗");
});

test("tier1 fails: parallel RSS/Wikipedia/DDG JSON produce real results", async () => {
  const rss = `<rss><channel><item><title>CarryMinati news</title>
    <link>https://example.com/c</link><pubDate>Fri, 01 Jan 2027</pubDate>
    <source>Example</source></item></channel></rss>`;
  const fetchFn = async (url) => { const u = String(url);
    if (u.includes("generativelanguage"))
      return { ok: false, status: 429, json: async () => ({}), text: async () => "" };
    if (u.includes("news.google.com"))
      return { ok: true, status: 200, text: async () => rss };
    if (u.includes("opensearch"))
      return { ok: true, status: 200, text: async () => JSON.stringify(
        ["carryminati", ["CarryMinati"], ["Indian YouTuber"],
         ["https://en.wikipedia.org/wiki/CarryMinati"]]) };
    if (u.includes("api.duckduckgo.com"))
      return { ok: true, status: 200, text: async () => JSON.stringify({
        Heading: "CarryMinati", AbstractText: "Indian YouTuber and streamer.",
        AbstractURL: "https://en.wikipedia.org/wiki/CarryMinati",
        AbstractSource: "Wikipedia", RelatedTopics: [] }) };
    return { ok: false, status: 500, text: async () => "" }; };
  const r = await zeroCaptchaSearch({ goal: "open youtube and search carryminati",
    apiKey: "fake-test-key", model: "gemini-3.6-flash", fetchFn });
  assert.ok(r.sources.length >= 2, JSON.stringify(r.sources));
  assert.match(r.text, /Indian YouTuber/);
  assert.ok(!r.text.includes("Search sources abhi jawab nahi de rahe"));
  assert.ok(r.diagnostics.filter(d => d.ok).length >= 2);
});

test("open youtube: no duplicate meta, one pill, button, strict embed id", () => {
  const meta = "Enjoy the videos and music you love, upload original content.";
  const preview = pagePreview(`<html><head><title>YouTube</title>
    <meta name="description" content="${meta}"></head><body>
    <p>${meta} More text here to pass the length filter easily.</p></body></html>`,
    "https://www.youtube.com/");
  const text = openResultText(preview, "https://www.youtube.com/");
  assert.ok(!text.includes(meta), "meta must live only in preview card");
  assert.equal(preview.summary, meta);
  const btn = deepLinkButton(null, "", "https://www.youtube.com/");
  assert.equal(btn.label, "Open YouTube ↗");
  assert.equal(deepLinkFor("amazon", "shoes").url, "https://www.amazon.in/s?k=shoes");
  assert.equal(deepLinkFor("maps", "Bengaluru").label, "Open Maps: Bengaluru ↗");
  const pill = compactStatus([{ label: "a", status: "done" },
    { label: "b", status: "done" }],
    [{ name: "gemini-grounding", ok: true, status: 200, reason: "ok", ms: 5, count: 1 }]);
  assert.equal(pill.label, "Cloud search · 2 steps");
  assert.equal(pill.diagnostics[0].name, "gemini-grounding");
  assert.equal(youtubeVideoId("https://youtu.be/" + VID), VID);
  assert.equal(youtubeVideoId("https://www.youtube.com/watch?v=short"), null);
  assert.equal(youtubeVideoId("https://www.youtube.com/watch?v=" + VID + "EXTRA"), null);
  assert.equal(youtubeVideosFrom([{ url: "https://youtu.be/" + VID, title: "V" }])[0]
    .embedUrl, "https://www.youtube-nocookie.com/embed/" + VID);
  const app = read("app.js");
  assert.match(app, /cloud-status-pill/);
  assert.match(app, /deep-link-btn/);
  assert.match(app, /Play inside NEXUS/);
  assert.match(app, /youtube-nocookie\.com\/embed/);
  assert.ok(!app.includes("live-browser-steps"), "step pills replaced by one pill");
});

test("search-health behind 401 auth, zero localStorage", async () => {
  const worker = read("worker-single.js");
  const authAt = worker.indexOf("const auth = await authorize(request, env)");
  const dbgAt = worker.indexOf('seg[1] === "debug" && seg[2] === "search-health"');
  assert.ok(authAt > 0 && dbgAt > authAt, "search-health must sit behind 401 gate");
  assert.ok(!read("src/browser/web-search.js").includes("localStorage"));
  assert.ok(!worker.includes('model: "gemini-3.5-flash-lite",\n    synthesize'));
  const health = await searchHealth({ query: "carryminati",
    fetchFn: async () => ({ ok: false, status: 500, text: async () => "" }) });
  assert.ok(Array.isArray(health.tiers) && health.tiers.length >= 3);
  assert.ok(health.tiers.every(t => "ok" in t && "ms" in t && "reason" in t));
  assert.ok(!JSON.stringify(health).includes("fake"));
});
