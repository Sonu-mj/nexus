// Frozen thin-shell driver policy (protocolVersion 1). Pure JSON data
// only: the extension applies these values, it never executes them.
// Changing rules here updates every paired extension on next connect,
// with zero extension reload. Rs 0, no remote code (MV3 compliant).
export const DRIVER_PROTOCOL_VERSION = 1;
export const WORKER_ORIGIN = "https://nexus-api.crazzyjadu.workers.dev";
export const FRAME_ANCESTORS_CSP =
  "frame-ancestors 'self' chrome-extension:";
export const DRIVER_PRIMITIVES = ["list_tabs","snapshot_tab","click_ref",
  "type_ref","select_ref","scroll","upload_ref","navigate","wait_for",
  "capture_frame","set_overlay_state","read_diagnostics","go_back"];
export function extensionConfig() {
  return {
    ok: true,
    protocolVersion: DRIVER_PROTOCOL_VERSION,
    minProtocolVersion: 1,
    workerOrigin: WORKER_ORIGIN,
    primitives: [...DRIVER_PRIMITIVES],
    blockedDomains: ["bank","upi","paytm","phonepe","gpay","razorpay",
      "paypal","stripe.com","checkout","1password","lastpass","bitwarden",
      "dashlane","keepass","accounts.google.com","login.microsoftonline",
      "auth0","okta","console.aws","console.cloud.google","portal.azure"],
    sensitiveInputPatterns: ["password","otp","one-time-code","captcha",
      "card-number","cvv","upi-pin"],
    frameCaptureFps: 1,
    maxSnapshotTokens: 4000,
    overlayLabels: { working: "NEXUS working", approval: "Waiting for approval",
      takeover: "Take over needed", paused: "Paused" },
    badge: "Driver v1 · Cloud Live",
  };
}
// Validate a config payload before the extension trusts it: plain data,
// bounded sizes, exact worker origin. Returns null on anything odd.
export function validateExtensionConfig(c) {
  if (!c || typeof c !== "object" || Array.isArray(c)) return null;
  if (c.workerOrigin !== WORKER_ORIGIN) return null;
  if (!Number.isInteger(c.protocolVersion) || c.protocolVersion < 1) return null;
  if (!Number.isInteger(c.minProtocolVersion) || c.minProtocolVersion < 1) return null;
  const strs = (v, max) => Array.isArray(v) && v.length <= max &&
    v.every(x => typeof x === "string" && x.length <= 80);
  if (!strs(c.blockedDomains, 100) || !strs(c.sensitiveInputPatterns, 50)) return null;
  if (!(c.frameCaptureFps >= 0.1 && c.frameCaptureFps <= 2)) return null;
  if (!(c.maxSnapshotTokens >= 500 && c.maxSnapshotTokens <= 20000)) return null;
  return c;
}
export const driverCompatible = (driverVersion, config) =>
  Number.isInteger(driverVersion) && !!validateExtensionConfig(config) &&
  driverVersion >= config.minProtocolVersion;
