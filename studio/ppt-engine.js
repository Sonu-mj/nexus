// studio/ppt-engine.js — pure-JS native PPTX builder (browser + Node, ESM).
// No CDN, no localStorage. Builds a real OOXML presentation package:
// presentation + slide master + slide layouts + theme + slides + notes
// slides + media parts, with relationship (.rels) wiring throughout.
//
// Model:
//   createPresentation({title, author, theme, slideSize, slides:[slide]})
//   slide: {layout, title, subtitle, bullets|body, left, right, notes,
//           background, shapes:[shape]}
//   shape: {type:'text'|'rect'|'ellipse'|'image'|'table', x,y,width,height
//           (inches), text, bullets, rows, bytes/dataUrl, fill, color, size...}
// Helpers: presentationToHtml(), presentationToPdfData() (feeds pdf-engine),
// parsePptx() (basic text/notes import), validatePresentation().

import { createZip, unzip, isZip } from './zip.js';
import {
  escapeHtml, escapeXml, decodeEntities, sanitizeHtml, parseColor,
  colorToHex, bytesToText, toBytes, parseDataUrl, clamp,
} from './common.js';

export class PptError extends Error {
  constructor(message) { super(message); this.name = 'PptError'; }
}

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const EMU = 914400;
const emu = (inches) => Math.round((Number(inches) || 0) * EMU);

export const SLIDE_SIZES = {
  '16:9': { width: 13.333, height: 7.5 },
  '4:3': { width: 10, height: 7.5 },
  '16:10': { width: 10, height: 6.25 },
};

export const LAYOUTS = ['title', 'titleContent', 'twoContent', 'section', 'titleOnly', 'blank'];
const LAYOUT_NAMES = {
  title: 'Title Slide', titleContent: 'Title and Content', twoContent: 'Two Content',
  section: 'Section Header', titleOnly: 'Title Only', blank: 'Blank',
};

export const THEMES = {
  nexus: {
    name: 'NEXUS', background: '#f7f5ef', surface: '#ffffff', primary: '#17352a',
    accent: '#1f7a4d', text: '#1c2420', muted: '#5b6b62',
    fontHeading: 'Calibri', fontBody: 'Calibri',
  },
  midnight: {
    name: 'Midnight', background: '#10141f', surface: '#1a2133', primary: '#e8ecf6',
    accent: '#6ea8fe', text: '#e8ecf6', muted: '#9aa7c2',
    fontHeading: 'Calibri', fontBody: 'Calibri',
  },
  coral: {
    name: 'Coral', background: '#fff7f2', surface: '#ffffff', primary: '#7c2d12',
    accent: '#ea580c', text: '#2b1a12', muted: '#8a6a5c',
    fontHeading: 'Georgia', fontBody: 'Calibri',
  },
  mono: {
    name: 'Mono', background: '#ffffff', surface: '#f4f4f5', primary: '#111111',
    accent: '#111111', text: '#111111', muted: '#666666',
    fontHeading: 'Arial', fontBody: 'Arial',
  },
};

export function resolveTheme(theme) {
  if (!theme) return { ...THEMES.nexus };
  if (typeof theme === 'string') {
    const found = THEMES[theme.toLowerCase()];
    if (!found) throw new PptError(`Unknown theme: ${theme} (have: ${Object.keys(THEMES).join(', ')})`);
    return { ...found };
  }
  return { ...THEMES.nexus, ...theme, name: theme.name ?? 'Custom' };
}

function normalizeBullets(value) {
  if (value == null) return [];
  const list = Array.isArray(value) ? value : String(value).split('\n');
  return list.map((item) => {
    if (typeof item === 'string') return { text: item, level: 0 };
    return { text: String(item.text ?? ''), level: clamp(item.level ?? 0, 0, 4), bold: !!item.bold, italic: !!item.italic };
  }).filter((item) => item.text !== '');
}

export function createSlide(slide = {}) {
  const layout = slide.layout ?? (slide.title && !slide.bullets && !slide.body ? 'title' : 'titleContent');
  if (!LAYOUTS.includes(layout)) throw new PptError(`Unknown layout: ${layout} (have: ${LAYOUTS.join(', ')})`);
  return {
    layout,
    title: slide.title ?? '',
    subtitle: slide.subtitle ?? '',
    bullets: normalizeBullets(slide.bullets ?? slide.body),
    left: normalizeBullets(slide.left),
    right: normalizeBullets(slide.right),
    notes: slide.notes ?? '',
    background: slide.background ?? null,
    shapes: [...(slide.shapes ?? [])],
  };
}

export function createPresentation({ title = '', author = '', theme, slideSize = '16:9', slides = [] } = {}) {
  const size = typeof slideSize === 'string' ? SLIDE_SIZES[slideSize] : slideSize;
  if (!size?.width || !size?.height) throw new PptError(`Unknown slide size: ${slideSize}`);
  return {
    type: 'nexus-ppt', title, author, theme: resolveTheme(theme),
    slideSize: { width: size.width, height: size.height },
    slides: slides.length ? slides.map(createSlide) : [createSlide({ layout: 'title', title })],
  };
}
export const createDeck = createPresentation;

export function addSlide(deck, slide = {}) {
  const created = createSlide(slide);
  deck.slides.push(created);
  return created;
}

export function validatePresentation(deck) {
  const errors = [];
  if (!deck?.slides?.length) errors.push('Presentation has no slides');
  (deck?.slides ?? []).forEach((slide, i) => {
    if (!LAYOUTS.includes(slide.layout)) errors.push(`Slide ${i + 1}: unknown layout ${slide.layout}`);
    for (const shape of slide.shapes ?? []) {
      if (shape.type === 'image' && !shape.bytes && !shape.data && !shape.dataUrl) {
        errors.push(`Slide ${i + 1}: image shape has no bytes/dataUrl`);
      }
    }
  });
  return { valid: errors.length === 0, errors };
}

// ---------- OOXML building blocks ----------
const hex = (color) => colorToHex(color).slice(1).toUpperCase();
const solidFill = (color) => `<a:solidFill><a:srgbClr val="${hex(color)}"/></a:solidFill>`;

function runXml(text, { size = 18, bold = false, italic = false, color, font } = {}) {
  const rPr = `<a:rPr lang="en-US" sz="${Math.round(size * 100)}"${bold ? ' b="1"' : ''}${italic ? ' i="1"' : ''}>` +
    (color ? solidFill(color) : '') +
    (font ? `<a:latin typeface="${escapeXml(font)}"/>` : '') + '</a:rPr>';
  return `<a:r>${rPr}<a:t>${escapeXml(text)}</a:t></a:r>`;
}

function paragraphXml(text, { size, bold, italic, color, font, align = 'l', bullet = false, level = 0, spaceAfter = 600 } = {}) {
  const pPr = `<a:pPr lvl="${level}" algn="${align}"${spaceAfter ? ` spcAft="${spaceAfter}"` : ''}>` +
    (bullet ? '<a:buFont typeface="Arial"/><a:buChar char="\u2022"/>' : '<a:buNone/>') + '</a:pPr>';
  return `<a:p>${pPr}${runXml(text, { size, bold, italic, color, font })}</a:p>`;
}

function textBody(paragraphs, { anchor = 't', wrap = 'square' } = {}) {
  return `<p:txBody><a:bodyPr wrap="${wrap}" anchor="${anchor}"><a:normAutofit/></a:bodyPr>` +
    `<a:lstStyle/>${paragraphs.join('') || paragraphXml('', { size: 18 })}</p:txBody>`;
}

let shapeIdCounter = 1;
function shapeXml({ name, x, y, width, height, fill, line, paragraphs, anchor, placeholder }) {
  const id = shapeIdCounter++;
  const ph = placeholder
    ? `<p:nvPr><p:ph type="${placeholder.type}"${placeholder.idx != null ? ` idx="${placeholder.idx}"` : ''}/></p:nvPr>`
    : '<p:nvPr/>';
  const spPr = `<p:spPr><a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/>` +
    `<a:ext cx="${emu(width)}" cy="${emu(height)}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
    (fill ? solidFill(fill) : '<a:noFill/>') +
    (line ? `<a:ln w="12700">${solidFill(line)}</a:ln>` : '') + '</p:spPr>';
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${escapeXml(name)}"/><p:cNvSpPr>${placeholder ? '' : '<a:spLocks noGrp="1"/>'}</p:cNvSpPr>${ph}</p:nvSpPr>${spPr}${textBody(paragraphs, { anchor })}</p:sp>`;
}

function bulletParagraphs(bullets, theme, size = 20) {
  return bullets.map((item) => paragraphXml(item.text, {
    size: size - item.level * 2, bold: item.bold, italic: item.italic,
    color: theme.text, font: theme.fontBody, bullet: true, level: item.level,
  }));
}

function slideShapes(slide, deck, media) {
  const { theme, slideSize: size } = deck;
  const W = size.width; const H = size.height;
  const shapes = [];
  const titlePara = (fontSize, align = 'l') => [paragraphXml(slide.title, {
    size: fontSize, bold: true, color: theme.primary, font: theme.fontHeading, align,
  })];

  switch (slide.layout) {
    case 'title':
      shapes.push(shapeXml({
        name: 'Accent Bar', x: 0, y: H - 0.18, width: W, height: 0.18, fill: theme.accent, paragraphs: [],
      }));
      shapes.push(shapeXml({
        name: 'Title', x: 0.9, y: H * 0.3, width: W - 1.8, height: 1.6, anchor: 'b',
        placeholder: { type: 'ctrTitle' }, paragraphs: titlePara(44, 'ctr'),
      }));
      if (slide.subtitle) {
        shapes.push(shapeXml({
          name: 'Subtitle', x: 0.9, y: H * 0.3 + 1.7, width: W - 1.8, height: 0.9,
          placeholder: { type: 'subTitle', idx: 1 },
          paragraphs: [paragraphXml(slide.subtitle, { size: 22, color: theme.muted, font: theme.fontBody, align: 'ctr' })],
        }));
      }
      break;
    case 'section':
      shapes.push(shapeXml({
        name: 'Section Band', x: 0, y: H * 0.38, width: W, height: 1.7, fill: theme.primary, paragraphs: [],
      }));
      shapes.push(shapeXml({
        name: 'Title', x: 0.9, y: H * 0.38, width: W - 1.8, height: 1.7, anchor: 'ctr',
        placeholder: { type: 'title' },
        paragraphs: [paragraphXml(slide.title, { size: 36, bold: true, color: theme.background, font: theme.fontHeading })],
      }));
      if (slide.subtitle) {
        shapes.push(shapeXml({
          name: 'Subtitle', x: 0.9, y: H * 0.38 + 1.9, width: W - 1.8, height: 0.8,
          paragraphs: [paragraphXml(slide.subtitle, { size: 20, color: theme.muted, font: theme.fontBody })],
        }));
      }
      break;
    case 'blank':
      break;
    case 'titleOnly':
      shapes.push(shapeXml({
        name: 'Title', x: 0.7, y: 0.45, width: W - 1.4, height: 0.95,
        placeholder: { type: 'title' }, paragraphs: titlePara(32),
      }));
      break;
    case 'twoContent': {
      shapes.push(shapeXml({
        name: 'Title', x: 0.7, y: 0.45, width: W - 1.4, height: 0.95,
        placeholder: { type: 'title' }, paragraphs: titlePara(32),
      }));
      const colW = (W - 1.7) / 2;
      shapes.push(shapeXml({
        name: 'Content Left', x: 0.7, y: 1.7, width: colW, height: H - 2.3,
        placeholder: { type: 'body', idx: 1 },
        paragraphs: bulletParagraphs(slide.left.length ? slide.left : slide.bullets, theme),
      }));
      shapes.push(shapeXml({
        name: 'Content Right', x: 0.7 + colW + 0.3, y: 1.7, width: colW, height: H - 2.3,
        placeholder: { type: 'body', idx: 2 },
        paragraphs: bulletParagraphs(slide.right, theme),
      }));
      break;
    }
    case 'titleContent': default:
      shapes.push(shapeXml({
        name: 'Title', x: 0.7, y: 0.45, width: W - 1.4, height: 0.95,
        placeholder: { type: 'title' }, paragraphs: titlePara(32),
      }));
      shapes.push(shapeXml({
        name: 'Accent Rule', x: 0.72, y: 1.42, width: 1.1, height: 0.045, fill: theme.accent, paragraphs: [],
      }));
      shapes.push(shapeXml({
        name: 'Content', x: 0.7, y: 1.75, width: W - 1.4, height: H - 2.35,
        placeholder: { type: 'body', idx: 1 },
        paragraphs: bulletParagraphs(slide.bullets, theme),
      }));
  }

  for (const shape of slide.shapes ?? []) {
    shapes.push(customShapeXml(shape, deck, media));
  }
  return shapes;
}

function customShapeXml(shape, deck, media) {
  const { theme } = deck;
  const x = shape.x ?? 0.7; const y = shape.y ?? 1.75;
  const width = shape.width ?? 4; const height = shape.height ?? 1;
  switch (shape.type) {
    case 'image': {
      let bytes = shape.bytes ?? shape.data;
      let ext = shape.ext ?? shape.format;
      if (!bytes && shape.dataUrl) {
        const parsed = parseDataUrl(shape.dataUrl);
        bytes = parsed.bytes;
        ext = ext ?? parsed.mime.split('/')[1];
      }
      if (!bytes) throw new PptError('Image shape needs bytes/data or dataUrl');
      ext = String(ext ?? 'png').toLowerCase().replace('jpeg', 'jpg');
      if (!['png', 'jpg', 'gif', 'webp'].includes(ext)) throw new PptError(`Unsupported image type for pptx: ${ext}`);
      const part = `media/image${media.length + 1}.${ext}`;
      const relId = `rIdMedia${media.length + 1}`;
      media.push({ part, relId, bytes: toBytes(bytes), ext });
      const id = shapeIdCounter++;
      return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${escapeXml(shape.name ?? 'Picture')}"/>` +
        `<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
        `<p:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
        `<p:spPr><a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(width)}" cy="${emu(height)}"/></a:xfrm>` +
        `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
    }
    case 'table': {
      const rows = shape.rows ?? [];
      const cols = Math.max(1, ...rows.map((r) => r.length));
      const colW = emu(width / cols);
      const rowH = emu(height / Math.max(1, rows.length));
      const trs = rows.map((row, ri) => `<a:tr h="${rowH}">` + row.map((cell) => {
        const text = typeof cell === 'string' ? cell : String(cell?.text ?? '');
        const header = ri === 0 && shape.header !== false;
        return `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>` +
          paragraphXml(text, { size: shape.size ?? 14, bold: header, color: header ? theme.background : theme.text, font: theme.fontBody, spaceAfter: 0 }) +
          `</a:txBody><a:tcPr>${solidFill(header ? theme.primary : theme.surface)}</a:tcPr></a:tc>`;
      }).join('') + '</a:tr>').join('');
      const id = shapeIdCounter++;
      return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
        `<p:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(width)}" cy="${emu(height)}"/></p:xfrm>` +
        `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">` +
        `<a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${`<a:gridCol w="${colW}"/>`.repeat(cols)}</a:tblGrid>${trs}</a:tbl>` +
        `</a:graphicData></a:graphic></p:graphicFrame>`;
    }
    case 'ellipse': case 'rect': {
      const id = shapeIdCounter++;
      const geom = shape.type === 'ellipse' ? 'ellipse' : 'rect';
      return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${escapeXml(shape.name ?? 'Shape')}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
        `<p:spPr><a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(width)}" cy="${emu(height)}"/></a:xfrm>` +
        `<a:prstGeom prst="${geom}"><a:avLst/></a:prstGeom>` +
        (shape.fill ? solidFill(shape.fill) : solidFill(theme.accent)) +
        (shape.line ? `<a:ln w="12700">${solidFill(shape.line)}</a:ln>` : '') + '</p:spPr>' +
        textBody(shape.text ? [paragraphXml(shape.text, {
          size: shape.size ?? 16, bold: shape.bold, color: shape.color ?? theme.background,
          font: theme.fontBody, align: shape.align ?? 'ctr',
        })] : [], { anchor: 'ctr' }) + '</p:sp>';
    }
    case 'text': default: {
      const paragraphs = shape.bullets
        ? bulletParagraphs(normalizeBullets(shape.bullets), theme, shape.size ?? 18)
        : String(shape.text ?? '').split('\n').map((line) => paragraphXml(line, {
          size: shape.size ?? 18, bold: shape.bold, italic: shape.italic,
          color: shape.color ?? theme.text, font: shape.font ?? theme.fontBody, align: shape.align ?? 'l',
        }));
      return shapeXml({
        name: shape.name ?? 'Text Box', x, y, width, height,
        fill: shape.fill, line: shape.line, paragraphs,
      });
    }
  }
}

const P_NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL_NS = 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"';
const REL = {
  officeDocument: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument',
  slide: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide',
  slideLayout: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout',
  slideMaster: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster',
  theme: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme',
  notesSlide: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide',
  notesMaster: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster',
  image: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
  coreProperties: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties',
  extendedProperties: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties',
};
const relsXml = (rels) => XML_DECL + `<Relationships ${REL_NS}>` +
  rels.map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${escapeXml(r.target)}"/>`).join('') +
  '</Relationships>';

function themeXml(theme) {
  const scheme = (tag, color) => `<a:${tag}><a:srgbClr val="${hex(color)}"/></a:${tag}>`;
  return XML_DECL +
    `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${escapeXml(theme.name)}">` +
    '<a:themeElements><a:clrScheme name="NEXUS">' +
    scheme('dk1', theme.text) + scheme('lt1', theme.background) +
    scheme('dk2', theme.primary) + scheme('lt2', theme.surface) +
    scheme('accent1', theme.accent) + scheme('accent2', theme.muted) +
    scheme('accent3', theme.primary) + scheme('accent4', theme.accent) +
    scheme('accent5', theme.muted) + scheme('accent6', theme.primary) +
    '<a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink>' +
    '</a:clrScheme>' +
    `<a:fontScheme name="NEXUS"><a:majorFont><a:latin typeface="${escapeXml(theme.fontHeading)}"/></a:majorFont>` +
    `<a:minorFont><a:latin typeface="${escapeXml(theme.fontBody)}"/></a:minorFont></a:fontScheme>` +
    '<a:fmtScheme name="NEXUS"><a:fillStyleLst>' +
    `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>`.repeat(3) +
    '</a:fillStyleLst><a:lnStyleLst>' +
    '<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>'.repeat(3) +
    '</a:lnStyleLst><a:effectStyleLst>' +
    '<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3) +
    '</a:effectStyleLst><a:bgFillStyleLst>' +
    `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>`.repeat(3) +
    '</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>';
}

function backgroundXml(color) {
  return `<p:bg><p:bgPr>${solidFill(color)}<a:effectLst/></p:bgPr></p:bg>`;
}

function slideMasterXml(deck) {
  const { theme, slideSize: size } = deck;
  shapeIdCounter = 1;
  const placeholders = [
    shapeXml({ name: 'Title Placeholder', x: 0.7, y: 0.45, width: size.width - 1.4, height: 0.95, placeholder: { type: 'title' }, paragraphs: [] }),
    shapeXml({ name: 'Body Placeholder', x: 0.7, y: 1.75, width: size.width - 1.4, height: size.height - 2.35, placeholder: { type: 'body', idx: 1 }, paragraphs: [] }),
  ];
  return XML_DECL + `<p:sldMaster ${P_NS}>` +
    `<p:cSld>${backgroundXml(theme.background)}<p:spTree>` +
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
    placeholders.join('') + '</p:spTree></p:cSld>' +
    '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
    '<p:sldLayoutIdLst>' +
    LAYOUTS.map((_, i) => `<p:sldLayoutId id="${2147483649 + i}" r:id="rIdLayout${i + 1}"/>`).join('') +
    '</p:sldLayoutIdLst>' +
    '<p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="3200" b="1"/></a:lvl1pPr></p:titleStyle>' +
    '<p:bodyStyle><a:lvl1pPr><a:defRPr sz="2000"/></a:lvl1pPr></p:bodyStyle>' +
    '<p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles>' +
    '</p:sldMaster>';
}

function slideLayoutXml(layout, deck) {
  const { slideSize: size } = deck;
  shapeIdCounter = 1;
  const shapes = [];
  if (layout === 'title') {
    shapes.push(shapeXml({ name: 'Title', x: 0.9, y: size.height * 0.3, width: size.width - 1.8, height: 1.6, placeholder: { type: 'ctrTitle' }, paragraphs: [] }));
    shapes.push(shapeXml({ name: 'Subtitle', x: 0.9, y: size.height * 0.3 + 1.7, width: size.width - 1.8, height: 0.9, placeholder: { type: 'subTitle', idx: 1 }, paragraphs: [] }));
  } else if (layout !== 'blank') {
    shapes.push(shapeXml({ name: 'Title', x: 0.7, y: 0.45, width: size.width - 1.4, height: 0.95, placeholder: { type: 'title' }, paragraphs: [] }));
    if (layout === 'titleContent' || layout === 'section') {
      shapes.push(shapeXml({ name: 'Content', x: 0.7, y: 1.75, width: size.width - 1.4, height: size.height - 2.35, placeholder: { type: 'body', idx: 1 }, paragraphs: [] }));
    }
    if (layout === 'twoContent') {
      const colW = (size.width - 1.7) / 2;
      shapes.push(shapeXml({ name: 'Content Left', x: 0.7, y: 1.7, width: colW, height: size.height - 2.3, placeholder: { type: 'body', idx: 1 }, paragraphs: [] }));
      shapes.push(shapeXml({ name: 'Content Right', x: 0.7 + colW + 0.3, y: 1.7, width: colW, height: size.height - 2.3, placeholder: { type: 'body', idx: 2 }, paragraphs: [] }));
    }
  }
  return XML_DECL + `<p:sldLayout ${P_NS} type="${layout === 'titleContent' ? 'obj' : layout === 'title' ? 'title' : layout === 'blank' ? 'blank' : layout === 'twoContent' ? 'twoObj' : layout === 'section' ? 'secHead' : 'titleOnly'}" preserve="1">` +
    `<p:cSld name="${escapeXml(LAYOUT_NAMES[layout])}"><p:spTree>` +
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
    shapes.join('') + '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>';
}

function notesMasterXml(deck) {
  shapeIdCounter = 1;
  return XML_DECL + `<p:notesMaster ${P_NS}><p:cSld>${backgroundXml('#ffffff')}<p:spTree>` +
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
    shapeXml({ name: 'Slide Image', x: 1.5, y: 0.6, width: 5.5, height: 3.1, placeholder: { type: 'sldImg', idx: 1 }, paragraphs: [] }) +
    shapeXml({ name: 'Notes', x: 0.9, y: 4.1, width: 6.7, height: 4.6, placeholder: { type: 'body', idx: 2 }, paragraphs: [] }) +
    '</p:spTree></p:cSld>' +
    '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
    '</p:notesMaster>';
}

function notesSlideXml(slide, deck) {
  shapeIdCounter = 1;
  const paragraphs = String(slide.notes ?? '').split('\n')
    .map((line) => paragraphXml(line, { size: 14, color: '#222222', font: deck.theme.fontBody }));
  return XML_DECL + `<p:notes ${P_NS}><p:cSld><p:spTree>` +
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
    shapeXml({ name: 'Slide Image', x: 1.5, y: 0.6, width: 5.5, height: 3.1, placeholder: { type: 'sldImg', idx: 1 }, paragraphs: [] }) +
    shapeXml({ name: 'Notes', x: 0.9, y: 4.1, width: 6.7, height: 4.6, placeholder: { type: 'body', idx: 2 }, paragraphs }) +
    '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>';
}

/** Build a .pptx (Uint8Array) from a presentation model. */
export function generatePptx(input = {}, options = {}) {
  const deck = input?.type === 'nexus-ppt' && input.theme && typeof input.theme === 'object'
    ? { ...input, slides: input.slides.map(createSlide) }
    : createPresentation({ ...input, ...options });
  const check = validatePresentation(deck);
  if (!check.valid) throw new PptError(check.errors.join('; '));
  const { theme, slideSize: size } = deck;
  const parts = [];
  const overrides = [];
  const addPart = (name, data, contentType) => {
    parts.push({ name, data });
    if (contentType) overrides.push({ part: `/${name}`, contentType });
  };

  const mediaExts = new Set();
  const slideParts = [];
  deck.slides.forEach((slide, i) => {
    shapeIdCounter = 2;
    const media = [];
    const shapes = slideShapes(slide, deck, media);
    const layoutIndex = LAYOUTS.indexOf(slide.layout) + 1;
    const slideXml = XML_DECL + `<p:sld ${P_NS}><p:cSld>` +
      backgroundXml(slide.background ?? theme.background) +
      '<p:spTree>' +
      '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
      '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
      shapes.join('') + '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>';
    const rels = [{ id: 'rIdLayout', type: REL.slideLayout, target: `../slideLayouts/slideLayout${layoutIndex}.xml` }];
    for (const item of media) {
      mediaExts.add(item.ext);
      rels.push({ id: item.relId, type: REL.image, target: `../${item.part}` });
      slideParts.push({ name: `ppt/${item.part}`, data: item.bytes });
    }
    if (slide.notes) {
      rels.push({ id: 'rIdNotes', type: REL.notesSlide, target: `../notesSlides/notesSlide${i + 1}.xml` });
      slideParts.push({
        name: `ppt/notesSlides/notesSlide${i + 1}.xml`, data: notesSlideXml(slide, deck),
        contentType: 'application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml',
      });
      slideParts.push({
        name: `ppt/notesSlides/_rels/notesSlide${i + 1}.xml.rels`,
        data: relsXml([
          { id: 'rIdSlide', type: REL.slide, target: `../slides/slide${i + 1}.xml` },
          { id: 'rIdNotesMaster', type: REL.notesMaster, target: '../notesMasters/notesMaster1.xml' },
        ]),
      });
    }
    slideParts.push({
      name: `ppt/slides/slide${i + 1}.xml`, data: slideXml,
      contentType: 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml',
    });
    slideParts.push({ name: `ppt/slides/_rels/slide${i + 1}.xml.rels`, data: relsXml(rels) });
  });

  const hasNotes = deck.slides.some((s) => s.notes);
  const presentationXml = XML_DECL + `<p:presentation ${P_NS}>` +
    '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdMaster"/></p:sldMasterIdLst>' +
    (hasNotes ? '<p:notesMasterIdLst><p:notesMasterId r:id="rIdNotesMaster"/></p:notesMasterIdLst>' : '') +
    '<p:sldIdLst>' +
    deck.slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rIdSlide${i + 1}"/>`).join('') +
    '</p:sldIdLst>' +
    `<p:sldSz cx="${emu(size.width)}" cy="${emu(size.height)}"/>` +
    `<p:notesSz cx="${emu(7.5)}" cy="${emu(10)}"/>` +
    '</p:presentation>';

  const presentationRels = [
    { id: 'rIdMaster', type: REL.slideMaster, target: 'slideMasters/slideMaster1.xml' },
    { id: 'rIdTheme', type: REL.theme, target: 'theme/theme1.xml' },
    ...(hasNotes ? [{ id: 'rIdNotesMaster', type: REL.notesMaster, target: 'notesMasters/notesMaster1.xml' }] : []),
    ...deck.slides.map((_, i) => ({ id: `rIdSlide${i + 1}`, type: REL.slide, target: `slides/slide${i + 1}.xml` })),
  ];

  addPart('ppt/presentation.xml', presentationXml,
    'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml');
  addPart('ppt/_rels/presentation.xml.rels', relsXml(presentationRels));
  addPart('ppt/slideMasters/slideMaster1.xml', slideMasterXml(deck),
    'application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml');
  addPart('ppt/slideMasters/_rels/slideMaster1.xml.rels', relsXml([
    { id: 'rIdTheme', type: REL.theme, target: '../theme/theme1.xml' },
    ...LAYOUTS.map((_, i) => ({ id: `rIdLayout${i + 1}`, type: REL.slideLayout, target: `../slideLayouts/slideLayout${i + 1}.xml` })),
  ]));
  LAYOUTS.forEach((layout, i) => {
    addPart(`ppt/slideLayouts/slideLayout${i + 1}.xml`, slideLayoutXml(layout, deck),
      'application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml');
    addPart(`ppt/slideLayouts/_rels/slideLayout${i + 1}.xml.rels`, relsXml([
      { id: 'rIdMaster', type: REL.slideMaster, target: '../slideMasters/slideMaster1.xml' },
    ]));
  });
  addPart('ppt/theme/theme1.xml', themeXml(theme),
    'application/vnd.openxmlformats-officedocument.theme+xml');
  if (hasNotes) {
    addPart('ppt/notesMasters/notesMaster1.xml', notesMasterXml(deck),
      'application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml');
    addPart('ppt/notesMasters/_rels/notesMaster1.xml.rels', relsXml([
      { id: 'rIdTheme', type: REL.theme, target: '../theme/theme1.xml' },
    ]));
  }
  for (const part of slideParts) addPart(part.name, part.data, part.contentType);

  const core = XML_DECL +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/">' +
    `<dc:title>${escapeXml(deck.title ?? '')}</dc:title><dc:creator>${escapeXml(deck.author || 'NEXUS')}</dc:creator>` +
    '</cp:coreProperties>';
  const app = XML_DECL +
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">' +
    `<Application>NEXUS Studio</Application><Slides>${deck.slides.length}</Slides></Properties>`;
  addPart('docProps/core.xml', core, 'application/vnd.openxmlformats-package.core-properties+xml');
  addPart('docProps/app.xml', app, 'application/vnd.openxmlformats-officedocument.extended-properties+xml');

  const imageDefaults = [...mediaExts].map((ext) =>
    `<Default Extension="${ext}" ContentType="image/${ext === 'jpg' ? 'jpeg' : ext}"/>`).join('');
  const contentTypes = XML_DECL +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' + imageDefaults +
    overrides.map((o) => `<Override PartName="${o.part}" ContentType="${o.contentType}"/>`).join('') +
    '</Types>';
  const rootRels = relsXml([
    { id: 'rId1', type: REL.officeDocument, target: 'ppt/presentation.xml' },
    { id: 'rId2', type: REL.coreProperties, target: 'docProps/core.xml' },
    { id: 'rId3', type: REL.extendedProperties, target: 'docProps/app.xml' },
  ]);

  return createZip([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    ...parts,
  ]);
}
export const exportPptx = generatePptx;
export const buildPptx = generatePptx;
export const createPptx = generatePptx;

// ---------- HTML / PDF data helpers ----------
function slideTextLines(slide) {
  const lines = [];
  if (slide.title) lines.push(slide.title);
  if (slide.subtitle) lines.push(slide.subtitle);
  for (const b of [...slide.bullets, ...slide.left, ...slide.right]) lines.push(b.text);
  for (const shape of slide.shapes ?? []) {
    if (shape.text) lines.push(shape.text);
    if (shape.bullets) lines.push(...normalizeBullets(shape.bullets).map((b) => b.text));
    if (shape.rows) lines.push(...shape.rows.map((row) => row.map((c) => (typeof c === 'string' ? c : c?.text ?? '')).join(' | ')));
  }
  return lines;
}

/** Deck -> sanitized HTML sections (one per slide; notes optional). */
export function presentationToHtml(input, { includeNotes = false } = {}) {
  const deck = input?.slides && input.theme ? input : createPresentation(input ?? {});
  const { theme } = deck;
  const bulletList = (bullets) => bullets.length
    ? `<ul>${bullets.map((b) => `<li>${b.bold ? '<strong>' : ''}${escapeHtml(b.text)}${b.bold ? '</strong>' : ''}</li>`).join('')}</ul>` : '';
  const sections = deck.slides.map((slide, i) => {
    const parts = [`<section data-slide="${i + 1}" data-layout="${escapeHtml(slide.layout)}">`];
    if (slide.title) parts.push(slide.layout === 'title' ? `<h1>${escapeHtml(slide.title)}</h1>` : `<h2>${escapeHtml(slide.title)}</h2>`);
    if (slide.subtitle) parts.push(`<p>${escapeHtml(slide.subtitle)}</p>`);
    parts.push(bulletList(slide.bullets));
    if (slide.left.length || slide.right.length) {
      parts.push(`<div>${bulletList(slide.left)}</div><div>${bulletList(slide.right)}</div>`);
    }
    for (const shape of slide.shapes ?? []) {
      if (shape.type === 'table' && shape.rows) {
        parts.push('<table>' + shape.rows.map((row, ri) =>
          `<tr>${row.map((c) => `<${ri === 0 ? 'th' : 'td'}>${escapeHtml(typeof c === 'string' ? c : c?.text ?? '')}</${ri === 0 ? 'th' : 'td'}>`).join('')}</tr>`).join('') + '</table>');
      } else if (shape.text) parts.push(`<p>${escapeHtml(shape.text)}</p>`);
      else if (shape.bullets) parts.push(bulletList(normalizeBullets(shape.bullets)));
    }
    if (includeNotes && slide.notes) parts.push(`<aside><p>${escapeHtml(slide.notes)}</p></aside>`);
    parts.push('</section>');
    return parts.join('\n');
  });
  void theme;
  return sanitizeHtml(sections.join('\n'));
}
export const deckToHtml = presentationToHtml;

/**
 * Deck -> data shaped for pdf-engine createDocument()/generatePdf():
 * landscape pages (points) with background, title, bullets and shape text.
 */
export function presentationToPdfData(input, { includeNotes = false } = {}) {
  const deck = input?.slides && input.theme ? input : createPresentation(input ?? {});
  const { theme, slideSize } = deck;
  const width = Math.round(slideSize.width * 72);
  const height = Math.round(slideSize.height * 72);
  const pages = deck.slides.map((slide) => {
    const items = [];
    const isTitle = slide.layout === 'title';
    if (slide.title) {
      items.push({
        type: 'text', text: slide.title, x: 50, y: isTitle ? height * 0.42 : 64,
        size: isTitle ? 40 : 30, bold: true, color: theme.primary,
        maxWidth: width - 100, align: isTitle ? 'center' : 'left',
      });
    }
    let y = isTitle ? height * 0.42 + 56 : 116;
    if (slide.subtitle) {
      items.push({ type: 'text', text: slide.subtitle, x: 50, y, size: 18, color: theme.muted, maxWidth: width - 100, align: isTitle ? 'center' : 'left' });
      y += 40;
    }
    const bullets = [...slide.bullets, ...slide.left, ...slide.right];
    for (const bullet of bullets) {
      items.push({
        type: 'text', text: `${'  '.repeat(bullet.level)}\u2022 ${bullet.text}`,
        x: 56, y, size: 18 - bullet.level * 2, bold: bullet.bold, color: theme.text, maxWidth: width - 112,
      });
      y += 30;
    }
    for (const shape of slide.shapes ?? []) {
      if (shape.type === 'image' && (shape.bytes || shape.data || shape.dataUrl)) {
        items.push({
          type: 'image', x: (shape.x ?? 0.7) * 72, y: (shape.y ?? 1.7) * 72,
          width: (shape.width ?? 4) * 72, height: (shape.height ?? 2.25) * 72,
          bytes: shape.bytes ?? shape.data, dataUrl: shape.dataUrl,
          format: shape.format ?? shape.ext,
        });
      } else if (shape.text) {
        items.push({
          type: 'text', text: shape.text, x: (shape.x ?? 0.7) * 72, y: (shape.y ?? 1.7) * 72 + (shape.size ?? 16),
          size: shape.size ?? 16, bold: shape.bold, color: shape.color ?? theme.text,
          maxWidth: (shape.width ?? 6) * 72,
        });
      } else if (shape.rows) {
        for (const row of shape.rows) {
          items.push({
            type: 'text', text: row.map((c) => (typeof c === 'string' ? c : c?.text ?? '')).join('  |  '),
            x: 56, y, size: 14, color: theme.text, maxWidth: width - 112,
          });
          y += 24;
        }
      }
    }
    if (includeNotes && slide.notes) {
      items.push({ type: 'text', text: `Notes: ${slide.notes}`, x: 50, y: height - 36, size: 11, italic: true, color: theme.muted, maxWidth: width - 100 });
    }
    return { width, height, background: slide.background ?? theme.background, items };
  });
  return { title: deck.title, author: deck.author, pages };
}
export const deckToPdfData = presentationToPdfData;
export const presentationToPdfPages = (input, opts) => presentationToPdfData(input, opts).pages;

// ---------- basic import ----------
function extractSlideTexts(xml) {
  return [...String(xml).matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)]
    .map((m) => decodeEntities(m[1])).filter((t) => t.trim() !== '');
}

/** Basic .pptx import: slide titles/text lines + notes (no layout fidelity). */
export async function parsePptx(bytes) {
  if (!isZip(bytes)) throw new PptError('Not a .pptx file (missing ZIP signature)');
  const parts = await unzip(bytes);
  if (!parts.has('ppt/presentation.xml')) throw new PptError('Invalid .pptx: ppt/presentation.xml not found');
  const slideNames = [...parts.keys()]
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(a.match(/(\d+)/)[1]) - Number(b.match(/(\d+)/)[1]));
  const slides = slideNames.map((name, i) => {
    const texts = extractSlideTexts(bytesToText(parts.get(name)));
    const notesPart = parts.get(`ppt/notesSlides/notesSlide${i + 1}.xml`);
    return {
      layout: i === 0 ? 'title' : 'titleContent',
      title: texts[0] ?? '',
      bullets: texts.slice(1).map((text) => ({ text, level: 0 })),
      text: texts.join('\n'),
      notes: notesPart ? extractSlideTexts(bytesToText(notesPart)).join('\n') : '',
    };
  });
  let title = '';
  let author = '';
  const core = parts.get('docProps/core.xml');
  if (core) {
    const coreXml = bytesToText(core);
    title = decodeEntities((coreXml.match(/<dc:title>([\s\S]*?)<\/dc:title>/) || [])[1] ?? '');
    author = decodeEntities((coreXml.match(/<dc:creator>([\s\S]*?)<\/dc:creator>/) || [])[1] ?? '');
  }
  return { type: 'nexus-ppt', title: title || slides[0]?.title || '', author, slides };
}
export const importPptx = parsePptx;

export default {
  PptError, SLIDE_SIZES, LAYOUTS, THEMES, resolveTheme, createSlide,
  createPresentation, createDeck, addSlide, validatePresentation,
  generatePptx, exportPptx, buildPptx, createPptx, presentationToHtml,
  deckToHtml, presentationToPdfData, deckToPdfData, presentationToPdfPages,
  parsePptx, importPptx,
};
