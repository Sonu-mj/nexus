// Artifact generators — pure JS, Rs 0, no CDN, no DOM dependency.
// DOCX/XLSX return Uint8Array; CSV/Markdown/HTML slides return strings.

export { crc32, toBytes, safeZipPath, createZip, zipStore, createZipStore } from './zip.js';
export {
  escapeHtml, escapeXml, decodeEntities, isSafeUrl, sanitizeHtml, stripHtml, sanitizeFilename,
} from './sanitize.js';
export { normalizeDocument, normalizeTable, normalizeSources, cellText } from './document.js';
export { generateDocx, createDocx, toDocx } from './docx.js';
export { generateXlsx, createXlsx, toXlsx, columnLetter, sanitizeSheetName } from './xlsx.js';
export {
  toCsv, generateCsv, createCsv, exportCsv,
  toMarkdown, generateMarkdown, createMarkdown, exportMarkdown, toMd,
} from './text.js';
export { generateHtmlSlides, createHtmlSlides, toHtmlSlides, generateSlides } from './slides.js';

import { generateDocx } from './docx.js';
import { generateXlsx } from './xlsx.js';
import { toCsv, toMarkdown } from './text.js';
import { generateHtmlSlides } from './slides.js';
import { sanitizeFilename } from './sanitize.js';

export const ARTIFACT_FORMATS = {
  docx: {
    extension: 'docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
  xlsx: {
    extension: 'xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  },
  csv: { extension: 'csv', mimeType: 'text/csv; charset=utf-8' },
  md: { extension: 'md', mimeType: 'text/markdown; charset=utf-8' },
  markdown: { extension: 'md', mimeType: 'text/markdown; charset=utf-8' },
  slides: { extension: 'html', mimeType: 'text/html; charset=utf-8' },
  html: { extension: 'html', mimeType: 'text/html; charset=utf-8' },
};

/**
 * Generate one artifact by format name.
 * Returns { format, extension, mimeType, filename, data } where data is
 * Uint8Array for docx/xlsx and string for csv/md/slides.
 * For csv, input is rows (or { rows, columns }); for xlsx, a workbook
 * (see xlsx.js); otherwise a document/slides object (see document.js).
 */
export function generateArtifact(format, input, options = {}) {
  const key = String(format || '').toLowerCase().replace(/^\./, '');
  const meta = ARTIFACT_FORMATS[key];
  if (!meta) {
    throw new TypeError(
      `generateArtifact: unknown format "${format}" (use docx, xlsx, csv, md, slides)`);
  }
  let data;
  switch (key) {
    case 'docx': data = generateDocx(input); break;
    case 'xlsx': data = generateXlsx(input); break;
    case 'csv': {
      const rows = Array.isArray(input) ? input : input?.rows ?? input?.data ?? [];
      data = toCsv(rows, { columns: input?.columns, ...options });
      break;
    }
    case 'md': case 'markdown': data = toMarkdown(input); break;
    case 'slides': case 'html': data = generateHtmlSlides(input, options); break;
  }
  const base = sanitizeFilename(
    options.filename || options.title || input?.title || 'artifact');
  const filename = base.toLowerCase().endsWith(`.${meta.extension}`)
    ? base : `${base}.${meta.extension}`;
  return { format: key, extension: meta.extension, mimeType: meta.mimeType, filename, data };
}
export const createArtifact = generateArtifact;

export default { ARTIFACT_FORMATS, generateArtifact, createArtifact };
