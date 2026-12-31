// Minimal QR Code encoder (byte mode, ECC level M, versions 1-5) for the
// pairing QR payload. Zero dependencies, no external QR service (the code
// in the payload never leaves the device). Payload cap 84 bytes; longer
// input returns null and the UI falls back to the 6-digit code entry.
const TOTAL_CW = [26, 44, 70, 100, 134];
const EC_PER_BLOCK = [10, 16, 26, 18, 24];
const NUM_BLOCKS = [1, 1, 1, 2, 2];
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30]];
const REMAINDER = [0, 7, 7, 7, 7];
export const QR_MAX_BYTES = 84;

// GF(256) with primitive polynomial 0x11D.
const GF_EXP = new Uint8Array(512), GF_LOG = new Uint8Array(256);
{ let x = 1; for (let i = 0; i < 255; i++) { GF_EXP[i] = x; GF_LOG[x] = i;
    x <<= 1; if (x & 0x100) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]; }
const gfMul = (a, b) => a && b ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0;
function rsDivisor(degree) {
  const result = new Array(degree).fill(0); result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return result;
}
function rsRemainder(data, divisor) {
  const result = new Array(divisor.length).fill(0);
  for (const b of data) {
    const factor = b ^ result.shift(); result.push(0);
    divisor.forEach((coef, i) => { result[i] ^= gfMul(coef, factor); });
  }
  return result;
}
function dataCodewords(bytes, version) {
  const dataCw = TOTAL_CW[version - 1] - EC_PER_BLOCK[version - 1] * NUM_BLOCKS[version - 1];
  const bits = [];
  const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  push(0b0100, 4); push(bytes.length, 8);
  for (const b of bytes) push(b, 8);
  const cap = dataCw * 8;
  push(0, Math.min(4, cap - bits.length));
  while (bits.length % 8) bits.push(0);
  for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) push(pad, 8);
  const out = [];
  for (let i = 0; i < bits.length; i += 8)
    out.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  return out;
}
function finalCodewords(bytes, version) {
  const data = dataCodewords(bytes, version);
  const ecLen = EC_PER_BLOCK[version - 1], blocks = NUM_BLOCKS[version - 1];
  const shortLen = Math.floor(TOTAL_CW[version - 1] / blocks);
  const longBlocks = TOTAL_CW[version - 1] % blocks;
  const divisor = rsDivisor(ecLen);
  const blockData = [], blockEc = []; let k = 0;
  for (let i = 0; i < blocks; i++) {
    const len = shortLen - ecLen + (i >= blocks - longBlocks ? 1 : 0);
    const block = data.slice(k, k + len); k += len;
    blockData.push(block); blockEc.push(rsRemainder(block, divisor));
  }
  const out = [];
  const maxData = Math.max(...blockData.map(b => b.length));
  for (let i = 0; i < maxData; i++)
    for (const b of blockData) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < ecLen; i++) for (const b of blockEc) out.push(b[i]);
  return out;
}
const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0,
  (x, y) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
  (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0,
  (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0,
];
function formatBits(mask) {
  const data = mask; // ECC M indicator bits are 00
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}
function buildMatrix(bytes, version, mask) {
  const size = version * 4 + 17;
  const mod = Array.from({ length: size }, () => new Array(size).fill(false));
  const fn = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, v) => { if (x >= 0 && x < size && y >= 0 && y < size) { mod[y][x] = v; fn[y][x] = true; } };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      set(cx + dx, cy + dy, d !== 2 && d !== 4);
    } };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  const centers = ALIGN[version - 1];
  for (const cy of centers) for (const cx of centers) {
    if ((cx === 6 && cy === 6) || (cx === 6 && cy === size - 7)
      || (cx === size - 7 && cy === 6)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++)
      set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  // Reserve format modules (drawn after masking).
  for (let i = 0; i < 9; i++) { set(8, i, true); set(i, 8, true); }
  for (let i = 0; i < 8; i++) { set(size - 1 - i, 8, true); set(8, size - 1 - i, true); }
  // Data placement, zigzag from bottom-right, skipping column 6.
  const codewords = finalCodewords(bytes, version);
  const bits = [];
  for (const cw of codewords) for (let i = 7; i >= 0; i--) bits.push((cw >>> i) & 1);
  for (let i = 0; i < REMAINDER[version - 1]; i++) bits.push(0);
  let bi = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!fn[y][x] && bi < bits.length) {
          let v = bits[bi++] === 1;
          if (MASKS[mask](x, y)) v = !v;
          mod[y][x] = v;
        }
      }
    }
  }
  // Format information.
  const fb = formatBits(mask);
  const bit = i => ((fb >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true); // dark module
  return mod;
}
function penalty(mod) {
  const size = mod.length; let score = 0;
  const runs = line => { let s = 0, runColor = line[0], runLen = 1;
    for (let i = 1; i < line.length; i++) {
      if (line[i] === runColor) runLen++;
      else { if (runLen >= 5) s += 3 + runLen - 5; runColor = line[i]; runLen = 1; } }
    if (runLen >= 5) s += 3 + runLen - 5; return s; };
  for (let y = 0; y < size; y++) score += runs(mod[y]);
  for (let x = 0; x < size; x++) score += runs(mod.map(r => r[x]));
  for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++)
    if (mod[y][x] === mod[y][x + 1] && mod[y][x] === mod[y + 1][x]
      && mod[y][x] === mod[y + 1][x + 1]) score += 3;
  const pat = [1, 0, 1, 1, 1, 0, 1];
  const checkLine = line => { let s = 0;
    for (let i = 0; i + 7 <= line.length; i++) {
      if (!pat.every((p, j) => (line[i + j] ? 1 : 0) === p)) continue;
      const before = i >= 4 && line.slice(i - 4, i).every(v => !v);
      const after = i + 11 <= line.length && line.slice(i + 7, i + 11).every(v => !v);
      if (before || after) s += 40; }
    return s; };
  for (let y = 0; y < size; y++) score += checkLine(mod[y]);
  for (let x = 0; x < size; x++) score += checkLine(mod.map(r => r[x]));
  const dark = mod.flat().filter(Boolean).length;
  const total = size * size;
  const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
  if (k > 0) score += k * 10;
  return score;
}
export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(String(text))];
  if (!bytes.length || bytes.length > QR_MAX_BYTES) return null;
  let version = 1;
  while (version <= 5 && bytes.length
    > TOTAL_CW[version - 1] - EC_PER_BLOCK[version - 1] * NUM_BLOCKS[version - 1] - 2)
    version++;
  if (version > 5) return null;
  let best = null, bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const mod = buildMatrix(bytes, version, mask);
    const s = penalty(mod);
    if (s < bestScore) { bestScore = s; best = mod; }
  }
  return { size: best.length, version, modules: best };
}
export function qrSvg(text, px = 192) {
  const qr = qrMatrix(text);
  if (!qr) return "";
  const quiet = 4, dim = qr.size + quiet * 2;
  let path = "";
  qr.modules.forEach((row, y) => row.forEach((v, x) => {
    if (v) path += `M${x + quiet} ${y + quiet}h1v1h-1z`; }));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" `
    + `viewBox="0 0 ${dim} ${dim}" role="img" aria-label="Pairing QR code">`
    + `<rect width="${dim}" height="${dim}" fill="#fff"/>`
    + `<path d="${path}" fill="#111"/></svg>`;
}
export const _qrInternals = { formatBits, finalCodewords, dataCodewords,
  rsRemainder, rsDivisor, TOTAL_CW, EC_PER_BLOCK, NUM_BLOCKS };
