import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { extractSearchQuery, isBotBlockedOrCaptcha, zeroCaptchaSearch,
  sanitizeReaderHtml, readWebPage } from "../src/browser/web-search.js";

const rss = `<rss><channel><item><title>Big headline today</title>
<link>https://example.com/news1</link><pubDate>Fri, 01 Jan 2027</pubDate>
<source>Example News</source></item></channel></rss>`;

test("query extractor cleans conversational prefixes", () => {
  assert.deepEqual(extractSearchQuery("Open Google and search for today's news"),
    { site: "google", query: "today's news" });
  assert.deepEqual(extractSearchQuery("Open Wikipedia and search Bengaluru"),
    { site: "wikipedia", query: "Bengaluru" });
  assert.equal(extractSearchQuery("google latest cricket score").query,
    "latest cricket score");
  assert.equal(extractSearchQuery("search for monsoon update").query, "monsoon update");
});

test("today's news: never google.com/search, RSS fallback, source cards", async () => {
  const urls = [];
  const fetchFn = async (url) => { urls.push(String(url));
    return { ok: true, status: 200, text: async () => rss }; };
  const t0 = Date.now();
  const r = await zeroCaptchaSearch({ goal: "Open Google and search for today's news", fetchFn });
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(r.query, "today's news");
  assert.ok(!urls.some(u => u.includes("google.com/search")), urls.join());
  assert.ok(urls.some(u => u.includes("news.google.com/rss")));
  assert.equal(r.sources[0].title, "Big headline today");
  assert.ok(!/captcha|unusual traffic/i.test(r.text));
});

test("bot guard catches Google CAPTCHA page, zero dump, failover", async () => {
  const captcha = "Our systems have detected unusual traffic. please enable javascript. solving the above CAPTCHA";
  assert.equal(isBotBlockedOrCaptcha(captcha), true);
  assert.equal(isBotBlockedOrCaptcha("normal article text"), false);
  assert.equal(isBotBlockedOrCaptcha("", 403), true);
  const fetchFn = async (url) => String(url).includes("duckduckgo")
    ? { ok: true, status: 200, text: async () => captcha }
    : { ok: true, status: 200, text: async () => rss };
  const r = await zeroCaptchaSearch({ goal: "search for today's news", fetchFn });
  assert.ok(!/unusual traffic|captcha/i.test(r.text + JSON.stringify(r.sources)));
  const read = await readWebPage({ url: "https://example.com/x",
    fetchFn: async () => ({ ok: true, status: 200, text: async () => captcha }) });
  assert.equal(read.blocked, true);
  assert.ok(!JSON.stringify(read).includes("unusual traffic"));
});

test("wikipedia official API + reader XSS sanitize + 401 wiring", async () => {
  const urls = [];
  const fetchFn = async (url) => { urls.push(String(url));
    return { ok: true, status: 200, text: async () => String(url).includes("rest_v1")
      ? JSON.stringify({ extract: "Bengaluru is a city." })
      : JSON.stringify({ query: { search: [{ title: "Bengaluru", snippet: "city" }] } }) }; };
  const r = await zeroCaptchaSearch({ goal: "Open Wikipedia and search Bengaluru", fetchFn });
  assert.ok(urls.some(u => u.includes("en.wikipedia.org/w/api.php")));
  assert.match(r.text, /Bengaluru is a city/);
  const clean = sanitizeReaderHtml(
    `<title>T</title><script>alert(1)</script><p onclick="x()">${"Safe paragraph text here. ".repeat(3)}</p>`,
    "https://example.com/a");
  assert.ok(!/script|onclick|alert/.test(clean.text));
  const worker = readFileSync(new URL("../worker-single.js", import.meta.url), "utf8");
  const authAt = worker.indexOf("const auth = await authorize(request, env)");
  const readAt = worker.indexOf('seg[1] === "web" && seg[2] === "read"');
  assert.ok(authAt > 0 && readAt > authAt, "web/read must sit behind 401 auth gate");
  assert.ok(!worker.includes('fetch("https://www.google.com/search'));
});

test("mobile source cards + reader drawer CSS, zero localStorage in search", () => {
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  const engine = readFileSync(new URL("../src/browser/web-search.js", import.meta.url), "utf8");
  assert.match(css, /\.reader-drawer\{[^}]*width:min\(430px,100vw\)/);
  assert.match(css, /@media \(max-width:480px\)\{\.reader-drawer\{width:100vw/);
  assert.match(app, /source-card/); assert.match(app, /Bahir kholna hai to/);
  assert.ok(!engine.includes("localStorage"));
});
