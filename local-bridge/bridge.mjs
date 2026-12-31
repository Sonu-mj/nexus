#!/usr/bin/env node
// NEXUS local companion bridge (optional, Rs 0, zero dependencies).
// Outbound only: WebSocket to NEXUS_BRAIN as a wake-up signal plus
// the existing lease/idempotent HTTP device-job protocol for claim
// and result. Same revocable hash-only device pairing as the Chrome
// extension; token stays in bridge.token.json (chmod 600, gitignored).
// Allowlist only: configured roots + named argv scripts, shell:false.
import fs from "node:fs";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import { validateBridgeConfig, validateBridgeRequest, resolveInRoots,
  bridgeModuleDir } from "./bridge-lib.js";

// fileURLToPath via bridgeModuleDir: URL.pathname yields /C:/... on
// Windows and path.join then produced C:\C:\... (ENOENT).
const here = bridgeModuleDir(import.meta.url);
const cfgPath = path.resolve(process.env.NEXUS_BRIDGE_CONFIG ||
  path.join(here, "bridge.config.json"));
const tokenPath = path.join(here, "bridge.token.json");
const raw = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
const v = validateBridgeConfig(raw);
if (v.error) { console.error("config error:", v.error); process.exit(1); }
const config = v.config;

async function api(pathname, body, token) {
  const r = await fetch(config.api + pathname, { method: "POST",
    headers: { "content-type": "application/json",
      ...(token ? { authorization: "Bearer " + token } : {}) },
    body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("server " + r.status + ": " + (j.error || "failed"));
  return j;
}
async function pair(adminToken) {
  const j = await api("/api/devices",
    { name: "Local bridge", kind: "local-bridge", capabilities: ["bridge"] },
    adminToken);
  fs.writeFileSync(tokenPath, JSON.stringify(
    { deviceId: j.device.id, token: j.deviceToken }, null, 2),
    { mode: 0o600 });
  console.log("paired device", j.device.id, "- token saved locally only");
}
function loadToken() {
  try { return JSON.parse(fs.readFileSync(tokenPath, "utf8")).token; }
  catch { return null; }
}
const run = (argv, cwd, timeoutSec) => new Promise((resolve) => {
  const child = spawn(argv[0], argv.slice(1),
    { cwd, shell: false, timeout: timeoutSec * 1000,
      env: { PATH: process.env.PATH, HOME: process.env.HOME,
        LANG: process.env.LANG || "C.UTF-8" } });
  let out = "", err = "";
  child.stdout.on("data", (d) => { out = (out + d).slice(-20000); });
  child.stderr.on("data", (d) => { err = (err + d).slice(-5000); });
  child.on("error", (e) => resolve({ ok: false, error: e.message }));
  child.on("close", (code) => resolve({ ok: code === 0, code, out, err }));
});
async function execute(req) {
  const check = validateBridgeRequest(config, req);
  if (check.error) return { ok: false, error: check.error,
    needsApproval: Boolean(check.needsApproval),
    preview: check.preview, detailHash: check.detailHash };
  const { tool, args } = check;
  if (tool === "fs_read") {
    const r = resolveInRoots(config, args.path);
    const buf = fs.readFileSync(r.path);
    return { ok: true, path: r.rel, truncated: buf.length > config.maxReadBytes,
      content: buf.subarray(0, config.maxReadBytes).toString("utf8") };
  }
  if (tool === "fs_list") {
    const r = resolveInRoots(config, args.path || ".");
    return { ok: true, path: r.rel, entries: fs.readdirSync(r.path,
      { withFileTypes: true }).slice(0, 200)
      .map((e) => ({ name: e.name, dir: e.isDirectory() })) };
  }
  if (tool === "fs_write") {
    const r = resolveInRoots(config, args.path);
    fs.mkdirSync(path.dirname(r.path), { recursive: true });
    fs.writeFileSync(r.path, String(args.content ?? ""));
    return { ok: true, path: r.rel, chars: String(args.content ?? "").length };
  }
  if (tool === "git_status" || tool === "git_diff") {
    const r = resolveInRoots(config, args.path || ".");
    const argv = tool === "git_status"
      ? ["git", "status", "--porcelain=v1", "-b"]
      : ["git", "diff", "--stat"];
    return run(argv, fs.statSync(r.path).isDirectory() ? r.path
      : path.dirname(r.path), 30);
  }
  if (tool === "run_script") {
    const spec = config.scripts[args.script];
    const cwd = spec.cwd ? resolveInRoots(config, spec.cwd).path
      : config.roots[0];
    return run(spec.argv, cwd, spec.timeoutSec);
  }
  if (tool === "clipboard_write") {
    const toolCmd = process.platform === "win32" ? ["clip"]
      : process.platform === "darwin" ? ["pbcopy"] : ["xclip", "-selection", "clipboard"];
    return new Promise((resolve) => {
      const child = execFile(toolCmd[0], toolCmd.slice(1),
        { shell: false, timeout: 10000 },
        (e) => resolve(e ? { ok: false, error: e.message } : { ok: true }));
      child.stdin.end(String(args.text));
    });
  }
  return { ok: false, error: "unhandled tool" };
}
let polling = false;
async function pollOnce(token) {
  if (polling) return; polling = true;
  try {
    await api("/api/devices/heartbeat",
      { extensionVersion: null, protocolVersion: 2,
        supportedActions: ["bridge_tool"] }, token).catch(() => {});
    const { job } = await api("/api/devices/jobs/poll", {}, token);
    if (!job) return;
    const result = job.action === "bridge_tool"
      ? await execute(job.payload || {})
      : { ok: false, error: "bridge only runs bridge_tool jobs" };
    await api("/api/devices/jobs/" + job.id + "/result",
      { ok: result.ok, detail: JSON.stringify(result).slice(0, 4000),
        error: result.ok ? null : result.error }, token);
  } catch { /* offline: jobs stay queued in D1 */ }
  finally { polling = false; }
}
async function main() {
  if (process.argv[2] === "pair") {
    const admin = process.env.NEXUS_ADMIN_TOKEN;
    if (!admin) { console.error(
      "set NEXUS_ADMIN_TOKEN env for pairing only (never commit it)"); process.exit(1); }
    return pair(admin);
  }
  const token = loadToken();
  if (!token) { console.error("not paired: run `node bridge.mjs pair` once"); process.exit(1); }
  console.log("bridge online: roots", config.roots.join(", "),
    "scripts", Object.keys(config.scripts).join(",") || "(none)");
  // Wake-up WebSocket to NEXUS_BRAIN (receive-only signal; claim and
  // result stay on authenticated HTTP with lease + idempotency).
  try {
    const wsUrl = config.api.replace(/^http/, "ws") + "/api/brain/ws";
    const ws = new WebSocket(wsUrl,
      { headers: { authorization: "Bearer " + token } });
    ws.onmessage = () => pollOnce(token);
    ws.onerror = () => {};
  } catch { /* polling fallback below */ }
  setInterval(() => pollOnce(token), 30000);
  pollOnce(token);
}
main();
