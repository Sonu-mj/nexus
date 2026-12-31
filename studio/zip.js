// studio/zip.js — pure-JS ZIP reader/writer (browser + Node, ESM).
// Write: STORE synchronously, optional DEFLATE via platform CompressionStream.
// Read: STORE + DEFLATE (async inflate). No CDN, no localStorage.
// Guards: path traversal, entry-count and uncompressed-size limits (zip bombs).

import { toBytes, bytesToText, textToBytes, deflateRaw, inflateRaw } from './common.js';

export class ZipError extends Error {
  constructor(message) { super(message); this.name = 'ZipError'; }
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

export function crc32(bytes) {
  const b = toBytes(bytes);
  let crc = -1;
  for (let i = 0; i < b.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ b[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function dosDateTime(date) {
  const d = date instanceof Date ? date : new Date(date ?? Date.now());
  const year = Math.min(2107, Math.max(1980, d.getFullYear()));
  const dosDate = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  return { dosDate, dosTime };
}

export function assertSafeEntryName(name) {
  const n = String(name ?? '');
  if (!n || n.includes('\0')) throw new ZipError('Invalid zip entry name');
  if (/^[a-zA-Z]:/.test(n) || n.startsWith('/') || n.startsWith('\\')) {
    throw new ZipError(`Unsafe zip entry path: ${n}`);
  }
  const parts = n.replace(/\\/g, '/').split('/');
  if (parts.some((p) => p === '..')) throw new ZipError(`Unsafe zip entry path: ${n}`);
  return n.replace(/\\/g, '/');
}

function normalizeEntries(entries) {
  const list = Array.isArray(entries)
    ? entries
    : Object.entries(entries ?? {}).map(([name, data]) => ({ name, data }));
  return list.map((e) => ({
    name: assertSafeEntryName(e.name ?? e.path),
    data: toBytes(e.data ?? e.bytes ?? e.content ?? ''),
    date: e.date,
  }));
}

function buildZip(prepared) {
  // prepared: [{name, data, compressed, method, crc, date}]
  const chunks = [];
  const central = [];
  let offset = 0;
  const push = (bytes) => { chunks.push(bytes); offset += bytes.length; };

  for (const entry of prepared) {
    const nameBytes = textToBytes(entry.name);
    const { dosDate, dosTime } = dosDateTime(entry.date);
    const localOffset = offset;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);            // version needed
    local.setUint16(6, 0x0800, true);        // UTF-8 filename flag
    local.setUint16(8, entry.method, true);
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, entry.crc, true);
    local.setUint32(18, entry.compressed.length, true);
    local.setUint32(22, entry.data.length, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true);            // extra length
    push(new Uint8Array(local.buffer));
    push(nameBytes);
    push(entry.compressed);

    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);              // version made by
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, entry.method, true);
    cen.setUint16(12, dosTime, true);
    cen.setUint16(14, dosDate, true);
    cen.setUint32(16, entry.crc, true);
    cen.setUint32(20, entry.compressed.length, true);
    cen.setUint32(24, entry.data.length, true);
    cen.setUint16(28, nameBytes.length, true);
    // extra/comment/disk/attrs stay 0
    cen.setUint32(42, localOffset, true);
    central.push(new Uint8Array(cen.buffer), nameBytes);
  }

  const centralStart = offset;
  for (const c of central) push(c);
  const centralSize = offset - centralStart;

  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, prepared.length, true);
  end.setUint16(10, prepared.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, centralStart, true);
  push(new Uint8Array(end.buffer));

  const out = new Uint8Array(offset);
  let pos = 0;
  for (const c of chunks) { out.set(c, pos); pos += c.length; }
  return out;
}

/**
 * Create a ZIP synchronously (STORE method).
 * entries: [{name, data: string|Uint8Array}] or {name: data} map.
 * Returns Uint8Array. Compatible with OOXML (.docx/.pptx) packaging.
 */
export function createZip(entries, { date } = {}) {
  const list = normalizeEntries(entries);
  return buildZip(list.map((e) => ({
    ...e, date: e.date ?? date, compressed: e.data, method: 0, crc: crc32(e.data),
  })));
}
export const zipSync = createZip;

/** Create a ZIP, DEFLATE-compressing when the platform supports it (falls back to STORE). */
export async function createZipAsync(entries, { date, compress = true } = {}) {
  const list = normalizeEntries(entries);
  const prepared = [];
  for (const e of list) {
    let compressed = e.data;
    let method = 0;
    if (compress && e.data.length > 64) {
      const deflated = await deflateRaw(e.data).catch(() => null);
      if (deflated && deflated.length < e.data.length) { compressed = deflated; method = 8; }
    }
    prepared.push({ ...e, date: e.date ?? date, compressed, method, crc: crc32(e.data) });
  }
  return buildZip(prepared);
}

export function isZip(bytes) {
  const b = toBytes(bytes);
  return b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05 || b[2] === 0x07);
}

function findEndOfCentralDirectory(view, length) {
  const min = Math.max(0, length - 22 - 0xffff);
  for (let i = length - 22; i >= min; i--) {
    if (view.getUint32(i, true) === 0x06054b50) return i;
  }
  throw new ZipError('Not a zip file: end-of-central-directory not found');
}

/** List central-directory entries without decompressing. */
export function listZip(bytes, { maxEntries = 4096 } = {}) {
  const b = toBytes(bytes);
  if (!isZip(b)) throw new ZipError('Not a zip file (missing PK signature)');
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const eocd = findEndOfCentralDirectory(view, b.length);
  const count = view.getUint16(eocd + 10, true);
  if (count > maxEntries) throw new ZipError(`Zip has too many entries (${count} > ${maxEntries})`);
  let pos = view.getUint32(eocd + 16, true);
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (pos + 46 > b.length || view.getUint32(pos, true) !== 0x02014b50) {
      throw new ZipError('Corrupt zip central directory');
    }
    const method = view.getUint16(pos + 10, true);
    const crc = view.getUint32(pos + 16, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const size = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = bytesToText(b.subarray(pos + 46, pos + 46 + nameLen));
    entries.push({ name, method, crc, compressedSize, size, localOffset, isDirectory: name.endsWith('/') });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function compressedSlice(bytes, entry) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pos = entry.localOffset;
  if (pos + 30 > bytes.length || view.getUint32(pos, true) !== 0x04034b50) {
    throw new ZipError(`Corrupt zip local header for ${entry.name}`);
  }
  const nameLen = view.getUint16(pos + 26, true);
  const extraLen = view.getUint16(pos + 28, true);
  const start = pos + 30 + nameLen + extraLen;
  return bytes.subarray(start, start + entry.compressedSize);
}

function verify(entry, data) {
  if (data.length !== entry.size) throw new ZipError(`Size mismatch for ${entry.name}`);
  if (crc32(data) !== entry.crc) throw new ZipError(`CRC mismatch for ${entry.name}`);
  return data;
}

/**
 * Unzip to a Map<name, Uint8Array>. Async because DEFLATE entries inflate
 * through the platform DecompressionStream.
 * Options: maxEntries, maxTotalSize (uncompressed bytes, default 128 MiB).
 */
export async function unzip(bytes, { maxEntries = 4096, maxTotalSize = 128 * 1024 * 1024 } = {}) {
  const b = toBytes(bytes);
  const entries = listZip(b, { maxEntries });
  const total = entries.reduce((n, e) => n + e.size, 0);
  if (total > maxTotalSize) throw new ZipError(`Zip uncompressed size ${total} exceeds limit ${maxTotalSize}`);
  const out = new Map();
  for (const entry of entries) {
    if (entry.isDirectory) continue;
    assertSafeEntryName(entry.name);
    const raw = compressedSlice(b, entry);
    let data;
    if (entry.method === 0) data = new Uint8Array(raw);
    else if (entry.method === 8) data = await inflateRaw(raw);
    else throw new ZipError(`Unsupported zip compression method ${entry.method} for ${entry.name}`);
    out.set(entry.name, verify(entry, data));
  }
  return out;
}
export const parseZip = unzip;
export const readZip = unzip;

/** Synchronous unzip; STORE entries only (throws on DEFLATE — use unzip()). */
export function unzipSync(bytes, opts = {}) {
  const b = toBytes(bytes);
  const entries = listZip(b, opts);
  const out = new Map();
  for (const entry of entries) {
    if (entry.isDirectory) continue;
    assertSafeEntryName(entry.name);
    if (entry.method !== 0) {
      throw new ZipError(`Entry ${entry.name} is DEFLATE-compressed; use async unzip()`);
    }
    out.set(entry.name, verify(entry, new Uint8Array(compressedSlice(b, entry))));
  }
  return out;
}

export async function readZipEntry(bytes, name) {
  const map = await unzip(bytes);
  return map.get(name) ?? null;
}

export async function readZipText(bytes, name) {
  const data = await readZipEntry(bytes, name);
  return data ? bytesToText(data) : null;
}

export default {
  ZipError, crc32, createZip, zipSync, createZipAsync, isZip, listZip,
  unzip, parseZip, readZip, unzipSync, readZipEntry, readZipText, assertSafeEntryName,
};
