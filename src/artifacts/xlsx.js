// XLSX (OOXML spreadsheet) generator — pure JS, multi-sheet.
// Cell values: string | number | boolean | Date | null |
//   { value, formula?, hyperlink? } . Strings use inlineStr (no shared
// strings table needed); formulas carry an optional cached value.

import { createZip } from './zip.js';
import { escapeXml, isSafeUrl } from './sanitize.js';

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN_NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

/** 0 -> A, 25 -> Z, 26 -> AA ... */
export function columnLetter(index) {
  let n = Math.max(0, Math.floor(index)) + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function sanitizeSheetName(name, fallback = 'Sheet') {
  const cleaned = String(name ?? '').replace(/[\[\]:*?/\\]/g, ' ')
    .replace(/\s+/g, ' ').trim().replace(/^'+|'+$/g, '').slice(0, 31).trim();
  return cleaned || fallback;
}

function excelSerial(date) {
  // Excel epoch 1899-12-30 (absorbs the historic 1900 leap-year bug).
  return (date.getTime() - Date.UTC(1899, 11, 30)) / 86400000;
}

function cellXml(value, ref, { header = false } = {}) {
  const style = header ? ' s="1"' : '';
  if (value == null || value === '') return `<c r="${ref}"${style}/>`;
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return `<c r="${ref}" s="${header ? 3 : 2}"><v>${excelSerial(value)}</v></c>`;
  }
  if (typeof value === 'object') {
    const formula = value.formula ? String(value.formula).replace(/^=/, '') : '';
    const cached = value.value;
    if (formula) {
      const cachedXml = typeof cached === 'number' && Number.isFinite(cached)
        ? `<v>${cached}</v>` : '';
      return `<c r="${ref}"${style}><f>${escapeXml(formula)}</f>${cachedXml}</c>`;
    }
    return cellXml(cached ?? value.text ?? '', ref, { header });
  }
  if (typeof value === 'number') {
    return Number.isFinite(value)
      ? `<c r="${ref}"${style}><v>${value}</v></c>`
      : `<c r="${ref}" t="inlineStr"${style}><is><t>${escapeXml(String(value))}</t></is></c>`;
  }
  if (typeof value === 'boolean') {
    return `<c r="${ref}" t="b"${style}><v>${value ? 1 : 0}</v></c>`;
  }
  const text = String(value);
  const preserve = /^\s|\s$/.test(text) ? ' xml:space="preserve"' : '';
  return `<c r="${ref}" t="inlineStr"${style}><is><t${preserve}>${escapeXml(text)}</t></is></c>`;
}

function normalizeSheets(input) {
  let sheets;
  if (Array.isArray(input)) {
    sheets = input.length && !Array.isArray(input[0]) && typeof input[0] === 'object' && ('rows' in input[0] || 'data' in input[0] || 'name' in input[0])
      ? input
      : [{ name: 'Sheet1', rows: input }];
  } else if (input && Array.isArray(input.sheets)) {
    sheets = input.sheets;
  } else if (input && typeof input === 'object' && (input.rows || input.data || input.columns)) {
    sheets = [input];
  } else if (input && typeof input === 'object') {
    sheets = Object.entries(input).map(([name, rows]) => ({ name, rows }));
  } else {
    sheets = [{ name: 'Sheet1', rows: [] }];
  }

  const used = new Set();
  return sheets.map((sheet, i) => {
    let name = sanitizeSheetName(sheet?.name ?? sheet?.title, `Sheet${i + 1}`);
    if (used.has(name.toLowerCase())) {
      let suffix = 2;
      while (used.has(`${name.slice(0, 28)} ${suffix}`.toLowerCase())) suffix++;
      name = `${name.slice(0, 28)} ${suffix}`;
    }
    used.add(name.toLowerCase());

    const columns = Array.isArray(sheet?.columns) ? sheet.columns : null;
    let rows = Array.isArray(sheet?.rows) ? sheet.rows
      : Array.isArray(sheet?.data) ? sheet.data : [];
    rows = rows.map((row) => {
      if (Array.isArray(row)) return row;
      if (row && typeof row === 'object') {
        const keys = columns
          ? columns.map((c) => (typeof c === 'object' ? c.key ?? c.header ?? c.label : c))
          : Object.keys(row);
        return keys.map((k) => row[k]);
      }
      return [row];
    });
    let header = Boolean(sheet?.header ?? sheet?.headerRow);
    if (columns) {
      rows = [columns.map((c) => (typeof c === 'object' ? c.header ?? c.label ?? c.key : c)), ...rows];
      header = true;
    }
    return { name, rows, header, widths: sheet?.widths || sheet?.columnWidths || null };
  });
}

function sheetXml(sheet, hyperlinks) {
  const width = Math.max(0, ...sheet.rows.map((r) => r.length));
  const cols = [];
  for (let c = 0; c < width; c++) {
    const explicit = Array.isArray(sheet.widths) ? Number(sheet.widths[c]) : NaN;
    const longest = sheet.rows.reduce((max, row) => {
      const v = row[c];
      const len = v == null ? 0 : String(v instanceof Date ? '2024-01-01' : v?.value ?? v).length;
      return Math.max(max, len);
    }, 0);
    const w = Number.isFinite(explicit) && explicit > 0
      ? Math.min(80, explicit)
      : Math.max(10, Math.min(48, longest + 2));
    cols.push(`<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`);
  }

  const rowsXml = sheet.rows.map((row, r) => {
    const cells = row.map((value, c) => {
      const ref = `${columnLetter(c)}${r + 1}`;
      if (value && typeof value === 'object' && value.hyperlink && isSafeUrl(value.hyperlink)) {
        hyperlinks.push({ ref, url: String(value.hyperlink) });
      }
      return cellXml(value, ref, { header: sheet.header && r === 0 });
    }).join('');
    return `<row r="${r + 1}">${cells}</row>`;
  }).join('');

  const freeze = sheet.header && sheet.rows.length > 1
    ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  const filter = sheet.header && sheet.rows.length > 1 && width
    ? `<autoFilter ref="A1:${columnLetter(width - 1)}${sheet.rows.length}"/>` : '';
  const links = hyperlinks.length
    ? `<hyperlinks>${hyperlinks.map((h, i) => `<hyperlink ref="${h.ref}" r:id="rIdLink${i + 1}"/>`).join('')}</hyperlinks>`
    : '';

  return XML_DECL + `<worksheet ${MAIN_NS}>${freeze}` +
    (cols.length ? `<cols>${cols.join('')}</cols>` : '') +
    `<sheetData>${rowsXml}</sheetData>${filter}${links}</worksheet>`;
}

function stylesXml() {
  return XML_DECL + `<styleSheet ${MAIN_NS}>` +
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FF17352A"/></patternFill></fill></fills>' +
    '<borders count="1"><border/></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="4">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
    '<xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '<xf numFmtId="14" fontId="1" fillId="2" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>' +
    '</cellXfs></styleSheet>';
}

/**
 * Generate a .xlsx workbook. Returns Uint8Array.
 * Input: { sheets: [{ name, rows|data, columns?, header? }] }
 *     or [{ name, rows }] or { SheetName: rows } or a bare 2D array.
 */
export function generateXlsx(input) {
  const sheets = normalizeSheets(input);
  if (!sheets.length) sheets.push({ name: 'Sheet1', rows: [], header: false, widths: null });

  const files = [];
  const sheetParts = sheets.map((sheet, i) => {
    const hyperlinks = [];
    const xml = sheetXml(sheet, hyperlinks);
    return { sheet, index: i + 1, xml, hyperlinks };
  });

  files.push({
    name: '[Content_Types].xml',
    data: XML_DECL +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      sheetParts.map((p) =>
        `<Override PartName="/xl/worksheets/sheet${p.index}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
      '</Types>',
  });
  files.push({
    name: '_rels/.rels',
    data: XML_DECL +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
      '</Relationships>',
  });
  files.push({
    name: 'xl/workbook.xml',
    data: XML_DECL + `<workbook ${MAIN_NS}><sheets>` +
      sheetParts.map((p) =>
        `<sheet name="${escapeXml(p.sheet.name)}" sheetId="${p.index}" r:id="rId${p.index}"/>`).join('') +
      '</sheets></workbook>',
  });
  files.push({
    name: 'xl/_rels/workbook.xml.rels',
    data: XML_DECL +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheetParts.map((p) =>
        `<Relationship Id="rId${p.index}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${p.index}.xml"/>`).join('') +
      `<Relationship Id="rId${sheetParts.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      '</Relationships>',
  });
  for (const part of sheetParts) {
    files.push({ name: `xl/worksheets/sheet${part.index}.xml`, data: part.xml });
    if (part.hyperlinks.length) {
      files.push({
        name: `xl/worksheets/_rels/sheet${part.index}.xml.rels`,
        data: XML_DECL +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          part.hyperlinks.map((h, i) =>
            `<Relationship Id="rIdLink${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(h.url)}" TargetMode="External"/>`).join('') +
          '</Relationships>',
      });
    }
  }
  files.push({ name: 'xl/styles.xml', data: stylesXml() });
  files.push({
    name: 'docProps/core.xml',
    data: XML_DECL +
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
      'xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>NEXUS</dc:creator></cp:coreProperties>',
  });

  return createZip(files);
}
export const createXlsx = generateXlsx;
export const toXlsx = generateXlsx;

export default { generateXlsx, createXlsx, toXlsx, columnLetter, sanitizeSheetName };
