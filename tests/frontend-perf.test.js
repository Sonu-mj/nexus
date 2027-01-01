// Frontend performance regression tests (mocked evidence: source
// assertions + local unit behaviour, no browser, no network).
// Guards: shell paints from static HTML, heavy chunks stay lazy,
// SW registration is deferred, requests dedupe in flight only, and
// no private/authenticated response is ever cached.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dedupeInFlight } from "../api.js";
import { MAX_ATTACHMENTS } from "../file-parser.js";
import { generateTasks, runBenchmark }
  from "../scripts/benchmark-universal.mjs";

const read = f => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const list = (src, name) =>
  src.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`))[1];

test("shell is immediate: static markup, deferred module, boot preloads only", () => {
  const index = read("index.html");
  // Composer/hero shell exists in HTML before any JS runs.
  assert.ok(index.indexOf('id="heroComposerSlot"')
    < index.indexOf('<script type="module" src="./app.js">'));
  assert.match(index, /<template id="composerTemplate">/);
  // type=module is deferred by default; no parser-blocking app script.
  assert.ok(!/<script(?![^>]*type="module")[^>]*src="\.\/app\.js"/.test(index));
  for (const boot of ["api.js", "registry.js", "companion-core.js",
      "chat-storage-client.js", "icons.js"])
    assert.match(index, new RegExp(`rel="modulepreload" href="\\./${boot}"`));
  // Lazy/heavy chunks must not be preloaded back onto the boot path.
  for (const lazy of ["workspaces.js", "browser-agent.js",
      "file-parser.js", "qr.js", "studio/"])
    assert.ok(!index.includes(`modulepreload" href="./${lazy}`),
      `${lazy} must stay lazy, not modulepreloaded`);
  assert.match(index, /rel="preconnect"[^>]*workers\.dev" crossorigin="use-credentials"/);
});

test("service worker registration deferred to load + idle", () => {
  const index = read("index.html");
  assert.match(index, /addEventListener\("load",\(\)=>\{const reg=/);
  assert.match(index, /requestIdleCallback\(reg,\{timeout:3000\}\)/);
  assert.ok(!/navigator\.serviceWorker\.register\("\.\/sw\.js"\)\.then/.test(
    index.replace(/addEventListener\("load"[\s\S]*$/, "")),
    "no immediate SW registration competing with first paint");
});

test("app.js: heavy chunks dynamic-import on first use, never static", () => {
  const app = read("app.js");
  for (const lazy of ["workspaces.js", "browser-agent.js", "file-parser.js",
      "studio/studio-ui.js"]) {
    assert.ok(!new RegExp(`^import[^;]*"${"\\./" + lazy.replace("/", "\\/")}"`, "m")
      .test(app), `${lazy} must not be a static boot import`);
    assert.match(app, new RegExp(`import\\("\\./${lazy.replace("/", "\\/")}"\\)`),
      `${lazy} loads via dynamic import`);
  }
  // Lazy loaders dedupe and reset on failure (retry can re-import).
  assert.match(app, /loadBrowserAgent = \(\) => browserAgentPromise \?\?=/);
  assert.match(app, /loadFileParser = \(\) => fileParserPromise \?\?=/);
  assert.match(app, /browserAgentPromise = null; throw err/);
  assert.match(app, /fileParserPromise = null; throw err/);
  // Local attachment cap mirrors the lazy module it replaces at boot.
  assert.equal(Number(app.match(/const MAX_ATTACHMENTS = (\d+);/)[1]),
    MAX_ATTACHMENTS);
  // Non-critical boot work stays idle + connection-aware.
  assert.match(app, /idle\(\(\) => \{ loadHealth\(\); loadModelOptions\(\); \}/);
  assert.match(app, /saveData/);
});

test("dedupeInFlight: one shared call, settles clean, no retention", async () => {
  const map = new Map();
  let calls = 0;
  const create = async () => { calls++; return "ok"; };
  const [a, b] = await Promise.all([
    dedupeInFlight(map, "k", create), dedupeInFlight(map, "k", create)]);
  assert.equal(a, "ok"); assert.equal(b, "ok"); assert.equal(calls, 1);
  assert.equal(map.size, 0, "nothing retained after settle");
  // A later call re-runs: dedupe is not a cache.
  await dedupeInFlight(map, "k", create);
  assert.equal(calls, 2);
  // Failures also clear, so the next caller retries fresh.
  await assert.rejects(dedupeInFlight(map, "bad",
    async () => { throw new Error("nope"); }));
  assert.equal(map.size, 0);
  // Identity guard: clearing mid-flight + a fresh entry must not be
  // evicted when the old promise settles.
  let releaseOld, releaseFresh;
  const slow = dedupeInFlight(map, "s",
    () => new Promise(r => { releaseOld = () => r("old"); }));
  map.clear();
  const fresh = dedupeInFlight(map, "s",
    () => new Promise(r => { releaseFresh = () => r("fresh"); }));
  await new Promise(r => setTimeout(r, 0)); // let both creators start
  releaseOld();
  assert.equal(await slow, "old");
  assert.equal(map.get("s"), fresh,
    "old settle must not evict the fresh in-flight entry");
  releaseFresh();
  assert.equal(await fresh, "fresh");
  assert.equal(map.size, 0);
});

test("api.js: only public health/models retained; private never cached", () => {
  const api = read("api.js");
  assert.match(api, /const pub = path\.startsWith\("\/health"\) \|\| path\.startsWith\("\/models"\)/);
  assert.match(api, /if \(pub\) publicCache\.set/);
  assert.ok(!/publicCache\.set\(path/.test(api.replace(/if \(pub\) publicCache\.set\(path/, "")),
    "publicCache write is gated on the public-path check");
  // Caller-specific requests bypass dedupe/cache entirely.
  assert.match(api, /method !== "GET" \|\| opt\.headers \|\| opt\.signal/);
  // Every fetch is no-store at the HTTP layer too.
  assert.match(api, /credentials: "include", cache: "no-store"/);
  // Auth drop clears both maps.
  assert.match(api, /clearApiCaches\(\) \{ inFlightGets\.clear\(\); publicCache\.clear\(\); \}/);
});

test("sw.js: precache is boot shell only; private paths network-only", () => {
  const sw = read("sw.js");
  const shell = list(sw, "SHELL"), runtime = list(sw, "RUNTIME_SHELL");
  for (const lazy of ["workspaces.js", "browser-agent.js", "file-parser.js",
      "qr.js", "studio/"])
    assert.ok(!shell.includes(lazy), `${lazy} must not be precached`);
  for (const lazy of ["workspaces.js", "browser-agent.js", "file-parser.js"])
    assert.ok(runtime.includes(lazy), `${lazy} runtime-caches on first use`);
  assert.ok(!shell.includes("legacy.html") && !runtime.includes("legacy.html"),
    "rollback surface is never cached");
  // Private/authenticated traffic can never enter Cache Storage.
  assert.match(sw, /pathname\.includes\("\/api\/"\)/);
  assert.match(sw, /endsWith\("\/chat"\)/);
  assert.match(sw, /headers\.get\("authorization"\)/);
  assert.match(sw, /request\.method !== "GET"/);
  assert.match(sw, /SHELL_PATHS\.has\(u\.pathname\)/,
    "allowlist-only caching");
  // Query strings (e.g. ?pair=CODE) are never persisted in cache keys.
  assert.match(sw, /new URL\(new URL\(e\.request\.url\)\.pathname/);
  // Only same-origin 200 assets may be written to the shell cache.
  assert.match(sw, /r\.ok && r\.type === "basic"/);
  // Warm shell serves immediately (stale-while-revalidate).
  assert.match(sw, /caches\.match\(key\)\.then\(hit => hit \|\| revalidate\)/);
});

test("benchmark-universal: mocked, deterministic, fewer model calls", () => {
  const tasks = generateTasks(48);
  assert.equal(tasks.length, 48);
  assert.deepEqual(generateTasks(48), tasks, "seeded unseen set is stable");
  const r = runBenchmark({ n: 48, rounds: 2 });
  assert.equal(r.mocked, true);
  assert.equal(r.evidence, "mocked");
  assert.equal(r.network, false);
  assert.equal(r.providerCalls, 0);
  assert.ok(r.after.modelCallsPerTask < r.before.modelCallsPerTask);
  assert.ok(r.after.protocolAccuracyPct >= r.before.protocolAccuracyPct);
  for (const s of [r.before, r.after]) {
    assert.ok(s.overallSuccessPct >= 0 && s.overallSuccessPct <= 100);
    assert.ok(s.latency.medianMs >= 0 && s.latency.p95Ms >= s.latency.medianMs
      || s.latency.p95Ms >= 0);
  }
});
