import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSender, validateAttachment, DEFAULT_IMAGE_PROMPT }
  from "../companion-core.js";
import { releaseChecks, intendedOauthBlocked } from "../scripts/release-check.mjs";

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const deferred = () => { let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject }; };

test("concurrent sends: second reply first, both under correct questions", async () => {
  const messages = [], calls = [];
  const send = createSender({ messages, hasSession: () => true,
    chat: prompt => { const d = deferred(); calls.push({ prompt, d }); return d.promise; },
    vision: async () => { throw new Error("unused"); } });
  const first = send("first question");
  const second = send("second question");
  assert.equal(calls.length, 2); // second send not blocked by first
  calls[1].d.resolve({ text: "second answer" });
  await second;
  calls[0].d.resolve({ text: "first answer" });
  await first;
  assert.deepEqual(messages.map(m => m.text),
    ["first question", "first answer", "second question", "second answer"]);
  assert.ok(!messages.some(m => m.text === "Working..."));
});

test("concurrent sends: one failure keeps the other answer, no stuck Working", async () => {
  const messages = [], calls = [];
  const send = createSender({ messages, hasSession: () => true,
    chat: prompt => { const d = deferred(); calls.push({ prompt, d }); return d.promise; },
    vision: async () => { throw new Error("unused"); } });
  const first = send("will fail");
  const second = send("will work");
  calls[1].d.resolve({ text: "ok answer" });
  await second;
  calls[0].d.reject(new Error("provider down"));
  await first;
  assert.equal(messages[1].text.includes("provider down"), true);
  assert.equal(messages[3].text, "ok answer");
  assert.ok(!messages.some(m => m.text === "Working..."));
});

test("attachment: text-only, image+question, image-only, unsupported", async () => {
  const seen = { chat: [], vision: [] };
  const messages = [];
  const send = createSender({ messages, hasSession: () => true,
    chat: async p => { seen.chat.push(p); return { text: "chat answer" }; },
    vision: async v => { seen.vision.push(v); return { text: "image answer" }; } });
  const img = { name: "shot.png", type: "image/png", size: 2048,
    imageDataUrl: "data:image/png;base64,iVBORw0KGgo=" };

  await send("hello");
  assert.deepEqual(seen.chat, ["hello"]);
  assert.equal(seen.vision.length, 0);

  await send("what error is this?", img);
  assert.equal(seen.vision.length, 1);
  assert.equal(seen.vision[0].prompt, "what error is this?");
  assert.equal(seen.vision[0].imageDataUrl, img.imageDataUrl);
  assert.equal(seen.vision[0].forceVision, true);

  await send("", img); // file-only must not silently do nothing
  assert.equal(seen.vision.length, 2);
  assert.equal(seen.vision[1].prompt, DEFAULT_IMAGE_PROMPT);
  assert.ok(messages.some(m => m.text === "[Image: shot.png]"));

  const bad = { name: "notes.pdf", type: "application/pdf", size: 100,
    imageDataUrl: "data:application/pdf;base64,JVBERi0=" };
  assert.equal(validateAttachment(bad).ok, false);
  assert.match(validateAttachment(bad).error, /Unsupported/);
  assert.equal(await send("read this", bad), false);
  assert.equal(seen.vision.length, 2); // never reached the handler
  assert.match(messages[messages.length - 1].text, /Unsupported/);
  assert.equal(validateAttachment({ type: "image/png", size: 2000000 }).ok, false);
  assert.equal(validateAttachment(img).ok, true);
});

test("production files wire slots, Attach image and vision endpoint", () => {
  const app = read("app.js"), ws = read("workspaces.js"), api = read("api.js");
  const html = read("index.html");
  assert.match(html, /src="\.\/app\.js"/);
  assert.match(app, /createSender/);
  assert.doesNotMatch(app, /messages\[state\.messages\.length - 1\]/);
  assert.match(html, /Attach image/);
  assert.match(html, /accept="image\/png,image\/jpeg,image\/webp"/);
  assert.match(app, /validateAttachment/);
  assert.match(app, /send\(route.goal, ready\)/);
  assert.match(api, /\/api\/vision/);
  // Responsive shells for desktop + mobile widths stay in production CSS.
  const css = read("styles.css");
  assert.match(css, /@media\(max-width:767px\)/);
  assert.match(css, /mode-split/);
});

test("release check compares Drive oauthBlocked to wrangler config", () => {
  const toml = read("wrangler.toml");
  const intended = intendedOauthBlocked(toml);
  assert.equal(intended, false); // current setting GOOGLE_DRIVE_OAUTH_BLOCKED = "0"
  const health = oauthBlocked => ({ ok: true, persistence: "d1",
    adminAuthConfigured: true, removedProviders: { blaze: true },
    providers: [], drive: oauthBlocked === undefined ? {} : { oauthBlocked } });
  const models = { ranked: [] };
  assert.equal(releaseChecks(health(false), models, toml).oauthBlockedMatchesConfig, true);
  assert.equal(releaseChecks(health(true), models, toml).oauthBlockedMatchesConfig, false);
  assert.equal(releaseChecks(health(undefined), models, toml).oauthBlockedMatchesConfig, false);
  assert.equal(releaseChecks(health(true), models,
    'GOOGLE_DRIVE_OAUTH_BLOCKED = "1"').oauthBlockedMatchesConfig, true);
});

import { renderMarkdown, createThreadStore, groupLabel, titleFromPrompt,
  sumExpenses, formatRs, approvalCount } from "../companion-core.js";
import { validateRouterSettings, orderBoost, laneFor,
  providerDisabledByOwner } from "../src/router-settings.js";

test("markdown renders safely: headings, code copy, tables, no raw HTML", () => {
  const html = renderMarkdown("# Title\n\n**bold** and `code`\n\n```js\nconst x = 1 < 2;\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n<script>alert(1)</script> [ok](https://example.com) [bad](javascript:alert(1))");
  assert.match(html, /<h3>Title<\/h3>/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /data-copy-code/);
  assert.match(html, /&lt;/); assert.doesNotMatch(html, /1 < 2/);
  assert.match(html, /<table>/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /href="https:\/\/example.com"/);
  assert.doesNotMatch(html, /href="javascript:/);
});

test("threads are keyed: switching never mixes transcripts", () => {
  const store = createThreadStore([]);
  const a = store.create("First"); a.messages.push({ role: "user", text: "a" });
  const b = store.create("Second"); b.messages.push({ role: "user", text: "b" });
  assert.deepEqual(store.get(a.id).messages.map(m => m.text), ["a"]);
  assert.deepEqual(store.get(b.id).messages.map(m => m.text), ["b"]);
  store.upsert({ id: "conv_live", liveId: "conv_live", title: "Live", updatedAt: 5 });
  assert.equal(store.get("conv_live").messages.length, 0);
  assert.equal(titleFromPrompt("  hello   world  "), "hello world");
  assert.equal(groupLabel(Date.now()), "Today");
  assert.equal(groupLabel(Date.now() - 86400000), "Yesterday");
});

test("counts and totals derive from one data store", () => {
  assert.equal(approvalCount([{ group: "approval" }, { group: "approval" },
    { group: "running" }]), 2);
  assert.equal(sumExpenses([["Groceries", 1240], ["Travel", 860], ["Books", 540]]), 2640);
  assert.equal(formatRs(2640), "Rs 2,640");
});

test("streaming sender: deltas, 429 status, attribution meta", async () => {
  const messages = [];
  const send = createSender({ messages, hasSession: () => true,
    chat: async () => { throw new Error("unused"); },
    vision: async () => { throw new Error("unused"); },
    chatStream: async (prompt, opts) => {
      opts.onStatus("groq hit its free limit. Switching to the next free provider...");
      opts.onDelta("Hel"); opts.onDelta("lo");
      return { text: "Hello", provider: "gemini", model: "gemini-x", latencyMs: 420,
        attempts: [{ provider: "groq", status: "rate_limited" },
          { provider: "gemini", status: "ok" }] };
    } });
  await send("hi");
  assert.equal(messages[1].text, "Hello");
  assert.equal(messages[1].status, "done");
  assert.equal(messages[1].meta.provider, "gemini");
  assert.equal(messages[1].meta.latencyMs, 420);
});

test("auth failure becomes an alert slot, not a fake AI answer", async () => {
  const messages = [];
  const send = createSender({ messages, hasSession: () => true,
    chat: async () => { throw Object.assign(new Error("unauthorized"), { status: 401 }); },
    vision: async () => { throw new Error("unused"); } });
  await send("hi", null, { stream: false });
  assert.equal(messages[1].kind, "auth");
});

test("router settings validation: only known free providers, capped boost", () => {
  const known = ["gemini", "groq", "openrouter"];
  const s = validateRouterSettings(
    { disabled: ["groq", "groq"], order: { simple: ["gemini", "openrouter"] } }, known);
  assert.deepEqual(s.disabled, ["groq"]);
  assert.equal(providerDisabledByOwner(s, "groq"), true);
  assert.ok(orderBoost(s, "simple", "gemini") > orderBoost(s, "simple", "openrouter"));
  assert.equal(laneFor("complex"), "complex");
  assert.throws(() => validateRouterSettings({ disabled: ["paid-thing"] }, known),
    /unknown provider/);
});

test("production UI wires sidebar, composer, engine auth, no bottom dock", () => {
  const html = read("index.html"), app = read("app.js"),
    ws = read("workspaces.js"), api = read("api.js"), css = read("styles.css");
  assert.match(html, /side-rail/);
  assert.match(html, /data-model-btn/);
  assert.match(app, /Best Free/);
  assert.doesNotMatch(html + ws, /home-nav/);
  assert.match(app, /createThreadStore/);
  assert.match(app, /renderMarkdown/);
  assert.match(app, /data-chip-mode/);
  assert.match(api, /text\/event-stream/);
  assert.match(api, /\/api\/router\/settings/);
  assert.match(ws, /hasSession\(\)/);
  // Sign in must open Providers & Settings admin gate, not My space.
  assert.match(app, /\[data-signin\][\s\S]{0,200}ctx\.open\("engine"\)/);
  assert.doesNotMatch(app, /\[data-signin\][\s\S]{0,80}ctx\.open\("memory"\)/);
  assert.match(ws, /id="engineLogin"/);
  assert.doesNotMatch(ws, /Unlock prototype/);
  assert.match(ws, /data-toggle-provider/);
  assert.match(ws, /fallback-chain/);
  assert.match(ws, /sheetEditText/);
  assert.match(css, /100dvh/);
  assert.match(css, /grid-template-columns:260px/);
  assert.match(css, /data-theme="dark"/);
  assert.match(css, /scrollbar-gutter:stable/);
});

import { highlightCode, quotaResetIn } from "../companion-core.js";

test("minimal rebuild: design tokens, rail, hero, composer, no glyphs", () => {
  const html = read("index.html"), app = read("app.js"),
    ws = read("workspaces.js"), css = read("styles.css"), icons = read("icons.js");
  assert.match(css, /--bg:#F8F9FA/);
  assert.match(css, /rgba\(186,220,255,\.55\)/);
  assert.match(css, /--bg:#131314/);
  assert.match(css, /grid-template-columns:56px/);
  assert.match(css, /width:36px;height:36px/);
  assert.match(css, /\.hero-greeting\{font-size:36px;font-weight:400/);
  assert.match(css, /width:min\(700px,100%\);min-height:60px/);
  assert.match(css, /border-radius:999px/);
  assert.match(css, /\.composer\.is-multiline\{border-radius:26px\}/);
  assert.match(css, /max-width:740px/);
  assert.match(css, /scrollbar-width:thin/);
  assert.match(html, /providerPill/);
  assert.match(html, /incognitoBtn/);
  assert.match(html, /suggestion-pill/);
  assert.match(html, /segTask/);
  assert.match(app, /heroComposerSlot/);
  assert.match(app, /dockComposerSlot/);
  assert.match(app, /incognitoThread/);
  assert.match(app, /splitDivider/);
  assert.match(ws, /id: "files"/);
  assert.match(ws, /"quotas", "Quotas"/);
  assert.match(icons, /stroke-width="1\.75"/);
  // No OS emojis or unicode glyph icons in the production UI files.
  assert.doesNotMatch(html + app + ws, /[\u{1F4CE}\u{1F3A4}\u25CB\u2261\u25CE\u2713\u25CF\u2315\u27A4\u2B06\u283F]/u);
});

test("syntax highlighting and quota countdown are honest", () => {
  const html = renderMarkdown("```js\nconst x = \"a\"; // note 42\n```");
  assert.match(html, /tok-k/); assert.match(html, /tok-s/); assert.match(html, /tok-c/);
  assert.equal(highlightCode("<b>const</b>").includes("<b>"), true); // input pre-escaped by caller
  const now = new Date("2026-12-31T12:00:00Z");
  assert.equal(quotaResetIn("midnight UTC", now), "12h 0m");
  assert.equal(quotaResetIn("monthly", now), "12h 0m");
  assert.equal(quotaResetIn("console only", now), null);
  assert.equal(quotaResetIn("", now), null);
});
