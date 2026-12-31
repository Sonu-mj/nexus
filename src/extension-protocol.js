// Stable MV3 execution layer contract (Rs 0). Planning, reasoning,
// workflows, model selection, site parameters, memory and orchestration
// live in the cloud backend. The extension only executes predefined,
// locally packaged actions from strictly validated JSON commands.
// No remote JavaScript, no eval, no arbitrary scripts, no disguised
// remote-code interpreter: unknown actions/fields are rejected.
export const PROTOCOL_VERSION = 2;
export const MIN_PROTOCOL_VERSION = 0; // protocol 0 = pre-1.4 heartbeat
export const ACTION_LIBRARY_VERSION = "2.2.1";
// action -> {capability, consequential, fields:{name:[type,maxLen,required]}}
export const ACTION_LIBRARY = {
  snapshot: { capability: "accessibility", consequential: false, since: "1.0.0", fields: {} },
  extract: { capability: "dom", consequential: false, since: "1.0.0", fields: {} },
  scroll: { capability: "scroll", consequential: false, since: "1.0.0", fields: {} },
  click: { capability: "click", consequential: true, since: "1.0.0",
    fields: { selector: ["string", 200, true] } },
  type: { capability: "type", consequential: true, since: "1.0.0",
    fields: { selector: ["string", 200, true], text: ["string", 1000, true] } },
  navigate: { capability: "navigate", consequential: true, since: "1.0.0",
    fields: { url: ["string", 500, true] } },
  gmail_search: { capability: "extract", consequential: false, readOnly: true,
    approvalRequired: true, since: "1.4.1", fields: { query: ["string", 100, true] } },
  // Phase 4 protocol v2 Set-of-Mark: numeric tags on visible
  // interactive elements, compact map back, click/type by index.
  // Input values are never extracted; password fields excluded.
  som_snapshot: { capability: "dom", consequential: false, readOnly: true,
    since: "2.0.0", fields: {} },
  som_click: { capability: "click", consequential: true, since: "2.0.0",
    fields: { index: ["number", 4, true] } },
  som_type: { capability: "type", consequential: true, since: "2.0.0",
    fields: { index: ["number", 4, true], text: ["string", 1000, true] } },
  // Auto-Browse v2.1: multi-tab read + epoch-fenced ref actions.
  list_tabs: { capability: "dom", consequential: false, readOnly: true, since: "2.1.0", fields: {} },
  read_tab: { capability: "dom", consequential: false, readOnly: true, since: "2.1.0",
    fields: { tabId: ["number", 12, false] } },
  read_multiple_tabs: { capability: "dom", consequential: false, readOnly: true, since: "2.1.0",
    fields: { tabIds: ["string", 200, true] } },
  click_ref: { capability: "click", consequential: true, since: "2.1.0",
    fields: { ref: ["string", 10, true], tabId: ["number", 12, false],
      urlHash: ["string", 20, false], domEpoch: ["string", 40, false],
      approved: ["string", 2, false] } },
  type_ref: { capability: "type", consequential: true, since: "2.1.0",
    fields: { ref: ["string", 10, true], text: ["string", 1000, true],
      tabId: ["number", 12, false], urlHash: ["string", 20, false],
      domEpoch: ["string", 40, false], approved: ["string", 2, false] } },
  select_ref: { capability: "type", consequential: true, since: "2.1.0",
    fields: { ref: ["string", 10, true], value: ["string", 200, true],
      tabId: ["number", 12, false], urlHash: ["string", 20, false],
      domEpoch: ["string", 40, false], approved: ["string", 2, false] } },
  wait_for: { capability: "dom", consequential: false, readOnly: true, since: "2.1.0",
    fields: { text: ["string", 200, true], tabId: ["number", 12, false] } },
  screenshot_tab: { capability: "screenshot", consequential: false, readOnly: true, since: "2.1.0",
    fields: { tabId: ["number", 12, false] } },
  read_page_diagnostics: { capability: "dom", consequential: false, readOnly: true, since: "2.1.0",
    fields: { tabId: ["number", 12, false] } },
  // Visual Cinema v2.2: approval-gated upload + smooth scroll telemetry.
  upload_ref: { capability: "type", consequential: true, approvalRequired: true, since: "2.2.0",
    fields: { ref: ["string", 10, true], fileName: ["string", 200, true],
      fileType: ["string", 100, false], fileDataUrl: ["string", 8388608, true],
      tabId: ["number", 12, false], urlHash: ["string", 20, false],
      domEpoch: ["string", 40, false], approved: ["string", 2, false] } },
  scroll_ref: { capability: "scroll", consequential: false, readOnly: true, since: "2.2.0",
    fields: { direction: ["string", 10, false], tabId: ["number", 12, false] } },
  set_overlay_state: { capability: "dom", consequential: false, readOnly: true, since: "2.2.0",
    fields: { state: ["string", 20, true], label: ["string", 120, false],
      tabId: ["number", 12, false] } },
};
export const SUPPORTED_ACTIONS = Object.keys(ACTION_LIBRARY);
// Actions an older build can run, inferred from its version when the
// heartbeat predates protocol reporting (backward compatibility).
export function actionsForVersion(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version || ""));
  if (!m) return ["snapshot", "extract", "scroll", "click", "type", "navigate"];
  const v = m.slice(1).map(Number);
  return SUPPORTED_ACTIONS.filter((a) => {
    const s = ACTION_LIBRARY[a].since.split(".").map(Number);
    return v[0] > s[0] || (v[0] === s[0] && (v[1] > s[1] || (v[1] === s[1] && v[2] >= s[2])));
  });
}
const FORBIDDEN_KEYS = ["script", "code", "eval", "function", "html", "selectorAll"];
// Strict command validation shared by server (queue time) and extension
// (execute time, mirrored there). Only allowlisted fields, plain types.
export function validateCommand(cmd = {}) {
  if (!cmd || typeof cmd !== "object" || Array.isArray(cmd))
    return { error: "command must be a JSON object" };
  const action = String(cmd.action || "");
  const spec = ACTION_LIBRARY[action];
  if (!spec) return { error: "unsupported action: " + (action || "(none)") +
    " (predefined actions only: " + SUPPORTED_ACTIONS.join("|") + ")" };
  const payload = cmd.payload && typeof cmd.payload === "object" && !Array.isArray(cmd.payload)
    ? cmd.payload : {};
  for (const k of Object.keys(payload)) {
    if (FORBIDDEN_KEYS.includes(k) || !(k in spec.fields))
      return { error: "field not allowed for " + action + ": " + k };
  }
  const clean = {};
  for (const [name, [type, maxLen, required]] of Object.entries(spec.fields)) {
    let v = payload[name];
    // Chrome tab ids are numbers; some clients send them as numeric
    // strings (or tabIds as an array). Normalize at the boundary so
    // job creation and extension execution agree on one type.
    if (name === "tabId" && typeof v === "string" && /^\d+$/.test(v)) v = Number(v);
    if (name === "tabIds" && Array.isArray(v)) v = v.map((x) => String(x)).join(",");
    if (v == null || v === "") {
      if (required) return { error: action + " needs " + name };
      clean[name] = null; continue;
    }
    if (typeof v !== type) return { error: action + "." + name + " must be " + type };
    if (type === "number" && name === "index" && (!Number.isInteger(v) || v < 1 || v > 60))
      return { error: action + "." + name + " must be an integer 1..60" };
    if (type === "number" && name !== "index" && (!Number.isInteger(v) || v < 0))
      return { error: action + "." + name + " must be a non-negative integer" };
    if (String(v).length > maxLen) return { error: action + "." + name + " too long" };
    clean[name] = v;
  }
  if (/password|otp|cvv|card|bank/i.test(clean.selector || ""))
    return { error: "refused: sensitive field selector" };
  return { ok: true, action, payload: clean, capability: spec.capability,
    consequential: spec.consequential, approvalRequired: Boolean(spec.consequential || spec.approvalRequired) };
}
// Normalize a device heartbeat: extension/protocol versions, supported
// actions, granted + pending optional permissions. Legacy heartbeats
// (version only) stay compatible via actionsForVersion.
export function normalizeHeartbeat(body = {}) {
  const ver = /^\d+\.\d+\.\d+$/.test(String(body.extensionVersion || ""))
    ? String(body.extensionVersion) : null;
  const proto = Number.isInteger(body.protocolVersion) ? body.protocolVersion : 0;
  const actions = Array.isArray(body.supportedActions)
    ? [...new Set(body.supportedActions.map(String).filter((a) => ACTION_LIBRARY[a]))]
    : actionsForVersion(ver);
  const cleanPerms = (x) => Array.isArray(x)
    ? [...new Set(x.map(String).filter((p) => /^[a-zA-Z]+$/.test(p)))].slice(0, 20) : [];
  return { extensionVersion: ver, protocolVersion: proto,
    supportedActions: actions, grantedPermissions: cleanPerms(body.grantedPermissions),
    pendingPermissions: cleanPerms(body.pendingPermissions),
    actionLibraryVersion: /^\d+\.\d+\.\d+$/.test(String(body.actionLibraryVersion || ""))
      ? String(body.actionLibraryVersion) : null };
}
// Can this device run this job? Unsupported jobs stay queued with a clear
// update-required explanation; they are never assigned or dropped.
export function jobCompatibility(device = {}, job = {}) {
  // No version ever reported (paired before first heartbeat): legacy
  // trust so existing devices keep working; once a version/heartbeat
  // is reported, compatibility is enforced strictly.
  if (!device.extensionVersion && !device.supportedActions?.length)
    return { compatible: true, updateRequired: false,
      reason: "legacy device, no version reported yet" };
  const actions = device.supportedActions?.length
    ? device.supportedActions : actionsForVersion(device.extensionVersion);
  if (!ACTION_LIBRARY[job.action])
    return { compatible: false, updateRequired: false,
      reason: "unknown action " + job.action + "; rejected, no extension can run it" };
  if (job.action === "gmail_search" && device.extensionVersion &&
      !actionsForVersion(device.extensionVersion).includes("gmail_search"))
    return { compatible: false, updateRequired: true,
      reason: "extension v" + device.extensionVersion + " lacks Gmail host permission; update to v1.4.1+, job stays queued (not claimed/retried)" };
  if (!actions.includes(job.action))
    return { compatible: false, updateRequired: true,
      reason: "extension v" + (device.extensionVersion || "unknown") +
        " does not support " + job.action + " (needs v" +
        ACTION_LIBRARY[job.action].since + "+); job stays queued until you update the extension" };
  const proto = device.protocolVersion ?? 0;
  if (proto < MIN_PROTOCOL_VERSION)
    return { compatible: false, updateRequired: true,
      reason: "protocol " + proto + " below minimum " + MIN_PROTOCOL_VERSION };
  return { compatible: true, updateRequired: false, reason: "compatible" };
}
// Cloud-only vs extension-required change classification for dashboard/docs.
export function classifyChange(change = {}) {
  const kind = String(change.kind || "");
  if (["workflow", "model", "planning", "reasoning", "memory", "site-parameters",
       "orchestration", "prompt", "provider"].includes(kind))
    return { layer: "cloud-only", extensionUpdateRequired: false,
      note: "ships from the backend; no Chrome reload" };
  if (["new-action", "permission", "browser-primitive", "manifest"].includes(kind))
    return { layer: "extension", extensionUpdateRequired: true,
      note: "new locally packaged primitive/permission; verified updater + explicit reload" };
  return { layer: "unknown", extensionUpdateRequired: true,
    note: "unclassified: treat as extension-required until reviewed" };
}
// Pairing storage migration: backward compatible, NEVER overwrites the
// revocable device credential or api origin during code updates.
export const STORAGE_SCHEMA_VERSION = 2;
export function migrateStorage(stored = {}) {
  const out = { ...stored };
  const from = Number(stored.schemaVersion || 1);
  if (from < 2) { // v1 {api,token} -> v2 adds metadata only
    out.schemaVersion = 2;
    out.pairedAt = stored.pairedAt || null;
    out.updateInfo = stored.updateInfo || null;
  }
  out.api = stored.api; out.token = stored.token; // credentials untouched
  return { storage: out, migrated: from < STORAGE_SCHEMA_VERSION,
    credentialsPreserved: out.token === stored.token && out.api === stored.api };
}
// --- Verified release channel (updater) ---
export const RELEASE_CHANNEL_ORIGIN = "https://nexus-api.crazzyjadu.workers.dev";
export const RELEASE_ROLLBACK_ORIGIN = "https://sonu-mj.github.io";
export const EXPECTED_RELEASE_FILES = ["manifest.json", "background.js",
  "popup.html", "popup.js", "sidepanel.html", "sidepanel-host.js", "README.md",
  "content/visual-overlay.js"];
export function validateArchivePaths(entries = []) {
  for (const e of entries) {
    const p = String(e).replace(/\\/g, "/");
    if (p.startsWith("/") || /^[a-zA-Z]:/.test(p) || p.split("/").includes(".."))
      return { ok: false, error: "unsafe archive path: " + e };
    if (!EXPECTED_RELEASE_FILES.includes(p))
      return { ok: false, error: "unexpected file in release: " + e };
  }
  for (const f of EXPECTED_RELEASE_FILES)
    if (!entries.map((e) => String(e).replace(/\\/g, "/")).includes(f))
      return { ok: false, error: "release missing file: " + f };
  return { ok: true };
}
export function permissionDiff(installed = {}, next = {}) {
  const all = (m) => [...(m.permissions || []), ...(m.optional_permissions || []),
    ...(m.host_permissions || []), ...(m.optional_host_permissions || [])];
  const a = new Set(all(installed)), b = new Set(all(next));
  return { added: [...b].filter((p) => !a.has(p)),
    removed: [...a].filter((p) => !b.has(p)),
    optionalAdded: (next.optional_permissions || []).filter(
      (p) => !(installed.optional_permissions || []).includes(p)) };
}
// Canonical string that release metadata signature covers. Updater (PS)
// and signer (node) must produce byte-identical text.
export function releaseCanonical(m = {}) {
  return ["nexus-extension-release", m.version, m.sha256,
    (m.files || []).slice().sort().join(","),
    (m.permissions || []).slice().sort().join(","),
    (m.optionalPermissions || []).slice().sort().join(","),
    m.downloadUrl].join("\n");
}
export async function verifyRelease(manifest, { publicKeyJwk, sha256Hex } = {}) {
  if (!manifest || !/^\d+\.\d+\.\d+$/.test(String(manifest.version || "")))
    return { ok: false, error: "bad release version" };
  let dl; try { dl = new URL(String(manifest.downloadUrl || "")); } catch { dl = null; }
  if (!dl || dl.protocol !== "https:" || ![RELEASE_CHANNEL_ORIGIN, RELEASE_ROLLBACK_ORIGIN].includes(dl.origin))
    return { ok: false, error: "untrusted release origin" };
  if (!/^[0-9a-f]{64}$/.test(String(manifest.sha256 || "")))
    return { ok: false, error: "release sha256 missing" };
  if (sha256Hex && sha256Hex !== manifest.sha256)
    return { ok: false, error: "sha256 mismatch: tampered or corrupted release" };
  const paths = validateArchivePaths(manifest.files || []);
  if (!paths.ok) return paths;
  if (!manifest.signature || !publicKeyJwk)
    return { ok: false, error: "signed release metadata required" };
  try {
    const key = await crypto.subtle.importKey("jwk", publicKeyJwk,
      { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const sig = Uint8Array.from(atob(manifest.signature), (c) => c.charCodeAt(0));
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" },
      key, sig, new TextEncoder().encode(releaseCanonical(manifest)));
    return ok ? { ok: true } : { ok: false, error: "signature invalid: untrusted release" };
  } catch (e) { return { ok: false, error: "signature check failed: " + e.message }; }
}
// Updater journal state machine: interrupted updates recover to either
// the staged new version or the preserved previous version. Rollback
// restores code files only; revoked credentials are never restored
// (credentials live in chrome.storage.local, outside the directory).
export function updaterRecovery(journal = {}) {
  const stage = journal.stage || "none";
  if (stage === "copying" || stage === "staged")
    return { action: journal.backupVersion ? "offer-rollback-or-complete" : "complete-from-stage",
      recoverable: true, credentialsTouched: false,
      note: "interrupted update detected; previous version preserved at backup, pairing untouched" };
  if (stage === "awaiting-reload")
    return { action: "verify-after-reload", recoverable: true, credentialsTouched: false,
      note: "files updated; explicit Chrome reload + heartbeat verification still pending" };
  if (stage === "verified")
    return { action: "none", recoverable: true, credentialsTouched: false,
      note: "update verified: same identity, pairing and heartbeat" };
  return { action: "none", recoverable: true, credentialsTouched: false, note: "no update in progress" };
}
export function rollbackPlan(journal = {}) {
  if (!journal.backupVersion)
    return { ok: false, error: "no preserved previous version to roll back to" };
  return { ok: true, restoreVersion: journal.backupVersion, filesOnly: true,
    restoreCredentials: false,
    note: "restores verified code files only; device credential in chrome.storage.local is not touched, revoked credentials stay revoked" };
}
