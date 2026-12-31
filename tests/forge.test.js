// FORGE mocked tests: bridge primitives, repair loop, sandbox, 401.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker, { __resetSchemaForTest } from "../worker-single.js";
import { validateBridgeConfig, validateBridgeRequest, applyFsPatch,
  forgeBranchName, resolveWindowsInRoot } from
  "../local-bridge/bridge-lib.js";
import { validateForgeFiles, sandboxHarness, stopHook,
  forgeRepairLoop, pickChecker, approvalSheet, zipFiles,
  SANDBOX_ATTRS } from "../src/forge/orchestrator.js";

const cfg = validateBridgeConfig({ roots: [process.cwd()],
  scripts: { test: { argv: ["npm", "test"] } } }).config;
const approvalFor = (tool, args) => {
  const first = validateBridgeRequest(cfg, { tool, args });
  return { id: "ap1", detailHash: first.detailHash };
};

test("bridge fs_patch exact, traversal/secret/shell blocked", () => {
  assert.equal(applyFsPatch("a b c", "b", "x").content, "a x c");
  assert.ok(applyFsPatch("a", "z", "x").error);
  assert.ok(applyFsPatch("b b", "b", "x").error);
  assert.ok(resolveWindowsInRoot("C:\\proj", "..\\secret.txt").error);
  assert.ok(resolveWindowsInRoot("C:\\proj", ".env").error);
  const shell = validateBridgeRequest(cfg,
    { tool: "cmd_run", args: { kind: "rm -rf" } });
  assert.ok(shell.error);
  const ok = validateBridgeRequest(cfg, { tool: "cmd_run",
    args: { kind: "test" }, approval: approvalFor("cmd_run",
      { kind: "test" }) });
  assert.equal(ok.ok, true);
  assert.equal(forgeBranchName("abc123"), "nexus/forge-abc123");
  const wt = validateBridgeRequest(cfg, { tool: "worktree_create",
    args: { path: ".", id: "x1" },
    approval: approvalFor("worktree_create", { path: ".", id: "x1" }) });
  assert.equal(wt.ok, true);
  const prev = validateBridgeRequest(cfg, { tool: "preview_verify",
    args: { url: "https://evil.example" } });
  assert.ok(prev.error);
});

test("forge files secret/traversal refused, sandbox attrs safe", () => {
  assert.ok(validateForgeFiles([{ name: ".env", content: "x" }]).error);
  assert.ok(validateForgeFiles([{ name: "../x.html", content: "x" }]).error);
  assert.ok(validateForgeFiles([{ name: "x.sh", content: "x" }]).error);
  const v = validateForgeFiles([
    { name: "index.html", content: "<html><head></head><body>hi</body></html>" },
    { name: "app.js", content: "console.log(1)" }]);
  assert.equal(v.ok, true);
  const html = sandboxHarness(v.files);
  assert.match(html, /forge-error/);
  assert.equal(SANDBOX_ATTRS, "allow-scripts");
  assert.ok(!SANDBOX_ATTRS.includes("allow-same-origin"));
});

test("repair loop self-fixes, circuit breaker honest partial", async () => {
  const bad = [{ name: "app.js", content: "const x = ;" }];
  const fixed = await forgeRepairLoop({ files: bad,
    repair: async () => ({ files: [{ name: "app.js",
      content: "const x = 1;" }] }) });
  assert.equal(fixed.ok, true);
  const partial = await forgeRepairLoop({ files: bad,
    repair: async (files) => ({ files }) });
  assert.equal(partial.partial, true);
  assert.equal(partial.iterations, 4);
  assert.equal(stopHook(bad).ok, false);
  assert.equal(stopHook([{ name: "a.js", content: "1" }],
    ["console boom"]).ok, false);
});

test("checker different family, approval never auto-merge, zip", async () => {
  const maker = { provider: "openrouter", model: "z-ai/glm-5.3:free" };
  const checker = pickChecker(maker, [maker,
    { provider: "gemini", model: "gemini-3.8-flash" }]);
  assert.equal(checker.provider, "gemini");
  const sheet = approvalSheet({ project: { id: "p1" },
    files: [{ name: "index.html", content: "x" }],
    hook: { ok: true }, checker });
  assert.equal(sheet.autoMerge, false);
  const blob = zipFiles([{ name: "index.html", content: "hi" }]);
  assert.equal(blob.type, "application/zip");
  assert.ok(blob.size > 50);
});

test("forge APIs 401 unauth, UI sandbox, no paid bindings", async () => {
  __resetSchemaForTest?.();
  for (const path of ["/api/forge/projects", "/api/forge/generate"]) {
    const res = await worker.fetch(new Request("https://x" + path,
      path.endsWith("generate") ? { method: "POST" } : {}),
      { NEXUS_ADMIN_TOKEN: "a".repeat(48) }, { waitUntil() {} });
    assert.equal(res.status, 401, path);
  }
  const ws = readFileSync(new URL("../workspaces.js", import.meta.url),
    "utf8");
  assert.match(ws, /Forge Workspace/);
  assert.match(ws, /sandbox="allow-scripts"/);
  assert.ok(!ws.includes("allow-same-origin"));
  assert.ok(!/localStorage\.setItem\([^)]*forge/i.test(ws));
  const wrangler = readFileSync(new URL("../wrangler.toml",
    import.meta.url), "utf8");
  assert.ok(!/containers|sandbox/i.test(wrangler));
});
