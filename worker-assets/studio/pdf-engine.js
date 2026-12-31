// studio/pdf-engine.js — pure-JS PDF engine (browser + Node, ESM).
// No CDN, no localStorage.
//
// Two layers:
//  1. Document model -> generatePdf() writes a valid PDF (correct xref,
//     %PDF header, Helvetica/Times/Courier base-14 fonts, JPEG + raw-RGB images).
//     Model coordinates are TOP-LEFT origin, points, y growing downwards.
//  2. Existing PDF bytes -> parse + rebuild. Page ops (merge/split/extract/
//     reorder/rotate/delete) copy the original indirect objects (unreachable
//     objects are garbage-collected, so deleted pages do not linger in the
//     file) and markup is added as real PDF annotations (FreeText, Highlight,
//     Square, Ink, Stamp with appearance streams).
// Limits (honest): PDFs using compressed object streams / xref streams
// (PDF 1.5+ "compressed" files) can be parsed for page count/metadata but
// page-op rebuild throws a clear error instead of corrupting them.
// Redaction on a model truly removes intersecting text items. Redaction on
// foreign bytes adds a black box AND best-effort scrubs text-showing
// operators positioned inside the rect; always verify before sharing.

import {
  toBytes, bytesToLatin1, latin1ToBytes, clamp, round, deepClone,
  parseColor, colorToRgb01, inflateZlib, parseDataUrl,
} from './common.js';

export class PdfError extends Error {
  constructor(message) { super(message); this.name = 'PdfError'; }
}

export const PAGE_SIZES = {
  a4: { width: 595.28, height: 841.89 },
  a5: { width: 419.53, height: 595.28 },
  letter: { width: 612, height: 792 },
  legal: { width: 612, height: 1008 },
  a3: { width: 841.89, height: 1190.55 },
};

const FONTS = {
  helvetica: 'Helvetica', 'helvetica-bold': 'Helvetica-Bold',
  'helvetica-italic': 'Helvetica-Oblique', 'helvetica-bolditalic': 'Helvetica-BoldOblique',
  times: 'Times-Roman', 'times-bold': 'Times-Bold', 'times-italic': 'Times-Italic',
  courier: 'Courier', 'courier-bold': 'Courier-Bold',
};
const FONT_KEYS = Object.keys(FONTS);

// ---------- model ----------
export function createPage({ size = 'a4', width, height, rotation = 0, background, items = [] } = {}) {
  const base = PAGE_SIZES[String(size).toLowerCase()] || PAGE_SIZES.a4;
  return {
    width: width ?? base.width, height: height ?? base.height,
    rotation: normalizeRotation(rotation), background, items: [...items],
  };
}

export function createDocument({ title = '', author = '', subject = '', keywords = '', pages = [] } = {}) {
  return { type: 'nexus-pdf', title, author, subject, keywords, pages: pages.map((p) => createPage(p)) };
}
export const createPdfDocument = createDocument;

export function addPage(doc, page = {}) {
  const p = createPage(page);
  doc.pages.push(p);
  return p;
}

function pageAt(doc, pageIndex) {
  const page = doc.pages[pageIndex];
  if (!page) throw new PdfError(`Page index ${pageIndex} out of range (0..${doc.pages.length - 1})`);
  return page;
}

/** Model helpers mutate the document and return it (builder style). */
export function addText(doc, pageIndex, item) { pageAt(doc, pageIndex).items.push({ type: 'text', ...item }); return doc; }
export function addRect(doc, pageIndex, item) { pageAt(doc, pageIndex).items.push({ type: 'rect', ...item }); return doc; }
export function addHighlightToPage(doc, pageIndex, item) { pageAt(doc, pageIndex).items.push({ type: 'highlight', ...item }); return doc; }
export function addDrawingToPage(doc, pageIndex, item) { pageAt(doc, pageIndex).items.push({ type: 'path', ...item }); return doc; }
export function addImageToPage(doc, pageIndex, item) { pageAt(doc, pageIndex).items.push({ type: 'image', ...item }); return doc; }
export function addSignatureToPage(doc, pageIndex, item) { pageAt(doc, pageIndex).items.push({ type: 'signature', ...item }); return doc; }
export function addStampToPage(doc, pageIndex, item) { pageAt(doc, pageIndex).items.push({ type: 'stamp', ...item }); return doc; }

function intersects(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}
function itemBox(item) {
  if (item.type === 'text') {
    const size = item.size ?? 12;
    return { x: item.x ?? 0, y: (item.y ?? 0) - size, width: item.maxWidth ?? String(item.text ?? '').length * size * 0.55, height: size * 1.4 };
  }
  if (item.width != null) return { x: item.x ?? 0, y: item.y ?? 0, width: item.width, height: item.height ?? 0 };
  return null;
}

/** True redaction on a model: removes intersecting text, leaves a black box. */
export function redactPage(doc, pageIndex, rect) {
  const page = pageAt(doc, pageIndex);
  page.items = page.items.filter((item) => {
    if (item.type !== 'text') return true;
    const box = itemBox(item);
    return !(box && intersects(box, rect));
  });
  page.items.push({ type: 'redaction', ...rect });
  return doc;
}

function normalizeRotation(deg) {
  const r = ((Math.round(Number(deg) || 0) % 360) + 360) % 360;
  return [0, 90, 180, 270].includes(r) ? r : Math.round(r / 90) * 90 % 360;
}

function isModel(input) {
  return input && typeof input === 'object' && !(input instanceof Uint8Array)
    && !(input instanceof ArrayBuffer) && Array.isArray(input.pages);
}
export function isPdf(bytes) {
  try {
    const b = toBytes(bytes);
    return b.length > 5 && bytesToLatin1(b.subarray(0, 5)) === '%PDF-';
  } catch { return false; }
}
function assertPdf(bytes) {
  if (!isPdf(bytes)) throw new PdfError('Not a PDF file (missing %PDF- header)');
}

// ---------- text encoding ----------
const WINANSI_MAP = {
  '\u2018': "'", '\u2019': "'", '\u201c': '"', '\u201d': '"', '\u2013': '-', '\u2014': '-',
  '\u2026': '...', '\u2022': '\x95', '\u20ac': '\x80', '\u00a0': ' ', '\u2192': '->',
  '\u2713': 'v', '\u00d7': 'x',
};
export function toWinAnsi(text) {
  return String(text ?? '').split('').map((ch) => {
    if (WINANSI_MAP[ch]) return WINANSI_MAP[ch];
    const code = ch.charCodeAt(0);
    return code <= 0xff ? ch : '?';
  }).join('');
}
function pdfString(text) {
  return `(${toWinAnsi(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)').replace(/\r/g, '\\r').replace(/\n/g, '\\n')})`;
}
function unescapePdfString(s) {
  return s.replace(/\\([nrtbf()\\]|[0-7]{1,3}|\r\n|\n|\r)?/g, (_, esc) => {
    if (!esc) return '';
    if (/^[0-7]+$/.test(esc)) return String.fromCharCode(parseInt(esc, 8) & 0xff);
    return { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' }[esc] ?? '';
  });
}

function estimateTextWidth(text, size, font) {
  const factor = font?.startsWith('courier') ? 0.6 : font?.includes('bold') ? 0.56 : 0.52;
  return String(text).length * size * factor;
}
function wrapText(text, maxWidth, size, font) {
  const lines = [];
  for (const paragraph of String(text ?? '').split('\n')) {
    if (!maxWidth || estimateTextWidth(paragraph, size, font) <= maxWidth) { lines.push(paragraph); continue; }
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (estimateTextWidth(candidate, size, font) > maxWidth && line) { lines.push(line); line = word; }
      else line = candidate;
    }
    lines.push(line);
  }
  return lines;
}

const num = (n) => String(round(Number(n) || 0, 2));
function fillColorOp(color) { const [r, g, b] = colorToRgb01(color ?? '#000000'); return `${r} ${g} ${b} rg`; }
function strokeColorOp(color) { const [r, g, b] = colorToRgb01(color ?? '#000000'); return `${r} ${g} ${b} RG`; }

function normalizePoints(points) {
  return (points ?? []).map((p) => (Array.isArray(p) ? { x: p[0], y: p[1] } : { x: p.x, y: p.y }));
}

// ---------- generation ----------
/**
 * Generate a valid PDF from a model, a pages array, or plain text.
 * Returns Uint8Array starting with %PDF-.
 */
export function generatePdf(input = {}, options = {}) {
  let doc;
  if (typeof input === 'string') {
    doc = createDocument({ title: options.title ?? '', pages: [createPage({
      size: options.size ?? 'a4',
      items: [{ type: 'text', text: input, x: 56, y: 72, size: options.fontSize ?? 12, maxWidth: 483 }],
    })] });
  } else if (Array.isArray(input)) {
    doc = createDocument({ ...options, pages: input });
  } else if (isModel(input)) {
    doc = { ...createDocument(options), ...input, pages: input.pages.map((p) => createPage(p)) };
  } else {
    doc = createDocument({ ...input, ...options });
  }
  if (!doc.pages.length) doc.pages = [createPage()];

  const objects = []; // index+1 = object number, latin1 string body
  const alloc = (body) => { objects.push(body ?? ''); return objects.length; };
  const setObj = (n, body) => { objects[n - 1] = body; };

  const catalogNum = alloc();
  const pagesNum = alloc();
  const fontNums = {};
  for (const key of FONT_KEYS) {
    fontNums[key] = alloc(`<< /Type /Font /Subtype /Type1 /BaseFont /${FONTS[key]} /Encoding /WinAnsiEncoding >>`);
  }
  const gsCache = new Map();
  const gsFor = (opacity) => {
    const key = round(clamp(opacity, 0, 1), 3);
    if (!gsCache.has(key)) {
      gsCache.set(key, { name: `GS${gsCache.size + 1}`, num: alloc(`<< /Type /ExtGState /ca ${key} /CA ${key} >>`) });
    }
    return gsCache.get(key);
  };

  const pageNums = [];
  for (const page of doc.pages) {
    const H = page.height;
    const ops = [];
    const imageRefs = [];
    const gsUsed = new Map();
    const redactions = page.items.filter((i) => i.type === 'redaction');

    if (page.background) {
      ops.push(fillColorOp(page.background), `0 0 ${num(page.width)} ${num(H)} re f`);
    }
    const withOpacity = (item, draw) => {
      if (item.opacity != null && item.opacity < 1) {
        const gs = gsFor(item.opacity);
        gsUsed.set(gs.name, gs.num);
        ops.push('q', `/${gs.name} gs`);
        draw();
        ops.push('Q');
      } else draw();
    };

    for (const item of page.items) {
      const x = item.x ?? 0; const y = item.y ?? 0;
      switch (item.type) {
        case 'text': case 'signature': {
          const isSig = item.type === 'signature';
          if (isSig && item.points?.length) { drawPath(item); break; }
          const text = item.text ?? '';
          const box = itemBox({ ...item, type: 'text' });
          if (redactions.some((r) => box && intersects(box, r))) break; // redacted: never emitted
          const size = item.size ?? (isSig ? 22 : 12);
          const font = item.font ?? (isSig ? 'times-italic' : item.bold ? 'helvetica-bold' : item.italic ? 'helvetica-italic' : 'helvetica');
          const lineHeight = item.lineHeight ?? size * 1.35;
          const lines = wrapText(text, item.maxWidth, size, font);
          ops.push('BT', fillColorOp(item.color ?? '#000000'),
            `/F${FONT_KEYS.indexOf(font) + 1} ${num(size)} Tf`);
          lines.forEach((line, i) => {
            let lx = x;
            const w = estimateTextWidth(line, size, font);
            if (item.align === 'center' && item.maxWidth) lx = x + (item.maxWidth - w) / 2;
            if (item.align === 'right' && item.maxWidth) lx = x + item.maxWidth - w;
            ops.push(`1 0 0 1 ${num(lx)} ${num(H - y - i * lineHeight)} Tm`, `${pdfString(line)} Tj`);
          });
          ops.push('ET');
          break;
        }
        case 'rect': case 'highlight': case 'redaction': {
          const w = item.width ?? 0; const h = item.height ?? 0;
          const draw = () => {
            if (item.type === 'redaction') ops.push(fillColorOp(item.color ?? '#000000'));
            else if (item.fill || item.type === 'highlight') ops.push(fillColorOp(item.fill ?? item.color ?? '#ffff00'));
            if (item.stroke) ops.push(strokeColorOp(item.stroke), `${num(item.lineWidth ?? 1)} w`);
            const paint = item.type === 'redaction' || item.fill || item.type === 'highlight'
              ? (item.stroke ? 'B' : 'f') : 'S';
            ops.push(`${num(x)} ${num(H - y - h)} ${num(w)} ${num(h)} re ${paint}`);
          };
          withOpacity(item.type === 'highlight' && item.opacity == null ? { ...item, opacity: 0.45 } : item, draw);
          break;
        }
        case 'line': {
          ops.push(strokeColorOp(item.color ?? '#000000'), `${num(item.width ?? 1)} w`,
            `${num(item.x1)} ${num(H - item.y1)} m ${num(item.x2)} ${num(H - item.y2)} l S`);
          break;
        }
        case 'circle': case 'ellipse': {
          const rx = item.rx ?? item.r ?? 20; const ry = item.ry ?? item.r ?? 20;
          const cx = x; const cy = H - y; const k = 0.5523;
          if (item.fill) ops.push(fillColorOp(item.fill));
          if (item.stroke || !item.fill) ops.push(strokeColorOp(item.stroke ?? item.color ?? '#000000'), `${num(item.lineWidth ?? 1)} w`);
          ops.push(
            `${num(cx + rx)} ${num(cy)} m`,
            `${num(cx + rx)} ${num(cy + k * ry)} ${num(cx + k * rx)} ${num(cy + ry)} ${num(cx)} ${num(cy + ry)} c`,
            `${num(cx - k * rx)} ${num(cy + ry)} ${num(cx - rx)} ${num(cy + k * ry)} ${num(cx - rx)} ${num(cy)} c`,
            `${num(cx - rx)} ${num(cy - k * ry)} ${num(cx - k * rx)} ${num(cy - ry)} ${num(cx)} ${num(cy - ry)} c`,
            `${num(cx + k * rx)} ${num(cy - ry)} ${num(cx + rx)} ${num(cy - k * ry)} ${num(cx + rx)} ${num(cy)} c`,
            item.fill && item.stroke ? 'B' : item.fill ? 'f' : 'S');
          break;
        }
        case 'path': case 'draw': drawPath(item); break;
        case 'image': {
          const img = imageObject(item);
          const imgNum = alloc(img.body);
          const name = `Im${imageRefs.length + 1}`;
          imageRefs.push({ name, num: imgNum });
          const w = item.width ?? img.width; const h = item.height ?? img.height;
          withOpacity(item, () => {
            ops.push('q', `${num(w)} 0 0 ${num(h)} ${num(x)} ${num(H - y - h)} cm`, `/${name} Do`, 'Q');
          });
          break;
        }
        case 'stamp': {
          const w = item.width ?? 160; const h = item.height ?? 48;
          const color = item.color ?? '#b91c1c';
          const rot = ((item.rotation ?? -8) * Math.PI) / 180;
          const cx = x + w / 2; const cy = H - (y + h / 2);
          ops.push('q',
            `${num(Math.cos(rot))} ${num(Math.sin(rot))} ${num(-Math.sin(rot))} ${num(Math.cos(rot))} ${num(cx)} ${num(cy)} cm`,
            strokeColorOp(color), '2 w',
            `${num(-w / 2)} ${num(-h / 2)} ${num(w)} ${num(h)} re S`,
            'BT', fillColorOp(color), `/F${FONT_KEYS.indexOf('helvetica-bold') + 1} ${num(item.size ?? 14)} Tf`,
            `1 0 0 1 ${num(-estimateTextWidth(item.text ?? '', item.size ?? 14, 'helvetica-bold') / 2)} ${num(-(item.size ?? 14) / 3)} Tm`,
            `${pdfString(item.text ?? 'STAMP')} Tj`, 'ET', 'Q');
          break;
        }
        default:
          throw new PdfError(`Unknown page item type: ${item.type}`);
      }
    }
    function drawPath(item) {
      const points = normalizePoints(item.points);
      if (points.length < 2) return;
      ops.push(strokeColorOp(item.color ?? '#000000'), `${num(item.width ?? item.lineWidth ?? 2)} w`,
        '1 J 1 j',
        `${num(points[0].x)} ${num(H - points[0].y)} m`,
        ...points.slice(1).map((p) => `${num(p.x)} ${num(H - p.y)} l`),
        item.fill ? 'b' : 'S');
      if (item.fill) { /* fill colour set by stroke op above is close enough for signatures */ }
    }

    const content = ops.join('\n');
    const contentNum = alloc(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    const fontDict = FONT_KEYS.map((k, i) => `/F${i + 1} ${fontNums[k]} 0 R`).join(' ');
    const xobjectDict = imageRefs.length
      ? ` /XObject << ${imageRefs.map((r) => `/${r.name} ${r.num} 0 R`).join(' ')} >>` : '';
    const gsDict = gsUsed.size
      ? ` /ExtGState << ${[...gsUsed].map(([n, ref]) => `/${n} ${ref} 0 R`).join(' ')} >>` : '';
    const pageNum = alloc(
      `<< /Type /Page /Parent ${pagesNum} 0 R /MediaBox [0 0 ${num(page.width)} ${num(page.height)}]` +
      (page.rotation ? ` /Rotate ${page.rotation}` : '') +
      ` /Resources << /Font << ${fontDict} >>${xobjectDict}${gsDict} >> /Contents ${contentNum} 0 R >>`);
    pageNums.push(pageNum);
  }

  setObj(pagesNum, `<< /Type /Pages /Kids [${pageNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageNums.length} >>`);
  setObj(catalogNum, `<< /Type /Catalog /Pages ${pagesNum} 0 R >>`);
  const infoNum = alloc(
    `<< /Title ${pdfString(doc.title ?? '')} /Author ${pdfString(doc.author ?? '')}` +
    ` /Subject ${pdfString(doc.subject ?? '')} /Keywords ${pdfString(doc.keywords ?? '')}` +
    ` /Creator (NEXUS Studio) /Producer (NEXUS Studio pdf-engine) >>`);

  return assemblePdf(objects.map((body, i) => ({ num: i + 1, body })), catalogNum, infoNum);
}
export const buildPdf = generatePdf;
export const exportPdf = generatePdf;
export const createPdf = generatePdf;

function imageObject(item) {
  let bytes = item.bytes ?? item.data;
  let format = item.format;
  if (!bytes && item.dataUrl) {
    const parsed = parseDataUrl(item.dataUrl);
    bytes = parsed.bytes;
    format = format ?? (parsed.mime.includes('jpeg') || parsed.mime.includes('jpg') ? 'jpeg' : parsed.mime.split('/')[1]);
  }
  if (!bytes) throw new PdfError('Image item needs bytes/data or dataUrl');
  bytes = toBytes(bytes);
  const isJpeg = format === 'jpeg' || format === 'jpg' || (bytes[0] === 0xff && bytes[1] === 0xd8);
  if (isJpeg) {
    const dims = jpegDimensions(bytes) ?? { width: item.widthPx ?? 100, height: item.heightPx ?? 100 };
    return {
      width: dims.width, height: dims.height,
      body: `<< /Type /XObject /Subtype /Image /Width ${dims.width} /Height ${dims.height}` +
        ` /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\n` +
        `stream\n${bytesToLatin1(bytes)}\nendstream`,
    };
  }
  if (format === 'rgb' || format === 'raw') {
    const w = item.widthPx; const h = item.heightPx;
    if (!w || !h || bytes.length < w * h * 3) throw new PdfError('Raw RGB image needs widthPx/heightPx and w*h*3 bytes');
    return {
      width: w, height: h,
      body: `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h}` +
        ` /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${w * h * 3} >>\n` +
        `stream\n${bytesToLatin1(bytes.subarray(0, w * h * 3))}\nendstream`,
    };
  }
  throw new PdfError(`Unsupported image format for PDF embedding: ${format ?? 'unknown'} (use jpeg or raw rgb)`);
}

export function jpegDimensions(bytes) {
  const b = toBytes(bytes);
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let pos = 2;
  while (pos + 9 < b.length) {
    if (b[pos] !== 0xff) { pos++; continue; }
    const marker = b[pos + 1];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (b[pos + 5] << 8) | b[pos + 6], width: (b[pos + 7] << 8) | b[pos + 8] };
    }
    const len = (b[pos + 2] << 8) | b[pos + 3];
    pos += 2 + len;
  }
  return null;
}

/** Assemble indirect objects [{num, body(latin1)}] into a PDF with xref table. */
export function assemblePdf(objects, rootNum, infoNum) {
  const sorted = [...objects].sort((a, b) => a.num - b.num);
  const maxNum = sorted.length ? sorted[sorted.length - 1].num : 0;
  let out = '%PDF-1.7\n%\xe2\xe3\xcf\xd3\n';
  const offsets = new Map();
  for (const obj of sorted) {
    offsets.set(obj.num, out.length);
    out += `${obj.num} 0 obj\n${obj.body}\nendobj\n`;
  }
  const xrefPos = out.length;
  out += `xref\n0 ${maxNum + 1}\n0000000000 65535 f \n`;
  for (let n = 1; n <= maxNum; n++) {
    out += offsets.has(n)
      ? `${String(offsets.get(n)).padStart(10, '0')} 00000 n \n`
      : '0000000000 65535 f \n';
  }
  out += `trailer\n<< /Size ${maxNum + 1} /Root ${rootNum} 0 R` +
    (infoNum ? ` /Info ${infoNum} 0 R` : '') +
    ` >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return latin1ToBytes(out);
}

// ---------- parsing ----------
function scanObjects(text) {
  const objects = new Map();
  const re = /(?:^|\n)(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const num = Number(m[1]);
    const bodyStart = re.lastIndex;
    const streamIdx = text.indexOf('stream', bodyStart);
    const endIdx = text.indexOf('endobj', bodyStart);
    if (endIdx === -1) break;
    let bodyEnd = endIdx;
    let stream = null;
    let dictText = text.slice(bodyStart, endIdx).trim();
    if (streamIdx !== -1 && streamIdx < endIdx) {
      dictText = text.slice(bodyStart, streamIdx).trim();
      let dataStart = streamIdx + 6;
      if (text[dataStart] === '\r') dataStart++;
      if (text[dataStart] === '\n') dataStart++;
      const lenMatch = dictText.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/);
      let dataEnd;
      if (lenMatch) {
        dataEnd = dataStart + Number(lenMatch[1]);
      } else {
        const endStream = text.indexOf('endstream', dataStart);
        dataEnd = endStream === -1 ? endIdx : endStream;
        while (dataEnd > dataStart && (text[dataEnd - 1] === '\n' || text[dataEnd - 1] === '\r')) dataEnd--;
      }
      stream = text.slice(dataStart, dataEnd);
      bodyEnd = text.indexOf('endobj', dataEnd);
      if (bodyEnd === -1) bodyEnd = endIdx;
      re.lastIndex = bodyEnd + 6;
    } else {
      re.lastIndex = endIdx + 6;
    }
    // Later revisions (incremental updates) win.
    objects.set(num, {
      num, gen: Number(m[2]), dictText, stream,
      raw: text.slice(bodyStart, bodyEnd).trim(),
    });
  }
  return objects;
}

function refOf(dictText, key) {
  const m = String(dictText).match(new RegExp(`/${key}\\s+(\\d+)\\s+\\d+\\s+R`));
  return m ? Number(m[1]) : null;
}
function refsIn(text) {
  return [...String(text).matchAll(/\b(\d+)\s+\d+\s+R\b/g)].map((m) => Number(m[1]));
}
function numberOf(dictText, key) {
  const m = String(dictText).match(new RegExp(`/${key}\\s+(-?[\\d.]+)`));
  return m ? Number(m[1]) : null;
}
function stringOf(dictText, key) {
  const m = String(dictText).match(new RegExp(`/${key}\\s*\\(((?:\\\\.|[^\\\\()])*)\\)`));
  return m ? unescapePdfString(m[1]) : '';
}
function mediaBoxOf(dictText) {
  const m = String(dictText).match(/\/MediaBox\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\]/);
  return m ? m.slice(1).map(Number) : null;
}

function walkPages(objects, nodeNum, inherited, out, seen = new Set()) {
  if (nodeNum == null || seen.has(nodeNum)) return;
  seen.add(nodeNum);
  const obj = objects.get(nodeNum);
  if (!obj) return;
  const mediaBox = mediaBoxOf(obj.dictText) ?? inherited.mediaBox;
  const rotation = numberOf(obj.dictText, 'Rotate') ?? inherited.rotation ?? 0;
  const isPage = /\/Type\s*\/Page(?![a-zA-Z])/.test(obj.dictText);
  const kidsMatch = obj.dictText.match(/\/Kids\s*\[([^\]]*)\]/);
  if (isPage || !kidsMatch) {
    if (isPage || inherited.fromPages) {
      out.push({ objectNum: nodeNum, mediaBox, rotation: normalizeRotation(rotation), dictText: obj.dictText });
    }
    return;
  }
  for (const kid of refsIn(kidsMatch[1])) {
    walkPages(objects, kid, { mediaBox, rotation, fromPages: true }, out, seen);
  }
}

function parseStructure(bytes) {
  assertPdf(bytes);
  const text = bytesToLatin1(toBytes(bytes));
  const version = (text.match(/^%PDF-([\d.]+)/) || [])[1] ?? '';
  const objects = scanObjects(text);
  const trailerMatch = text.match(/trailer\s*<<([\s\S]*?)>>/g);
  const lastTrailer = trailerMatch ? trailerMatch[trailerMatch.length - 1] : '';
  let rootNum = refOf(lastTrailer, 'Root');
  let infoNum = refOf(lastTrailer, 'Info');
  if (rootNum == null) {
    for (const obj of objects.values()) {
      if (/\/Type\s*\/Catalog/.test(obj.dictText)) { rootNum = obj.num; break; }
    }
  }
  const catalog = rootNum != null ? objects.get(rootNum) : null;
  const pagesRootNum = catalog ? refOf(catalog.dictText, 'Pages') : null;
  const pages = [];
  if (pagesRootNum != null) walkPages(objects, pagesRootNum, {}, pages);
  if (!pages.length) {
    // Fallback: every /Type /Page object in file order.
    for (const obj of objects.values()) {
      if (/\/Type\s*\/Page(?![a-zA-Z])/.test(obj.dictText)) {
        pages.push({ objectNum: obj.num, mediaBox: mediaBoxOf(obj.dictText), rotation: normalizeRotation(numberOf(obj.dictText, 'Rotate') ?? 0), dictText: obj.dictText });
      }
    }
  }
  const info = infoNum != null ? objects.get(infoNum) : null;
  const hasObjectStreams = [...objects.values()].some((o) => /\/Type\s*\/(ObjStm|XRef)/.test(o.dictText));
  return {
    version, objects, rootNum, infoNum, pagesRootNum, pages,
    encrypted: /\/Encrypt\b/.test(lastTrailer) || [...objects.values()].some((o) => /\/Filter\s*\/Standard/.test(o.dictText)),
    hasObjectStreams,
    metadata: info ? {
      title: stringOf(info.dictText, 'Title'), author: stringOf(info.dictText, 'Author'),
      subject: stringOf(info.dictText, 'Subject'), keywords: stringOf(info.dictText, 'Keywords'),
      creator: stringOf(info.dictText, 'Creator'), producer: stringOf(info.dictText, 'Producer'),
    } : { title: '', author: '', subject: '', keywords: '', creator: '', producer: '' },
  };
}

function contentRefsOf(pageDict) {
  const single = refOf(pageDict, 'Contents');
  if (single != null) return [single];
  const arr = String(pageDict).match(/\/Contents\s*\[([^\]]*)\]/);
  return arr ? refsIn(arr[1]) : [];
}

export function extractTextFromContentStream(content) {
  const text = String(content ?? '');
  let out = '';
  const tokenRe = /\(((?:\\.|[^\\()])*)\)\s*(Tj|'|")|\[((?:\\.|[^\]])*)\]\s*TJ|<([0-9a-fA-F\s]+)>\s*Tj|\b(Td|TD|T\*|ET)\b/g;
  let m;
  while ((m = tokenRe.exec(text)) !== null) {
    if (m[1] !== undefined) out += unescapePdfString(m[1]) + (m[2] === "'" || m[2] === '"' ? '\n' : '');
    else if (m[3] !== undefined) {
      for (const part of m[3].matchAll(/\(((?:\\.|[^\\()])*)\)|(-?[\d.]+)/g)) {
        if (part[1] !== undefined) out += unescapePdfString(part[1]);
        else if (Number(part[2]) < -120) out += ' ';
      }
    } else if (m[4] !== undefined) {
      const hex = m[4].replace(/\s+/g, '');
      let decoded = '';
      for (let i = 0; i + 1 < hex.length; i += 2) decoded += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
      out += decoded;
    } else if (m[5]) out += '\n';
  }
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

async function decodedStream(obj) {
  if (!obj || obj.stream == null) return '';
  if (/\/FlateDecode/.test(obj.dictText)) {
    try { return bytesToLatin1(await inflateZlib(latin1ToBytes(obj.stream))); }
    catch { return ''; }
  }
  return obj.stream;
}

/** Synchronous parse: structure + text from uncompressed content streams. */
export function parsePdfSync(bytes) {
  const s = parseStructure(bytes);
  return finishParse(s, (page) => contentRefsOf(page.dictText)
    .map((ref) => {
      const obj = s.objects.get(ref);
      return obj && !/\/FlateDecode/.test(obj.dictText) ? extractTextFromContentStream(obj.stream ?? '') : '';
    }).filter(Boolean).join('\n'));
}

/** Async parse: also inflates FlateDecode content streams for text. */
export async function parsePdf(bytes) {
  const s = parseStructure(bytes);
  const texts = [];
  for (const page of s.pages) {
    const parts = [];
    for (const ref of contentRefsOf(page.dictText)) {
      parts.push(extractTextFromContentStream(await decodedStream(s.objects.get(ref))));
    }
    texts.push(parts.filter(Boolean).join('\n'));
  }
  return finishParse(s, (_, i) => texts[i] ?? '');
}

function finishParse(s, textFor) {
  const pages = s.pages.map((page, index) => {
    const box = page.mediaBox ?? [0, 0, 612, 792];
    return {
      index, objectNum: page.objectNum, mediaBox: box,
      width: Math.abs(box[2] - box[0]), height: Math.abs(box[3] - box[1]),
      rotation: page.rotation, text: textFor(page, index),
    };
  });
  return {
    version: s.version, pageCount: pages.length, pages,
    metadata: s.metadata, encrypted: s.encrypted,
    hasObjectStreams: s.hasObjectStreams,
    text: pages.map((p) => p.text).filter(Boolean).join('\n\n'),
  };
}

export async function getPageCount(input) {
  if (isModel(input)) return input.pages.length;
  return (await parsePdf(input)).pageCount;
}

export async function extractText(input) {
  if (isModel(input)) {
    return input.pages.map((page) => page.items
      .filter((i) => i.type === 'text' || i.type === 'stamp')
      .map((i) => i.text ?? '').join('\n')).join('\n\n');
  }
  return (await parsePdf(input)).text;
}

/** Page spec: "1-3,5" (1-based string) or [0,2] (0-based array). */
export function parsePageRange(spec, pageCount) {
  let indices;
  if (spec == null) indices = Array.from({ length: pageCount }, (_, i) => i);
  else if (typeof spec === 'string') {
    indices = [];
    for (const part of spec.split(',').map((p) => p.trim()).filter(Boolean)) {
      const range = part.match(/^(\d+)\s*-\s*(\d+)$/);
      if (range) {
        const [a, b] = [Number(range[1]), Number(range[2])];
        const step = a <= b ? 1 : -1;
        for (let n = a; step > 0 ? n <= b : n >= b; n += step) indices.push(n - 1);
      } else if (/^\d+$/.test(part)) indices.push(Number(part) - 1);
      else throw new PdfError(`Invalid page range part: ${part}`);
    }
  } else if (Array.isArray(spec)) indices = spec.map(Number);
  else if (typeof spec === 'object' && 'from' in spec) {
    indices = [];
    for (let n = spec.from; n <= (spec.to ?? spec.from); n++) indices.push(n);
  } else throw new PdfError('Page spec must be a string like "1-3,5" or an array of 0-based indices');
  for (const i of indices) {
    if (!Number.isInteger(i) || i < 0 || i >= pageCount) {
      throw new PdfError(`Page index ${i} out of range (document has ${pageCount} pages)`);
    }
  }
  return indices;
}

// ---------- rebuild (page ops + annotations on existing bytes) ----------
function setDictEntry(dictText, key, valueText, replaceRe) {
  let dict = dictText.trim();
  if (replaceRe && replaceRe.test(dict)) return dict.replace(replaceRe, `/${key} ${valueText}`);
  const close = dict.lastIndexOf('>>');
  if (close === -1) throw new PdfError('Malformed page dictionary');
  return `${dict.slice(0, close)}/${key} ${valueText} ${dict.slice(close)}`;
}

function annotationObjects(spec, pageHeight, alloc) {
  // Returns array of new object numbers; coords converted top-left -> PDF.
  const H = pageHeight;
  const x = spec.x ?? 0; const y = spec.y ?? 0;
  const w = spec.width ?? 0; const h = spec.height ?? 0;
  const rect = `[${num(x)} ${num(H - y - h)} ${num(x + w)} ${num(H - y)}]`;
  const [r, g, b] = colorToRgb01(spec.color ?? '#000000');
  const base = `/Type /Annot /Rect ${rect} /F 4`;
  const contents = spec.text ? ` /Contents ${pdfString(spec.text)}` : '';
  switch (spec.kind) {
    case 'text': {
      const size = spec.size ?? 12;
      const textRect = `[${num(x)} ${num(H - y - size * 1.6)} ${num(x + (spec.width ?? 220))} ${num(H - y + size * 0.4)}]`;
      return [alloc(`<< ${base.replace(/\/Rect \[[^\]]*\]/, `/Rect ${textRect}`)} /Subtype /FreeText${contents}` +
        ` /DA (${r} ${g} ${b} rg /Helv ${num(size)} Tf) /Q 0 /Border [0 0 0] >>`)];
    }
    case 'highlight': {
      const quad = `[${num(x)} ${num(H - y)} ${num(x + w)} ${num(H - y)} ${num(x)} ${num(H - y - h)} ${num(x + w)} ${num(H - y - h)}]`;
      return [alloc(`<< ${base} /Subtype /Highlight /QuadPoints ${quad} /C [${r} ${g} ${b}] /CA ${num(spec.opacity ?? 0.45)}${contents} >>`)];
    }
    case 'redaction': case 'rect': {
      const fill = spec.kind === 'redaction' ? '#000000' : (spec.fill ?? spec.color ?? '#000000');
      const [fr, fg, fb] = colorToRgb01(fill);
      return [alloc(`<< ${base} /Subtype /Square /C [${fr} ${fg} ${fb}] /IC [${fr} ${fg} ${fb}] /Border [0 0 0]${contents} >>`)];
    }
    case 'draw': case 'signature': {
      if (spec.text && !spec.points?.length) {
        return annotationObjects({ ...spec, kind: 'text', size: spec.size ?? 20, color: spec.color ?? '#1e3a8a' }, H, alloc);
      }
      const points = normalizePoints(spec.points);
      if (points.length < 2) throw new PdfError('Drawing/signature annotation needs at least 2 points');
      const xs = points.map((p) => p.x); const ys = points.map((p) => p.y);
      const inkRect = `[${num(Math.min(...xs))} ${num(H - Math.max(...ys))} ${num(Math.max(...xs))} ${num(H - Math.min(...ys))}]`;
      const inkList = `[${points.map((p) => `${num(p.x)} ${num(H - p.y)}`).join(' ')}]`;
      return [alloc(`<< /Type /Annot /Rect ${inkRect} /F 4 /Subtype /Ink /InkList [${inkList}]` +
        ` /C [${r} ${g} ${b}] /BS << /W ${num(spec.width ?? spec.lineWidth ?? 2)} >>${contents} >>`)];
    }
    case 'stamp': {
      const sw = spec.width ?? 160; const sh = spec.height ?? 48;
      const size = spec.size ?? 14;
      const fontNum = alloc('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
      const label = spec.text ?? 'STAMP';
      const stream = `${r} ${g} ${b} RG 2 w 1 1 ${num(sw - 2)} ${num(sh - 2)} re S ` +
        `BT ${r} ${g} ${b} rg /F1 ${num(size)} Tf 1 0 0 1 ${num(Math.max(4, (sw - estimateTextWidth(label, size, 'helvetica-bold')) / 2))} ${num(sh / 2 - size / 3)} Tm ${pdfString(label)} Tj ET`;
      const apNum = alloc(`<< /Type /XObject /Subtype /Form /BBox [0 0 ${num(sw)} ${num(sh)}] ` +
        `/Resources << /Font << /F1 ${fontNum} 0 R >> >> /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
      const stampRect = `[${num(x)} ${num(H - y - sh)} ${num(x + sw)} ${num(H - y)}]`;
      return [alloc(`<< /Type /Annot /Rect ${stampRect} /F 4 /Subtype /Stamp /Name /Approved${contents} ` +
        (spec.opacity != null ? `/CA ${num(clamp(spec.opacity, 0, 1))} ` : '') +
        `/AP << /N ${apNum} 0 R >> >>`)];
    }
    case 'image': {
      const img = imageObject(spec);
      const imgNum = alloc(img.body);
      const iw = spec.width ?? img.width; const ih = spec.height ?? img.height;
      const stream = `q ${num(iw)} 0 0 ${num(ih)} 0 0 cm /Im1 Do Q`;
      const apNum = alloc(`<< /Type /XObject /Subtype /Form /BBox [0 0 ${num(iw)} ${num(ih)}] ` +
        `/Resources << /XObject << /Im1 ${imgNum} 0 R >> >> /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
      const imgRect = `[${num(x)} ${num(H - y - ih)} ${num(x + iw)} ${num(H - y)}]`;
      return [alloc(`<< /Type /Annot /Rect ${imgRect} /F 4 /Subtype /Stamp /Name /Approved${contents} ` +
        `/AP << /N ${apNum} 0 R >> >>`)];
    }
    default:
      throw new PdfError(`Unknown annotation kind: ${spec.kind}`);
  }
}

async function scrubContent(objects, pageDict, rects, pageHeight) {
  // Best-effort: blank text-showing operators whose position falls in a rect.
  const replacements = new Map();
  for (const ref of contentRefsOf(pageDict)) {
    const obj = objects.get(ref);
    if (!obj || obj.stream == null) continue;
    let content = await decodedStream(obj);
    if (!content) continue;
    let cx = 0; let cy = 0;
    content = content.replace(
      /(-?[\d.]+)\s+(-?[\d.]+)\s+(Td|TD)\b|1\s+0\s+0\s+1\s+(-?[\d.]+)\s+(-?[\d.]+)\s+Tm|\(((?:\\.|[^\\()])*)\)\s*(Tj|'|")/g,
      (match, tdX, tdY, tdOp, tmX, tmY, str, showOp) => {
        if (tdOp) { cx += Number(tdX); cy += Number(tdY); return match; }
        if (tmX !== undefined) { cx = Number(tmX); cy = Number(tmY); return match; }
        const topY = pageHeight - cy;
        const inside = rects.some((r) => cx >= r.x - 2 && cx <= r.x + r.width && topY >= r.y - 2 && topY <= r.y + r.height + 14);
        return inside ? `() ${showOp}` : match;
      });
    replacements.set(ref, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  }
  return replacements;
}

/**
 * Core rebuild. sources: [{bytes, pageIndices, rotations:Map, annotations:Map,
 * redactions:Map}] — indices refer to each source's own pages.
 */
async function rebuild(sources, { title, author, subject, keywords } = {}) {
  const newObjects = []; // {num, body}
  let nextNum = 1;
  const alloc = (body) => { const n = nextNum++; newObjects.push({ num: n, body: body ?? '' }); return n; };
  const setNew = (n, body) => { newObjects.find((o) => o.num === n).body = body; };

  const catalogNum = alloc();
  const pagesNum = alloc();
  const keptPageNums = [];
  let infoBody = null;
  let needsAcroForm = false;

  for (const source of sources) {
    const s = parseStructure(source.bytes);
    if (s.encrypted) throw new PdfError('PDF is encrypted; page operations are not supported');
    if (s.hasObjectStreams) {
      throw new PdfError('PDF uses compressed object/xref streams; page-operation rebuild is not supported for this file');
    }
    if (!s.pages.length) throw new PdfError('No pages found in PDF');
    const indices = source.pageIndices ?? s.pages.map((_, i) => i);

    // Garbage-collect: only objects reachable from kept pages (+ info).
    const reachable = new Set();
    const queue = indices.map((i) => s.pages[i].objectNum);
    if (s.infoNum != null && !infoBody) queue.push(s.infoNum);
    while (queue.length) {
      const n = queue.pop();
      if (reachable.has(n) || !s.objects.has(n)) continue;
      if (n === s.rootNum || n === s.pagesRootNum) continue;
      reachable.add(n);
      for (const ref of refsIn(s.objects.get(n).dictText)) queue.push(ref);
    }

    // Renumber this source's objects into the output space.
    const remap = new Map();
    for (const n of reachable) remap.set(n, alloc());
    const rewriteRefs = (text) => String(text).replace(/\b(\d+)\s+(\d+)\s+R\b/g,
      (m, n) => (remap.has(Number(n)) ? `${remap.get(Number(n))} 0 R` : m));

    for (const n of reachable) {
      const obj = s.objects.get(n);
      if (n === s.infoNum && !infoBody) {
        infoBody = rewriteRefs(obj.raw);
        setNew(remap.get(n), infoBody);
        continue;
      }
      setNew(remap.get(n), obj.stream != null
        ? `${rewriteRefs(obj.dictText)}\nstream\n${obj.stream}\nendstream`
        : rewriteRefs(obj.raw));
    }
    if (s.infoNum != null && remap.has(s.infoNum)) source._infoNum = remap.get(s.infoNum);

    for (const index of indices) {
      const page = s.pages[index];
      const outNum = remap.get(page.objectNum);
      let dict = rewriteRefs(page.dictText);
      dict = setDictEntry(dict, 'Parent', `${pagesNum} 0 R`, /\/Parent\s+\d+\s+\d+\s+R/);
      const rotation = source.rotations?.get(index);
      if (rotation != null) {
        dict = setDictEntry(dict, 'Rotate', String(normalizeRotation(rotation)), /\/Rotate\s+-?\d+/);
      }
      const box = page.mediaBox ?? [0, 0, 612, 792];
      const pageHeight = Math.abs(box[3] - box[1]);

      const annotSpecs = [...(source.annotations?.get(index) ?? [])];
      const redactionRects = source.redactions?.get(index) ?? [];
      for (const rect of redactionRects) annotSpecs.push({ kind: 'redaction', ...rect });

      if (redactionRects.length) {
        const replacements = await scrubContent(s.objects, page.dictText, redactionRects, pageHeight);
        for (const [ref, body] of replacements) {
          if (remap.has(ref)) setNew(remap.get(ref), body);
        }
      }

      if (annotSpecs.length) {
        const annotNums = [];
        for (const spec of annotSpecs) {
          if (spec.kind === 'text' || (spec.kind === 'signature' && spec.text)) needsAcroForm = true;
          annotNums.push(...annotationObjects(spec, pageHeight, alloc));
        }
        const annotRefs = annotNums.map((n) => `${n} 0 R`).join(' ');
        const existingArray = dict.match(/\/Annots\s*\[([^\]]*)\]/);
        const existingRef = refOf(dict, 'Annots');
        if (existingArray) {
          dict = dict.replace(/\/Annots\s*\[[^\]]*\]/, `/Annots [${existingArray[1].trim()} ${annotRefs}]`);
        } else if (existingRef != null && newObjects.some((o) => o.num === existingRef)) {
          const target = newObjects.find((o) => o.num === existingRef);
          target.body = target.body.replace(/\]\s*$/, ` ${annotRefs}]`);
        } else {
          dict = setDictEntry(dict, 'Annots', `[${annotRefs}]`);
        }
      }
      setNew(outNum, dict);
      keptPageNums.push(outNum);
    }
  }

  if (!keptPageNums.length) throw new PdfError('Operation would produce a PDF with no pages');
  setNew(pagesNum, `<< /Type /Pages /Kids [${keptPageNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${keptPageNums.length} >>`);
  let acroForm = '';
  if (needsAcroForm) {
    const fontNum = alloc('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    acroForm = ` /AcroForm << /Fields [] /DR << /Font << /Helv ${fontNum} 0 R >> >> /DA (0 0 0 rg /Helv 12 Tf) >>`;
  }
  setNew(catalogNum, `<< /Type /Catalog /Pages ${pagesNum} 0 R${acroForm} >>`);

  let infoNum = sources.find((src) => src._infoNum)?._infoNum ?? null;
  if (title != null || author != null || subject != null || keywords != null || !infoNum) {
    infoNum = alloc(`<< /Title ${pdfString(title ?? '')} /Author ${pdfString(author ?? '')}` +
      ` /Subject ${pdfString(subject ?? '')} /Keywords ${pdfString(keywords ?? '')}` +
      ` /Producer (NEXUS Studio pdf-engine) >>`);
  }
  return assemblePdf(newObjects, catalogNum, infoNum);
}

async function toSourceBytes(input) {
  if (isModel(input)) return generatePdf(deepClone(input));
  const bytes = toBytes(input);
  assertPdf(bytes);
  return bytes;
}
async function pageCountOf(input) {
  return isModel(input) ? input.pages.length : parsePdfSync(input).pageCount;
}

// ---------- page operations (async; accept model or bytes; return bytes) ----------
export async function mergePdfs(inputs, options = {}) {
  if (!Array.isArray(inputs) || !inputs.length) throw new PdfError('mergePdfs needs at least one PDF');
  const sources = [];
  for (const input of inputs) sources.push({ bytes: await toSourceBytes(input) });
  return rebuild(sources, options);
}

export async function extractPages(input, spec, options = {}) {
  const count = await pageCountOf(input);
  const indices = parsePageRange(spec, count);
  if (!indices.length) throw new PdfError('No pages selected');
  return rebuild([{ bytes: await toSourceBytes(input), pageIndices: indices }], options);
}

/** Split into one PDF per spec entry; default: one PDF per page. Returns Uint8Array[]. */
export async function splitPdf(input, specs, options = {}) {
  const count = await pageCountOf(input);
  const groups = specs ?? Array.from({ length: count }, (_, i) => [i]);
  const bytes = await toSourceBytes(input);
  const out = [];
  for (const spec of groups) {
    const indices = parsePageRange(spec, count);
    if (!indices.length) throw new PdfError('Split group selects no pages');
    out.push(await rebuild([{ bytes, pageIndices: indices }], options));
  }
  return out;
}

export async function reorderPages(input, order, options = {}) {
  const count = await pageCountOf(input);
  const indices = parsePageRange(order, count);
  if (indices.length !== count || new Set(indices).size !== count) {
    throw new PdfError(`Reorder must list every page exactly once (${count} pages)`);
  }
  return rebuild([{ bytes: await toSourceBytes(input), pageIndices: indices }], options);
}

export async function deletePages(input, spec, options = {}) {
  const count = await pageCountOf(input);
  const remove = new Set(parsePageRange(spec, count));
  const indices = Array.from({ length: count }, (_, i) => i).filter((i) => !remove.has(i));
  if (!indices.length) throw new PdfError('Cannot delete every page');
  return rebuild([{ bytes: await toSourceBytes(input), pageIndices: indices }], options);
}
export const removePages = deletePages;

/** Rotate pages by `degrees` (relative) or set absolute with {absolute:true}. Spec defaults to all pages. */
export async function rotatePages(input, degrees = 90, spec, { absolute = false, ...options } = {}) {
  const count = await pageCountOf(input);
  const indices = spec == null ? Array.from({ length: count }, (_, i) => i) : parsePageRange(spec, count);
  const current = isModel(input)
    ? input.pages.map((p) => p.rotation ?? 0)
    : parsePdfSync(input).pages.map((p) => p.rotation);
  const rotations = new Map(indices.map((i) => [i, absolute ? degrees : (current[i] ?? 0) + degrees]));
  return rebuild([{ bytes: await toSourceBytes(input), rotations }], options);
}
export const rotatePage = (input, pageIndex, degrees = 90, options) =>
  rotatePages(input, degrees, [pageIndex], options);

// ---------- annotations on existing PDFs ----------
function groupByPage(specs) {
  const map = new Map();
  for (const spec of specs) {
    const page = spec.page ?? spec.pageIndex ?? 0;
    if (!map.has(page)) map.set(page, []);
    map.get(page).push(spec);
  }
  return map;
}

/**
 * Add annotations: [{kind:'text'|'highlight'|'redaction'|'draw'|'signature'|
 * 'stamp'|'image'|'rect', page, x, y, width, height, text, points, color, ...}]
 * Coordinates are top-left origin points. Returns new PDF bytes.
 */
export async function annotatePdf(input, annotations, options = {}) {
  const specs = Array.isArray(annotations) ? annotations : [annotations];
  const count = await pageCountOf(input);
  for (const spec of specs) {
    const page = spec.page ?? spec.pageIndex ?? 0;
    if (page < 0 || page >= count) throw new PdfError(`Annotation page ${page} out of range`);
  }
  const redactions = groupByPage(specs.filter((s) => s.kind === 'redaction'));
  const rest = groupByPage(specs.filter((s) => s.kind !== 'redaction'));
  // Model input: redact truly (remove text) before generating.
  let bytes;
  if (isModel(input) && redactions.size) {
    const doc = deepClone(input);
    for (const [page, rects] of redactions) for (const rect of rects) redactPage(doc, page, rect);
    bytes = generatePdf(doc);
    if (!rest.size) return bytes;
    return rebuild([{ bytes, annotations: rest }], options);
  }
  bytes = await toSourceBytes(input);
  return rebuild([{ bytes, annotations: rest, redactions }], options);
}

export const addTextAnnotation = (input, spec, options) => annotatePdf(input, [{ kind: 'text', ...spec }], options);
export const addHighlight = (input, spec, options) => annotatePdf(input, [{ kind: 'highlight', color: '#ffff00', ...spec }], options);
export const addRedaction = (input, spec, options) => annotatePdf(input, [{ kind: 'redaction', ...spec }], options);
export const redactPdf = addRedaction;
export const addDrawing = (input, spec, options) => annotatePdf(input, [{ kind: 'draw', ...spec }], options);
export const drawOnPdf = addDrawing;
export const addSignature = (input, spec, options) => annotatePdf(input, [{ kind: 'signature', color: '#1e3a8a', ...spec }], options);
export const addStamp = (input, spec, options) => annotatePdf(input, [{ kind: 'stamp', ...spec }], options);
export const addImage = (input, spec, options) => annotatePdf(input, [{ kind: 'image', ...spec }], options);
export const stampPdf = addStamp;


// ---------- convenience aliases ----------
export const inspectPdf = parsePdf;
export const pdfInfo = parsePdf;
export const pdfToText = extractText;

/** Set document metadata (title/author/subject/keywords); returns new bytes. */
export async function setPdfMetadata(input, metadata = {}) {
  return rebuild([{ bytes: await toSourceBytes(input) }], metadata);
}
export const setMetadata = setPdfMetadata;

/** Rebuild dropping unreachable objects (honest "compress": no stream recompression). */
export async function compressPdf(input, options = {}) {
  return rebuild([{ bytes: await toSourceBytes(input) }], options);
}
export const optimizePdf = compressPdf;

/** Images ([{bytes, format:'jpeg'|'rgb', width, height}]) -> one page each. */
export function imagesToPdf(images, { title = '', size = 'a4' } = {}) {
  if (!Array.isArray(images) || !images.length) throw new PdfError('imagesToPdf needs at least one image');
  const pageSize = PAGE_SIZES[String(size).toLowerCase()] ?? PAGE_SIZES.a4;
  const pages = images.map((image) => ({
    ...pageSize,
    items: [{
      type: 'image', bytes: image.bytes ?? image.data, dataUrl: image.dataUrl,
      format: image.format, widthPx: image.widthPx, heightPx: image.heightPx,
      x: 36, y: 36, width: pageSize.width - 72,
      height: image.width && image.height
        ? Math.min(pageSize.height - 72, (pageSize.width - 72) * image.height / image.width)
        : pageSize.height - 72,
    }],
  }));
  return generatePdf({ title, pages });
}

export default {
  PdfError, PAGE_SIZES, createPage, createDocument, createPdfDocument, addPage,
  addText, addRect, addHighlightToPage, addDrawingToPage, addImageToPage,
  addSignatureToPage, addStampToPage, redactPage, isPdf, generatePdf, buildPdf,
  exportPdf, createPdf, jpegDimensions, assemblePdf, extractTextFromContentStream,
  parsePdf, parsePdfSync, getPageCount, extractText, parsePageRange,
  mergePdfs, extractPages, splitPdf, reorderPages, deletePages, removePages,
  rotatePages, rotatePage, annotatePdf, addTextAnnotation, addHighlight,
  addRedaction, redactPdf, addDrawing, drawOnPdf, addSignature, addStamp,
  addImage, stampPdf, toWinAnsi, inspectPdf, pdfInfo, pdfToText,
  setPdfMetadata, setMetadata, compressPdf, optimizePdf, imagesToPdf,
};
