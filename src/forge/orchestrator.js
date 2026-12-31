// FORGE 5-stage orchestrator pure logic: Explore&Plan -> Maker ->
// deterministic stop-hook -> cross-family Checker -> Human Approval.
// Never auto-merge/push main; approval sheet is the only gate.
import { modelFamily, pickCritic } from "../accuracy.js";
export const FORGE_STAGES = ["explore_plan", "maker", "stop_hook",
  "checker", "approval"];
export const FORGE_MAX_REPAIRS = 4;
export const FORGE_FILE_RE = /\.(html|css|js|svg|json|md)$/i;
export const forgeSecretPath = (p) =>
  /(^|\/)(\.env(\..*)?|.*\.pem|.*\.key|id_rsa.*|credentials.*)$/i
    .test(String(p).replace(/\\/g, "/")) ||
  String(p).includes("..");

export function validateForgeFiles(files = []) {
  const out = [];
  for (const f of files.slice(0, 20)) {
    const name = String(f.name || "").replace(/\\/g, "/");
    if (!name || forgeSecretPath(name) || !FORGE_FILE_RE.test(name))
      return { error: "refused file: " + (name || "(none)") +
        " (HTML/CSS/JS/SVG/JSON/MD only, no secrets/traversal)" };
    const content = String(f.content ?? "");
    if (content.length > 200000)
      return { error: "file too large: " + name };
    out.push({ name, content });
  }
  if (!out.length) return { error: "no files" };
  return { ok: true, files: out };
}
// Sandbox harness: captures errors via postMessage. Iframe must use
// sandbox="allow-scripts" only (no same-origin/top-nav/popups).
export function sandboxHarness(files = []) {
  const html = files.find(f => f.name.endsWith(".html"))?.content ||
    "<!doctype html><html><body><div id=app></div></body></html>";
  const css = files.filter(f => f.name.endsWith(".css"))
    .map(f => f.content).join("\n");
  const js = files.filter(f => f.name.endsWith(".js"))
    .map(f => f.content).join("\n");
  const capture = `<script>
window.onerror=function(m){parent.postMessage({type:"forge-error",message:String(m)},"*")};
window.addEventListener("unhandledrejection",function(e){parent.postMessage({type:"forge-error",message:String(e.reason)},"*")});
var _e=console.error;console.error=function(){parent.postMessage({type:"forge-error",message:[].join.call(arguments," ")},"*");_e.apply(console,arguments)};
window.addEventListener("load",function(){parent.postMessage({type:"forge-ready",title:document.title,bodyChars:document.body.innerHTML.length},"*")});
</script>`;
  return html.replace(/<\/head>/i, `<style>${css}</style></head>`)
    .replace(/<\/body>/i, capture + `<script>${js}<\/script></body>`);
}
export const SANDBOX_ATTRS = "allow-scripts";
// Deterministic stop-hook: JS syntax parse + secret scan + sandbox
// errors. Real tests run via bridge cmd_run when laptop online.
export function stopHook(files = [], sandboxErrors = []) {
  const failures = [];
  for (const f of files) {
    if (f.name.endsWith(".js")) {
      try { new Function(f.content); }
      catch (e) { failures.push(f.name + " syntax: " + e.message); }
    }
    if (/sk-[A-Za-z0-9]{16,}|AIza[A-Za-z0-9_-]{16,}|BEGIN .*PRIVATE KEY/
      .test(f.content))
      failures.push(f.name + " secret-like content refused");
  }
  for (const e of sandboxErrors.slice(0, 5))
    failures.push("sandbox: " + String(e).slice(0, 200));
  return { ok: failures.length === 0, failures };
}
export function forgePlan(prompt) {
  return { stage: "explore_plan", readOnly: true,
    checklist: ["Read AGENTS/tree (read-only)", "Plan files",
      "Maker generates/patches", "Stop-hook syntax+secret+sandbox",
      "Cross-family checker reviews diff/tests",
      "Human approval sheet: Diff+Preview+Evidence"],
    prompt: String(prompt || "").slice(0, 500) };
}
export function pickChecker(maker, ranked = []) {
  const checker = pickCritic(ranked, maker);
  return checker && modelFamily(checker.provider, checker.model) !==
    modelFamily(maker.provider, maker.model) ? checker : null;
}
// Repair loop with circuit breaker: max 4, honest partial after.
export async function forgeRepairLoop({ files, sandboxErrors = [],
  repair }) {
  let current = files, errors = sandboxErrors;
  for (let i = 0; i <= FORGE_MAX_REPAIRS; i++) {
    const hook = stopHook(current, errors);
    if (hook.ok) return { ok: true, files: current, iterations: i,
      evidence: "stop-hook passed" };
    if (i === FORGE_MAX_REPAIRS)
      return { ok: false, partial: true, files: current,
        iterations: i, failures: hook.failures,
        evidence: "circuit breaker: honest partial after " +
          FORGE_MAX_REPAIRS + " repairs" };
    const fixed = await repair(current, hook.failures, i + 1);
    if (!fixed?.files) return { ok: false, partial: true,
      files: current, iterations: i, failures: hook.failures };
    current = fixed.files; errors = fixed.sandboxErrors || [];
  }
}
export function approvalSheet({ project, files, hook, checker }) {
  return { stage: "approval", projectId: project?.id || null,
    diff: files.map(f => f.name + " (" + f.content.length + " chars)"),
    preview: "sandboxed iframe preview",
    evidence: hook?.ok ? "stop-hook passed" : "partial: " +
      (hook?.failures || []).join("; "),
    checker: checker ? checker.provider + "/" + checker.model : null,
    actions: ["Approve & Commit/Merge", "Export ZIP",
      "Discard & Cleanup"],
    autoMerge: false,
    note: "Never auto-merge/push main without owner tap." };
}
// Pure-JS stored ZIP (no compression dependency).
const CRC_TABLE = (() => { const t = [];
  for (let n = 0; n < 256; n++) { let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0; } return t; })();
const crc32 = (bytes) => { let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0; };
export function zipFiles(files = []) {
  const enc = new TextEncoder(), chunks = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = enc.encode(f.content);
    const crc = crc32(data);
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true);
    head.setUint32(14, crc, true);
    head.setUint32(18, data.length, true);
    head.setUint32(22, data.length, true);
    head.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(head.buffer), name, data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true); cen.setUint32(16, crc, true);
    cen.setUint32(20, data.length, true);
    cen.setUint32(24, data.length, true);
    cen.setUint16(28, name.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const cenSize = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cenSize, true); end.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, new Uint8Array(end.buffer)],
    { type: "application/zip" });
}
