// DOCX (OOXML) generator — pure JS on top of the STORE zip writer.
// Supports title, headings, paragraphs, bullets, numbered lists, tables,
// quotes, code, page breaks, inline **bold** / *italic* / `code` /
// [text](url) links, and a cited Sources section with real hyperlinks.

import { createZip } from './zip.js';
import { escapeXml, isSafeUrl } from './sanitize.js';
import { normalizeDocument } from './document.js';

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

// Inline markup -> runs. Link targets are collected for document rels.
function inlineRuns(text, links, base = {}) {
  const pattern = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*|_[^_\n]+_|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\))/g;
  let xml = '';
  let last = 0;
  let m;
  const run = (value, fmt = {}) => {
    if (!value) return '';
    const props = [
      fmt.bold || base.bold ? '<w:b/>' : '',
      fmt.italic || base.italic ? '<w:i/>' : '',
      fmt.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>' : '',
      fmt.link ? '<w:color w:val="0563C1"/><w:u w:val="single"/>' : '',
    ].join('');
    const parts = String(value).split('\n')
      .map((part) => `<w:t xml:space="preserve">${escapeXml(part)}</w:t>`)
      .join('<w:br/>');
    return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}${parts}</w:r>`;
  };
  while ((m = pattern.exec(text)) !== null) {
    xml += run(text.slice(last, m.index));
    const token = m[0];
    if (token.startsWith('**') || token.startsWith('__')) xml += run(token.slice(2, -2), { bold: true });
    else if (token.startsWith('`')) xml += run(token.slice(1, -1), { code: true });
    else if (token.startsWith('[')) {
      const link = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (link && isSafeUrl(link[2])) {
        const id = `rIdLink${links.length + 1}`;
        links.push({ id, url: link[2] });
        xml += `<w:hyperlink r:id="${id}">${run(link[1], { link: true })}</w:hyperlink>`;
      } else xml += run(link ? link[1] : token);
    } else xml += run(token.slice(1, -1), { italic: true });
    last = m.index + token.length;
  }
  xml += run(text.slice(last));
  return xml;
}

function paragraph(text, links, { style = '', align = '', numId = 0, bold = false } = {}) {
  const pPr = [
    style ? `<w:pStyle w:val="${style}"/>` : '',
    numId ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${numId}"/></w:numPr>` : '',
    align ? `<w:jc w:val="${align}"/>` : '',
  ].join('');
  return `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${inlineRuns(text, links, { bold })}</w:p>`;
}

function tableXml(table, links) {
  const cell = (text, header) =>
    `<w:tc><w:tcPr>${header ? '<w:shd w:fill="E8EDE9"/>' : ''}</w:tcPr>` +
    paragraph(text, links, { bold: header }) + '</w:tc>';
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((b) => `<w:${b} w:val="single" w:sz="4" w:color="B9C4BC"/>`).join('');
  const rows = [];
  if (table.headers.some(Boolean)) {
    rows.push(`<w:tr><w:trPr><w:tblHeader/></w:trPr>${table.headers.map((h) => cell(h, true)).join('')}</w:tr>`);
  }
  for (const row of table.rows) rows.push(`<w:tr>${row.map((c) => cell(c, false)).join('')}</w:tr>`);
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr>${rows.join('')}</w:tbl>` +
    paragraph('', links);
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
    abstract(0, 'bullet', '•') + abstract(1, 'decimal', '%1.') +
    '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>' +
    '<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>';
}

/** Generate a .docx file. Returns Uint8Array. */
export function generateDocx(input) {
  const doc = normalizeDocument(input);
  const links = [];
  const body = [];
  if (doc.title) body.push(paragraph(doc.title, links, { style: 'Title' }));
  if (doc.subtitle) body.push(paragraph(doc.subtitle, links, { style: 'Quote' }));
  if (doc.author) body.push(paragraph(doc.author, links));

  for (const block of doc.blocks) {
    switch (block.type) {
      case 'heading':
        body.push(paragraph(block.text, links, { style: `Heading${Math.min(6, block.level)}` }));
        break;
      case 'paragraph': body.push(paragraph(block.text, links)); break;
      case 'bullets':
        block.items.forEach((item) => body.push(paragraph(item, links, { style: 'ListParagraph', numId: 1 })));
        break;
      case 'numbered':
        block.items.forEach((item) => body.push(paragraph(item, links, { style: 'ListParagraph', numId: 2 })));
        break;
      case 'table': body.push(tableXml(block, links)); break;
      case 'quote': body.push(paragraph(block.text, links, { style: 'Quote' })); break;
      case 'code':
        block.text.split('\n').forEach((line) =>
          body.push(paragraph(`\`${line || ' '}\``, links)));
        break;
      case 'pageBreak':
        body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
        break;
    }
  }

  if (doc.sources.length) {
    body.push(paragraph('Sources', links, { style: 'Heading1' }));
    for (const source of doc.sources) {
      const label = `[${source.n}] ${source.title}`;
      if (source.url && isSafeUrl(source.url) && source.title !== source.url) {
        body.push(paragraph(`${label} — [${source.url}](${source.url})`, links));
      } else if (source.url && isSafeUrl(source.url)) {
        body.push(paragraph(`[${source.n}] [${source.url}](${source.url})`, links));
      } else {
        body.push(paragraph(label, links));
      }
    }
  }
  if (!body.length) body.push(paragraph('', links));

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
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    '</Relationships>';

  const core = XML_DECL +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/">' +
    `<dc:title>${escapeXml(doc.title)}</dc:title><dc:creator>${escapeXml(doc.author || 'NEXUS')}</dc:creator>` +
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
export const createDocx = generateDocx;
export const toDocx = generateDocx;

export default { generateDocx, createDocx, toDocx };
