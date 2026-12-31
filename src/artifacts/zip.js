// Pure-JS ZIP writer (STORE method, no compression, CRC32).
// Dependency-free; runs in Node and Cloudflare Workers. Deterministic
// output for identical input (fixed DOS timestamp unless one is supplied).

const encoder = new TextEncoder();

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 (IEEE) of a string or Uint8Array, as an unsigned 32-bit int. */
export function crc32(data) {
  const bytes = typeof data === 'string' ? encoder.encode(data) : data;
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function toBytes(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return encoder.encode(String(data ?? ''));
}

function dosDateTime(date) {
  const d = date instanceof Date && Number.isFinite(date.getTime()) ? date : new Date(Date.UTC(2024, 0, 1));
  const year = Math.max(1980, Math.min(2107, d.getUTCFullYear()));
  const dosDate = ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate();
  const dosTime = (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2);
  return { dosDate, dosTime };
}

export function safeZipPath(name) {
  const path = String(name ?? '')
    .replace(/\\/g, '/')
    .split('/')
    .filter((part) => part && part !== '.' && part !== '..')
    .join('/');
  if (!path) throw new TypeError('createZip: every entry needs a non-empty name');
  return path;
}

/**
 * Create a ZIP archive (STORE / no compression).
 * files: [{ name, data: string|Uint8Array, date?: Date }]
 * Returns Uint8Array.
 */
export function createZip(files) {
  if (!Array.isArray(files) || !files.length) {
    throw new TypeError('createZip(files): files must be a non-empty array');
  }
  const chunks = [];
  const central = [];
  let offset = 0;
  const seen = new Set();

  for (const file of files) {
    const name = safeZipPath(file.name ?? file.path);
    if (seen.has(name)) throw new TypeError(`createZip: duplicate entry "${name}"`);
    seen.add(name);
    const nameBytes = encoder.encode(name);
    const data = toBytes(file.data ?? file.content ?? '');
    const crc = crc32(data);
    const { dosDate, dosTime } = dosDateTime(file.date);

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); // local file header signature
    local.setUint16(4, 20, true);         // version needed
    local.setUint16(6, 0x0800, true);     // UTF-8 filename flag
    local.setUint16(8, 0, true);          // method 0 = store
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true);         // extra field length
    chunks.push(new Uint8Array(local.buffer), nameBytes, data);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);    // central directory signature
    cd.setUint16(4, 20, true);            // version made by
    cd.setUint16(6, 20, true);            // version needed
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, dosTime, true);
    cd.setUint16(14, dosDate, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, data.length, true);
    cd.setUint32(24, data.length, true);
    cd.setUint16(28, nameBytes.length, true);
    // extra/comment/disk/internal attrs all zero
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), nameBytes);

    offset += 30 + nameBytes.length + data.length;
  }

  const centralSize = central.reduce((sum, c) => sum + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);     // end of central directory
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + 22);
  let pos = 0;
  for (const chunk of [...chunks, ...central, new Uint8Array(end.buffer)]) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}
export const zipStore = createZip;
export const createZipStore = createZip;

export default { crc32, toBytes, safeZipPath, createZip, zipStore, createZipStore };
