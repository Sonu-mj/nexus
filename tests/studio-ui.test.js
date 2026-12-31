import test from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  STUDIO_TABS, normalizeTab, escapeHtml, safeFilename, wordCount,
  parsePageRanges, parseSlides, slidesToText, driveVerdict,
  bytesToBase64, base64ToBytes, openStudio, closeStudio,
  installStudioHooks, configureStudio,
} from "../studio/studio-ui.js";

const js = readFileSync(new URL("../studio/studio-ui.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../studio/studio.css", import.meta.url), "utf8");

test("studio tabs: exactly five, aliases normalize, junk falls back", () => {
  assert.deepEqual(STUDIO_TABS,
    ["pdf", "word", "ppt", "image-edit", "generate"]);
  assert.equal(normalizeTab("Image Edit"), "image-edit");
  assert.equal(normalizeTab("docx"), "word");
  assert.equal(normalizeTab("slides"), "ppt");
  assert.equal(normalizeTab("generate-image"), "generate");
  assert.equal(normalizeTab("nope"), "pdf");
  assert.equal(normalizeTab(), "pdf");
  for (const label of ["PDF", "Word", "PPT", "Image Edit", "Generate"])
    assert.ok(js.includes(`"${label}"`) || js.includes(label), label);
});

test("xss: escapeHtml covers text and attribute breakers", () => {
  assert.equal(escapeHtml(`<img src=x onerror="a('b')">`),
    "&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;");
  assert.equal(escapeHtml(null), "");
  // Dynamic values reach innerHTML only through escapeHtml / textContent.
  for (const raw of ["${item.name}", "${output.url}", "${item.url}"])
    assert.ok(!js.includes(raw), `unescaped ${raw}`);
  assert.match(js, /escapeHtml\(item\.name\)/);
  assert.match(js, /escapeHtml\(s\.title\)/);
  assert.doesNotMatch(js, /\son(click|error|load|submit)\s*=/i);
  assert.doesNotMatch(js, /\beval\s*\(|new Function/);
});

test("volatile RAM only: no storage, no CDN, no remote assets", () => {
  for (const banned of ["localStorage", "sessionStorage", "indexedDB",
    "caches.open", "CacheStorage"])
    assert.ok(!js.includes(banned), banned);
  assert.doesNotMatch(js + css, /https?:\/\/(?!example\.com)/);
  assert.doesNotMatch(css, /@import|url\(/);
  assert.match(js, /URL\.createObjectURL/);
  assert.match(js, /URL\.revokeObjectURL/);
  assert.match(js, /clearStudioState/);
});

test("pure helpers: ranges, slides round-trip, names, base64", () => {
  assert.deepEqual(parsePageRanges("1-3, 5, 8-", 10), [0, 1, 2, 4, 7, 8, 9]);
  assert.deepEqual(parsePageRanges("3,1,3"), [0, 2]);
  assert.deepEqual(parsePageRanges("junk, 0, 5-2"), []);
  const slides = parseSlides(
    "# Intro\n- One\n- Two\nNotes: hello\n---\n# Next\nLayout: two-col\n- Three");
  assert.equal(slides.length, 2);
  assert.deepEqual(slides[0].bullets, ["One", "Two"]);
  assert.equal(slides[0].notes, "hello");
  assert.equal(slides[1].layout, "two-col");
  assert.deepEqual(parseSlides(slidesToText(slides)), slides);
  assert.equal(safeFilename('a/b:c*d?.pdf'), "a-b-c-d-.pdf");
  assert.equal(safeFilename(""), "nexus-studio");
  assert.equal(wordCount(" one  two\nthree "), 3);
  const bytes = new Uint8Array([0, 1, 2, 250, 255]);
  assert.deepEqual(base64ToBytes(bytesToBase64(bytes)), bytes);
});

test("drive honesty: saved only on explicit confirmation", () => {
  assert.equal(driveVerdict({ ok: true, id: "f1" }).saved, true);
  assert.equal(driveVerdict({ driveStatus: "saved" }).saved, true);
  const queued = driveVerdict({ ok: true, queued: true, deferred: true });
  assert.equal(queued.saved, false);
  assert.equal(queued.queued, true);
  assert.match(queued.message, /Not saved yet/);
  assert.equal(driveVerdict({ ok: true }).saved, false); // bare ok is not proof
  assert.equal(driveVerdict(null).saved, false);
  assert.equal(driveVerdict({ error: "nope" }).saved, false);
});

test("api wiring: image endpoints, drive upload, ai text via chat", () => {
  assert.match(js, /\/api\/studio\/image-generate/);
  assert.match(js, /\/api\/studio\/image-edit/);
  assert.match(js, /\/api\/drive\/upload/);
  assert.match(js, /contentBase64/);
  assert.match(js, /import\("\.\.\/api\.js"\)/); // authenticated app api
  assert.match(js, /live\.chat/);
  assert.match(js, /apiPost\("\/chat"/);
  assert.match(js, /imageBase64/);
  assert.match(js, /maskBase64/);
  assert.match(js, /negativePrompt/);
  assert.match(js, /pending_live_test/);
});

test("engine adapter: dynamic import, injection, honest missing engine", () => {
  assert.match(js, /await import\(spec\)/);
  for (const spec of ["./pdf-engine.js", "./word.js", "./ppt.js",
    "./image-editor.js", "../src/artifacts/docx.js"])
    assert.ok(js.includes(spec), spec);
  assert.match(js, /NEXUS_STUDIO_ENGINES/);
  assert.match(js, /configureStudio/);
  assert.match(js, /engine is not loaded yet/);
  assert.match(js, /Nothing was faked/);
  for (const fn of ["mergePdfs", "extractPages", "annotatePdf",
    "generateDocx", "parseDocx", "generatePptx", "parsePptx",
    "sharpenPixels", "stripMetadata", "parseImageMetadata"])
    assert.ok(js.includes(fn), fn);
});

test("controls: every module exposes its full control surface", () => {
  const acts = new Set([...js.matchAll(/data-act="([^"]+)"/g)]
    .map((m) => m[1]));
  const templated = [...js.matchAll(/btn\("([a-z0-9-]+)"/g)].map((m) => m[1]);
  for (const act of templated) acts.add(act);
  const required = [
    // PDF
    "pdf-inspect", "pdf-merge", "pdf-extract", "pdf-delete", "pdf-rotate",
    "pdf-reorder", "pdf-split", "pdf-images", "pdf-annotate",
    "pdf-highlight", "pdf-watermark", "pdf-numbers", "pdf-redact",
    "pdf-metadata", "pdf-compress", "pdf-to-text", "pdf-to-images",
    // Word
    "word-h1", "word-bold", "word-table", "word-replace", "word-preview",
    "word-ai-draft", "word-ai-rewrite", "word-ai-summarize",
    "word-docx", "word-pdf", "word-txt", "word-md", "word-html",
    // PPT
    "ppt-add", "ppt-duplicate", "ppt-delete", "ppt-up", "ppt-down",
    "ppt-ai", "ppt-ai-notes", "ppt-pptx", "ppt-pdf", "ppt-html",
    "ppt-images", "ppt-present",
    // Image edit
    "img-tool-brush", "img-tool-eraser", "img-tool-mask", "img-tool-text",
    "img-undo", "img-redo", "img-reset", "img-crop", "img-resize",
    "img-rot-l", "img-rot-r", "img-flip-h", "img-flip-v", "img-adjust",
    "img-gray", "img-sepia", "img-invert", "img-preset", "img-shape",
    "img-metadata", "img-strip", "img-bg", "img-ai",
    "img-export",
    // Generate
    "gen-run", "gen-enhance", "gen-variation", "gen-to-edit", "gen-clear",
  ];
  for (const act of required) assert.ok(acts.has(act), `missing ${act}`);
  // Download + Drive for every tab, via the shared output row.
  assert.match(js, /\$\{tab\}-download/);
  assert.match(js, /\$\{tab\}-drive/);
  assert.match(js, /outputMatch/);
  // Drag-drop + file inputs per tab.
  for (const tab of STUDIO_TABS.filter((t) => t !== "generate"))
    assert.ok(js.includes(`drop("${tab}"`), tab);
});

test("layout contract: 390px mobile, no horizontal overflow", () => {
  assert.match(css, /\.nx-studio\{[^}]*position:fixed;inset:0/);
  assert.match(css, /height:100dvh/);
  assert.match(css, /overflow:hidden/);
  assert.match(css, /grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/);
  assert.match(css, /\.nx-studio-body\{[^}]*overflow-x:hidden/);
  assert.match(css, /\.nx-studio \*[^}]*min-width:0/);
  assert.match(css, /grid-template-columns:repeat\(auto-fit,minmax\(min\(160px,100%\),1fr\)\)/);
  assert.match(css, /\.nx-studio-canvas\{[^}]*max-width:100%/);
  assert.match(css, /\.nx-studio-preview img[^{]*\{[^}]*max-width:100%/);
  assert.match(css, /@media \(max-width:520px\)/);
  assert.match(css, /\.nx-studio-grid2\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(css, /flex-wrap:wrap/);
  assert.match(css, /overflow-wrap:anywhere/);
  assert.match(css, /touch-action:none/); // canvas drawing on touch
  // No fixed pixel width that could overflow a 390px viewport.
  for (const m of css.matchAll(/(?:^|[;{])\s*(?:min-)?width:(\d+)px/g))
    assert.ok(Number(m[1]) <= 390, `width ${m[1]}px overflows 390px`);
  // Theme variables with fallbacks, dark-mode safe.
  assert.match(css, /var\(--bg,/);
  assert.match(css, /var\(--surface,/);
  assert.match(css, /var\(--text,/);
});

test("exports + hooks are safe without a DOM (node)", () => {
  assert.equal(typeof openStudio, "function");
  assert.equal(typeof closeStudio, "function");
  assert.equal(openStudio("pdf"), null); // no document in node
  const hooks = installStudioHooks({ engines: {} });
  assert.equal(hooks.openStudio, openStudio);
  configureStudio({ engines: { pdf: { mergePdfs: async () => new Uint8Array([37]) } } });
  assert.match(js, /data-open-studio/);
  assert.match(js, /nexus:open-studio/);
  assert.match(js, /window\.NEXUSStudio/);
  assert.match(js, /role., .dialog./);
  assert.match(js, /aria-modal., .true./);
  assert.match(js, /role="tablist"/);
  assert.match(js, /Escape/);
});
