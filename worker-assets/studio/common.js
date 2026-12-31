// studio/common.js — shared pure-JS helpers for the NEXUS studio engines.
// Browser + Node (ESM). No CDN, no localStorage, no network, no secrets.

export const STUDIO_VERSION = '1.0.0';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: false });

export function assert(condition, message) {
  if (!condition) throw new Error(message || 'Assertion failed');
  return condition;
}

export function clamp(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

export function round(value, places = 2) {
  const f = 10 ** places;
  return Math.round(Number(value) * f) / f;
}

let uidCounter = 0;
export function uid(prefix = 'id') {
  uidCounter = (uidCounter + 1) % 0xffffff;
  const rand = Math.floor(Math.random() * 0xffffff).toString(36);
  return `${prefix}-${Date.now().toString(36)}-${uidCounter.toString(36)}${rand}`;
}

export function deepClone(value) {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (Array.isArray(value)) return value.map(deepClone);
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = deepClone(v);
  return out;
}

// ---------- bytes ----------
export function toBytes(data) {
  if (data == null) return new Uint8Array(0);
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (typeof data === 'string') return encoder.encode(data);
  if (Array.isArray(data)) return Uint8Array.from(data);
  throw new TypeError('Expected string, Uint8Array, ArrayBuffer or number[]');
}

export function bytesToText(bytes, encoding = 'utf-8') {
  const b = toBytes(bytes);
  if (encoding === 'utf-8' || encoding === 'utf8') return decoder.decode(b);
  return new TextDecoder(encoding).decode(b);
}

export function textToBytes(text) { return encoder.encode(String(text ?? '')); }

// Latin-1 view of bytes (1 byte = 1 char). Used for PDF/ZIP structural parsing.
export function bytesToLatin1(bytes) {
  const b = toBytes(bytes);
  let out = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < b.length; i += CHUNK) {
    out += String.fromCharCode.apply(null, b.subarray(i, i + CHUNK));
  }
  return out;
}

export function latin1ToBytes(text) {
  const s = String(text ?? '');
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

export function concatBytes(parts) {
  const list = parts.map(toBytes);
  const total = list.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of list) { out.set(p, offset); offset += p.length; }
  return out;
}

export function bytesEqual(a, b) {
  const x = toBytes(a); const y = toBytes(b);
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

export function bytesToBase64(bytes) {
  const b = toBytes(bytes);
  if (typeof Buffer !== 'undefined') return Buffer.from(b).toString('base64');
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < b.length; i += CHUNK) bin += String.fromCharCode.apply(null, b.subarray(i, i + CHUNK));
  return btoa(bin);
}

export function base64ToBytes(base64) {
  const clean = String(base64 ?? '').replace(/\s+/g, '');
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(clean, 'base64'));
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function parseDataUrl(dataUrl) {
  const m = String(dataUrl ?? '').match(/^data:([^;,]+)?(;base64)?,([\s\S]*)$/);
  if (!m) throw new Error('Invalid data URL');
  const mime = m[1] || 'text/plain';
  const bytes = m[2] ? base64ToBytes(m[3]) : textToBytes(decodeURIComponent(m[3]));
  return { mime, bytes, base64: m[2] ? m[3] : bytesToBase64(bytes) };
}

export function bytesToDataUrl(bytes, mime = 'application/octet-stream') {
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

// ---------- escaping / sanitizing ----------
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
export const escapeXml = escapeHtml;

export function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => safeCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}
function safeCodePoint(n) {
  return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
}

export function isSafeUrl(url) {
  const s = String(url ?? '').trim();
  if (!s) return false;
  if (/^(https?:|mailto:|tel:)/i.test(s)) return true;
  if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(s)) return true;
  if (/^[#/]/.test(s) && !/^\/\//.test(s)) return true;
  return false;
}

const ALLOWED_TAGS = new Set([
  'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'strong', 'b', 'em', 'i', 'u',
  's', 'code', 'pre', 'blockquote', 'a', 'span', 'div', 'section', 'article',
  'figure', 'figcaption', 'img',
]);
const VOID_TAGS = new Set(['br', 'hr', 'img']);

/**
 * Allowlist HTML sanitizer (string based, works without a DOM).
 * Drops script/style/iframe/etc. including their contents, event handlers,
 * style attributes and unsafe URLs. Keeps only href/src/alt/title/colspan/rowspan.
 */
export function sanitizeHtml(html) {
  let s = String(html ?? '');
  // Remove dangerous elements with their contents first.
  s = s.replace(/<(script|style|iframe|object|embed|form|textarea|select|button|svg|math|template|noscript|title|head)\b[\s\S]*?<\/\1\s*>/gi, '');
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  let out = '';
  const tokenRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*?)?)(\/?)>|([^<]+)|</g;
  let m;
  while ((m = tokenRe.exec(s)) !== null) {
    if (m[5] !== undefined) { out += escapeHtml(decodeEntities(m[5])); continue; }
    if (m[2] === undefined) { out += '&lt;'; continue; }
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) continue; // strip tag, keep inner text
    if (closing) { if (!VOID_TAGS.has(tag)) out += `</${tag}>`; continue; }
    const attrs = parseAttrs(m[3] || '');
    let attrText = '';
    if (tag === 'a' && attrs.href && isSafeUrl(attrs.href)) {
      attrText += ` href="${escapeHtml(attrs.href)}" rel="noopener noreferrer"`;
    }
    if (tag === 'img' && attrs.src && isSafeUrl(attrs.src)) {
      attrText += ` src="${escapeHtml(attrs.src)}"`;
      if (attrs.alt) attrText += ` alt="${escapeHtml(attrs.alt)}"`;
    }
    if ((tag === 'td' || tag === 'th')) {
      for (const k of ['colspan', 'rowspan']) {
        if (/^\d{1,2}$/.test(attrs[k] || '')) attrText += ` ${k}="${attrs[k]}"`;
      }
    }
    if (attrs.title && tag !== 'img') attrText += ` title="${escapeHtml(attrs.title)}"`;
    out += VOID_TAGS.has(tag) ? `<${tag}${attrText}>` : `<${tag}${attrText}>`;
  }
  return out;
}

export function parseAttrs(attrText) {
  const attrs = {};
  const re = /([a-zA-Z_:][a-zA-Z0-9_:\-.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/g;
  let m;
  while ((m = re.exec(String(attrText ?? ''))) !== null) {
    attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

export function stripTags(html) {
  return decodeEntities(String(html ?? '')
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ''))
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ---------- colour ----------
export function parseColor(color, fallback = { r: 0, g: 0, b: 0 }) {
  if (color && typeof color === 'object' && 'r' in color) {
    return { r: clamp(color.r, 0, 255), g: clamp(color.g, 0, 255), b: clamp(color.b, 0, 255), a: color.a ?? 1 };
  }
  const s = String(color ?? '').trim().toLowerCase();
  const named = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', gray: '#808080', grey: '#808080', transparent: '#00000000' };
  const hex = named[s] || s;
  let m = hex.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = h.split('').map((c) => c + c).join('');
    if (h.length === 6) h += 'ff';
    if (h.length === 8) {
      return {
        r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16), a: parseInt(h.slice(6, 8), 16) / 255,
      };
    }
  }
  m = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+%?))?\s*\)$/);
  if (m) {
    let a = m[4] === undefined ? 1 : parseFloat(m[4]);
    if (String(m[4]).endsWith('%')) a /= 100;
    return { r: clamp(+m[1], 0, 255), g: clamp(+m[2], 0, 255), b: clamp(+m[3], 0, 255), a: clamp(a, 0, 1) };
  }
  return { ...fallback, a: fallback.a ?? 1 };
}

export function colorToHex(color, { alpha = false } = {}) {
  const c = parseColor(color);
  const h = (n) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0');
  return `#${h(c.r)}${h(c.g)}${h(c.b)}${alpha ? h((c.a ?? 1) * 255) : ''}`;
}

export function colorToRgb01(color) {
  const c = parseColor(color);
  return [round(c.r / 255, 4), round(c.g / 255, 4), round(c.b / 255, 4)];
}

// ---------- files ----------
export const MIME_TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  zip: 'application/zip', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', txt: 'text/plain',
  html: 'text/html', json: 'application/json',
};

export function mimeForExtension(nameOrExt) {
  const ext = String(nameOrExt ?? '').toLowerCase().replace(/^.*\./, '');
  return MIME_TYPES[ext] || 'application/octet-stream';
}

export function sanitizeFilename(name, fallback = 'untitled') {
  const clean = String(name ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ').replace(/^\.+/, '').trim().slice(0, 180);
  return clean || fallback;
}

export function blobFromBytes(bytes, mime = 'application/octet-stream') {
  if (typeof Blob === 'undefined') throw new Error('Blob is not available in this environment');
  return new Blob([toBytes(bytes)], { type: mime });
}

/** Browser-only download trigger. Returns false outside a DOM. Never persists anything. */
export function downloadBytes(bytes, filename, mime) {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) return false;
  const blob = blobFromBytes(bytes, mime || mimeForExtension(filename));
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = sanitizeFilename(filename);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

// ---------- compression (platform streams; graceful absence) ----------
export async function deflateRaw(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  const stream = new Blob([toBytes(bytes)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream unavailable: cannot inflate compressed data in this environment');
  }
  const stream = new Blob([toBytes(bytes)]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function inflateZlib(bytes) {
  // PDF FlateDecode and PNG IDAT are zlib-wrapped deflate.
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream unavailable: cannot inflate compressed data in this environment');
  }
  const stream = new Blob([toBytes(bytes)]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function nowIso() { return new Date().toISOString(); }

export default {
  STUDIO_VERSION, assert, clamp, round, uid, deepClone, toBytes, bytesToText, textToBytes,
  bytesToLatin1, latin1ToBytes, concatBytes, bytesEqual, bytesToBase64, base64ToBytes,
  parseDataUrl, bytesToDataUrl, escapeHtml, escapeXml, decodeEntities, isSafeUrl,
  sanitizeHtml, parseAttrs, stripTags, parseColor, colorToHex, colorToRgb01,
  MIME_TYPES, mimeForExtension, sanitizeFilename, blobFromBytes, downloadBytes,
  deflateRaw, inflateRaw, inflateZlib, nowIso,
};
