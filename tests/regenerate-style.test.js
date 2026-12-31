// Regression tests for the 2027-01-01 live mobile failures:
// regenerate duplicated the user bubble + near-identical same-model
// reply, robotic filler questions on casual messages, no passive
// style adaptation, provider pill wrapping on narrow screens.
// Mocked evidence only: fake D1 (in-memory SQL double), fake provider
// fetch, no live quota, no secrets.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker, { __resetSchemaForTest } from "../worker-single.js";
import { createSender } from "../companion-core.js";
import { PERSONA_PROMPT } from "../src/conversation.js";
import { defaultStyleProfile, updateStyleProfile, applyImplicitSignal,
  styleBlock, casualAckReply, stripFiller, reflectionDue } from
  "../src/memory/style-profiler.js";

const TOKEN = "test-admin-token-0123456789abcdef";
// Minimal in-memory D1 double (Node 20 CI has no node:sqlite).
// Supports the INSERT/UPDATE/SELECT/DELETE shapes this flow uses;
// unsupported queries throw and dbAll/dbRun degrade honestly.
function fakeD1() {
  const tables = new Map();
  let rowid = 0;
  const table = name => {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name);
  };
  const splitTop = str => {
    const out = []; let depth = 0, cur = "", quote = false;
    for (const ch of str) {
      if (ch === "'") quote = !quote;
      if (!quote && ch === "(") depth++;
      if (!quote && ch === ")") depth--;
      if (ch === "," && depth === 0 && !quote) { out.push(cur.trim()); cur = ""; }
      else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  };
  function exec(sqlRaw, binds = []) {
    const sql = sqlRaw.replace(/\s+/g, " ").trim();
    let bi = 0;
    const val = tok => {
      tok = tok.trim();
      if (tok === "?") return binds[bi++] ?? null;
      if (/^'.*'$/.test(tok)) return tok.slice(1, -1).replace(/''/g, "'");
      if (/^-?\d+(\.\d+)?$/.test(tok)) return Number(tok);
      if (/^NULL$/i.test(tok)) return null;
      throw new Error("fakeD1 unsupported value: " + tok);
    };
    let m;
    if (/^(CREATE|ALTER|DROP)\b/i.test(sql)) return [];
    if ((m = sql.match(/^INSERT(?: OR IGNORE)? INTO (\w+)\(([^)]+)\) VALUES\((.+)\)(?: ON CONFLICT\((\w+)\) DO UPDATE SET (.+))?$/i))) {
      const [, name, colsRaw, valsRaw, conflictCol, updateRaw] = m;
      const cols = splitTop(colsRaw);
      const vals = splitTop(valsRaw).map(val);
      const row = { _rowid: ++rowid };
      cols.forEach((c, i) => { row[c] = vals[i] ?? null; });
      const rows = table(name);
      const existing = conflictCol
        ? rows.find(r => r[conflictCol] === row[conflictCol]) : null;
      if (existing && updateRaw) {
        for (const assign of splitTop(updateRaw)) {
          const am = assign.match(/^(\w+)=excluded\.(\w+)$/i);
          if (am) existing[am[1]] = row[am[2]];
        }
        return [];
      }
      if (existing && /OR IGNORE/i.test(sql)) return [];
      rows.push(row);
      return [];
    }
    if ((m = sql.match(/^UPDATE (\w+) SET (.+?) WHERE (.+)$/i))) {
      const [, name, setRaw, whereRaw] = m;
      const sets = splitTop(setRaw).map(a => {
        const am = a.match(/^(\w+)=(.+)$/); return [am[1], val(am[2])];
      });
      const conds = whereRaw.split(/ AND /i).map(c => {
        const cm = c.trim().match(/^(\w+)=(.+)$/); return [cm[1], val(cm[2])];
      });
      for (const r of table(name))
        if (conds.every(([c, v]) => r[c] === v))
          for (const [c, v] of sets) r[c] = v;
      return [];
    }
    if ((m = sql.match(/^DELETE FROM (\w+)(?: WHERE (.+))?$/i))) {
      const [, name, whereRaw] = m;
      if (!whereRaw) { tables.set(name, []); return []; }
      const conds = whereRaw.split(/ AND /i).map(c => {
        const cm = c.trim().match(/^(\w+)=(.+)$/); return [cm[1], val(cm[2])];
      });
      tables.set(name, table(name).filter(r =>
        !conds.every(([c, v]) => r[c] === v)));
      return [];
    }
    if ((m = sql.match(/^SELECT (.+?) FROM (\w+)(?: WHERE (.+?))?(?: ORDER BY (.+?))?(?: LIMIT (\d+|\?))?$/i))) {
      const [, colsRaw, name, whereRaw, orderRaw, limitRaw] = m;
      if (name === "sqlite_master") return [];
      let rows = [...table(name)];
      if (whereRaw) {
        // Only simple col=? / col IS NULL / col='lit' conditions; other
        // shapes throw so callers degrade to memory honestly.
        const conds = whereRaw.split(/ AND /i).map(c => {
          c = c.trim();
          let cm = c.match(/^(\w+) IS NULL$/i);
          if (cm) return [cm[1], null, "isnull"];
          cm = c.match(/^(\w+)=(.+)$/);
          if (!cm) throw new Error("fakeD1 unsupported WHERE: " + c);
          return [cm[1], val(cm[2]), "eq"];
        });
        rows = rows.filter(r => conds.every(([c, v, kind]) =>
          kind === "isnull" ? r[c] == null : r[c] === v));
      }
      if (orderRaw) {
        const parts = splitTop(orderRaw).map(o => {
          const om = o.match(/^(\w+)(?: (ASC|DESC))?$/i);
          if (!om) throw new Error("fakeD1 unsupported ORDER: " + o);
          return [om[1] === "rowid" ? "_rowid" : om[1],
            (om[2] || "ASC").toUpperCase() === "DESC" ? -1 : 1];
        });
        rows.sort((a, b) => {
          for (const [c, dir] of parts) {
            if (a[c] < b[c]) return -dir;
            if (a[c] > b[c]) return dir;
          }
          return a._rowid - b._rowid;
        });
      }
      if (limitRaw) rows = rows.slice(0,
        limitRaw === "?" ? Number(binds[bi++]) : Number(limitRaw));
      if (colsRaw.trim() === "*") return rows.map(r => ({ ...r }));
      const cols = splitTop(colsRaw).map(c => c.split(/\s+/)[0]);
      return rows.map(r => Object.fromEntries(cols.map(c => [c, r[c] ?? null])));
    }
    throw new Error("fakeD1 unsupported SQL: " + sql.slice(0, 80));
  }
  const wrap = sql => {
    let binds = [];
    return {
      bind(...b) { binds = b.map(v => v === undefined ? null : v); return this; },
      async run() { exec(sql, binds); return { success: true }; },
      async all() { return { results: exec(sql, binds) }; },
      async first() { return exec(sql, binds)[0] || null; },
    };
  };
  return { prepare: wrap, query: (sql, binds = []) => exec(sql, binds),
    batch: async stmts => { for (const s of stmts) await s.run(); } };
}
const req = (path, method = "GET", body, auth = true) =>
  new Request("https://nexus-api.crazzyjadu.workers.dev" + path,
    { method, headers: { "content-type": "application/json",
        ...(auth ? { Authorization: "Bearer " + TOKEN } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body) });

test("regression: regenerate replaces in place, no user duplication, cache bypass, rotation, negative signal", async () => {
  __resetSchemaForTest();
  const d1 = fakeD1();
  const env = { NEXUS_ADMIN_TOKEN: TOKEN, DB: d1,
    GEMINI_API_KEY: "test-gemini", GROQ_API_KEY: "test-groq" };
  const seen = [];
  const real = globalThis.fetch;
  let call = 0;
  const replies = [
    "Generic first reply. What can I help you with?",
    "Fresh different reply, no filler.",
  ];
  globalThis.fetch = async (url, opt) => {
    const u = String(url);
    if (!u.includes("generateContent") && !u.includes("chat/completions"))
      return { ok: true, status: 200, headers: { get: () => null },
        json: async () => ({ data: [], models: [] }) }; // discovery
    seen.push({ url: u, body: JSON.parse(opt.body) });
    const text = replies[Math.min(call++, replies.length - 1)];
    return { ok: true, status: 200, headers: { get: () => null },
      json: async () => String(url).includes("generativelanguage")
        ? { candidates: [{ content: { parts: [{ text }] } }] }
        : { choices: [{ message: { content: text } }] } };
  };
  try {
    const created = await (await worker.fetch(
      req("/api/conversations", "POST", { title: "regen" }), env, {})).json();
    const id = created.conversation.id;
    const t1 = await (await worker.fetch(req("/chat", "POST",
      { prompt: "explain caching simply", conversationId: id,
        provider: "gemini" }), env, {})).json();
    assert.equal(t1.ok, true);
    assert.equal(t1.text, "Generic first reply."); // filler stripped
    assert.ok(t1.messageId, "assistant message id returned");

    const t2 = await (await worker.fetch(req("/chat", "POST",
      { prompt: "explain caching simply", conversationId: id,
        regenerate: true, skipCache: true,
        targetMessageId: t1.messageId,
        previousReply: "Generic first reply. What can I help you with?",
        previousProvider: "gemini", previousModel: t1.model }),
      env, {})).json();
    assert.equal(t2.ok, true, JSON.stringify(t2).slice(0, 600));
    assert.equal(t2.regenerate, true);
    assert.equal(t2.cacheBypassed, true);
    assert.equal(t2.text, "Fresh different reply, no filler.");
    assert.notEqual(t2.provider, "gemini",
      "regenerate rotates away from rejected provider/model");
    assert.equal(t2.messageId, t1.messageId, "same assistant row replaced");
    assert.equal(t2.version, 2);
    assert.equal(t2.versions.length, 2);
    assert.match(t2.versions[0].content, /Generic first reply/);

    // D1: exactly one user row, one assistant row, two versions.
    const msgs = d1.query(
      "SELECT role,content,provider FROM messages WHERE conversation_id=? ORDER BY rowid",
      [id]);
    assert.equal(msgs.filter(m => m.role === "user").length, 1,
      "user message must not duplicate on regenerate");
    assert.equal(msgs.filter(m => m.role === "assistant").length, 1);
    assert.equal(msgs[1].content, "Fresh different reply, no filler.");
    const versions = d1.query(
      "SELECT version,content FROM message_versions ORDER BY version");
    assert.equal(versions.length, 2);

    // Negative constraint + diversity reached the provider payload.
    const payload = JSON.stringify(seen[1].body);
    assert.match(payload, /regenerated your previous reply because it was not satisfactory/);
    assert.match(payload, /noticeably better, different response/);
    assert.match(payload, /temperature/);

    // Implicit negative signal recorded in style profile + benchmark.
    const style = await (await worker.fetch(
      req("/api/style-profile"), env, {})).json();
    assert.equal(style.style.signals.regenerate, 1);
    assert.ok(style.style.fillerAversion > 0.5,
      "filler reply regenerated -> filler aversion rises");
    assert.ok(Object.keys(style.style.modelPenalties).length >= 1);
    const bench = d1.query(
      "SELECT ok,score FROM model_benchmarks WHERE provider='gemini' AND ok=0");
    assert.ok(bench.length >= 1, "negative quality signal recorded");
  } finally { globalThis.fetch = real; }
});

test("regression: casual 'good,' gets crisp ack, anti-filler rules active, zero provider call", async () => {
  assert.equal(casualAckReply("good,"), "Sorted.");
  assert.equal(casualAckReply("ok"), "Got it.");
  assert.equal(casualAckReply("explain caching"), null);
  assert.match(PERSONA_PROMPT, /Never end a reply with generic customer-service filler/);
  assert.match(PERSONA_PROMPT, /What can I help you with/);
  assert.equal(stripFiller("Done. What can I help you with?"), "Done.");
  assert.equal(stripFiller("Sorted. What's next?"), "Sorted.");

  __resetSchemaForTest();
  const env = { NEXUS_ADMIN_TOKEN: TOKEN, DB: fakeD1(),
    GEMINI_API_KEY: "test-gemini" };
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++;
    throw new Error("provider must not be called for a casual ack"); };
  try {
    const created = await (await worker.fetch(
      req("/api/conversations", "POST", { title: "ack" }), env, {})).json();
    const out = await (await worker.fetch(req("/chat", "POST",
      { prompt: "good,", conversationId: created.conversation.id }),
      env, {})).json();
    assert.equal(out.ok, true);
    assert.equal(out.text, "Sorted.");
    assert.ok(out.text.split(/\s+/).length <= 4);
    assert.doesNotMatch(out.text, /\?/);
    assert.equal(calls, 0);
  } finally { globalThis.fetch = real; }
});

test("regression: style profiler learns passively, injects block, Tier-1 wins", async () => {
  let p = defaultStyleProfile();
  for (const m of ["bro ye fix kar jaldi", "haa sahi he", "ok",
    "nahi ye wala nahi", "bas short me bol"])
    p = updateStyleProfile(p, m);
  assert.equal(p.userMessages, 5);
  assert.ok(p.hinglishRatio > 0.4);
  assert.ok(p.shortRatio > 0.8);
  p = applyImplicitSignal(p, { type: "regenerate",
    previousReply: "Long generic answer. What can I help you with?",
    provider: "gemini", model: "gemini-3.5-flash-lite" });
  assert.equal(p.signals.regenerate, 1);
  assert.ok(p.fillerAversion > 0.5);
  p = applyImplicitSignal(p, { type: "edit",
    original: "please write a very long detailed explanation of this topic for me",
    edited: "short me samjha" });
  assert.equal(p.signals.edit, 1);
  const block = styleBlock(p, { styleRules: "Always reply in formal English" });
  assert.match(block, /explicit Tier-1 rules and explicit corrections override/);
  assert.match(block, /Explicit owner style rule \(wins over inferred style\): Always reply in formal English/);
  assert.ok(block.length <= 520);
  assert.equal(reflectionDue({ ...p, userMessages: 10, lastReflectionAt: 0 }), true);

  // End-to-end: turns update D1 owner_style_profile, block injected
  // into /chat payload after Tier-1, endpoints fail closed.
  __resetSchemaForTest();
  const d1 = fakeD1();
  const env = { NEXUS_ADMIN_TOKEN: TOKEN, DB: d1,
    GEMINI_API_KEY: "test-gemini", GROQ_API_KEY: "test-groq" };
  const unauth = await worker.fetch(req("/api/style-profile", "GET", undefined, false), env, {});
  assert.equal(unauth.status, 401);
  const seen = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, opt) => {
    if (!String(url).includes("chat/completions") &&
        !String(url).includes("generateContent"))
      return { ok: true, status: 200, headers: { get: () => null },
        json: async () => ({ data: [], models: [] }) };
    seen.push(JSON.parse(opt.body));
    return { ok: true, status: 200, headers: { get: () => null },
      json: async () => ({ choices: [{ message: { content: "Short answer." } }] }) };
  };
  try {
    await worker.fetch(req("/api/profile", "PUT",
      { styleRules: "Always reply in formal English" }), env, {});
    const created = await (await worker.fetch(
      req("/api/conversations", "POST", { title: "style" }), env, {})).json();
    const id = created.conversation.id;
    for (const m of ["bro ye wala fix kar", "haa jaldi kar de"])
      await worker.fetch(req("/chat", "POST",
        { prompt: m, conversationId: id, provider: "groq" }), env, {});
    const row = d1.query(
      "SELECT profile,drive_status FROM owner_style_profile WHERE id=1")[0];
    assert.ok(row, "owner_style_profile persisted in D1");
    const saved = JSON.parse(row.profile);
    assert.ok(saved.userMessages >= 2);
    assert.ok(["queued", "pending", "synced"].includes(row.drive_status),
      "honest Drive status, never claimed synced early");
    const payload = JSON.stringify(seen[seen.length - 1]);
    assert.match(payload, /Style adaptation \(inferred/);
    assert.ok(payload.indexOf("formal English") <
      payload.indexOf("Style adaptation") ||
      payload.includes("wins over inferred style"),
      "explicit Tier-1 precedes / overrides inferred style");
    // Copy signal endpoint + tweak + reset.
    const sig = await (await worker.fetch(req("/api/feedback/signal", "POST",
      { type: "copy", reply: "Short answer." }), env, {})).json();
    assert.equal(sig.signals.copy, 1);
    const tweak = await (await worker.fetch(req("/api/style-profile", "PUT",
      { brevityPreference: 0.9 }), env, {})).json();
    assert.equal(tweak.style.ownerTweaks.brevityPreference, 0.9);
    const reset = await (await worker.fetch(req("/api/style-profile", "PUT",
      { reset: true }), env, {})).json();
    assert.equal(reset.style.userMessages, 0);
  } finally { globalThis.fetch = real; }
});

test("regression: frontend regenerate reuses slot, no duplicate user bubble in DOM state", async () => {
  const messages = [
    { role: "user", text: "good," },
    { role: "assistant", text: "Generic. What can I help you with?",
      meta: { provider: "gemini", model: "gemini-3.5-flash-lite" } },
  ];
  const sender = createSender({ messages, hasSession: () => true,
    chat: async () => ({ text: "Sorted.", provider: "groq", model: "m2",
      versions: [{ version: 1, content: "Generic. What can I help you with?" },
        { version: 2, content: "Sorted." }] }),
    vision: async () => ({}), render: () => {} });
  await sender("good,", [], { regenerate: true, regenerateSlot: messages[1] });
  assert.equal(messages.length, 2, "no new user/assistant bubbles");
  assert.equal(messages.filter(m => m.role === "user").length, 1);
  assert.equal(messages[1].text, "Sorted.");
  assert.equal(messages[1].versions.length, 2);
  const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  assert.match(app, /regenerateMessage\(i\)/);
  assert.doesNotMatch(app, /if \(prevUser\) send\(prevUser\.text\)/);
  assert.match(app, /version-toggle/);
  assert.match(app, /feedbackSignal\(\{ type: "copy"/);
  assert.match(app, /pendingEditOriginal/);
});

test("regression: mobile header pill single line, theme-color contrast", () => {
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const manifest = JSON.parse(readFileSync(
    new URL("../manifest.webmanifest", import.meta.url), "utf8"));
  assert.match(css, /\.provider-pill\{[^}]*white-space:nowrap;flex-shrink:0/);
  assert.match(css, /\.topbar-title\{[^}]*min-width:0/);
  assert.match(css, /\.topbar-left\{[^}]*min-width:0;flex:1 1 auto;overflow:hidden/);
  assert.match(html, /theme-color" media="\(prefers-color-scheme: light\)" content="#E9ECEF"/);
  assert.match(html, /theme-color" media="\(prefers-color-scheme: dark\)" content="#131314"/);
  assert.match(html, /name="color-scheme" content="light dark"/);
  assert.equal(manifest.theme_color, "#E9ECEF");
  assert.ok(manifest.background_color);
  const ws = readFileSync(new URL("../workspaces.js", import.meta.url), "utf8");
  assert.match(ws, /Memory \/ Style/);
  assert.match(ws, /styleReset/);
});
