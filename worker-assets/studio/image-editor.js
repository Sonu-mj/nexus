// studio/image-editor.js — pure-JS image editor state engine (browser + Node).
// No CDN, no localStorage.
//
// State is plain serializable data; every edit returns a NEW state and pushes
// the previous edit-state onto history (undo/redo). Pixel work is available
// headlessly on RGBA buffers (filters, blur, crop/resize/rotate/flip), and in
// the browser renderToCanvas()/exportImage() draw through a canvas. Canvas
// access is injectable so tests can mock it.

import {
  clamp, round, uid, deepClone, toBytes, bytesToText, parseColor, colorToHex,
  bytesToBase64, parseDataUrl,
} from './common.js';

export class ImageError extends Error {
  constructor(message) { super(message); this.name = 'ImageError'; }
}

export const DEFAULT_FILTERS = Object.freeze({
  brightness: 100,   // percent, 100 = unchanged
  contrast: 100,     // percent
  saturation: 100,   // percent
  hue: 0,            // degrees -180..180
  grayscale: 0,      // percent 0..100
  sepia: 0,          // percent 0..100
  invert: 0,         // percent 0..100
  blur: 0,           // px radius
  opacity: 100,      // percent
  sharpen: 0,        // percent 0..100 (pixel path only)
});

export const FILTER_PRESETS = {
  none: {},
  vivid: { saturation: 140, contrast: 112, brightness: 104 },
  mono: { grayscale: 100, contrast: 110 },
  warm: { sepia: 35, saturation: 115, brightness: 105 },
  cool: { hue: -12, saturation: 110, brightness: 102 },
  fade: { contrast: 82, brightness: 112, saturation: 78 },
  noir: { grayscale: 100, contrast: 135, brightness: 94 },
  soft: { blur: 1.5, brightness: 106, saturation: 92 },
};

function editStateOf(state) {
  const { history, ...rest } = state;
  return deepClone(rest);
}

export function createImageState({
  width, height, src = null, name = 'image', mime = 'image/png', metadata = {},
} = {}) {
  if (!width || !height) throw new ImageError('createImageState needs width and height');
  return {
    type: 'nexus-image',
    name, mime, src,
    original: { width, height },
    width, height,
    crop: null,               // {x,y,width,height} in original pixels
    rotation: 0,              // degrees, multiples of 90 for pixel path; any for canvas
    flipX: false, flipY: false,
    filters: { ...DEFAULT_FILTERS },
    annotations: [],          // text | shape | draw, coords in output pixels
    metadata: { ...metadata },
    history: { past: [], future: [] },
  };
}
export const createEditorState = createImageState;

function commit(state, mutate) {
  const next = deepClone(state);
  next.history = {
    past: [...(state.history?.past ?? []), editStateOf(state)].slice(-100),
    future: [],
  };
  mutate(next);
  return next;
}

export function canUndo(state) { return (state.history?.past?.length ?? 0) > 0; }
export function canRedo(state) { return (state.history?.future?.length ?? 0) > 0; }

export function undo(state) {
  if (!canUndo(state)) return state;
  const past = [...state.history.past];
  const previous = past.pop();
  return {
    ...deepClone(previous),
    history: { past, future: [editStateOf(state), ...(state.history.future ?? [])] },
  };
}

export function redo(state) {
  if (!canRedo(state)) return state;
  const [next, ...future] = state.history.future;
  return {
    ...deepClone(next),
    history: { past: [...(state.history.past ?? []), editStateOf(state)], future },
  };
}

/** Generic operation dispatcher: applyOperation(state, {type:'crop', ...}). */
export function applyOperation(state, op) {
  switch (op?.type) {
    case 'crop': return cropImage(state, op);
    case 'resize': return resizeImage(state, op);
    case 'rotate': return rotateImage(state, op.degrees ?? 90);
    case 'flip': return flipImage(state, op.axis ?? 'x');
    case 'filter': case 'filters': return setFilters(state, op.filters ?? op);
    case 'preset': return applyFilterPreset(state, op.name ?? op.preset);
    case 'text': return addText(state, op);
    case 'shape': return addShape(state, op);
    case 'draw': return addDrawing(state, op);
    case 'undo': return undo(state);
    case 'redo': return redo(state);
    case 'reset': return resetImage(state);
    default: throw new ImageError(`Unknown image operation: ${op?.type}`);
  }
}

export function resetImage(state) {
  return commit(state, (next) => {
    next.width = next.original.width;
    next.height = next.original.height;
    next.crop = null;
    next.rotation = 0;
    next.flipX = false; next.flipY = false;
    next.filters = { ...DEFAULT_FILTERS };
    next.annotations = [];
  });
}

// ---------- geometry edits ----------
export function cropImage(state, { x = 0, y = 0, width, height } = {}) {
  const base = state.crop ?? { x: 0, y: 0, width: state.original.width, height: state.original.height };
  const cx = clamp(Math.round(x), 0, base.width - 1);
  const cy = clamp(Math.round(y), 0, base.height - 1);
  const cw = clamp(Math.round(width ?? base.width - cx), 1, base.width - cx);
  const ch = clamp(Math.round(height ?? base.height - cy), 1, base.height - cy);
  return commit(state, (next) => {
    next.crop = { x: base.x + cx, y: base.y + cy, width: cw, height: ch };
    next.width = cw;
    next.height = ch;
  });
}

export function resizeImage(state, { width, height, scale, keepAspect = true } = {}) {
  let w = width; let h = height;
  if (scale != null) { w = state.width * scale; h = state.height * scale; }
  if (w == null && h == null) throw new ImageError('resizeImage needs width, height or scale');
  if (keepAspect) {
    if (w != null && h == null) h = state.height * (w / state.width);
    if (h != null && w == null) w = state.width * (h / state.height);
  }
  w = Math.max(1, Math.round(w ?? state.width));
  h = Math.max(1, Math.round(h ?? state.height));
  return commit(state, (next) => { next.width = w; next.height = h; });
}

export function rotateImage(state, degrees = 90) {
  const delta = ((Math.round(degrees) % 360) + 360) % 360;
  return commit(state, (next) => {
    next.rotation = (next.rotation + delta) % 360;
    if (delta === 90 || delta === 270) {
      [next.width, next.height] = [next.height, next.width];
    }
  });
}

export function flipImage(state, axis = 'x') {
  return commit(state, (next) => {
    if (axis === 'x' || axis === 'horizontal') next.flipX = !next.flipX;
    else if (axis === 'y' || axis === 'vertical') next.flipY = !next.flipY;
    else if (axis === 'both') { next.flipX = !next.flipX; next.flipY = !next.flipY; }
    else throw new ImageError(`Unknown flip axis: ${axis}`);
  });
}

export function computeOutputSize(state) {
  return { width: state.width, height: state.height };
}

/** Affine matrix [a,b,c,d,e,f] mapping source pixels to output canvas. */
export function getTransformMatrix(state) {
  const crop = state.crop ?? { x: 0, y: 0, width: state.original.width, height: state.original.height };
  const sx = state.width / (state.rotation % 180 === 0 ? crop.width : crop.height);
  const sy = state.height / (state.rotation % 180 === 0 ? crop.height : crop.width);
  const rad = (state.rotation * Math.PI) / 180;
  const cos = Math.round(Math.cos(rad) * 1e6) / 1e6;
  const sin = Math.round(Math.sin(rad) * 1e6) / 1e6;
  const fx = state.flipX ? -1 : 1;
  const fy = state.flipY ? -1 : 1;
  return [
    round(cos * sx * fx, 6), round(sin * sx * fx, 6),
    round(-sin * sy * fy, 6), round(cos * sy * fy, 6),
    round(state.width / 2, 2), round(state.height / 2, 2),
  ];
}

// ---------- filters ----------
export function setFilters(state, filters = {}) {
  return commit(state, (next) => {
    next.filters = normalizeFilters({ ...next.filters, ...filters });
  });
}
export const applyFilters = setFilters;

export function applyFilterPreset(state, name) {
  const preset = FILTER_PRESETS[String(name ?? 'none').toLowerCase()];
  if (!preset) throw new ImageError(`Unknown filter preset: ${name}`);
  return commit(state, (next) => {
    next.filters = normalizeFilters({ ...DEFAULT_FILTERS, ...preset });
  });
}

export function normalizeFilters(filters = {}) {
  const f = { ...DEFAULT_FILTERS, ...filters };
  return {
    brightness: clamp(f.brightness, 0, 300),
    contrast: clamp(f.contrast, 0, 300),
    saturation: clamp(f.saturation, 0, 300),
    hue: clamp(f.hue, -180, 180),
    grayscale: clamp(f.grayscale, 0, 100),
    sepia: clamp(f.sepia, 0, 100),
    invert: clamp(f.invert, 0, 100),
    blur: clamp(f.blur, 0, 50),
    opacity: clamp(f.opacity, 0, 100),
    sharpen: clamp(f.sharpen, 0, 100),
  };
}

/** CSS filter string equivalent (for live preview / canvas ctx.filter). */
export function filterToCss(filters = {}) {
  const f = normalizeFilters(filters);
  const parts = [];
  if (f.brightness !== 100) parts.push(`brightness(${f.brightness}%)`);
  if (f.contrast !== 100) parts.push(`contrast(${f.contrast}%)`);
  if (f.saturation !== 100) parts.push(`saturate(${f.saturation}%)`);
  if (f.hue !== 0) parts.push(`hue-rotate(${f.hue}deg)`);
  if (f.grayscale) parts.push(`grayscale(${f.grayscale}%)`);
  if (f.sepia) parts.push(`sepia(${f.sepia}%)`);
  if (f.invert) parts.push(`invert(${f.invert}%)`);
  if (f.blur) parts.push(`blur(${f.blur}px)`);
  if (f.opacity !== 100) parts.push(`opacity(${f.opacity}%)`);
  return parts.join(' ') || 'none';
}

// ---------- annotations ----------
export function addText(state, { text, x = 0, y = 0, size = 32, color = '#000000', font = 'sans-serif', bold = false, italic = false, align = 'left', rotation = 0, background } = {}) {
  if (!text) throw new ImageError('addText needs text');
  return commit(state, (next) => {
    next.annotations.push({
      id: uid('text'), type: 'text', text: String(text), x, y, size,
      color: colorToHex(color), font, bold, italic, align, rotation,
      ...(background ? { background: colorToHex(background) } : {}),
    });
  });
}

export function addShape(state, { shape = 'rect', x = 0, y = 0, width = 100, height = 100, fill = null, stroke = '#000000', lineWidth = 3, opacity = 1 } = {}) {
  if (!['rect', 'ellipse', 'line', 'arrow', 'triangle'].includes(shape)) {
    throw new ImageError(`Unknown shape: ${shape}`);
  }
  return commit(state, (next) => {
    next.annotations.push({
      id: uid('shape'), type: 'shape', shape, x, y, width, height,
      fill: fill ? colorToHex(fill) : null,
      stroke: stroke ? colorToHex(stroke) : null,
      lineWidth, opacity: clamp(opacity, 0, 1),
    });
  });
}

export function addDrawing(state, { points, color = '#000000', width = 3, opacity = 1 } = {}) {
  const normalized = (points ?? []).map((p) => (Array.isArray(p) ? { x: p[0], y: p[1] } : { x: p.x, y: p.y }));
  if (normalized.length < 2) throw new ImageError('addDrawing needs at least 2 points');
  return commit(state, (next) => {
    next.annotations.push({
      id: uid('draw'), type: 'draw', points: normalized,
      color: colorToHex(color), width, opacity: clamp(opacity, 0, 1),
    });
  });
}

export function removeAnnotation(state, id) {
  return commit(state, (next) => {
    next.annotations = next.annotations.filter((a) => a.id !== id);
  });
}

export function clearAnnotations(state) {
  return commit(state, (next) => { next.annotations = []; });
}

// ---------- pixel path (RGBA buffers) ----------
function assertPixels(pixels) {
  if (!pixels?.data || !pixels.width || !pixels.height) {
    throw new ImageError('Expected {data: Uint8ClampedArray, width, height}');
  }
  if (pixels.data.length < pixels.width * pixels.height * 4) {
    throw new ImageError('Pixel buffer too small for declared dimensions');
  }
}

export function createPixels(width, height, fill = [0, 0, 0, 255]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = fill[0]; data[i + 1] = fill[1]; data[i + 2] = fill[2]; data[i + 3] = fill[3] ?? 255;
  }
  return { data, width, height };
}

function hueRotatePixel(r, g, b, degrees) {
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad); const sin = Math.sin(rad);
  return [
    r * (0.213 + cos * 0.787 - sin * 0.213) + g * (0.715 - cos * 0.715 - sin * 0.715) + b * (0.072 - cos * 0.072 + sin * 0.928),
    r * (0.213 - cos * 0.213 + sin * 0.143) + g * (0.715 + cos * 0.285 + sin * 0.140) + b * (0.072 - cos * 0.072 - sin * 0.283),
    r * (0.213 - cos * 0.213 - sin * 0.787) + g * (0.715 - cos * 0.715 + sin * 0.715) + b * (0.072 + cos * 0.928 + sin * 0.072),
  ];
}

/** Apply filters to an RGBA buffer. Returns a new buffer; input untouched. */
export function applyFiltersToPixels(pixels, filters = {}) {
  assertPixels(pixels);
  const f = normalizeFilters(filters);
  let data = new Uint8ClampedArray(pixels.data);
  const brightness = f.brightness / 100;
  const contrast = f.contrast / 100;
  const saturation = f.saturation / 100;
  for (let i = 0; i < data.length; i += 4) {
    let r = data[i]; let g = data[i + 1]; let b = data[i + 2];
    r *= brightness; g *= brightness; b *= brightness;
    r = (r - 128) * contrast + 128;
    g = (g - 128) * contrast + 128;
    b = (b - 128) * contrast + 128;
    const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    r = gray + (r - gray) * saturation;
    g = gray + (g - gray) * saturation;
    b = gray + (b - gray) * saturation;
    if (f.hue) [r, g, b] = hueRotatePixel(r, g, b, f.hue);
    if (f.grayscale) {
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const t = f.grayscale / 100;
      r += (lum - r) * t; g += (lum - g) * t; b += (lum - b) * t;
    }
    if (f.sepia) {
      const t = f.sepia / 100;
      const sr = 0.393 * r + 0.769 * g + 0.189 * b;
      const sg = 0.349 * r + 0.686 * g + 0.168 * b;
      const sb = 0.272 * r + 0.534 * g + 0.131 * b;
      r += (sr - r) * t; g += (sg - g) * t; b += (sb - b) * t;
    }
    if (f.invert) {
      const t = f.invert / 100;
      r += (255 - r - r) * t; g += (255 - g - g) * t; b += (255 - b - b) * t;
    }
    data[i] = r; data[i + 1] = g; data[i + 2] = b;
    data[i + 3] = data[i + 3] * (f.opacity / 100);
  }
  let result = { data, width: pixels.width, height: pixels.height };
  if (f.blur > 0) result = blurPixels(result, f.blur);
  if (f.sharpen > 0) result = sharpenPixels(result, f.sharpen / 100);
  return result;
}

/** Separable box blur. Radius in px (rounded, min 1 when > 0). */
export function blurPixels(pixels, radius = 1) {
  assertPixels(pixels);
  const r = Math.max(1, Math.round(radius));
  const { width, height } = pixels;
  const pass = (src, horizontal) => {
    const out = new Uint8ClampedArray(src.length);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let sr = 0; let sg = 0; let sb = 0; let sa = 0; let count = 0;
        for (let k = -r; k <= r; k++) {
          const nx = horizontal ? clamp(x + k, 0, width - 1) : x;
          const ny = horizontal ? y : clamp(y + k, 0, height - 1);
          const idx = (ny * width + nx) * 4;
          sr += src[idx]; sg += src[idx + 1]; sb += src[idx + 2]; sa += src[idx + 3];
          count++;
        }
        const idx = (y * width + x) * 4;
        out[idx] = sr / count; out[idx + 1] = sg / count;
        out[idx + 2] = sb / count; out[idx + 3] = sa / count;
      }
    }
    return out;
  };
  const data = pass(pass(new Uint8ClampedArray(pixels.data), true), false);
  return { data, width, height };
}

export function sharpenPixels(pixels, amount = 0.5) {
  assertPixels(pixels);
  const { width, height, data: src } = pixels;
  const out = new Uint8ClampedArray(src);
  const a = clamp(amount, 0, 2);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const lap = 4 * src[idx + c]
          - src[idx - 4 + c] - src[idx + 4 + c]
          - src[idx - width * 4 + c] - src[idx + width * 4 + c];
        out[idx + c] = src[idx + c] + lap * a * 0.25;
      }
    }
  }
  return { data: out, width, height };
}

export function cropPixels(pixels, { x = 0, y = 0, width, height } = {}) {
  assertPixels(pixels);
  const cx = clamp(Math.round(x), 0, pixels.width - 1);
  const cy = clamp(Math.round(y), 0, pixels.height - 1);
  const cw = clamp(Math.round(width ?? pixels.width - cx), 1, pixels.width - cx);
  const ch = clamp(Math.round(height ?? pixels.height - cy), 1, pixels.height - cy);
  const out = createPixels(cw, ch, [0, 0, 0, 0]);
  for (let row = 0; row < ch; row++) {
    const srcStart = ((cy + row) * pixels.width + cx) * 4;
    out.data.set(pixels.data.subarray(srcStart, srcStart + cw * 4), row * cw * 4);
  }
  return out;
}

/** Bilinear resize. */
export function resizePixels(pixels, { width, height, scale } = {}) {
  assertPixels(pixels);
  const w = Math.max(1, Math.round(width ?? pixels.width * (scale ?? 1)));
  const h = Math.max(1, Math.round(height ?? pixels.height * (scale ?? 1)));
  const out = createPixels(w, h, [0, 0, 0, 0]);
  const xRatio = pixels.width / w;
  const yRatio = pixels.height / h;
  for (let y = 0; y < h; y++) {
    const srcY = (y + 0.5) * yRatio - 0.5;
    const y0 = clamp(Math.floor(srcY), 0, pixels.height - 1);
    const y1 = clamp(y0 + 1, 0, pixels.height - 1);
    const fy = clamp(srcY - y0, 0, 1);
    for (let x = 0; x < w; x++) {
      const srcX = (x + 0.5) * xRatio - 0.5;
      const x0 = clamp(Math.floor(srcX), 0, pixels.width - 1);
      const x1 = clamp(x0 + 1, 0, pixels.width - 1);
      const fx = clamp(srcX - x0, 0, 1);
      const idx = (y * w + x) * 4;
      for (let c = 0; c < 4; c++) {
        const p00 = pixels.data[(y0 * pixels.width + x0) * 4 + c];
        const p10 = pixels.data[(y0 * pixels.width + x1) * 4 + c];
        const p01 = pixels.data[(y1 * pixels.width + x0) * 4 + c];
        const p11 = pixels.data[(y1 * pixels.width + x1) * 4 + c];
        out.data[idx + c] =
          p00 * (1 - fx) * (1 - fy) + p10 * fx * (1 - fy) +
          p01 * (1 - fx) * fy + p11 * fx * fy;
      }
    }
  }
  return out;
}

/** Rotate by multiples of 90 degrees (pixel-exact). */
export function rotatePixels(pixels, degrees = 90) {
  assertPixels(pixels);
  const delta = ((Math.round(degrees) % 360) + 360) % 360;
  if (![0, 90, 180, 270].includes(delta)) {
    throw new ImageError('rotatePixels supports multiples of 90 degrees; use canvas render for arbitrary angles');
  }
  if (delta === 0) return { data: new Uint8ClampedArray(pixels.data), width: pixels.width, height: pixels.height };
  const swap = delta === 90 || delta === 270;
  const w = swap ? pixels.height : pixels.width;
  const h = swap ? pixels.width : pixels.height;
  const out = createPixels(w, h, [0, 0, 0, 0]);
  for (let y = 0; y < pixels.height; y++) {
    for (let x = 0; x < pixels.width; x++) {
      let nx; let ny;
      if (delta === 90) { nx = pixels.height - 1 - y; ny = x; }
      else if (delta === 180) { nx = pixels.width - 1 - x; ny = pixels.height - 1 - y; }
      else { nx = y; ny = pixels.width - 1 - x; }
      const src = (y * pixels.width + x) * 4;
      const dst = (ny * w + nx) * 4;
      out.data.set(pixels.data.subarray(src, src + 4), dst);
    }
  }
  return out;
}

export function flipPixels(pixels, axis = 'x') {
  assertPixels(pixels);
  const out = createPixels(pixels.width, pixels.height, [0, 0, 0, 0]);
  for (let y = 0; y < pixels.height; y++) {
    for (let x = 0; x < pixels.width; x++) {
      const nx = axis === 'x' || axis === 'both' ? pixels.width - 1 - x : x;
      const ny = axis === 'y' || axis === 'both' ? pixels.height - 1 - y : y;
      const src = (y * pixels.width + x) * 4;
      out.data.set(pixels.data.subarray(src, src + 4), (ny * pixels.width + nx) * 4);
    }
  }
  return out;
}

/** Run the full state pipeline on an RGBA buffer (crop/flip/rotate/resize/filters). */
export function renderPixels(state, pixels) {
  assertPixels(pixels);
  let result = { data: new Uint8ClampedArray(pixels.data), width: pixels.width, height: pixels.height };
  if (state.crop) result = cropPixels(result, state.crop);
  if (state.flipX) result = flipPixels(result, 'x');
  if (state.flipY) result = flipPixels(result, 'y');
  if (state.rotation) result = rotatePixels(result, state.rotation);
  if (result.width !== state.width || result.height !== state.height) {
    result = resizePixels(result, { width: state.width, height: state.height });
  }
  result = applyFiltersToPixels(result, state.filters);
  return result;
}

// ---------- canvas render / export (browser; injectable for tests) ----------
export function exportPlan(state, { format = 'png', quality = 0.92 } = {}) {
  const mime = format.includes('/') ? format : `image/${format === 'jpg' ? 'jpeg' : format}`;
  return {
    width: state.width, height: state.height, mime,
    quality: clamp(quality, 0, 1),
    filterCss: filterToCss(state.filters),
    rotation: state.rotation, flipX: state.flipX, flipY: state.flipY,
    crop: state.crop ? { ...state.crop } : null,
    annotationCount: state.annotations.length,
  };
}

/**
 * Draw state + source image onto a canvas-like object.
 * canvas: {width,height,getContext('2d')} (real HTMLCanvasElement or mock).
 * image: anything ctx.drawImage accepts (HTMLImageElement/ImageBitmap/mock).
 */
export function renderToCanvas(state, canvas, image) {
  if (!canvas?.getContext) throw new ImageError('renderToCanvas needs a canvas with getContext');
  canvas.width = state.width;
  canvas.height = state.height;
  const ctx = canvas.getContext('2d');
  const crop = state.crop ?? { x: 0, y: 0, width: state.original.width, height: state.original.height };
  ctx.save?.();
  if ('filter' in ctx || ctx.filter !== undefined) ctx.filter = filterToCss(state.filters);
  ctx.translate?.(state.width / 2, state.height / 2);
  ctx.rotate?.((state.rotation * Math.PI) / 180);
  ctx.scale?.(state.flipX ? -1 : 1, state.flipY ? -1 : 1);
  const drawW = state.rotation % 180 === 0 ? state.width : state.height;
  const drawH = state.rotation % 180 === 0 ? state.height : state.width;
  if (image) {
    ctx.drawImage(image, crop.x, crop.y, crop.width, crop.height, -drawW / 2, -drawH / 2, drawW, drawH);
  }
  ctx.restore?.();
  if ('filter' in ctx || ctx.filter !== undefined) ctx.filter = 'none';
  for (const annotation of state.annotations) drawAnnotation(ctx, annotation);
  return canvas;
}

function drawAnnotation(ctx, annotation) {
  ctx.save?.();
  if (annotation.opacity != null) ctx.globalAlpha = annotation.opacity;
  if (annotation.type === 'text') {
    ctx.font = `${annotation.italic ? 'italic ' : ''}${annotation.bold ? 'bold ' : ''}${annotation.size}px ${annotation.font}`;
    ctx.fillStyle = annotation.color;
    ctx.textAlign = annotation.align;
    ctx.textBaseline = 'top';
    if (annotation.rotation) {
      ctx.translate?.(annotation.x, annotation.y);
      ctx.rotate?.((annotation.rotation * Math.PI) / 180);
      ctx.fillText(annotation.text, 0, 0);
    } else if (annotation.background && ctx.measureText) {
      const w = ctx.measureText(annotation.text).width;
      ctx.fillStyle = annotation.background;
      ctx.fillRect(annotation.x - 4, annotation.y - 2, w + 8, annotation.size + 6);
      ctx.fillStyle = annotation.color;
      ctx.fillText(annotation.text, annotation.x, annotation.y);
    } else {
      ctx.fillText(annotation.text, annotation.x, annotation.y);
    }
  } else if (annotation.type === 'shape') {
    const { x, y, width, height } = annotation;
    ctx.beginPath?.();
    if (annotation.shape === 'ellipse') ctx.ellipse?.(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
    else if (annotation.shape === 'triangle') {
      ctx.moveTo?.(x + width / 2, y); ctx.lineTo?.(x + width, y + height); ctx.lineTo?.(x, y + height); ctx.closePath?.();
    } else if (annotation.shape === 'line' || annotation.shape === 'arrow') {
      ctx.moveTo?.(x, y); ctx.lineTo?.(x + width, y + height);
      if (annotation.shape === 'arrow') {
        ctx.lineTo?.(x + width - 12, y + height - 4);
        ctx.moveTo?.(x + width, y + height);
        ctx.lineTo?.(x + width - 4, y + height - 12);
      }
    } else ctx.rect?.(x, y, width, height);
    if (annotation.fill) { ctx.fillStyle = annotation.fill; ctx.fill?.(); }
    if (annotation.stroke) {
      ctx.strokeStyle = annotation.stroke;
      ctx.lineWidth = annotation.lineWidth;
      ctx.stroke?.();
    }
  } else if (annotation.type === 'draw') {
    ctx.strokeStyle = annotation.color;
    ctx.lineWidth = annotation.width;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath?.();
    annotation.points.forEach((p, i) => {
      if (i === 0) ctx.moveTo?.(p.x, p.y);
      else ctx.lineTo?.(p.x, p.y);
    });
    ctx.stroke?.();
  }
  ctx.restore?.();
}

/**
 * Export rendered image. Browser: pass {canvasFactory, image} or rely on
 * document.createElement('canvas') + a preloaded image in state.srcImage.
 * Returns {blob?, dataUrl, bytes?, mime, width, height, metadata}.
 * In Node without a canvas factory this throws a clear error; use
 * renderPixels() + your own encoder there.
 */
export async function exportImage(state, { format = 'png', quality = 0.92, canvasFactory, image } = {}) {
  const plan = exportPlan(state, { format, quality });
  const factory = canvasFactory
    ?? (typeof document !== 'undefined' ? () => document.createElement('canvas') : null);
  if (!factory) {
    throw new ImageError('exportImage needs a canvas (browser or injected canvasFactory); use renderPixels() in Node');
  }
  const canvas = renderToCanvas(state, factory(), image ?? state.srcImage ?? null);
  const metadata = getMetadata(state);
  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, plan.mime, plan.quality));
    if (blob) {
      const bytes = typeof blob.arrayBuffer === 'function'
        ? new Uint8Array(await blob.arrayBuffer()) : null;
      return {
        blob, bytes, mime: plan.mime, width: plan.width, height: plan.height, metadata,
        dataUrl: bytes ? `data:${plan.mime};base64,${bytesToBase64(bytes)}` : null,
      };
    }
  }
  if (typeof canvas.toDataURL === 'function') {
    const dataUrl = canvas.toDataURL(plan.mime, plan.quality);
    return {
      blob: null, dataUrl, bytes: parseDataUrl(dataUrl).bytes,
      mime: plan.mime, width: plan.width, height: plan.height, metadata,
    };
  }
  throw new ImageError('Canvas supports neither toBlob nor toDataURL');
}

// ---------- metadata ----------
export function getMetadata(state) {
  return {
    name: state.name, mime: state.mime,
    width: state.width, height: state.height,
    originalWidth: state.original.width, originalHeight: state.original.height,
    rotation: state.rotation, flipX: state.flipX, flipY: state.flipY,
    crop: state.crop ? { ...state.crop } : null,
    filters: { ...state.filters },
    annotationCount: state.annotations.length,
    ...state.metadata,
  };
}

export function setMetadata(state, metadata = {}) {
  return commit(state, (next) => { next.metadata = { ...next.metadata, ...metadata }; });
}

/** Parse PNG/JPEG/GIF/WebP headers: dimensions + embedded text/EXIF presence. */
export function parseImageMetadata(bytes) {
  const b = toBytes(bytes);
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const text = {};
    let pos = 8;
    while (pos + 12 <= b.length) {
      const len = view.getUint32(pos);
      const type = bytesToText(b.subarray(pos + 4, pos + 8));
      if (type === 'tEXt' && pos + 8 + len <= b.length) {
        const chunk = bytesToText(b.subarray(pos + 8, pos + 8 + len));
        const sep = chunk.indexOf('\0');
        if (sep > 0) text[chunk.slice(0, sep)] = chunk.slice(sep + 1);
      }
      if (type === 'IEND') break;
      pos += 12 + len;
    }
    return {
      format: 'png', mime: 'image/png',
      width: view.getUint32(16), height: view.getUint32(20),
      bitDepth: b[24], colorType: b[25], text, hasExif: false,
    };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let pos = 2; let width = 0; let height = 0; let hasExif = false; let comment = '';
    while (pos + 4 <= b.length) {
      if (b[pos] !== 0xff) { pos++; continue; }
      const marker = b[pos + 1];
      if (marker === 0xda) break; // start of scan
      const len = (b[pos + 2] << 8) | b[pos + 3];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        height = (b[pos + 5] << 8) | b[pos + 6];
        width = (b[pos + 7] << 8) | b[pos + 8];
      }
      if (marker === 0xe1 && bytesToText(b.subarray(pos + 4, pos + 10)).startsWith('Exif')) hasExif = true;
      if (marker === 0xfe) comment = bytesToText(b.subarray(pos + 4, pos + 2 + len));
      pos += 2 + len;
    }
    return { format: 'jpeg', mime: 'image/jpeg', width, height, hasExif, comment };
  }
  if (b.length >= 10 && bytesToText(b.subarray(0, 6)).startsWith('GIF')) {
    return {
      format: 'gif', mime: 'image/gif',
      width: b[6] | (b[7] << 8), height: b[8] | (b[9] << 8), hasExif: false,
    };
  }
  if (b.length >= 30 && bytesToText(b.subarray(0, 4)) === 'RIFF' && bytesToText(b.subarray(8, 12)) === 'WEBP') {
    const chunk = bytesToText(b.subarray(12, 16));
    let width = 0; let height = 0;
    if (chunk === 'VP8X') {
      width = 1 + (b[24] | (b[25] << 8) | (b[26] << 16));
      height = 1 + (b[27] | (b[28] << 8) | (b[29] << 16));
    } else if (chunk === 'VP8L') {
      const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
      width = 1 + (bits & 0x3fff);
      height = 1 + ((bits >> 14) & 0x3fff);
    }
    return { format: 'webp', mime: 'image/webp', width, height, hasExif: false };
  }
  throw new ImageError('Unrecognized image format (expected PNG, JPEG, GIF or WebP)');
}

/** Strip metadata chunks: PNG tEXt/iTXt/zTXt/tIME, JPEG APPn/COM segments. */
export function stripMetadata(bytes) {
  const b = toBytes(bytes);
  const meta = parseImageMetadata(b);
  if (meta.format === 'png') {
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const chunks = [b.subarray(0, 8)];
    let pos = 8;
    while (pos + 12 <= b.length) {
      const len = view.getUint32(pos);
      const type = bytesToText(b.subarray(pos + 4, pos + 8));
      if (!['tEXt', 'iTXt', 'zTXt', 'tIME', 'eXIf'].includes(type)) {
        chunks.push(b.subarray(pos, pos + 12 + len));
      }
      pos += 12 + len;
      if (type === 'IEND') break;
    }
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) { out.set(c, offset); offset += c.length; }
    return out;
  }
  if (meta.format === 'jpeg') {
    const chunks = [b.subarray(0, 2)];
    let pos = 2;
    while (pos + 4 <= b.length) {
      if (b[pos] !== 0xff) { chunks.push(b.subarray(pos)); break; }
      const marker = b[pos + 1];
      if (marker === 0xda) { chunks.push(b.subarray(pos)); break; } // scan data to EOF
      const len = (b[pos + 2] << 8) | b[pos + 3];
      const isApp = marker >= 0xe0 && marker <= 0xef;
      const keepJfif = marker === 0xe0; // keep JFIF header for compatibility
      if ((!isApp && marker !== 0xfe) || keepJfif) chunks.push(b.subarray(pos, pos + 2 + len));
      pos += 2 + len;
    }
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) { out.set(c, offset); offset += c.length; }
    return out;
  }
  return new Uint8Array(b);
}


/**
 * Sharpen an encoded image (browser canvas path; payload {bytes|blob, amount}).
 * Throws in Node without canvas support — use sharpenPixels() there.
 */
export async function sharpenImage(payload = {}) {
  const amount = payload.amount ?? 0.5;
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    throw new ImageError('sharpenImage needs a browser canvas; use sharpenPixels() on RGBA data in Node');
  }
  const blob = payload.blob ?? new Blob([toBytes(payload.bytes)], { type: payload.mime ?? 'image/png' });
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width; canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0);
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const sharpened = sharpenPixels(
    { data: imageData.data, width: canvas.width, height: canvas.height }, amount);
  imageData.data.set(sharpened.data);
  ctx.putImageData(imageData, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob((out) => (out ? resolve(out) : reject(new ImageError('Sharpen export failed'))), 'image/png');
  });
}
export const applySharpen = sharpenImage;

export default {
  ImageError, DEFAULT_FILTERS, FILTER_PRESETS, createImageState, createEditorState,
  canUndo, canRedo, undo, redo, applyOperation, resetImage, cropImage, resizeImage,
  rotateImage, flipImage, computeOutputSize, getTransformMatrix, setFilters,
  applyFilters, applyFilterPreset, normalizeFilters, filterToCss, addText, addShape,
  addDrawing, removeAnnotation, clearAnnotations, createPixels,
  applyFiltersToPixels, blurPixels, sharpenPixels, cropPixels, resizePixels,
  rotatePixels, flipPixels, renderPixels, exportPlan, renderToCanvas, exportImage,
  getMetadata, setMetadata, parseImageMetadata, stripMetadata, sharpenImage, applySharpen,
};
