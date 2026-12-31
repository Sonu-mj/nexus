// Studio engines tests — mocked fixtures only (generated in-memory,
// fake canvas, hand-built PNG/JPEG headers). No network, no storage.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  sanitizeHtml, escapeHtml, parseColor, colorToHex, bytesToBase64, base64ToBytes,
  bytesToLatin1, latin1ToBytes, textToBytes,
} from '../studio/common.js';
import {
  createZip, createZipAsync, unzip, unzipSync, listZip, crc32, isZip,
} from '../studio/zip.js';
import * as pdf from '../studio/pdf-engine.js';
import * as word from '../studio/word-engine.js';
import * as ppt from '../studio/ppt-engine.js';
import * as image from '../studio/image-editor.js';

const latin1 = (bytes) => bytesToLatin1(bytes);

// Minimal JPEG: SOI + APP0 + SOF0 (2x2) + SOS + scan bytes + EOI.
// Structurally parseable by our header reader; not a decodable photo (mock).
function mockJpeg(width = 2, height = 2) {
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x11, 0x08, (height >> 8) & 255, height & 255, (width >> 8) & 255, width & 255,
    0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00,
    0x00, 0xff, 0xd9,
  ]);
}

function mockPngWithText() {
  const chunk = (type, data) => {
    const body = new Uint8Array(4 + data.length);
    body.set(textToBytes(type), 0);
    body.set(data, 4);
    const out = new Uint8Array(12 + data.length);
    new DataView(out.buffer).setUint32(0, data.length);
    out.set(body, 4);
    new DataView(out.buffer).setUint32(8 + data.length, crc32(body));
    return out;
  };
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, 3);
  new DataView(ihdr.buffer).setUint32(4, 2);
  ihdr[8] = 8; ihdr[9] = 2;
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('tEXt', textToBytes('Author\0Mock Tester')),
    chunk('IDAT', new Uint8Array([0x78, 0x9c, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01])),
    chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

// ---------- common ----------
test('common: sanitizeHtml strips scripts, handlers and unsafe URLs', () => {
  const dirty = '<p onclick="x()">Hi <script>alert(1)</script>' +
    '<a href="javascript:alert(1)">bad</a> <a href="https://example.com">ok</a>' +
    '<img src="x" onerror="x()"><strong>bold</strong></p>';
  const clean = sanitizeHtml(dirty);
  assert.ok(!clean.includes('script'));
  assert.ok(!clean.includes('onclick'));
  assert.ok(!clean.includes('onerror'));
  assert.ok(!clean.includes('javascript:'));
  assert.ok(clean.includes('https://example.com'));
  assert.ok(clean.includes('<strong>bold</strong>'));
  assert.equal(escapeHtml('<a>&"'), '&lt;a&gt;&amp;&quot;');
});

test('common: colour + base64 helpers', () => {
  assert.deepEqual(parseColor('#ff8000'), { r: 255, g: 128, b: 0, a: 1 });
  assert.equal(colorToHex('rgb(0, 128, 255)'), '#0080ff');
  const bytes = new Uint8Array([0, 1, 2, 250, 255]);
  assert.deepEqual(base64ToBytes(bytesToBase64(bytes)), bytes);
});

// ---------- zip ----------
test('zip: STORE round-trip, listing, CRC, traversal guard', async () => {
  const zip = createZip([
    { name: 'a.txt', data: 'hello' },
    { name: 'dir/b.bin', data: new Uint8Array([1, 2, 3]) },
  ]);
  assert.ok(isZip(zip));
  assert.deepEqual(listZip(zip).map((e) => e.name), ['a.txt', 'dir/b.bin']);
  const sync = unzipSync(zip);
  assert.equal(new TextDecoder().decode(sync.get('a.txt')), 'hello');
  const asyncMap = await unzip(zip);
  assert.deepEqual(asyncMap.get('dir/b.bin'), new Uint8Array([1, 2, 3]));
  assert.throws(() => createZip([{ name: '../evil.txt', data: 'x' }]), /Unsafe/);
  const bomb = createZip([{ name: 'big.txt', data: 'x'.repeat(1000) }]);
  await assert.rejects(() => unzip(bomb, { maxTotalSize: 10 }), /exceeds limit/);
});

test('zip: DEFLATE round-trip via platform streams', async () => {
  const payload = 'compressible '.repeat(200);
  const zip = await createZipAsync([{ name: 'big.txt', data: payload }]);
  const entries = listZip(zip);
  assert.equal(entries[0].method, 8);
  assert.ok(zip.length < payload.length);
  const map = await unzip(zip);
  assert.equal(new TextDecoder().decode(map.get('big.txt')), payload);
  assert.throws(() => unzipSync(zip), /DEFLATE/);
});

// ---------- pdf ----------
function sampleDoc() {
  return pdf.createDocument({
    title: 'Studio Sample', author: 'Mock',
    pages: [
      { size: 'a4', items: [
        { type: 'text', text: 'Alpha page one', x: 56, y: 72, size: 20, bold: true },
        { type: 'highlight', x: 56, y: 90, width: 200, height: 16 },
        { type: 'text', text: 'Secret token 12345', x: 56, y: 140, size: 12 },
      ] },
      { size: 'a4', items: [{ type: 'text', text: 'Beta page two', x: 56, y: 72, size: 16 }] },
      { size: 'letter', items: [{ type: 'text', text: 'Gamma page three', x: 56, y: 72, size: 16 }] },
    ],
  });
}

test('pdf: generate writes valid %PDF with correct xref offsets', async () => {
  const bytes = pdf.generatePdf(sampleDoc());
  const text = latin1(bytes);
  assert.ok(text.startsWith('%PDF-'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
  const startxref = Number(text.match(/startxref\n(\d+)/)[1]);
  assert.ok(text.startsWith('xref', startxref));
  // Every in-use xref offset must point at its object header.
  const xrefBlock = text.slice(startxref);
  const lines = xrefBlock.split('\n');
  const count = Number(lines[1].split(' ')[1]);
  for (let n = 1; n < count; n++) {
    const entry = lines[2 + n];
    if (!entry || entry[17] !== 'n') continue;
    const offset = Number(entry.slice(0, 10));
    assert.ok(text.startsWith(`${n} 0 obj`, offset), `xref offset for object ${n}`);
  }
  const parsed = await pdf.parsePdf(bytes);
  assert.equal(parsed.pageCount, 3);
  assert.equal(parsed.metadata.title, 'Studio Sample');
  assert.match(parsed.pages[0].text, /Alpha page one/);
  assert.match(parsed.text, /Gamma page three/);
  assert.equal(await pdf.getPageCount(bytes), 3);
});

test('pdf: merge, split, extract, reorder, rotate, delete', async () => {
  const a = pdf.generatePdf({ title: 'A', pages: [
    { items: [{ type: 'text', text: 'First', x: 40, y: 60 }] },
    { items: [{ type: 'text', text: 'Second', x: 40, y: 60 }] },
  ] });
  const b = pdf.generatePdf('Third document page');
  const merged = await pdf.mergePdfs([a, b]);
  assert.equal((await pdf.parsePdf(merged)).pageCount, 3);

  const parts = await pdf.splitPdf(merged);
  assert.equal(parts.length, 3);
  for (const part of parts) assert.ok(pdf.isPdf(part));

  const extracted = await pdf.extractPages(merged, '2-3');
  const extractedParsed = await pdf.parsePdf(extracted);
  assert.equal(extractedParsed.pageCount, 2);
  assert.match(extractedParsed.pages[0].text, /Second/);

  const reordered = await pdf.reorderPages(merged, [2, 0, 1]);
  assert.match((await pdf.parsePdf(reordered)).pages[0].text, /Third/);
  await assert.rejects(() => pdf.reorderPages(merged, [0, 0, 1]), /exactly once/);

  const rotated = await pdf.rotatePages(merged, 90, [1]);
  const rotatedParsed = await pdf.parsePdf(rotated);
  assert.equal(rotatedParsed.pages[1].rotation, 90);
  assert.equal(rotatedParsed.pages[0].rotation, 0);

  const deleted = await pdf.deletePages(merged, [0]);
  const deletedParsed = await pdf.parsePdf(deleted);
  assert.equal(deletedParsed.pageCount, 2);
  assert.ok(!latin1(deleted).includes('(First)'), 'deleted page content must not linger');
  await assert.rejects(() => pdf.deletePages(merged, [0, 1, 2]), /every page/);
});

test('pdf: annotations - text, highlight, draw, signature, stamp, image', async () => {
  const base = pdf.generatePdf(sampleDoc());
  const annotated = await pdf.annotatePdf(base, [
    { kind: 'text', page: 0, x: 60, y: 200, text: 'Reviewer note', size: 12 },
    { kind: 'highlight', page: 0, x: 56, y: 56, width: 220, height: 22 },
    { kind: 'draw', page: 1, points: [[60, 200], [120, 240], [180, 200]], color: '#ff0000', width: 3 },
    { kind: 'signature', page: 1, points: [[60, 300], [90, 280], [130, 305]], color: '#1e3a8a' },
    { kind: 'stamp', page: 2, x: 180, y: 300, width: 220, height: 56, text: 'APPROVED', opacity: 0.5 },
    { kind: 'image', page: 2, x: 60, y: 420, width: 80, height: 80, bytes: mockJpeg(), format: 'jpeg' },
  ]);
  const text = latin1(annotated);
  for (const marker of ['/FreeText', '/Highlight', '/QuadPoints', '/Ink', '/InkList',
    '/Stamp', '/AP', '/DCTDecode', '/Annots', 'Reviewer note']) {
    assert.ok(text.includes(marker), `missing ${marker}`);
  }
  assert.equal((await pdf.parsePdf(annotated)).pageCount, 3);
  const signed = await pdf.addSignature(base, { page: 0, x: 60, y: 500, text: 'J. Mock', size: 20 });
  assert.ok(latin1(signed).includes('/FreeText'));
});

test('pdf: redaction removes text from model and scrubs foreign bytes', async () => {
  const doc = sampleDoc();
  const redactedModel = await pdf.addRedaction(doc, { page: 0, x: 40, y: 120, width: 320, height: 40 });
  assert.ok(!latin1(redactedModel).includes('Secret token'));
  assert.ok(latin1(redactedModel).includes('Alpha page one'));

  const base = pdf.generatePdf(sampleDoc());
  const redactedBytes = await pdf.addRedaction(base, { page: 0, x: 40, y: 120, width: 320, height: 40 });
  const text = latin1(redactedBytes);
  assert.ok(text.includes('/Square'));
  assert.ok(!text.includes('(Secret token 12345)'), 'scrubbed text operator must be blanked');
});

test('pdf: image items (jpeg + raw rgb), metadata, compress, imagesToPdf', async () => {
  const bytes = pdf.generatePdf({ title: 'Images', pages: [{ items: [
    { type: 'image', x: 40, y: 40, width: 100, height: 100, bytes: mockJpeg(4, 4), format: 'jpeg' },
    { type: 'image', x: 40, y: 180, width: 60, height: 60, format: 'rgb', widthPx: 2, heightPx: 2,
      bytes: new Uint8Array(12).fill(200) },
    { type: 'stamp', x: 300, y: 60, text: 'DRAFT', rotation: -12 },
    { type: 'signature', points: [[60, 320], [110, 300], [160, 325]] },
  ] }] });
  const text = latin1(bytes);
  assert.ok(text.includes('/DCTDecode'));
  assert.ok(text.includes('/DeviceRGB'));

  const withMeta = await pdf.setPdfMetadata(bytes, { title: 'New Title', author: 'Tester' });
  assert.equal((await pdf.parsePdf(withMeta)).metadata.title, 'New Title');
  const compressed = await pdf.compressPdf(bytes);
  assert.equal((await pdf.parsePdf(compressed)).pageCount, 1);

  const fromImages = pdf.imagesToPdf([{ bytes: mockJpeg(10, 5), format: 'jpeg', width: 10, height: 5 }]);
  assert.ok(pdf.isPdf(fromImages));
  assert.throws(() => pdf.generatePdf({ pages: [{ items: [{ type: 'nope' }] }] }), /Unknown page item/);
});

// ---------- word ----------
const sampleBlocks = [
  { type: 'heading', level: 1, text: 'Quarterly Report' },
  { type: 'paragraph', runs: [
    { text: 'Revenue grew ' }, { text: 'strongly', bold: true },
    { text: ' and ' }, { text: 'steadily', italic: true },
    { text: '. See ' }, { text: 'details', link: 'https://example.com/report' }, { text: '.' },
  ] },
  { type: 'list', ordered: false, items: ['First bullet', 'Second **bold** bullet'] },
  { type: 'list', ordered: true, items: ['Step one', 'Step two'] },
  { type: 'table', headers: ['Region', 'Sales'], rows: [['North', '120'], ['South', '95']] },
  { type: 'quote', text: 'A quoted line' },
];

test('word: docx export/import round-trip keeps structure', async () => {
  const docx = word.exportDocx({ title: 'Report', author: 'Mock', blocks: sampleBlocks });
  assert.ok(isZip(docx));
  const parts = listZip(docx).map((e) => e.name);
  for (const part of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml',
    'word/styles.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels', 'docProps/core.xml']) {
    assert.ok(parts.includes(part), `missing part ${part}`);
  }
  const imported = await word.importDocx(docx);
  assert.equal(imported.title, 'Report');
  const heading = imported.blocks.find((b) => b.type === 'heading' && b.level === 1);
  assert.equal(heading.text, 'Quarterly Report');
  const paragraph = imported.blocks.find((b) => b.type === 'paragraph');
  assert.ok(paragraph.runs.some((r) => r.bold && r.text === 'strongly'));
  assert.ok(paragraph.runs.some((r) => r.italic && r.text === 'steadily'));
  assert.ok(paragraph.runs.some((r) => r.link === 'https://example.com/report'));
  const lists = imported.blocks.filter((b) => b.type === 'list');
  assert.equal(lists.length, 2);
  assert.equal(lists[0].ordered, false);
  assert.equal(lists[1].ordered, true);
  assert.equal(lists[1].items[1].text, 'Step two');
  const table = imported.blocks.find((b) => b.type === 'table');
  assert.deepEqual(table.headers.map((c) => c.text), ['Region', 'Sales']);
  assert.deepEqual(table.rows[0].map((c) => c.text), ['North', '120']);
  assert.match(imported.html, /<h1>Quarterly Report<\/h1>/);
  assert.match(imported.text, /Step one/);
});

test('word: deflated docx imports; html is sanitized both ways', async () => {
  const docx = word.exportDocx({ title: 'Zipped', blocks: sampleBlocks });
  const entries = [...unzipSync(docx)].map(([name, data]) => ({ name, data }));
  const deflated = await createZipAsync(entries);
  const imported = await word.importDocx(deflated);
  assert.equal(imported.title, 'Zipped');
  assert.ok(imported.blocks.length >= 5);

  const html = word.blocksToHtml([
    { type: 'paragraph', text: '<script>alert(1)</script> safe' },
  ]);
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));

  const blocks = word.htmlToBlocks(
    '<h2>Head</h2><p>Some <strong>bold</strong> and <em>italic</em></p>' +
    '<ul><li>One</li><li>Two</li></ul>' +
    '<table><tr><th>A</th></tr><tr><td>1</td></tr></table>' +
    '<script>alert(1)</script>');
  assert.equal(blocks[0].type, 'heading');
  assert.ok(blocks[1].runs.some((r) => r.bold));
  assert.ok(blocks[1].runs.some((r) => r.italic));
  assert.equal(blocks.find((b) => b.type === 'list').items.length, 2);
  assert.equal(blocks.find((b) => b.type === 'table').rows[0][0].text, '1');
  assert.ok(!JSON.stringify(blocks).includes('alert'));

  const pdfBytes = word.wordToPdf({ title: 'Report', blocks: sampleBlocks });
  assert.ok(pdf.isPdf(pdfBytes));
  await assert.rejects(() => word.importDocx(new Uint8Array([1, 2, 3])), /Not a .docx/);
});

// ---------- ppt ----------
const sampleDeck = () => ppt.createPresentation({
  title: 'Launch Deck', author: 'Mock', theme: 'midnight', slideSize: '16:9',
  slides: [
    { layout: 'title', title: 'Launch Deck', subtitle: 'Q1 plan', notes: 'Welcome everyone' },
    { layout: 'titleContent', title: 'Highlights', bullets: ['Fast', { text: 'Nested point', level: 1 }, 'Cheap'] },
    { layout: 'twoContent', title: 'Compare', left: ['Before'], right: ['After'] },
    { layout: 'section', title: 'Next steps' },
    { layout: 'blank', shapes: [
      { type: 'text', x: 1, y: 1, width: 6, height: 1, text: 'Custom text box', size: 24, bold: true },
      { type: 'rect', x: 1, y: 2.4, width: 3, height: 1.2, fill: '#1f7a4d', text: 'Box' },
      { type: 'image', x: 8, y: 1, width: 3, height: 2, bytes: mockJpeg(), ext: 'jpg' },
      { type: 'table', x: 1, y: 4.2, width: 8, height: 1.6, rows: [['Metric', 'Value'], ['Users', '42']] },
    ], notes: 'Closing notes' },
  ],
});

test('ppt: native pptx package with layouts, theme, notes, media, rels', async () => {
  const pptx = ppt.generatePptx(sampleDeck());
  assert.ok(isZip(pptx));
  const parts = await unzip(pptx);
  for (const part of ['[Content_Types].xml', '_rels/.rels', 'ppt/presentation.xml',
    'ppt/_rels/presentation.xml.rels', 'ppt/slideMasters/slideMaster1.xml',
    'ppt/theme/theme1.xml', 'ppt/slides/slide1.xml', 'ppt/slides/slide5.xml',
    'ppt/notesSlides/notesSlide1.xml', 'ppt/notesMasters/notesMaster1.xml',
    'ppt/media/image1.jpg', 'docProps/core.xml']) {
    assert.ok(parts.has(part), `missing part ${part}`);
  }
  for (let i = 1; i <= 6; i++) assert.ok(parts.has(`ppt/slideLayouts/slideLayout${i}.xml`));

  // Every relationship target must resolve to a real part.
  const resolve = (fromPart, target) => {
    const base = fromPart.replace(/_rels\/[^/]+$/, '').split('/').filter(Boolean);
    for (const segment of target.split('/')) {
      if (segment === '..') base.pop();
      else if (segment !== '.') base.push(segment);
    }
    return base.join('/');
  };
  for (const [name, data] of parts) {
    if (!name.endsWith('.rels')) continue;
    const xml = new TextDecoder().decode(data);
    for (const m of xml.matchAll(/Target="([^"]+)"/g)) {
      if (/^https?:/.test(m[1])) continue;
      const resolved = resolve(name, m[1]);
      assert.ok(parts.has(resolved), `${name} -> ${m[1]} resolves to missing ${resolved}`);
    }
  }
  const slide1 = new TextDecoder().decode(parts.get('ppt/slides/slide1.xml'));
  assert.ok(slide1.includes('Launch Deck'));
  const notes = new TextDecoder().decode(parts.get('ppt/notesSlides/notesSlide1.xml'));
  assert.ok(notes.includes('Welcome everyone'));
  const slide5 = new TextDecoder().decode(parts.get('ppt/slides/slide5.xml'));
  assert.ok(slide5.includes('r:embed="rIdMedia1"'));
  assert.ok(slide5.includes('Metric'));
  const contentTypes = new TextDecoder().decode(parts.get('[Content_Types].xml'));
  assert.ok(contentTypes.includes('image/jpeg'));
});

test('ppt: html + pdf-data helpers and basic import round-trip', async () => {
  const deck = sampleDeck();
  const html = ppt.presentationToHtml(deck, { includeNotes: true });
  assert.match(html, /<h1>Launch Deck<\/h1>/);
  assert.match(html, /Welcome everyone/);
  assert.ok(!html.includes('<script'));

  const pdfData = ppt.presentationToPdfData(deck, { includeNotes: true });
  assert.equal(pdfData.pages.length, 5);
  assert.ok(pdfData.pages[0].width > pdfData.pages[0].height);
  const pdfBytes = pdf.generatePdf(pdfData);
  assert.equal((await pdf.parsePdf(pdfBytes)).pageCount, 5);

  const imported = await ppt.parsePptx(ppt.generatePptx(deck));
  assert.equal(imported.slides.length, 5);
  assert.equal(imported.slides[0].title, 'Launch Deck');
  assert.match(imported.slides[0].notes, /Welcome everyone/);
  assert.throws(() => ppt.createPresentation({ theme: 'nope' }), /Unknown theme/);
  assert.equal(ppt.validatePresentation(deck).valid, true);
});

// ---------- image ----------
test('image: state edits with undo/redo history', () => {
  let state = image.createImageState({ width: 800, height: 600, name: 'photo.png' });
  state = image.cropImage(state, { x: 100, y: 50, width: 400, height: 300 });
  assert.deepEqual([state.width, state.height], [400, 300]);
  assert.deepEqual(state.crop, { x: 100, y: 50, width: 400, height: 300 });
  state = image.rotateImage(state, 90);
  assert.deepEqual([state.width, state.height, state.rotation], [300, 400, 90]);
  state = image.flipImage(state, 'x');
  assert.equal(state.flipX, true);
  state = image.resizeImage(state, { width: 150 });
  assert.deepEqual([state.width, state.height], [150, 200]);
  state = image.applyFilterPreset(state, 'vivid');
  assert.equal(state.filters.saturation, 140);
  state = image.setFilters(state, { blur: 2, grayscale: 50 });
  assert.match(image.filterToCss(state.filters), /blur\(2px\)/);
  state = image.addText(state, { text: 'Hello', x: 10, y: 10, size: 24 });
  state = image.addShape(state, { shape: 'ellipse', x: 5, y: 5, width: 50, height: 50, fill: '#ff0000' });
  state = image.addDrawing(state, { points: [[0, 0], [10, 10], [20, 0]] });
  assert.equal(state.annotations.length, 3);

  assert.ok(image.canUndo(state));
  state = image.undo(state);
  assert.equal(state.annotations.length, 2);
  state = image.undo(state);
  assert.equal(state.annotations.length, 1);
  assert.ok(image.canRedo(state));
  state = image.redo(state);
  assert.equal(state.annotations.length, 2);
  // A fresh edit clears the redo stack.
  state = image.clearAnnotations(state);
  assert.equal(image.canRedo(state), false);
  assert.equal(state.annotations.length, 0);

  const viaOp = image.applyOperation(state, { type: 'filter', filters: { brightness: 120 } });
  assert.equal(viaOp.filters.brightness, 120);
  const meta = image.getMetadata(viaOp);
  assert.equal(meta.originalWidth, 800);
  assert.equal(meta.rotation, 90);
});

test('image: pixel filters, blur, geometry transforms', () => {
  const pixels = image.createPixels(4, 4, [200, 100, 50, 255]);
  const gray = image.applyFiltersToPixels(pixels, { grayscale: 100 });
  assert.equal(gray.data[0], gray.data[1]);
  assert.equal(gray.data[1], gray.data[2]);
  const inverted = image.applyFiltersToPixels(pixels, { invert: 100 });
  assert.equal(inverted.data[0], 55);
  const bright = image.applyFiltersToPixels(pixels, { brightness: 50 });
  assert.equal(bright.data[0], 100);
  assert.equal(pixels.data[0], 200, 'input buffer untouched');

  // Blur spreads a single bright pixel to neighbours.
  const spot = image.createPixels(5, 5, [0, 0, 0, 255]);
  const center = (2 * 5 + 2) * 4;
  spot.data[center] = 255;
  const blurred = image.blurPixels(spot, 1);
  assert.ok(blurred.data[center] < 255);
  assert.ok(blurred.data[center - 4] > 0);

  const cropped = image.cropPixels(pixels, { x: 1, y: 1, width: 2, height: 2 });
  assert.deepEqual([cropped.width, cropped.height], [2, 2]);
  const resized = image.resizePixels(pixels, { width: 8, height: 2 });
  assert.deepEqual([resized.width, resized.height], [8, 2]);
  const rotated = image.rotatePixels(image.createPixels(4, 2), 90);
  assert.deepEqual([rotated.width, rotated.height], [2, 4]);
  const flipped = image.flipPixels(pixels, 'x');
  assert.equal(flipped.width, 4);

  let state = image.createImageState({ width: 4, height: 4 });
  state = image.cropImage(state, { x: 0, y: 0, width: 2, height: 4 });
  state = image.setFilters(state, { grayscale: 100 });
  const rendered = image.renderPixels(state, pixels);
  assert.deepEqual([rendered.width, rendered.height], [2, 4]);
  assert.equal(rendered.data[0], rendered.data[1]);
});

test('image: mocked canvas export + metadata parse/strip', async () => {
  const calls = [];
  const mockCtx = {
    filter: '', save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
    drawImage(...args) { calls.push(['drawImage', ...args.slice(1)]); },
    beginPath() {}, rect() {}, ellipse() {}, moveTo() {}, lineTo() {}, closePath() {},
    fill() {}, stroke() {}, fillText(text) { calls.push(['fillText', text]); },
    fillRect() {}, measureText: (t) => ({ width: t.length * 10 }),
  };
  const mockCanvas = {
    width: 0, height: 0,
    getContext: () => mockCtx,
    toDataURL: (mime) => `data:${mime};base64,${bytesToBase64(new Uint8Array([1, 2, 3]))}`,
  };
  let state = image.createImageState({ width: 100, height: 80 });
  state = image.addText(state, { text: 'Caption', x: 5, y: 5 });
  const exported = await image.exportImage(state, {
    format: 'jpeg', canvasFactory: () => mockCanvas, image: { mock: true },
  });
  assert.equal(exported.mime, 'image/jpeg');
  assert.deepEqual([exported.width, exported.height], [100, 80]);
  assert.ok(calls.some(([kind]) => kind === 'drawImage'));
  assert.ok(calls.some(([kind, text]) => kind === 'fillText' && text === 'Caption'));
  await assert.rejects(() => image.exportImage(state), /needs a canvas/);

  const png = mockPngWithText();
  const pngMeta = image.parseImageMetadata(png);
  assert.deepEqual([pngMeta.format, pngMeta.width, pngMeta.height], ['png', 3, 2]);
  assert.equal(pngMeta.text.Author, 'Mock Tester');
  const strippedPng = image.stripMetadata(png);
  assert.ok(!latin1(strippedPng).includes('Mock Tester'));
  assert.equal(image.parseImageMetadata(strippedPng).width, 3);

  const jpeg = mockJpeg(7, 5);
  const jpegMeta = image.parseImageMetadata(jpeg);
  assert.deepEqual([jpegMeta.format, jpegMeta.width, jpegMeta.height], ['jpeg', 7, 5]);
  const exifJpeg = new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe1, 0x00, 0x10, ...textToBytes('Exif\0\0mockmock'),
    ...jpeg.subarray(2),
  ]);
  assert.equal(image.parseImageMetadata(exifJpeg).hasExif, true);
  const strippedJpeg = image.stripMetadata(exifJpeg);
  assert.ok(!latin1(strippedJpeg).includes('Exif'));
  assert.equal(image.parseImageMetadata(strippedJpeg).width, 7);
});
