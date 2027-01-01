// Startup performance regression tests (mocked evidence).
// Root cause measured live 2027-01-01: cold-isolate /api/auth/session
// ~19s because ensureSchema's DDL batch failed on duplicate ALTERs and
// fell back to ~80 sequential DDL statements before the first response.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker, { ensureSchema, __resetSchemaForTest } from "../worker-single.js";

const read = f => readFileSync(new URL("../" + f, import.meta.url), "utf8");

function migratedRows() {
  const src = read("worker-single.js");
  const rows = new Map();
  for (const m of src.matchAll(/CREATE (?:VIRTUAL )?TABLE IF NOT EXISTS (\w+)(?:\(([^"]*)\)| USING [^"]*)/g))
    rows.set(m[1], { type: "table", name: m[1], sql: `CREATE TABLE ${m[1]}(${m[2]})` });
  for (const m of src.matchAll(/CREATE INDEX IF NOT EXISTS (\w+)/g))
    rows.set(m[1], { type: "index", name: m[1], sql: `CREATE INDEX ${m[1]}` });
  for (const m of src.matchAll(/ALTER TABLE (\w+) ADD COLUMN (\w+)/g)) {
    const row = rows.get(m[1]) || { type: "table", name: m[1], sql: `CREATE TABLE ${m[1]}(id)` };
    row.sql += ` ${m[2]}`;
    rows.set(m[1], row);
  }
  return [...rows.values()];
}

test("ensureSchema: fully migrated DB runs zero DDL, one metadata query", async () => {
  __resetSchemaForTest();
  let queries = 0, batches = 0, runs = 0;
  const DB = {
    prepare(sql) {
      queries++;
      return { bind: () => ({ all: async () => ({ results: migratedRows() }) }),
        all: async () => ({ results: migratedRows() }),
        run: async () => { runs++; } };
    },
    batch: async () => { batches++; },
  };
  await Promise.all([ensureSchema({ DB }), ensureSchema({ DB }), ensureSchema({ DB })]);
  assert.equal(queries, 1, "single-flight: concurrent callers share one check");
  assert.equal(batches, 0);
  assert.equal(runs, 0);
  await ensureSchema({ DB });
  assert.equal(queries, 1, "warm isolate: no further schema queries");
});

test("ensureSchema: partial DB batches only missing statements", async () => {
  __resetSchemaForTest();
  const rows = migratedRows().filter(r => r.name !== "owner_profile");
  let batched = null;
  const DB = {
    prepare: () => ({ all: async () => ({ results: rows }), run: async () => {} }),
    batch: async stmts => { batched = stmts; },
  };
  await ensureSchema({ DB });
  assert.ok(Array.isArray(batched) && batched.length >= 1);
  assert.ok(batched.length < 10, `only missing DDL batched, got ${batched.length}`);
});

test("compact models payload is slim (picker fields only)", async () => {
  const env = { NEXUS_ADMIN_TOKEN: "test-admin-token-123456" };
  const r = await worker.fetch(
    new Request("https://nexus.test/models?compact=1&limit=24"), env, {});
  const body = await r.json();
  assert.ok(body.ranked.length <= 24);
  for (const m of body.ranked)
    assert.deepEqual(Object.keys(m).sort(),
      ["cooldown", "keyConfigured", "model", "provider"]);
  assert.ok(JSON.stringify(body).length < 12000, "compact payload stays small");
});

test("boot path: lazy workspaces, idle background work, SWR shell", () => {
  const app = read("app.js"), api = read("api.js"), sw = read("sw.js"),
    index = read("index.html");
  assert.ok(!app.includes('import "./workspaces.js"'),
    "workspaces.js must not block first paint");
  assert.match(app, /import\("\.\/workspaces\.js"\)/);
  assert.match(app, /idle\(\(\) => \{ loadHealth\(\); loadModelOptions\(\); \}/);
  assert.ok(!/^loadModelOptions\(\);/m.test(app), "models not boot-critical");
  assert.match(app, /await new Promise\(r => idle\(r, 1500\)\)/,
    "thread-body prefetch deferred to idle");
  assert.match(api, /inFlightGets/, "identical GETs deduped");
  assert.match(api, /limit=24/);
  assert.match(sw, /nexus-shell-v22-gemini-autobrowse/);
  assert.match(sw, /Stale-while-revalidate/);
  const precache = sw.match(/const SHELL = \[([\s\S]*?)\];/)[1];
  assert.ok(!precache.includes("workspaces.js"),
    "heavy lazy chunk is not precached");
  assert.match(sw, /pathname\.includes\("\/api\/"\)/,
    "private API responses still never cached");
  assert.match(index, /rel="modulepreload" href="\.\/api\.js"/);
});
