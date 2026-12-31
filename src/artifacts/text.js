// CSV (RFC 4180) and Markdown export. Pure JS, returns strings.

import { normalizeDocument } from './document.js';

/**
 * RFC 4180 CSV. Rows may be arrays or objects (with options.columns, or
 * keys of the first object). CRLF line endings; fields containing a quote,
 * comma, CR/LF, or leading/trailing space are quoted; quotes are doubled.
 * options: { columns, header=true, bom=false, sanitizeFormulas=false }
 */
export function toCsv(rows, options = {}) {
  const list = Array.isArray(rows) ? rows : [];
  let columns = options.columns || null;
  let header = options.header !== false;

  let matrix;
  if (list.length && list[0] && typeof list[0] === 'object' && !Array.isArray(list[0]) && !(list[0] instanceof Date)) {
    if (!columns) columns = Object.keys(list[0]);
    const keys = columns.map((c) => (c && typeof c === 'object' ? c.key ?? c.header ?? c.label : c));
    matrix = list.map((row) => keys.map((k) => row?.[k]));
    if (header) {
      matrix.unshift(columns.map((c) => (c && typeof c === 'object' ? c.header ?? c.label ?? c.key : c)));
    }
  } else {
    matrix = list.map((row) => (Array.isArray(row) ? row : [row]));
    if (columns && header) {
      matrix.unshift(columns.map((c) => (c && typeof c === 'object' ? c.header ?? c.label ?? c.key : c)));
    }
  }

  const field = (value) => {
    let text;
    if (value == null) text = '';
    else if (value instanceof Date) text = Number.isFinite(value.getTime()) ? value.toISOString() : '';
    else if (typeof value === 'object') text = String(value.value ?? value.text ?? JSON.stringify(value));
    else text = String(value);
    if (options.sanitizeFormulas && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };

  const body = matrix.map((row) => row.map(field).join(',')).join('\r\n');
  const out = body ? `${body}\r\n` : '';
  return options.bom ? `\uFEFF${out}` : out;
}
export const generateCsv = toCsv;
export const createCsv = toCsv;
export const exportCsv = toCsv;

function mdCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
}

/** Markdown export of a document (see document.js for input shapes). */
export function toMarkdown(input) {
  if (typeof input === 'string' && !input.trim()) return '';
  const doc = normalizeDocument(input);
  const lines = [];
  if (doc.title) lines.push(`# ${doc.title}`, '');
  if (doc.subtitle) lines.push(`_${doc.subtitle}_`, '');
  if (doc.author) lines.push(`By ${doc.author}`, '');

  for (const block of doc.blocks) {
    switch (block.type) {
      case 'heading':
        lines.push(`${'#'.repeat(Math.min(6, block.level + (doc.title ? 1 : 0)))} ${block.text}`, '');
        break;
      case 'paragraph': lines.push(block.text, ''); break;
      case 'bullets':
        block.items.forEach((item) => lines.push(`- ${item}`));
        lines.push('');
        break;
      case 'numbered':
        block.items.forEach((item, i) => lines.push(`${i + 1}. ${item}`));
        lines.push('');
        break;
      case 'table': {
        const headers = block.headers.some(Boolean)
          ? block.headers
          : block.headers.map((_, i) => `Column ${i + 1}`);
        lines.push(`| ${headers.map(mdCell).join(' | ')} |`);
        lines.push(`| ${headers.map(() => '---').join(' | ')} |`);
        block.rows.forEach((row) => lines.push(`| ${row.map(mdCell).join(' | ')} |`));
        lines.push('');
        break;
      }
      case 'quote':
        block.text.split('\n').forEach((line) => lines.push(`> ${line}`));
        lines.push('');
        break;
      case 'code':
        lines.push('```', block.text, '```', '');
        break;
      case 'pageBreak':
        lines.push('---', '');
        break;
    }
  }

  if (doc.sources.length) {
    lines.push(`${doc.title ? '##' : '#'} Sources`, '');
    for (const source of doc.sources) {
      lines.push(source.url && source.title !== source.url
        ? `${source.n}. [${source.title}](${source.url})`
        : `${source.n}. ${source.url || source.title}`);
    }
    lines.push('');
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
export const generateMarkdown = toMarkdown;
export const createMarkdown = toMarkdown;
export const exportMarkdown = toMarkdown;
export const toMd = toMarkdown;

export default { toCsv, generateCsv, createCsv, exportCsv, toMarkdown, generateMarkdown, createMarkdown, exportMarkdown, toMd };
