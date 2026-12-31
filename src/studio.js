// NEXUS Studio server helpers: Workers AI image generate/edit only.
// Document editing is client-side volatile RAM. Rs 0: shared Neuron
// guard is checked before every AI call; no paid fallback ever.
import { neuronGuard, NEURON_DAILY_LIMIT } from "./telemetry/neurons.js";

export const STUDIO_IMAGE_MODELS = {
  generate: [
    { model: "@cf/black-forest-labs/flux-1-schnell", estNeurons: 172.8,
      status: "pending_live_test" },
    { model: "@cf/bytedance/stable-diffusion-xl-lightning", estNeurons: 120,
      status: "pending_live_test" },
  ],
  edit: [
    { model: "@cf/runwayml/stable-diffusion-v1-5-img2img", estNeurons: 160,
      status: "pending_live_test" },
    { model: "@cf/runwayml/stable-diffusion-v1-5-inpainting", estNeurons: 160,
      status: "pending_live_test" },
  ],
};
export const STUDIO_RATIOS = {
  "1:1": [1024, 1024], "16:9": [1344, 768], "9:16": [768, 1344],
  "4:3": [1152, 864], "3:4": [864, 1152],
};
export const STUDIO_STYLES = ["Photoreal", "Clean UI", "Logo / Icon",
  "Poster", "Illustration", "3D Product"];
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

export function imageMagic(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e &&
      b[3] === 0x47) return { type: "png", mime: "image/png" };
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)
    return { type: "jpeg", mime: "image/jpeg" };
  if (b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...b.slice(8, 12)) === "WEBP")
    return { type: "webp", mime: "image/webp" };
  if (b.length >= 6 && /^GIF8[79]a/.test(String.fromCharCode(...b.slice(0, 6))))
    return { type: "gif", mime: "image/gif" };
  return null;
}
export function decodeBase64Image(value, field = "image") {
  const raw = String(value || "").replace(/^data:image\/[a-z0-9.+-]+;base64,/i, "");
  if (!raw || raw.length > Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 8)
    throw Object.assign(new Error(field + " missing or too large (max 8MB)"),
      { status: 400 });
  let bytes;
  try {
    const bin = atob(raw);
    bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    throw Object.assign(new Error(field + " is not valid base64"), { status: 400 });
  }
  const magic = imageMagic(bytes);
  if (!magic) throw Object.assign(
    new Error(field + " failed magic-byte image validation"), { status: 400 });
  return { bytes, ...magic };
}
export function studioNeuronDecision(usedToday, estNeurons) {
  const before = neuronGuard(Number(usedToday) || 0);
  const projected = neuronGuard((Number(usedToday) || 0) + estNeurons);
  return { ...before, estNeurons, projectedPct: projected.pct,
    allowed: projected.pct < 95,
    reason: projected.pct >= 95
      ? "Workers AI Neuron guard: projected use reaches 95% of the free " +
        NEURON_DAILY_LIMIT + "/day allocation; skipped, no paid fallback"
      : before.warn ? "Workers AI Neuron soft guard: over 80% of free daily allocation"
      : "within free Workers AI Neuron allocation (estimate)" };
}
export function enhanceImagePrompt(prompt, style = "") {
  const p = String(prompt || "").trim().slice(0, 1800);
  const s = STUDIO_STYLES.includes(style) ? style : "";
  return [p, s ? s + " style" : "", "clean composition, sharp detail, " +
    "balanced lighting, no watermark"].filter(Boolean).join(", ");
}
async function outputBytes(out) {
  if (!out) return null;
  if (out instanceof Uint8Array) return out;
  if (out instanceof ArrayBuffer) return new Uint8Array(out);
  if (typeof out === "string") return decodeBase64Image(out).bytes;
  if (typeof out.image === "string") return decodeBase64Image(out.image).bytes;
  if (typeof out.result?.image === "string")
    return decodeBase64Image(out.result.image).bytes;
  if (typeof out.arrayBuffer === "function")
    return new Uint8Array(await out.arrayBuffer());
  if (out instanceof ReadableStream || typeof out.getReader === "function")
    return new Uint8Array(await new Response(out).arrayBuffer());
  return null;
}
function b64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 32768)
    s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
}

/** Generate one image. deps: { usedToday, logUsage } for tests/worker. */
export async function studioGenerateImage(env, body = {}, deps = {}) {
  const prompt = String(body.prompt || "").trim();
  if (!prompt) throw Object.assign(new Error("prompt required"), { status: 400 });
  if (!env?.AI?.run) throw Object.assign(
    new Error("Workers AI binding unavailable; image generation not faked"),
    { status: 503 });
  const ratio = STUDIO_RATIOS[body.ratio] ? body.ratio : "1:1";
  const [width, height] = STUDIO_RATIOS[ratio];
  const styled = enhanceImagePrompt(prompt, body.style);
  const negative = String(body.negativePrompt || "").slice(0, 500);
  // Flux is square-only; non-square starts with SDXL Lightning.
  const order = ratio === "1:1" ? STUDIO_IMAGE_MODELS.generate
    : [...STUDIO_IMAGE_MODELS.generate].reverse();
  const attempts = [];
  for (const entry of order) {
    const decision = studioNeuronDecision(deps.usedToday || 0, entry.estNeurons);
    if (!decision.allowed) {
      attempts.push({ model: entry.model, status: "skipped-neuron-guard" });
      continue;
    }
    const started = Date.now();
    try {
      const input = entry.model.includes("flux-1-schnell")
        ? { prompt: styled.slice(0, 2048), steps: 4 }
        : { prompt: styled, negative_prompt: negative || undefined,
            width, height, num_steps: 8 };
      const bytes = await outputBytes(await env.AI.run(entry.model, input));
      const magic = bytes && imageMagic(bytes);
      if (!magic) throw new Error("model returned non-image bytes");
      const latencyMs = Date.now() - started;
      await deps.logUsage?.({ provider: "cloudflare", model: entry.model,
        taskType: "studio-image-generate", latencyMs,
        estimatedNeurons: entry.estNeurons, status: "ok" });
      return { ok: true, model: entry.model, status: entry.status,
        mime: magic.mime, imageBase64: b64(bytes), ratio, width, height,
        latencyMs, neurons: decision, attempts };
    } catch (e) {
      attempts.push({ model: entry.model, status: "failed",
        error: String(e.message || e).slice(0, 200) });
      await deps.logUsage?.({ provider: "cloudflare", model: entry.model,
        taskType: "studio-image-generate", latencyMs: Date.now() - started,
        estimatedNeurons: 0, status: "failed" }).catch(() => {});
    }
  }
  const guarded = attempts.every((a) => a.status === "skipped-neuron-guard");
  throw Object.assign(new Error(guarded
    ? studioNeuronDecision(deps.usedToday || 0, order[0].estNeurons).reason
    : "Workers AI image generation failed on free models; no paid fallback"),
    { status: guarded ? 429 : 502, attempts });
}

/** Prompt restyle (img2img) or brushed-mask inpainting. */
export async function studioEditImage(env, body = {}, deps = {}) {
  const prompt = String(body.prompt || "").trim();
  if (!prompt) throw Object.assign(new Error("prompt required"), { status: 400 });
  if (!env?.AI?.run) throw Object.assign(
    new Error("Workers AI binding unavailable; AI edit not faked"),
    { status: 503 });
  const image = decodeBase64Image(body.imageBase64 || body.image, "image");
  const mask = body.maskBase64 ? decodeBase64Image(body.maskBase64, "mask") : null;
  const entry = mask ? STUDIO_IMAGE_MODELS.edit[1] : STUDIO_IMAGE_MODELS.edit[0];
  const decision = studioNeuronDecision(deps.usedToday || 0, entry.estNeurons);
  if (!decision.allowed)
    throw Object.assign(new Error(decision.reason), { status: 429 });
  const started = Date.now();
  try {
    const input = { prompt: prompt.slice(0, 1800),
      negative_prompt: String(body.negativePrompt || "").slice(0, 500) || undefined,
      image: [...image.bytes], strength: Math.max(0.1,
        Math.min(1, Number(body.strength) || (mask ? 1 : 0.65))),
      num_steps: 12, guidance: 7.5,
      ...(mask ? { mask: [...mask.bytes] } : {}) };
    const bytes = await outputBytes(await env.AI.run(entry.model, input));
    const magic = bytes && imageMagic(bytes);
    if (!magic) throw new Error("model returned non-image bytes");
    const latencyMs = Date.now() - started;
    await deps.logUsage?.({ provider: "cloudflare", model: entry.model,
      taskType: mask ? "studio-image-inpaint" : "studio-image-edit",
      latencyMs, estimatedNeurons: entry.estNeurons, status: "ok" });
    return { ok: true, model: entry.model, status: entry.status,
      mime: magic.mime, imageBase64: b64(bytes), latencyMs,
      neurons: decision, masked: Boolean(mask) };
  } catch (e) {
    await deps.logUsage?.({ provider: "cloudflare", model: entry.model,
      taskType: "studio-image-edit", latencyMs: Date.now() - started,
      estimatedNeurons: 0, status: "failed" }).catch(() => {});
    throw Object.assign(new Error(
      "Workers AI image edit failed (pending_live_test): " +
      String(e.message || e).slice(0, 200)), { status: e.status || 502 });
  }
}
export function studioStatus(env, usedToday = 0) {
  return { ok: true, workersAiBound: Boolean(env?.AI),
    neurons: neuronGuard(usedToday), models: STUDIO_IMAGE_MODELS,
    ratios: Object.keys(STUDIO_RATIOS), styles: STUDIO_STYLES,
    storage: "volatile RAM + explicit Drive save only",
    note: "image models pending_live_test until owner runs one real test" };
}
