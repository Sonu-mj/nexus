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
// One-click updater: always installs into the fixed folder
// %USERPROFILE%\nexus-companion, so the extension ID and pairing
// survive every update (no more wrong-folder extracts / re-pairing).
export const EXTENSION_UPDATER_BAT_URL =
  "https://nexus-api.crazzyjadu.workers.dev/chrome-extension/update-nexus-companion.bat";
export const EXTENSION_UPDATER_PS1_URL =
  "https://nexus-api.crazzyjadu.workers.dev/chrome-extension/update-nexus-companion.ps1";
export const EXTENSION_FIXED_FOLDER = "%USERPROFILE%\\nexus-companion";
export const LATEST_EXTENSION = {
  version: "2.2.1",
  downloadUrl: EXTENSION_DOWNLOAD_URL,
  manifestUrl: EXTENSION_MANIFEST_URL,
  updaterBatUrl: EXTENSION_UPDATER_BAT_URL,
  updaterPs1Url: EXTENSION_UPDATER_PS1_URL,
  fixedFolder: EXTENSION_FIXED_FOLDER,
  notes: "v2.2.1: read_tab tabId type fix (numeric Chrome tab ids accepted). Visual Cinema glowing border, AI cursor, live preview. Update with the one-click updater (fixed folder %USERPROFILE%\\nexus-companion), then reload in chrome://extensions; pairing stays.",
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
  "Download the one-click updater (update-nexus-companion.bat) and double-click it. It installs into the fixed folder %USERPROFILE%\\nexus-companion and verifies the version.",
  "Open chrome://extensions and click the reload icon on NEXUS Companion. Done - pairing stays because the folder never changes.",
  "First time only: Load unpacked once from %USERPROFILE%\\nexus-companion, pair once from My Space > Devices, and never Remove it again.",
];
