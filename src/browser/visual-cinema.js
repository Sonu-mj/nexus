// Visual Cinema Mode pure logic (Rs 0): telemetry normalization, capture
// throttling, sensitive-screen gate, secret-file blocklist, frame relay
// validation. Frames are volatile RAM only: nothing here persists, and the
// relay validators reject oversized/non-JPEG payloads before fan-out.
export const CAPTURE_MIN_INTERVAL_MS = 1000; // Chrome cap is 2/sec; stay at 1fps
export const FRAME_MAX_WIDTH = 720, FRAME_JPEG_QUALITY = 0.5;
export const FRAME_MAX_BYTES = 160 * 1024; // hard cap, typical 25-50KB
export const BORDER_STATES = { working: "blue", approval: "amber",
  paused: "amber", takeover: "red" };
export const borderStateFor = taskState =>
  BORDER_STATES[taskState] || "blue";

const SECRET_FILE_RE = /(^|\/)(\.env(\..*)?|id_rsa.*|id_ed25519.*|.*\.(pem|key|p12|pfx|keystore)|credentials.*|.*secret.*|.*token.*|\.npmrc|\.netrc)$/i;
export function isSecretFilename(name) {
  return SECRET_FILE_RE.test(String(name || "").trim());
}
export function uploadGate({ fileName, approved } = {}) {
  if (!fileName) return { ok: false, error: "upload_ref needs fileName" };
  if (isSecretFilename(fileName))
    return { ok: false, error: "secret-file blocked: " + fileName, decision: "block" };
  if (approved !== "1" && approved !== true)
    return { ok: false, error: "APPROVAL_REQUIRED", decision: "approval" };
  return { ok: true };
}
const BLOCKED_HOST_RE = /bank|upi|paytm|phonepe|gpay|razorpay|paypal|stripe\.com|checkout|1password|lastpass|bitwarden|dashlane|keepass|accounts\.google\.com|login\.microsoftonline|auth0|okta/i;
export function sensitiveScreenGate({ url = "", sensitivePresent = false,
  captchaPresent = false, paymentPresent = false } = {}) {
  let host = ""; try { host = new URL(url).hostname + new URL(url).pathname; } catch {}
  const reason = BLOCKED_HOST_RE.test(host) ? "blocked banking/UPI/auth/payment domain"
    : captchaPresent ? "CAPTCHA present"
    : paymentPresent ? "payment form present"
    : sensitivePresent ? "password/OTP field present" : null;
  return reason
    ? { capture: false, redacted: true, takeover: true, reason }
    : { capture: true, redacted: false, takeover: false, reason: null };
}
const clamp01 = v => Math.min(1, Math.max(0, Number(v) || 0));
export function normalizeTelemetry(t = {}) {
  const type = ["click", "type", "scroll", "upload", "navigate", "select"]
    .includes(t.type) ? t.type : "click";
  const box = Array.isArray(t.boxNorm) ? t.boxNorm.slice(0, 4).map(clamp01) : null;
  return { type, xNorm: clamp01(t.xNorm), yNorm: clamp01(t.yNorm),
    boxNorm: box && box.length === 4 ? box : null,
    // Label only: never typed text, never secrets.
    label: String(t.label || "").replace(/[\u0000-\u001f]/g, " ").slice(0, 120),
    url: BLOCKED_HOST_RE.test(String(t.url || "")) ? "[blocked]"
      : String(t.url || "").slice(0, 300),
    stepIndex: Math.max(0, Math.floor(Number(t.stepIndex) || 0)),
    frameSeq: Math.max(0, Math.floor(Number(t.frameSeq) || 0)),
    host: BLOCKED_HOST_RE.test(String(t.host || t.url || "")) ? "[blocked]"
      : String(t.host || "").replace(/[^a-z0-9.:-]/gi, "").slice(0, 120),
    error: String(t.error || "").replace(/[\u0000-\u001f]/g, " ").slice(0, 200) || null,
    totalSteps: Math.max(0, Math.floor(Number(t.totalSteps) || 0)),
    redacted: t.redacted === true };
}
// Coalescing throttle: at most one capture per interval; requests inside
// the window collapse into a single trailing capture.
export class CaptureThrottle {
  constructor(minIntervalMs = CAPTURE_MIN_INTERVAL_MS, now = () => Date.now()) {
    this.min = minIntervalMs; this.now = now;
    this.lastAt = -Infinity; this.pending = false; this.captures = 0;
  }
  request() {
    const t = this.now(), wait = this.min - (t - this.lastAt);
    if (wait <= 0) { this.lastAt = t; this.pending = false; this.captures++;
      return { capture: true, waitMs: 0 }; }
    if (this.pending) return { capture: false, waitMs: wait, coalesced: true };
    this.pending = true;
    return { capture: false, waitMs: wait, scheduled: true };
  }
  trailing() { // call after waitMs for a scheduled request
    if (!this.pending) return { capture: false };
    this.pending = false; this.lastAt = this.now(); this.captures++;
    return { capture: true };
  }
}
export function validatePreviewFrame(msg = {}) {
  if (msg.type === "preview-error") {
    const telemetry = normalizeTelemetry({ ...(msg.telemetry || {}),
      error: msg.error || msg.telemetry?.error || "capture failed" });
    return { ok: true, frame: { type: "preview-error", redacted: false,
      image: null, telemetry, error: telemetry.error } };
  }
  if (msg.type !== "preview-frame") return { ok: false, error: "not a frame" };
  const telemetry = normalizeTelemetry(msg.telemetry || {});
  if (msg.redacted === true || telemetry.redacted)
    return { ok: true, frame: { type: "preview-frame", redacted: true,
      image: null, telemetry } }; // blurred placeholder, no pixels leave
  let image = String(msg.image || "");
  if (/^[A-Za-z0-9+/=]+$/.test(image)) image = "data:image/jpeg;base64," + image;
  if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(image))
    return { ok: false, error: "frame must be JPEG data URL" };
  const bytes = Math.floor((image.length - image.indexOf(",") - 1) * 3 / 4);
  if (bytes > FRAME_MAX_BYTES)
    return { ok: false, error: "frame too large: " + bytes + " bytes" };
  return { ok: true, frame: { type: "preview-frame", redacted: false,
    image, telemetry } };
}
export function previewSubscribeGate({ authed, taskActive } = {}) {
  if (!authed) return { ok: false, status: 401, error: "auth required" };
  return { ok: true, streaming: taskActive === true,
    note: taskActive ? "subscribed; frames relay RAM-only via NEXUS_BRAIN"
      : "subscribed; stream starts when a browser task is active and a viewer is present" };
}
