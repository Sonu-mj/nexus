// Local companion bridge allowlist core (pure, testable).
// Hard rules: no arbitrary shell (exact argv scripts from local
// config only, spawn shell:false in the daemon), file access confined
// to realpath-resolved configured roots, secret-like filenames
// refused, writes/runs need action-bound approval proof verified
// locally (approvalId + full-payload hash) before acting.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

export const BRIDGE_TOOLS = ["fs_read", "fs_list", "fs_write",
  "git_status", "git_diff", "run_script", "clipboard_write"];
export const BRIDGE_CONSEQUENTIAL = ["fs_write", "run_script",
  "clipboard_write"];
const SECRET_NAME = /(^|\/)(\.env(\..*)?|.*\.pem|.*\.key|id_rsa.*|id_ed25519.*|credentials.*|.*secret.*|.*token.*|\.npmrc|\.netrc)$/i;
export const isSecretPath = (p) => SECRET_NAME.test(String(p).replace(/\\/g, "/"));

// Resolve a module URL to its directory without URL.pathname, whose
// leading slash turns C:\... into the bogus C:\C:\... on Windows.
// The explicit windows option exists so Linux CI can regression-test
// the exact Windows file URL shape; production Windows uses the
// native fileURLToPath behaviour with no options.
export function bridgeModuleDir(moduleUrl,
  { windows = process.platform === "win32" } = {}) {
  const filePath = windows && process.platform !== "win32"
    ? fileURLToPath(moduleUrl, { windows: true })
    : fileURLToPath(moduleUrl);
  return (windows ? path.win32 : path).dirname(filePath);
}
// True only for root itself or a descendant. A plain startsWith("..")
// would wrongly refuse an in-root name like "..foo" and is not a
// containment proof on either separator style.
export function isPathWithinRoot(root, candidate, pathApi = path) {
  const rel = pathApi.relative(root, candidate);
  return rel === "" || !(rel === ".." ||
    rel.startsWith(".." + pathApi.sep) || pathApi.isAbsolute(rel));
}
// Pure Windows-semantics resolver (no fs) so drive-letter and
// separator normalization is testable on any OS. C:/ and C:\ roots
// are equivalent; absolute targets must land inside the root;
// drive-relative targets (C:foo) are ambiguous and refused.
export function resolveWindowsInRoot(root, target) {
  const raw = String(target || "");
  if (!raw || raw.includes("\0")) return { error: "path required" };
  if (isSecretPath(raw)) return { error: "refused: secret-like filename" };
  if (/^[a-z]:[^\\/]/i.test(raw))
    return { error: "refused: drive-relative path" };
  const rootAbs = path.win32.resolve(String(root || ""));
  const abs = path.win32.isAbsolute(raw)
    ? path.win32.resolve(raw)
    : path.win32.resolve(rootAbs, raw);
  if (!isPathWithinRoot(rootAbs, abs, path.win32))
    return { error: "refused: path outside configured roots" };
  if (isSecretPath(abs)) return { error: "refused: secret-like filename" };
  return { ok: true, root: rootAbs, path: abs,
    rel: path.win32.relative(rootAbs, abs).replace(/\\/g, "/") };
}

export function validateBridgeConfig(cfg = {}) {
  // path.resolve normalizes C:/... and C:\... to one canonical form.
  const roots = (Array.isArray(cfg.roots) ? cfg.roots : [])
    .map(String).filter(Boolean).map((r) => path.resolve(r));
  if (!roots.length) return { error: "bridge.config.json needs roots[] (project directories)" };
  const scripts = {};
  for (const [name, s] of Object.entries(cfg.scripts || {})) {
    if (!/^[a-z0-9][a-z0-9-_]*$/i.test(name))
      return { error: "script name invalid: " + name };
    if (!s || !Array.isArray(s.argv) || !s.argv.length ||
        !s.argv.every((a) => typeof a === "string" && a && !/[\0\n]/.test(a)))
      return { error: "script " + name + " needs argv[] of plain strings" };
    if (/[;&|`$><]/.test(s.argv.join(" ")))
      return { error: "script " + name + " argv contains shell metacharacters" };
    scripts[name] = { argv: s.argv.slice(0, 12),
      cwd: s.cwd ? String(s.cwd) : null,
      timeoutSec: Math.min(600, Math.max(5, Number(s.timeoutSec || 120))) };
  }
  return { ok: true, config: { roots, scripts,
    clipboard: cfg.clipboard === true,
    api: String(cfg.api || "https://nexus-api.crazzyjadu.workers.dev")
      .replace(/\/$/, ""),
    maxReadBytes: Math.min(1_000_000, Math.max(1024,
      Number(cfg.maxReadBytes || 200_000))) } };
}
// Resolve inside an allowed root. Symlinks are resolved with realpath
// on the deepest existing ancestor, so a symlink escape is refused.
export function resolveInRoots(config, target) {
  const raw = String(target || "");
  if (!raw || raw.includes("\0")) return { error: "path required" };
  if (isSecretPath(raw)) return { error: "refused: secret-like filename" };
  // Drive-relative C:foo depends on a per-drive cwd; never guess it.
  if (/^[a-z]:[^\\/]/i.test(raw))
    return { error: "refused: drive-relative path" };
  for (const root of config.roots) {
    let rootReal;
    try { rootReal = fs.realpathSync(path.resolve(root)); }
    catch { continue; }
    // Absolute targets resolve as themselves and must still land
    // inside a root; relative targets resolve against the root.
    const abs = path.isAbsolute(raw)
      ? path.resolve(raw) : path.resolve(rootReal, raw);
    let probe = abs;
    while (!fs.existsSync(probe) && probe !== path.dirname(probe))
      probe = path.dirname(probe);
    let probeReal;
    try { probeReal = fs.realpathSync(probe); } catch { continue; }
    if (!isPathWithinRoot(rootReal, probeReal)) continue;
    const full = path.join(probeReal, path.relative(probe, abs));
    const relFull = path.relative(rootReal, full);
    if (!isPathWithinRoot(rootReal, full)) continue;
    if (isSecretPath(full)) return { error: "refused: secret-like filename" };
    return { ok: true, root: rootReal, path: full,
      rel: relFull.replace(/\\/g, "/") };
  }
  return { error: "refused: path outside configured roots" };
}
export function canonicalJson(value, depth = 0) {
  if (depth > 8) throw new Error("payload nested too deep");
  if (value === null || typeof value !== "object")
    return JSON.stringify(value ?? null);
  if (Array.isArray(value))
    return "[" + value.map((v) => canonicalJson(v, depth + 1)).join(",") + "]";
  return "{" + Object.keys(value).sort().map((k) =>
    JSON.stringify(k) + ":" + canonicalJson(value[k], depth + 1)).join(",") + "}";
}
export const bridgeDetailHash = (action, payload) =>
  crypto.createHash("sha256")
    .update(action + "\n" + canonicalJson(payload)).digest("hex");
// Validate one bridge tool request against config + approval proof.
// approval = {id, detailHash} issued by NEXUS after owner approval;
// the hash must bind this exact tool+payload or nothing runs.
export function validateBridgeRequest(config, req = {}) {
  const tool = String(req.tool || "");
  if (!BRIDGE_TOOLS.includes(tool))
    return { error: "tool not allowlisted: " + (tool || "(none)") +
      " (allowed: " + BRIDGE_TOOLS.join("|") + ")" };
  const args = req.args && typeof req.args === "object" ? req.args : {};
  for (const k of Object.keys(args))
    if (["command", "shell", "script", "eval", "code"].includes(k) &&
        !(tool === "run_script" && k === "script"))
      return { error: "field not allowed: " + k + " (no arbitrary shell)" };
  const consequential = BRIDGE_CONSEQUENTIAL.includes(tool);
  let preview = { tool };
  if (["fs_read", "fs_list", "fs_write", "git_status", "git_diff"].includes(tool)) {
    const r = resolveInRoots(config, args.path || ".");
    if (r.error) return r;
    preview = { tool, path: r.rel, root: r.root };
    if (tool === "fs_write") {
      const content = String(args.content ?? "");
      if (content.length > 500_000) return { error: "write content too large" };
      preview = { ...preview, chars: content.length,
        head: content.slice(0, 300),
        consequence: "writes this exact content to " + r.rel };
    }
  }
  if (tool === "run_script") {
    const name = String(args.script || "");
    const spec = config.scripts[name];
    if (!spec) return { error: "script not allowlisted in bridge.config.json: " + name };
    preview = { tool, script: name, argv: spec.argv,
      consequence: "runs allowlisted script " + name + " (shell:false)" };
  }
  if (tool === "clipboard_write") {
    if (!config.clipboard) return { error: "clipboard disabled in bridge.config.json" };
    const text = String(args.text ?? "");
    if (!text || text.length > 20000) return { error: "clipboard text 1..20000 chars" };
    preview = { tool, chars: text.length, head: text.slice(0, 200),
      consequence: "copies text to the laptop clipboard" };
  }
  const payload = { tool, args };
  const detailHash = bridgeDetailHash("bridge_tool", payload);
  if (consequential) {
    const a = req.approval || {};
    if (!a.id || a.detailHash !== detailHash)
      return { error: "approval proof required: approvalId + detailHash " +
          "binding this exact tool+payload", needsApproval: true,
        preview, detailHash };
  }
  return { ok: true, tool, args, consequential, preview, detailHash, payload };
}
