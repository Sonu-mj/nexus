// HTML escaping + allowlist sanitisation. Pure JS, no DOM.
// Strips script/style/iframe-style tags with their content, event-handler
// attributes, and javascript:/vbscript:/data:text/html URLs (including
// entity- or whitespace-obfuscated ones).

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
export const escapeXml = escapeHtml;

export function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);?/g, (_, dec) => safeCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/gi, '"').replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&');
}
function safeCodePoint(n) {
  return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
}

/** True only for http(s), mailto, tel, fragment and relative URLs. */
export function isSafeUrl(value, { allowDataImage = false } = {}) {
  const decoded = decodeEntities(value).replace(/[\u0000-\u0020\u007f]/g, '');
  if (!decoded) return false;
  if (/^(javascript|vbscript|livescript|mocha):/i.test(decoded)) return false;
  if (/^data:/i.test(decoded)) {
    return allowDataImage && /^data:image\/(png|jpe?g|gif|webp|svg\+xml);/i.test(decoded);
  }
  if (/^(https?|mailto|tel):/i.test(decoded)) return true;
  if (/^[a-z][a-z0-9+.-]*:/i.test(decoded)) return false; // unknown scheme
  return true; // relative path, query or #fragment
}

const DROP_WITH_CONTENT = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template',
  'form', 'button', 'input', 'select', 'textarea', 'link', 'meta', 'title',
  'head', 'svg', 'math', 'video', 'audio', 'source', 'frame', 'frameset',
  'applet', 'base',
]);
const ALLOWED_TAGS = new Set([
  'p', 'br', 'hr', 'strong', 'b', 'em', 'i', 'u', 's', 'small', 'sub', 'sup',
  'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'code',
  'pre', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
  'a', 'img', 'div', 'span', 'section', 'article', 'figure', 'figcaption',
  'dl', 'dt', 'dd',
]);
const ALLOWED_ATTRS = {
  a: new Set(['href', 'title']),
  img: new Set(['src', 'alt', 'title', 'width', 'height']),
  td: new Set(['colspan', 'rowspan']),
  th: new Set(['colspan', 'rowspan']),
  ol: new Set(['start']),
};
const VOID_TAGS = new Set(['br', 'hr', 'img']);

/**
 * Sanitise an HTML fragment against an allowlist. Unknown tags are unwrapped
 * (their text is kept, escaped); dangerous tags lose their content too.
 */
export function sanitizeHtml(html) {
  let input = String(html ?? '');
  input = input.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');

  let out = '';
  let dropDepth = 0;
  const tokenRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>|([^<]+)|</g;
  let m;
  while ((m = tokenRe.exec(input)) !== null) {
    const [, closing, rawTag, rawAttrs, text] = m;
    if (text !== undefined) {
      if (!dropDepth) out += escapeHtml(decodeEntities(text));
      continue;
    }
    if (rawTag === undefined) { // stray '<'
      if (!dropDepth) out += '&lt;';
      continue;
    }
    const tag = rawTag.toLowerCase();
    if (DROP_WITH_CONTENT.has(tag)) {
      if (!closing && !VOID_TAGS.has(tag) && !/\/\s*$/.test(rawAttrs || '')) dropDepth++;
      else if (closing && dropDepth) dropDepth--;
      continue;
    }
    if (dropDepth) continue;
    if (!ALLOWED_TAGS.has(tag)) continue; // unwrap, keep inner text
    if (closing) {
      if (!VOID_TAGS.has(tag)) out += `</${tag}>`;
      continue;
    }
    const attrs = [];
    const allowed = ALLOWED_ATTRS[tag];
    if (allowed) {
      const attrRe = /([a-zA-Z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+))/g;
      let a;
      while ((a = attrRe.exec(rawAttrs || '')) !== null) {
        const name = a[1].toLowerCase();
        if (!allowed.has(name) || name.startsWith('on')) continue;
        const value = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '');
        if ((name === 'href' || name === 'src') &&
            !isSafeUrl(value, { allowDataImage: tag === 'img' && name === 'src' })) continue;
        if (['width', 'height', 'colspan', 'rowspan', 'start'].includes(name) &&
            !/^\d{1,5}$/.test(value.trim())) continue;
        attrs.push(` ${name}="${escapeHtml(value.trim())}"`);
      }
    }
    if (tag === 'a') attrs.push(' rel="noopener noreferrer"');
    out += `<${tag}${attrs.join('')}>`;
  }
  return out;
}

export function stripHtml(html) {
  return decodeEntities(
    String(html ?? '')
      .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  ).replace(/\s+/g, ' ').trim();
}

export function sanitizeFilename(name, fallback = 'artifact') {
  const cleaned = String(name ?? '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-').replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 120);
  return cleaned || fallback;
}

export default { escapeHtml, escapeXml, decodeEntities, isSafeUrl, sanitizeHtml, stripHtml, sanitizeFilename };
