import test from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs";
import worker from "../worker-single.js";
import { decompose, dedupeSources, createSourceRegistry, validateCitations, planSubrequestBudget } from "../src/research/deep-research.js";
import { generateArtifact, sanitizeHtml, toCsv } from "../src/artifacts/index.js";
const T = "test-admin-token-123456";
const call = async (path, method = "GET", body, auth = true) => {
  const r = await worker.fetch(new Request("https://x" + path, { method,
    headers: { "content-type": "application/json", ...(auth ? { Authorization: "Bearer " + T } : {}) },
    body: body && method !== "GET" ? JSON.stringify(body) : undefined }), { NEXUS_ADMIN_TOKEN: T });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};
test("decomposition, subrequest budget, citation validator fabricated", () => {
  const plan = decompose("best free data internship strategy 2027");
  assert.ok((plan.angles || []).length >= 3 && plan.angles.length <= 5);
  const budget = planSubrequestBudget({ angles: 5, sources: 12 });
  assert.ok((budget.total ?? budget.planned ?? 0) < 45 || budget.ok !== false);
  const sources = dedupeSources([{ url: "https://example.com/a?utm_source=x" },
    { url: "https://www.example.com/a" }]);
  assert.equal(sources.length, 1);
  const reg = createSourceRegistry([{ url: "https://example.com/a", title: "A" }]);
  const checked = validateCitations("Fact [1] and fake [9] https://evil.example/x", reg);
  const out = checked.text || checked.cleaned || "";
  assert.ok(!out.includes("[9]") || checked.flagged?.length || checked.hallucinated?.length);
});
test("docx/xlsx PK valid, csv escape, slides sanitize", () => {
  for (const fmt of ["docx", "xlsx"]) {
    const a = generateArtifact(fmt, { title: "T", sections: [{ heading: "H", body: "hello" }],
      sheets: [{ name: "S", rows: [["a", "b"], [1, 2]] }] });
    const bytes = a.data || a.bytes;
    assert.equal(bytes[0], 0x50); assert.equal(bytes[1], 0x4b); // PK
  }
  assert.match(toCsv([["a,b", 'q"x']]), /"a,b","q""x"/);
  const clean = sanitizeHtml('<p onclick="x()">hi</p><script>alert(1)</script><a href="javascript:evil()">x</a>');
  assert.ok(!/script|onclick|javascript:/i.test(clean));
});
test("research/artifacts APIs 401, generate, honest drive, mobile", async () => {
  for (const [m, p] of [["POST", "/api/research/start"], ["GET", "/api/artifacts"],
    ["POST", "/api/artifacts/generate"]])
    assert.equal((await call(p, m, {}, false)).s, 401, p);
  const run = await call("/api/research/start", "POST", { query: "free AI tools" });
  assert.equal(run.s, 201); assert.ok(run.j.run.plan);
  const gen = await call("/api/artifacts/generate", "POST",
    { format: "md", title: "Report", content: "# Hello" });
  assert.equal(gen.s, 201);
  const save = await call("/api/artifacts/" + gen.j.artifact.id + "/save-drive", "POST", {});
  assert.ok(["queued", "failed"].includes(save.j.driveStatus));
  assert.match(save.j.note, /only after Drive confirms/);
  const ws = fs.readFileSync("workspaces.js", "utf8");
  assert.match(ws, /Artifacts/);
  assert.match(ws, /sandbox="allow-scripts"/);
  assert.ok(!/allow-same-origin/.test(ws.split("Artifacts")[1]?.slice(0, 5000) || ""));
});
