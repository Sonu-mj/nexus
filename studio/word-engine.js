// studio/word-engine.js — pure-JS DOCX import/export (browser + Node, ESM).
// No CDN, no localStorage, no DOM dependency (regex XML tokenizer).
//
// Import: unzip word/document.xml (+ numbering.xml) -> block model
//   {type:'heading',level,runs,text} | {type:'paragraph',runs,text,align}
//   {type:'list',ordered,items:[{runs,text,level}]} | {type:'table',headers,rows}
//   {type:'quote'|'code',runs,text} | {type:'pageBreak'}
//   runs: [{text,bold,italic,underline,code,link}]
// Export: OOXML package intentionally reuse-compatible with the existing
// src/artifacts/docx.js generator — same part names, style ids
// (Normal/Title/Heading1-6/Quote/ListParagraph) and numbering ids
// (numId 1 = bullet, numId 2 = decimal) — implemented here so studio
// does not need to edit or import existing files.

import { createZip, unzip, isZip } from './zip.js';
import { generatePdf } from './pdf-engine.js';
import {
  bytesToText, escapeHtml, escapeXml, decodeEntities, sanitizeHtml,
  isSafeUrl, stripTags,
} from './common.js';

export class WordError extends Error {
  constructor(message) { super(message); this.name = 'WordError'; }
}

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

// ---------- block model ----------
export function createDocument({ title = '', author = '', blocks = [] } = {}) {
  return { type: 'nexus-word', title, author, blocks: normalizeBlocks(blocks) };
}
export const createWordDocument = createDocument;

export function runsToText(runs) {
  return (runs ?? []).map((r) => r.text ?? '').join('');
}

/** Parse **bold**, *italic*, `code`, [text](url) inline markup into runs. */
export function parseInline(text, base = {}) {
  const runs = [];
  const pattern = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*|_[^_\n]+_|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\))/g;
  let last = 0; let m;
  const push = (value, fmt = {}) => {
    if (value) runs.push({ text: value, ...base, ...fmt });
  };
  while ((m = pattern.exec(String(text ?? ''))) !== null) {
    push(String(text).slice(last, m.index));
    const token = m[0];
    if (token.startsWith('**') || token.startsWith('__')) push(token.slice(2, -2), { bold: true });
    else if (token.startsWith('`')) push(token.slice(1, -1), { code: true });
    else if (token.startsWith('[')) {
      const link = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (link && isSafeUrl(link[2])) push(link[1], { link: link[2] });
      else push(link ? link[1] : token);
    } else push(token.slice(1, -1), { italic: true });
    last = m.index + token.length;
  }
  push(String(text ?? '').slice(last));
  return runs.length ? runs : [{ text: '', ...base }];
}

function normalizeRuns(block) {
  if (Array.isArray(block.runs) && block.runs.length) {
    return block.runs.map((r) => (typeof r === 'string' ? { text: r } : { ...r, text: String(r.text ?? '') }));
  }
  return parseInline(block.text ?? '', {
    ...(block.bold ? { bold: true } : {}),
    ...(block.italic ? { italic: true } : {}),
  });
}

export function normalizeBlocks(blocks) {
  const out = [];
  for (const raw of blocks ?? []) {
    const block = typeof raw === 'string' ? { type: 'paragraph', text: raw } : raw;
    switch (block.type) {
      case 'heading': {
        const runs = normalizeRuns(block);
        if (block.title || block.level === 0) {
          out.push({ type: 'heading', level: 0, title: true, runs, text: runsToText(runs) });
        } else {
          out.push({ type: 'heading', level: Math.min(6, Math.max(1, block.level ?? 1)), runs, text: runsToText(runs) });
        }
        break;
      }
      case 'title': {
        const runs = normalizeRuns(block);
        out.push({ type: 'heading', level: 0, title: true, runs, text: runsToText(runs) });
        break;
      }
      case 'list': case 'bullets': case 'numbered': {
        const items = (block.items ?? []).map((item) => {
          const runs = Array.isArray(item?.runs) ? normalizeRuns(item) : parseInline(item?.text ?? item ?? '');
          return { runs, text: runsToText(runs), level: item?.level ?? 0 };
        });
        out.push({ type: 'list', ordered: block.type === 'numbered' || !!block.ordered, items });
        break;
      }
      case 'table': {
        const cell = (c) => {
          const runs = c && typeof c === 'object' && !Array.isArray(c) ? normalizeRuns(c) : parseInline(c ?? '');
          return { runs, text: runsToText(runs) };
        };
        out.push({
          type: 'table',
          headers: (block.headers ?? []).map(cell),
          rows: (block.rows ?? []).map((row) => (row ?? []).map(cell)),
        });
        break;
      }
      case 'quote': case 'code': {
        const runs = normalizeRuns(block);
        out.push({ type: block.type, runs, text: runsToText(runs) });
        break;
      }
      case 'pageBreak': out.push({ type: 'pageBreak' }); break;
      case 'paragraph': default: {
        const runs = normalizeRuns(block);
        out.push({ type: 'paragraph', runs, text: runsToText(runs), ...(block.align ? { align: block.align } : {}) });
      }
    }
  }
  return out;
}

export function blocksToText(blocks) {
  return normalizeBlocks(blocks).map((block) => {
    switch (block.type) {
      case 'list': return block.items.map((item, i) => `${block.ordered ? `${i + 1}.` : '-'} ${item.text}`).join('\n');
      case 'table': {
        const lines = [];
        if (block.headers.length) lines.push(block.headers.map((c) => c.text).join(' | '));
        for (const row of block.rows) lines.push(row.map((c) => c.text).join(' | '));
        return lines.join('\n');
      }
      case 'pageBreak': return '';
      default: return block.text ?? '';
    }
  }).filter((line) => line !== '').join('\n\n');
}

// ---------- HTML ----------
function runsToHtml(runs) {
  return (runs ?? []).map((run) => {
    let html = escapeHtml(run.text ?? '').replace(/\n/g, '<br>');
    if (run.code) html = `<code>${html}</code>`;
    if (run.bold) html = `<strong>${html}</strong>`;
    if (run.italic) html = `<em>${html}</em>`;
    if (run.underline) html = `<u>${html}</u>`;
    if (run.link && isSafeUrl(run.link)) html = `<a href="${escapeHtml(run.link)}" rel="noopener noreferrer">${html}</a>`;
    return html;
  }).join('');
}

/** Block model -> sanitized HTML (only generated, escaped markup). */
export function blocksToHtml(blocks, { title } = {}) {
  const parts = [];
  if (title) parts.push(`<h1>${escapeHtml(title)}</h1>`);
  for (const block of normalizeBlocks(blocks)) {
    switch (block.type) {
      case 'heading': {
        const level = block.title ? 1 : Math.min(6, Math.max(1, block.level));
        parts.push(`<h${level}>${runsToHtml(block.runs)}</h${level}>`);
        break;
      }
      case 'list': {
        const tag = block.ordered ? 'ol' : 'ul';
        parts.push(`<${tag}>${block.items.map((item) => `<li>${runsToHtml(item.runs)}</li>`).join('')}</${tag}>`);
        break;
      }
      case 'table': {
        const head = block.headers.length
          ? `<thead><tr>${block.headers.map((c) => `<th>${runsToHtml(c.runs)}</th>`).join('')}</tr></thead>` : '';
        const body = `<tbody>${block.rows.map((row) => `<tr>${row.map((c) => `<td>${runsToHtml(c.runs)}</td>`).join('')}</tr>`).join('')}</tbody>`;
        parts.push(`<table>${head}${body}</table>`);
        break;
      }
      case 'quote': parts.push(`<blockquote><p>${runsToHtml(block.runs)}</p></blockquote>`); break;
      case 'code': parts.push(`<pre><code>${escapeHtml(block.text)}</code></pre>`); break;
      case 'pageBreak': parts.push('<hr>'); break;
      default: parts.push(`<p>${runsToHtml(block.runs)}</p>`);
    }
  }
  return sanitizeHtml(parts.join('\n'));
}
export const documentToHtml = (doc) => blocksToHtml(doc?.blocks ?? doc, { title: doc?.title });

/** Sanitized HTML -> block model (headings, paragraphs, lists, tables, b/i/u/code/links). */
export function htmlToBlocks(html) {
  const clean = sanitizeHtml(html);
  const blocks = [];
  // Tokenize top-level-ish elements; nested lists flatten to items with level.
  const elementRe = /<(h[1-6]|p|ul|ol|table|blockquote|pre|hr)\b[^>]*>([\s\S]*?)<\/\1>|<hr\s*\/?>/gi;
  let m; let consumedUpTo = 0;
  const inlineRuns = (fragment) => {
    const runs = [];
    const re = /<(strong|b|em|i|u|code|a)\b([^>]*)>([\s\S]*?)<\/\1>|<br\s*\/?>|([^<]+)|<[^>]+>/gi;
    let t;
    const walk = (frag, base) => {
      let mm;
      const local = new RegExp(re.source, 'gi');
      while ((mm = local.exec(frag)) !== null) {
        if (mm[4] !== undefined) {
          const text = decodeEntities(mm[4]);
          if (text) runs.push({ text, ...base });
        } else if (mm[1]) {
          const tag = mm[1].toLowerCase();
          const fmt = { ...base };
          if (tag === 'strong' || tag === 'b') fmt.bold = true;
          if (tag === 'em' || tag === 'i') fmt.italic = true;
          if (tag === 'u') fmt.underline = true;
          if (tag === 'code') fmt.code = true;
          if (tag === 'a') {
            const href = (mm[2].match(/href="([^"]*)"/) || [])[1];
            if (href && isSafeUrl(decodeEntities(href))) fmt.link = decodeEntities(href);
          }
          walk(mm[3], fmt);
        } else if (/^<br/i.test(mm[0])) {
          runs.push({ text: '\n', ...base });
        }
      }
    };
    walk(fragment, {});
    return runs.length ? runs : [{ text: stripTags(fragment) }];
  };

  while ((m = elementRe.exec(clean)) !== null) {
    const between = clean.slice(consumedUpTo, m.index).trim();
    if (between && stripTags(between)) {
      const runs = inlineRuns(between);
      blocks.push({ type: 'paragraph', runs, text: runsToText(runs) });
    }
    consumedUpTo = elementRe.lastIndex;
    if (!m[1]) { blocks.push({ type: 'pageBreak' }); continue; }
    const tag = m[1].toLowerCase();
    const inner = m[2] ?? '';
    if (/^h[1-6]$/.test(tag)) {
      const runs = inlineRuns(inner);
      blocks.push({ type: 'heading', level: Number(tag[1]), runs, text: runsToText(runs) });
    } else if (tag === 'p') {
      const runs = inlineRuns(inner);
      if (runsToText(runs).trim()) blocks.push({ type: 'paragraph', runs, text: runsToText(runs) });
    } else if (tag === 'ul' || tag === 'ol') {
      const items = [...inner.matchAll(/<li\b[^>]*>([\s\S]*?)(?=<li\b|<\/li>|$)/gi)]
        .map((li) => {
          const runs = inlineRuns(li[1].replace(/<\/?(ul|ol)\b[^>]*>/gi, ' '));
          return { runs, text: runsToText(runs).trim(), level: 0 };
        }).filter((item) => item.text);
      if (items.length) blocks.push({ type: 'list', ordered: tag === 'ol', items });
    } else if (tag === 'table') {
      const rows = [...inner.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((tr) =>
        [...tr[1].matchAll(/<(th|td)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((cell) => {
          const runs = inlineRuns(cell[2]);
          return { runs, text: runsToText(runs), header: cell[1].toLowerCase() === 'th' };
        }));
      const hasHeader = rows.length && rows[0].some((c) => c.header);
      blocks.push({
        type: 'table',
        headers: hasHeader ? rows[0].map(({ runs, text }) => ({ runs, text })) : [],
        rows: (hasHeader ? rows.slice(1) : rows).map((row) => row.map(({ runs, text }) => ({ runs, text }))),
      });
    } else if (tag === 'blockquote') {
      const runs = inlineRuns(inner);
      blocks.push({ type: 'quote', runs, text: runsToText(runs) });
    } else if (tag === 'pre') {
      const text = stripTags(inner);
      blocks.push({ type: 'code', runs: [{ text, code: true }], text });
    } else if (tag === 'hr') blocks.push({ type: 'pageBreak' });
  }
  const tail = clean.slice(consumedUpTo).trim();
  if (tail && stripTags(tail)) {
    const runs = inlineRuns(tail);
    blocks.push({ type: 'paragraph', runs, text: runsToText(runs) });
  }
  return normalizeBlocks(blocks);
}
export { sanitizeHtml };

// ---------- DOCX import ----------
function attrOf(tagText, name) {
  const m = String(tagText).match(new RegExp(`${name.replace(':', '\\:')}="([^"]*)"`));
  return m ? decodeEntities(m[1]) : null;
}

function parseNumbering(xml) {
  // numId -> 'bullet' | 'decimal' | other format
  const abstractFormats = new Map();
  if (!xml) return new Map();
  for (const m of xml.matchAll(/<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g)) {
    const fmt = (m[2].match(/<w:numFmt[^>]*w:val="([^"]+)"/) || [])[1] ?? 'bullet';
    abstractFormats.set(m[1], fmt);
  }
  const byNumId = new Map();
  for (const m of xml.matchAll(/<w:num\b[^>]*w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g)) {
    const abstractId = (m[2].match(/<w:abstractNumId[^>]*w:val="(\d+)"/) || [])[1];
    byNumId.set(m[1], abstractFormats.get(abstractId) ?? 'bullet');
  }
  return byNumId;
}

function parseRels(xml) {
  const rels = new Map();
  if (!xml) return rels;
  for (const m of xml.matchAll(/<Relationship\b([^>]*)\/>/g)) {
    const id = attrOf(m[1], 'Id');
    const target = attrOf(m[1], 'Target');
    if (id && target) rels.set(id, target);
  }
  return rels;
}

function parseRuns(paragraphXml, rels, baseLink = null) {
  const runs = [];
  // Walk hyperlink wrappers and bare runs in document order.
  const tokenRe = /<w:hyperlink\b([^>]*)>([\s\S]*?)<\/w:hyperlink>|<w:r\b[^>]*>([\s\S]*?)<\/w:r>|<w:br\b[^>]*w:type="page"[^>]*\/>/g;
  let m;
  const collectRun = (runXml, link) => {
    const props = (runXml.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/) || [])[1] ?? '';
    const isOn = (tag) => {
      const mm = props.match(new RegExp(`<w:${tag}\\b([^>]*)/>`));
      if (!mm) return false;
      return !/w:val="(false|0|off)"/.test(mm[1]);
    };
    const fmt = {};
    if (isOn('b')) fmt.bold = true;
    if (isOn('i')) fmt.italic = true;
    if (/<w:u\b/.test(props) && !/<w:u[^>]*w:val="none"/.test(props)) fmt.underline = true;
    if (/<w:rStyle[^>]*w:val="[^"]*[Cc]ode/.test(props)) fmt.code = true;
    if (link && isSafeUrl(link)) fmt.link = link;
    let text = '';
    for (const part of runXml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>|<w:cr\b[^>]*\/>/g)) {
      if (part[1] !== undefined) text += decodeEntities(part[1]);
      else if (part[0].startsWith('<w:tab')) text += '\t';
      else text += '\n';
    }
    if (text) runs.push({ text, ...fmt });
  };
  while ((m = tokenRe.exec(paragraphXml)) !== null) {
    if (m[2] !== undefined) {
      const relId = attrOf(m[1], 'r:id');
      const link = relId ? rels.get(relId) : null;
      for (const run of m[2].matchAll(/<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g)) collectRun(run[1], link);
    } else if (m[3] !== undefined) collectRun(m[3], baseLink);
  }
  return runs;
}

function parseParagraph(paragraphXml, numbering, rels) {
  const props = (paragraphXml.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/) || [])[1] ?? '';
  const style = (props.match(/<w:pStyle[^>]*w:val="([^"]+)"/) || [])[1] ?? '';
  const runs = parseRuns(paragraphXml, rels);
  const text = runsToText(runs);
  const pageBreak = /<w:br\b[^>]*w:type="page"/.test(paragraphXml) || /<w:lastRenderedPageBreak/.test(paragraphXml) && !text;
  if (pageBreak && !text.trim()) return { type: 'pageBreak' };

  const headingMatch = style.match(/^Heading\s*([1-6])$/i) || style.match(/^heading\s*([1-6])$/);
  if (/^Title$/i.test(style)) return { type: 'heading', level: 0, title: true, runs, text };
  if (headingMatch) return { type: 'heading', level: Number(headingMatch[1]), runs, text };
  const outline = (props.match(/<w:outlineLvl[^>]*w:val="(\d+)"/) || [])[1];
  if (outline !== undefined && Number(outline) < 6 && /heading/i.test(style)) {
    return { type: 'heading', level: Number(outline) + 1, runs, text };
  }

  const numId = (props.match(/<w:numPr>[\s\S]*?<w:numId[^>]*w:val="(\d+)"/) || [])[1];
  const ilvl = (props.match(/<w:ilvl[^>]*w:val="(\d+)"/) || [])[1];
  if (numId !== undefined || /^List/i.test(style)) {
    const format = numId !== undefined ? numbering.get(numId) : null;
    const ordered = format ? format !== 'bullet' && format !== 'none' : /number|decimal/i.test(style);
    return { type: '_listItem', ordered, item: { runs, text, level: ilvl ? Number(ilvl) : 0 } };
  }
  if (/^Quote/i.test(style)) return { type: 'quote', runs, text };
  const align = (props.match(/<w:jc[^>]*w:val="([^"]+)"/) || [])[1];
  return { type: 'paragraph', runs, text, ...(align ? { align } : {}) };
}

function parseTable(tableXml, numbering, rels) {
  const rows = [];
  for (const tr of tableXml.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)) {
    const cells = [];
    for (const tc of tr[1].matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)) {
      const paragraphs = [...tc[1].matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>|<w:p\b[^>]*\/>/g)]
        .map((p) => parseParagraph(p[1] ?? '', numbering, rels))
        .filter((p) => p.type !== '_listItem' || p.item.text);
      const runs = [];
      paragraphs.forEach((p, i) => {
        if (i) runs.push({ text: '\n' });
        runs.push(...(p.runs ?? p.item?.runs ?? []));
      });
      cells.push({ runs, text: runsToText(runs) });
    }
    if (cells.length) rows.push(cells);
  }
  const firstRowHeader = /<w:tblHeader/.test(tableXml);
  return {
    type: 'table',
    headers: firstRowHeader && rows.length ? rows[0] : [],
    rows: firstRowHeader ? rows.slice(1) : rows,
  };
}

/** Parse word/document.xml (string) into blocks. Exported for testing/reuse. */
export function parseDocumentXml(documentXml, { numberingXml = '', relsXml = '' } = {}) {
  const numbering = parseNumbering(numberingXml);
  const rels = parseRels(relsXml);
  const body = (String(documentXml).match(/<w:body>([\s\S]*?)<\/w:body>/) || [])[1] ?? String(documentXml);
  const blocks = [];
  // Top-level paragraphs and tables in order; table cells contain nested
  // <w:p>, so consume whole <w:tbl>…</w:tbl> before bare paragraphs.
  const tokenRe = /<w:tbl\b[^>]*>([\s\S]*?)<\/w:tbl>|<w:p\b[^>]*>([\s\S]*?)<\/w:p>|<w:p\b[^>]*\/>/g;
  let m;
  let pendingList = null;
  const flushList = () => { if (pendingList) { blocks.push(pendingList); pendingList = null; } };
  while ((m = tokenRe.exec(body)) !== null) {
    if (m[1] !== undefined) {
      flushList();
      blocks.push(parseTable(m[0], numbering, rels));
      continue;
    }
    const parsed = parseParagraph(m[2] ?? '', numbering, rels);
    if (parsed.type === '_listItem') {
      if (!pendingList || pendingList.ordered !== parsed.ordered) {
        flushList();
        pendingList = { type: 'list', ordered: parsed.ordered, items: [] };
      }
      pendingList.items.push(parsed.item);
      continue;
    }
    flushList();
    if (parsed.type === 'paragraph' && !parsed.text.trim()) continue; // drop empty spacer paragraphs
    blocks.push(parsed);
  }
  flushList();
  return normalizeBlocks(blocks);
}

/**
 * Import a .docx (Uint8Array/ArrayBuffer) -> {title, author, blocks, html, text, warnings}.
 * Async because DEFLATE entries inflate via the platform stream.
 */
export async function importDocx(bytes) {
  if (!isZip(bytes)) throw new WordError('Not a .docx file (missing ZIP signature)');
  const parts = await unzip(bytes);
  const documentPart = parts.get('word/document.xml');
  if (!documentPart) throw new WordError('Invalid .docx: word/document.xml not found');
  const warnings = [];
  const numberingPart = parts.get('word/numbering.xml');
  const relsPart = parts.get('word/_rels/document.xml.rels');
  const blocks = parseDocumentXml(bytesToText(documentPart), {
    numberingXml: numberingPart ? bytesToText(numberingPart) : '',
    relsXml: relsPart ? bytesToText(relsPart) : '',
  });
  let title = '';
  let author = '';
  const core = parts.get('docProps/core.xml');
  if (core) {
    const coreXml = bytesToText(core);
    title = decodeEntities((coreXml.match(/<dc:title>([\s\S]*?)<\/dc:title>/) || [])[1] ?? '');
    author = decodeEntities((coreXml.match(/<dc:creator>([\s\S]*?)<\/dc:creator>/) || [])[1] ?? '');
  }
  if (!title) {
    const titleBlock = blocks.find((b) => b.title) ?? blocks.find((b) => b.type === 'heading');
    title = titleBlock?.text ?? '';
  }
  if ([...parts.keys()].some((name) => name.startsWith('word/media/'))) {
    warnings.push('Document contains embedded media; images are not imported into the block model.');
  }
  const doc = { type: 'nexus-word', title, author, blocks, warnings };
  doc.html = blocksToHtml(blocks);
  doc.text = blocksToText(blocks);
  return doc;
}
export const parseDocx = importDocx;
export const docxToBlocks = async (bytes) => (await importDocx(bytes)).blocks;
export const docxToHtml = async (bytes) => (await importDocx(bytes)).html;
export const docxToText = async (bytes) => (await importDocx(bytes)).text;

// ---------- DOCX export (reuse-compatible OOXML) ----------
function runXml(run, links, base = {}) {
  if (!run.text && run.text !== '') return '';
  const props = [
    run.bold || base.bold ? '<w:b/>' : '',
    run.italic || base.italic ? '<w:i/>' : '',
    run.underline ? '<w:u w:val="single"/>' : '',
    run.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>' : '',
    run.link ? '<w:color w:val="0563C1"/><w:u w:val="single"/>' : '',
  ].join('');
  const parts = String(run.text ?? '').split('\n')
    .map((part) => `<w:t xml:space="preserve">${escapeXml(part)}</w:t>`)
    .join('<w:br/>');
  const xml = `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}${parts}</w:r>`;
  if (run.link && isSafeUrl(run.link)) {
    const id = `rIdLink${links.length + 1}`;
    links.push({ id, url: run.link });
    return `<w:hyperlink r:id="${id}">${xml}</w:hyperlink>`;
  }
  return xml;
}

function paragraphXml(runs, links, { style = '', align = '', numId = 0, level = 0, bold = false } = {}) {
  const pPr = [
    style ? `<w:pStyle w:val="${style}"/>` : '',
    numId ? `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${numId}"/></w:numPr>` : '',
    align ? `<w:jc w:val="${escapeXml(align)}"/>` : '',
  ].join('');
  const body = (runs?.length ? runs : [{ text: '' }]).map((run) => runXml(run, links, { bold })).join('');
  return `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${body}</w:p>`;
}

function tableXml(block, links) {
  const cell = (c, header) =>
    `<w:tc><w:tcPr>${header ? '<w:shd w:fill="E8EDE9"/>' : ''}</w:tcPr>` +
    paragraphXml(c.runs, links, { bold: header }) + '</w:tc>';
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((b) => `<w:${b} w:val="single" w:sz="4" w:color="B9C4BC"/>`).join('');
  const rows = [];
  if (block.headers.some((c) => c.text)) {
    rows.push(`<w:tr><w:trPr><w:tblHeader/></w:trPr>${block.headers.map((h) => cell(h, true)).join('')}</w:tr>`);
  }
  for (const row of block.rows) rows.push(`<w:tr>${row.map((c) => cell(c, false)).join('')}</w:tr>`);
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr>${rows.join('')}</w:tbl>` +
    paragraphXml([{ text: '' }], links);
}

function stylesXml() {
  const heading = (level, size, before) =>
    `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/>` +
    `<w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="${before}" w:after="120"/>` +
    `<w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:color w:val="17352A"/>` +
    `<w:sz w:val="${size}"/></w:rPr></w:style>`;
  return XML_DECL + `<w:styles ${W_NS}>` +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/>' +
    '<w:pPr><w:spacing w:after="160" w:line="300" w:lineRule="auto"/></w:pPr>' +
    '<w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/>' +
    '<w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:color w:val="17352A"/><w:sz w:val="44"/></w:rPr></w:style>' +
    heading(1, 32, 360) + heading(2, 27, 300) + heading(3, 24, 240) +
    heading(4, 22, 200) + heading(5, 22, 200) + heading(6, 22, 200) +
    '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/>' +
    '<w:pPr><w:ind w:left="360"/></w:pPr><w:rPr><w:i/><w:color w:val="40534A"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/>' +
    '<w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:style>' +
    '</w:styles>';
}

function numberingXml() {
  const abstract = (id, format, text) =>
    `<w:abstractNum w:abstractNumId="${id}"><w:lvl w:ilvl="0"><w:start w:val="1"/>` +
    `<w:numFmt w:val="${format}"/><w:lvlText w:val="${escapeXml(text)}"/>` +
    '<w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>';
  return XML_DECL + `<w:numbering ${W_NS}>` +
    abstract(0, 'bullet', '\u2022') + abstract(1, 'decimal', '%1.') +
    '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>' +
    '<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>';
}

/**
 * Export a document/blocks/HTML string to .docx bytes (Uint8Array).
 * Accepts {title, author, blocks}, a blocks array, or {html}.
 */
export function exportDocx(input = {}, options = {}) {
  let doc;
  if (Array.isArray(input)) doc = { title: options.title ?? '', author: options.author ?? '', blocks: input };
  else if (typeof input === 'string') doc = { title: options.title ?? '', author: options.author ?? '', blocks: htmlToBlocks(input) };
  else if (input.html && !input.blocks) doc = { title: input.title ?? '', author: input.author ?? '', blocks: htmlToBlocks(input.html) };
  else doc = { title: input.title ?? options.title ?? '', author: input.author ?? options.author ?? '', blocks: input.blocks ?? [] };
  const blocks = normalizeBlocks(doc.blocks);
  const links = [];
  const body = [];
  const hasTitleBlock = blocks.some((b) => b.title);
  if (doc.title && !hasTitleBlock && options.includeTitle !== false) {
    body.push(paragraphXml([{ text: doc.title }], links, { style: 'Title' }));
  }
  for (const block of blocks) {
    switch (block.type) {
      case 'heading':
        body.push(paragraphXml(block.runs, links, {
          style: block.title ? 'Title' : `Heading${Math.min(6, Math.max(1, block.level))}`,
        }));
        break;
      case 'list':
        for (const item of block.items) {
          body.push(paragraphXml(item.runs, links, {
            style: 'ListParagraph', numId: block.ordered ? 2 : 1, level: item.level ?? 0,
          }));
        }
        break;
      case 'table': body.push(tableXml(block, links)); break;
      case 'quote': body.push(paragraphXml(block.runs, links, { style: 'Quote' })); break;
      case 'code':
        for (const line of block.text.split('\n')) {
          body.push(paragraphXml([{ text: line || ' ', code: true }], links));
        }
        break;
      case 'pageBreak': body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>'); break;
      default: body.push(paragraphXml(block.runs, links, { align: block.align ?? '' }));
    }
  }
  if (!body.length) body.push(paragraphXml([{ text: '' }], links));

  const documentXml = XML_DECL + `<w:document ${W_NS}><w:body>${body.join('')}` +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
    '<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr>' +
    '</w:body></w:document>';
  const documentRels = XML_DECL +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '<Relationship Id="rIdNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>' +
    links.map((l) =>
      `<Relationship Id="${l.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(l.url)}" TargetMode="External"/>`
    ).join('') + '</Relationships>';
  const contentTypes = XML_DECL +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '</Types>';
  const rootRels = XML_DECL +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    '</Relationships>';
  const core = XML_DECL +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/">' +
    `<dc:title>${escapeXml(doc.title ?? '')}</dc:title><dc:creator>${escapeXml(doc.author || 'NEXUS')}</dc:creator>` +
    '</cp:coreProperties>';

  return createZip([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    { name: 'word/document.xml', data: documentXml },
    { name: 'word/styles.xml', data: stylesXml() },
    { name: 'word/numbering.xml', data: numberingXml() },
    { name: 'word/_rels/document.xml.rels', data: documentRels },
    { name: 'docProps/core.xml', data: core },
  ]);
}
export const generateDocx = exportDocx;
export const createDocx = exportDocx;
export const blocksToDocx = exportDocx;
export const htmlToDocx = (html, options) => exportDocx({ html }, options);


/** Blocks -> pdf-engine data (A4, simple flow with page breaks). */
export function wordToPdfData(input = {}) {
  const doc = Array.isArray(input) ? { blocks: input } : input;
  const blocks = normalizeBlocks(doc.blocks ?? (doc.html ? htmlToBlocks(doc.html) : []));
  const pages = [];
  let items = [];
  let y = 72;
  const newPage = () => { pages.push({ width: 595.28, height: 841.89, items }); items = []; y = 72; };
  const pushText = (text, size, opts = {}) => {
    const lines = Math.max(1, Math.ceil(String(text).length / Math.max(10, 483 / (size * 0.52))));
    const height = lines * size * 1.4 + 8;
    if (y + height > 780 && items.length) newPage();
    items.push({ type: 'text', text, x: 56, y: y + size, size, maxWidth: 483, ...opts });
    y += height;
  };
  if (doc.title) pushText(doc.title, 24, { bold: true });
  for (const block of blocks) {
    switch (block.type) {
      case 'heading': pushText(block.text, block.title ? 24 : 20 - Math.min(3, block.level) * 2, { bold: true }); break;
      case 'list':
        block.items.forEach((item, i) => pushText(`${block.ordered ? `${i + 1}.` : '\u2022'} ${item.text}`, 12));
        break;
      case 'table':
        if (block.headers.length) pushText(block.headers.map((c) => c.text).join('  |  '), 11, { bold: true });
        for (const row of block.rows) pushText(row.map((c) => c.text).join('  |  '), 11);
        break;
      case 'quote': pushText(block.text, 12, { italic: true }); break;
      case 'code': pushText(block.text, 10, { font: 'courier' }); break;
      case 'pageBreak': newPage(); break;
      default: pushText(block.text, 12);
    }
  }
  if (items.length || !pages.length) newPage();
  return { title: doc.title ?? '', author: doc.author ?? '', pages };
}
export const wordToPdf = (input) => generatePdf(wordToPdfData(input));
export const exportPdf = wordToPdf;

export default {
  WordError, createDocument, createWordDocument, runsToText, parseInline,
  normalizeBlocks, blocksToText, blocksToHtml, documentToHtml, htmlToBlocks,
  sanitizeHtml, parseDocumentXml, importDocx, parseDocx, docxToBlocks, wordToPdfData, wordToPdf, exportPdf,
  docxToHtml, docxToText, exportDocx, generateDocx, createDocx, blocksToDocx, htmlToDocx,
};
