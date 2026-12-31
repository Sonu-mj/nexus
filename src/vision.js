// Visual intelligence: DOM/accessibility first, authenticated vision model
// fallback. Images are validated, never stored, never sent to crowdsourced
// providers, and sensitive screens pause for the user.
import { VISION_CASES, gradeVision, domFirstDecision } from "./critical.js";
export { VISION_CASES, gradeVision, domFirstDecision };

export const MAX_IMAGE_BYTES = 1500000; // ~1.5MB decoded, free-tier friendly
const TYPES = { "image/png": [0x89,0x50,0x4e,0x47], "image/jpeg": [0xff,0xd8,0xff], "image/webp": null };

export function parseImageDataUrl(s = "") {
  const m = String(s).match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return { ok: false, error: "image must be a base64 data URL (png/jpeg/webp)" };
  const [, mimeType, b64] = m;
  const bytes = Math.floor(b64.length * 3 / 4);
  if (bytes > MAX_IMAGE_BYTES) return { ok: false, error: "image too large: " + bytes + " bytes > " + MAX_IMAGE_BYTES };
  if (bytes < 100) return { ok: false, error: "image too small / empty" };
  // magic-byte check so renamed non-images are refused
  let head = [];
  try { const bin = atob(b64.slice(0, 24)); head = [...bin].map(c => c.charCodeAt(0)); } catch { return { ok: false, error: "invalid base64" }; }
  const magic = TYPES[mimeType];
  if (magic && !magic.every((b, i) => head[i] === b)) return { ok: false, error: "image bytes do not match " + mimeType };
  if (mimeType === "image/webp" && !(head.slice(0,4).map(c=>String.fromCharCode(c)).join("") === "RIFF"))
    return { ok: false, error: "image bytes do not match image/webp" };
  return { ok: true, mimeType, base64: b64, bytes, dataUrl: s };
}

export function sensitiveScreen(text = "") {
  return /password|otp|one[- ]time code|bank|card number|cvv|aadhaar|api key|secret|token/i.test(String(text));
}

// Provider message builders. Returns null for kinds without image support
// in this router (pollinations/aihorde crowdsourced, workersai text path).
export function visionMessages(kind, prompt, image) {
  if (kind === "gemini") return { contents: [{ parts: [{ text: prompt },
    { inlineData: { mimeType: image.mimeType, data: image.base64 } }] }] };
  if (kind === "openai") return [{ role: "user", content: [{ type: "text", text: prompt },
    { type: "image_url", image_url: { url: image.dataUrl } }] }];
  if (kind === "cohere") return [{ role: "user", content: [{ type: "text", text: prompt },
    { type: "image_url", image_url: { url: image.dataUrl } }] }];
  if (kind === "responses") return [{ role: "user", content: [{ type: "input_text", text: prompt },
    { type: "input_image", image_url: image.dataUrl }] }];
  return null;
}
export const VISION_KINDS = ["gemini", "openai", "cohere", "responses"];

export const BENCHMARK_PROMPT =
  "Look at this screenshot and answer all five, labelled:\n" +
  VISION_CASES.map((c, i) => (i + 1) + ". " + c.prompt).join("\n") +
  "\nBe exact with visible text and button labels.";

export function gradeBenchmark(answer = "") {
  const cases = VISION_CASES.map(c => gradeVision(c.id, answer));
  const score = cases.reduce((n, c) => n + c.score, 0) / cases.length;
  return { cases, score: Math.round(score * 1000) / 1000,
    passed: cases.filter(c => c.score === 1).length, total: cases.length };
}

// Decide DOM-first vs vision. forceVision is for the explicit benchmark /
// user image-upload path; sensitive screens always pause.
export function visionPlan({ observation, goal = "", image, forceVision = false, sensitive = false } = {}) {
  const obsText = String(observation?.text || "");
  if (sensitive || sensitiveScreen(obsText))
    return { action: "pause-user", visionNeeded: false, uncertainty: 1,
      note: "sensitive screen detected; paused for user, image not sent to any provider" };
  const dom = domFirstDecision(observation || {}, goal);
  if (!dom.visionNeeded && !forceVision) return { ...dom, action: dom.action, quotaSpent: 0 };
  if (!image) return { action: "request-image", visionNeeded: true, uncertainty: 0.7,
    note: "DOM/accessibility insufficient and no image supplied" };
  return { action: "vision-model", visionNeeded: true, uncertainty: 0.4,
    note: forceVision ? "explicit image upload / benchmark: authenticated vision model, DOM observation kept as context"
                      : "DOM/accessibility insufficient: authenticated vision model fallback" };
}
