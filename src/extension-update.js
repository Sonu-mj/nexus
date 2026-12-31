// Free extension update channel (Rs 0): GitHub Pages hosts the version
// manifest + zip next to the dashboard. Chrome cannot silently replace
// code of an unpacked (developer-mode) extension, and remote code is
// banned by MV3 policy, so the honest mechanism is: extension checks the
// manifest, badges itself, popup offers one-click download + reload
// steps. Most future features ship server-side (job protocol is generic:
// navigate/snapshot/click/type/scroll/extract/gmail_search), so extension
// reloads are needed only for new browser primitives or permissions.
export const EXTENSION_MANIFEST_URL =
  "https://nexus-api.crazzyjadu.workers.dev/extension-version.json";
export const EXTENSION_DOWNLOAD_URL =
  "https://nexus-api.crazzyjadu.workers.dev/chrome-extension/nexus-companion.zip";
export const LATEST_EXTENSION = {
  version: "2.2.0",
  downloadUrl: EXTENSION_DOWNLOAD_URL,
  manifestUrl: EXTENSION_MANIFEST_URL,
  notes: "Visual Cinema v2.2.0: glowing active-tab border, AI cursor, live preview on phone and side panel. Extract zip over same folder, reload unpacked extension; pairing stays.",
};
export function parseVersion(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v || "").trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
export function compareVersions(a, b) {
  const pa = parseVersion(a), pb = parseVersion(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  return 0;
}
// Validate a fetched manifest before trusting it: only our Pages origin,
// only https download on the same origin, plain semver. Anything else is
// ignored (no update prompt from untrusted data).
export function validateUpdateManifest(m) {
  if (!m || typeof m !== "object") return null;
  if (!parseVersion(m.version)) return null;
  let dl;
  try { dl = new URL(String(m.downloadUrl || "")); } catch { return null; }
  if (dl.protocol !== "https:" || !["nexus-api.crazzyjadu.workers.dev","sonu-mj.github.io"].includes(dl.hostname)) return null;
  return { version: String(m.version), downloadUrl: dl.href,
    notes: String(m.notes || "").slice(0, 300),
    releasedAt: String(m.releasedAt || "").slice(0, 40) || null };
}
export function updateStatus(currentVersion, manifest) {
  const clean = validateUpdateManifest(manifest);
  if (!clean || !parseVersion(currentVersion))
    return { current: currentVersion || null, latest: clean?.version || null,
      updateAvailable: false, valid: Boolean(clean && parseVersion(currentVersion)) };
  const cmp = compareVersions(currentVersion, clean.version);
  return { current: currentVersion, latest: clean.version,
    updateAvailable: cmp < 0, downloadUrl: clean.downloadUrl,
    notes: clean.notes, releasedAt: clean.releasedAt, valid: true };
}
export const RELOAD_STEPS = [
  "Click Download update (zip saves to Downloads).",
  "Extract it over the SAME folder the extension was loaded from (replace files). Pairing token is kept.",
  "Open chrome://extensions and click the reload icon on NEXUS Companion.",
  "Open the popup once and tap Save pairing + heartbeat if it asks.",
];
