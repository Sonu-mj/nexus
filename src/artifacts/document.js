// Shared document normalisation for DOCX / Markdown / HTML-slides export.
// Accepts loose input shapes and returns one canonical block list:
//   { title, subtitle, author, blocks: [...], sources: [{n,title,url}] }
// Block types: heading{level,text} paragraph{text} bullets{items}
//   numbered{items} table{headers,rows} quote{text} code{text} pageBreak

const clean = (v) => String(v ?? '').replace(/\r\n?/g, '\n').trim();
const asArray = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);

export function normalizeTable(table) {
  if (!table) return null;
  let headers = [];
  let rows = [];
  if (Array.isArray(table)) {
    rows = table;
  } else if (typeof table === 'object') {
    headers = asArray(table.headers || table.columns || table.header).map(cellText);
    rows = asArray(table.rows || table.data);
  }
  rows = rows.map((row) =>
    Array.isArray(row) ? row.map(cellText)
    : row && typeof row === 'object'
      ? (headers.length ? headers : Object.keys(row)).map((k) => cellText(row[k]))
      : [cellText(row)]);
  if (!headers.length && rows.length && table?.headerRow) headers = rows.shift();
  const width = Math.max(headers.length, ...rows.map((r) => r.length), 0);
  if (!width) return null;
  headers = Array.from({ length: width }, (_, i) => headers[i] ?? '');
  rows = rows.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ''));
  return { type: 'table', headers, rows };
}

export function cellText(value) {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') return clean(value.text ?? value.value ?? JSON.stringify(value));
  return clean(value);
}

function blocksFromSection(section, level = 1) {
  const blocks = [];
  if (typeof section === 'string') {
    if (clean(section)) blocks.push({ type: 'paragraph', text: clean(section) });
    return blocks;
  }
  if (!section || typeof section !== 'object') return blocks;
  const heading = clean(section.heading ?? section.title ?? '');
  if (heading) blocks.push({ type: 'heading', level: clampLevel(section.level ?? level), text: heading });
  for (const p of asArray(section.paragraphs ?? section.paragraph ?? section.text ?? section.body)) {
    if (typeof p === 'string' && clean(p)) blocks.push({ type: 'paragraph', text: clean(p) });
    else if (p && typeof p === 'object') blocks.push(...blocksFromSection(p, level + 1));
  }
  const bullets = asArray(section.bullets ?? section.items ?? section.list).map(cellText).filter(Boolean);
  if (bullets.length) blocks.push({ type: section.ordered ? 'numbered' : 'bullets', items: bullets });
  for (const t of asArray(section.tables ?? section.table)) {
    const table = normalizeTable(t);
    if (table) blocks.push(table);
  }
  if (section.quote) blocks.push({ type: 'quote', text: clean(section.quote) });
  if (section.code) blocks.push({ type: 'code', text: String(section.code) });
  for (const sub of asArray(section.sections ?? section.children)) {
    blocks.push(...blocksFromSection(sub, level + 1));
  }
  return blocks;
}

function clampLevel(level) {
  const n = Math.floor(Number(level) || 1);
  return Math.max(1, Math.min(6, n));
}

function normalizeBlock(block) {
  if (typeof block === 'string') {
    return clean(block) ? [{ type: 'paragraph', text: clean(block) }] : [];
  }
  if (!block || typeof block !== 'object') return [];
  const type = String(block.type || '').toLowerCase();
  switch (type) {
    case 'heading': case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
      return [{ type: 'heading', level: clampLevel(block.level ?? (type[1] || 1)), text: clean(block.text ?? block.title) }];
    case 'paragraph': case 'text': case 'p':
      return clean(block.text ?? block.content) ? [{ type: 'paragraph', text: clean(block.text ?? block.content) }] : [];
    case 'bullets': case 'bullet': case 'list': case 'ul':
      return [{ type: 'bullets', items: asArray(block.items).map(cellText).filter(Boolean) }];
    case 'numbered': case 'ordered': case 'ol':
      return [{ type: 'numbered', items: asArray(block.items).map(cellText).filter(Boolean) }];
    case 'table': {
      const t = normalizeTable(block);
      return t ? [t] : [];
    }
    case 'quote': case 'blockquote':
      return [{ type: 'quote', text: clean(block.text ?? block.content) }];
    case 'code': case 'pre':
      return [{ type: 'code', text: String(block.text ?? block.content ?? '') }];
    case 'pagebreak': case 'page-break': case 'break':
      return [{ type: 'pageBreak' }];
    default:
      return blocksFromSection(block);
  }
}

export function normalizeSources(sources) {
  return asArray(sources).map((s, i) => {
    if (typeof s === 'string') return { n: i + 1, title: s, url: /^https?:\/\//i.test(s) ? s : '' };
    return {
      n: Number(s?.n ?? s?.id ?? i + 1),
      title: clean(s?.title || s?.name || s?.url || `Source ${i + 1}`),
      url: clean(s?.url || s?.href || s?.link || ''),
    };
  }).filter((s) => s.title || s.url);
}

/** Canonicalise any supported document input. */
export function normalizeDocument(input) {
  if (typeof input === 'string') {
    return { title: '', subtitle: '', author: '', blocks: normalizeBlock(input), sources: [] };
  }
  const doc = input && typeof input === 'object' ? input : {};
  let blocks = [];
  if (Array.isArray(doc.blocks)) blocks = doc.blocks.flatMap(normalizeBlock);
  if (Array.isArray(doc.sections)) blocks.push(...doc.sections.flatMap((s) => blocksFromSection(s, 1)));
  if (!blocks.length && (doc.body || doc.text || doc.content || doc.bullets || doc.table)) {
    blocks = blocksFromSection({ ...doc, heading: '' }, 1);
  }
  return {
    title: clean(doc.title || ''),
    subtitle: clean(doc.subtitle || ''),
    author: clean(doc.author || ''),
    blocks: blocks.filter((b) => b.type !== 'bullets' && b.type !== 'numbered' || b.items.length),
    sources: normalizeSources(doc.sources || doc.citations || doc.references),
  };
}

export default { normalizeDocument, normalizeTable, normalizeSources, cellText };
