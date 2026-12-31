// NEXUS Studio overlay: PDF / Word / PPT / Image Edit / Image Generate.
// Volatile RAM only: no web storage, IndexedDB, Cache Storage or CDN.
// Files leave only via explicit Download or explicit Drive save.
// Document engines are loaded lazily with dynamic import() and resolved
// through an alias adapter, so engine modules can land independently:
//   configureStudio({ engines: { pdf, word, ppt, image } })  (preferred)
//   globalThis.NEXUS_STUDIO_ENGINES = { pdf, word, ppt, image }
//   or a sibling module: ./pdf.js ./word.js ./ppt.js ./image-editor.js
//   (plus -engine / -studio name variants, tried in order)
// Engine contract: fn(payload) -> Blob | Uint8Array | ArrayBuffer |
//   string | { blob|data|bytes|contentBase64, filename?, mime?/mimeType?,
//              text?, slides?, pages?, images? }
// Payload always carries the rich inputs (files/bytes/text/slides/options)
// so an engine can pick what it needs. Image AI + Drive + AI text go
// through the authenticated app api (../api.js) when present, preserving
// the RAM-session auth; same-origin fetch is only a standalone fallback.
export const STUDIO_TABS = ["pdf", "word", "ppt", "image-edit", "generate"];
const TAB_LABELS = { pdf: "PDF", word: "Word", ppt: "PPT",
  "image-edit": "Image Edit", generate: "Generate" };
export const normalizeTab = (tab) => {
  const t = String(tab || "").toLowerCase().trim()
    .replace(/[\s_]+/g, "-");
  const alias = { docx: "word", document: "word", pptx: "ppt",
    slides: "ppt", presentation: "ppt", image: "image-edit",
    edit: "image-edit", "image-generator": "generate",
    "generate-image": "generate", ai: "generate" };
  const key = alias[t] || t;
  return STUDIO_TABS.includes(key) ? key : "pdf";
};
export const escapeHtml = (v) => String(v ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
export const safeFilename = (name, fallback = "nexus-studio") => {
  const clean = String(name || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 120);
  return clean || fallback;
};
export const wordCount = (text) =>
  (String(text || "").match(/\S+/g) || []).length;
// "1-3, 5, 8-" -> [0,1,2,4,7..] zero-based; open end needs pageCount.
export function parsePageRanges(spec, pageCount = 0) {
  const out = new Set();
  for (const part of String(spec || "").split(",")) {
    const m = part.trim().match(/^(\d+)?\s*(?:-\s*(\d+)?)?$/);
    if (!m || (!m[1] && !m[2])) continue;
    const isRange = part.includes("-");
    const start = m[1] ? Number(m[1]) : 1;
    const end = isRange ? (m[2] ? Number(m[2]) : pageCount) : start;
    if (!end || end < start) continue;
    for (let p = start; p <= Math.min(end, pageCount || end); p++)
      if (p >= 1) out.add(p - 1);
  }
  return [...out].sort((a, b) => a - b);
}
// Deck text format: slides split by a line "---"; first "# " line is the
// title, "- " lines are bullets, "Notes: " starts speaker notes.
export function parseSlides(text, fallbackTitle = "Untitled deck") {
  const chunks = String(text || "").split(/^\s*---\s*$/m)
    .map((c) => c.trim()).filter(Boolean);
  const slides = (chunks.length ? chunks : [""]).map((chunk, i) => {
    const slide = { title: i === 0 ? fallbackTitle : `Slide ${i + 1}`,
      bullets: [], notes: "", layout: "titleContent" };
    let inNotes = false;
    for (const raw of chunk.split("\n")) {
      const line = raw.trim();
      if (!line) continue;
      if (/^notes?:/i.test(line)) {
        inNotes = true; slide.notes = line.replace(/^notes?:\s*/i, ""); continue;
      }
      if (inNotes) { slide.notes += (slide.notes ? "\n" : "") + line; continue; }
      if (line.startsWith("# ")) { slide.title = line.slice(2).trim(); continue; }
      if (/^layout:/i.test(line)) {
        slide.layout = line.slice(7).trim() || slide.layout; continue;
      }
      slide.bullets.push(line.replace(/^[-*•]\s*/, ""));
    }
    return slide;
  });
  return slides;
}
export const slidesToText = (slides) => (slides || []).map((s) => [
  `# ${s.title || "Untitled"}`,
  ...(s.layout && s.layout !== "titleContent" ? [`Layout: ${s.layout}`] : []),
  ...(s.bullets || []).map((b) => `- ${b}`),
  ...(s.notes ? [`Notes: ${s.notes}`] : []),
].join("\n")).join("\n---\n");
// Drive honesty: saved ONLY on explicit success without queue/deferred.
export function driveVerdict(res) {
  if (!res || typeof res !== "object")
    return { saved: false, queued: false, message: "Drive gave no reply. Not saved." };
  if (res.queued || res.deferred || res.driveStatus === "queued" ||
      res.drive_status === "queued" || res.status === "queued")
    return { saved: false, queued: true,
      message: "Queued for Drive. Not saved yet - it counts only after Drive confirms." };
  const id = res.id || res.fileId || res.driveFileId || res.file?.id;
  if ((res.ok === true || res.saved === true || res.driveStatus === "saved" ||
       res.drive_status === "saved") && (id || res.saved === true ||
       res.driveStatus === "saved" || res.drive_status === "saved"))
    return { saved: true, queued: false, id: id || "",
      message: "Saved to Drive" + (id ? ` (file ${id})` : "") + "." };
  return { saved: false, queued: false,
    message: "Drive did not confirm a save" +
      (res.error ? `: ${res.error}` : "") + ". Not saved." };
}
export const bytesToBase64 = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 32768)
    s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
};
export const base64ToBytes = (b64) => {
  const bin = atob(String(b64 || "").replace(/^data:[^;]+;base64,/, ""));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const fmtBytes = (n) => !Number.isFinite(n) ? "unknown size"
  : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB`
  : `${(n / 1048576).toFixed(2)} MB`;

/* ---------------- configuration / engine adapter ---------------- */
const config = { engines: {}, api: null, chat: null, driveUpload: null };
export function configureStudio(opts = {}) {
  if (opts.engines) Object.assign(config.engines, opts.engines);
  if (opts.api) config.api = opts.api;
  if (opts.chat) config.chat = opts.chat;
  if (opts.driveUpload) config.driveUpload = opts.driveUpload;
  return config;
}
const ENGINE_CANDIDATES = {
  pdf: ["./pdf.js", "./pdf-engine.js", "./pdf-studio.js", "./pdfEngine.js"],
  word: ["./word-engine.js", "./word.js", "./docx.js", "./word-studio.js",
    "../src/artifacts/docx.js"],
  ppt: ["./ppt-engine.js", "./ppt.js", "./pptx.js", "./slides.js",
    "./ppt-studio.js"],
  image: ["./image-editor.js", "./image-engine.js", "./image.js",
    "./image-edit.js", "./image-studio.js"],
};
const engineCache = new Map();
async function loadEngine(kind) {
  if (config.engines[kind]) return config.engines[kind];
  const injected = globalThis.NEXUS_STUDIO_ENGINES?.[kind];
  if (injected) return injected;
  if (engineCache.has(kind)) return engineCache.get(kind);
  let found = null;
  for (const spec of ENGINE_CANDIDATES[kind] || []) {
    try { found = await import(spec); break; } catch { /* try next name */ }
  }
  engineCache.set(kind, found);
  return found;
}
function pickFn(mod, names) {
  if (!mod) return null;
  const pools = [mod, mod.default, mod.engine, mod.api].filter(
    (p) => p && (typeof p === "object" || typeof p === "function"));
  for (const pool of pools)
    for (const name of names)
      if (typeof pool[name] === "function") return pool[name].bind(pool);
  if (typeof mod === "function") return mod;
  if (typeof mod.default === "function") return mod.default;
  return null;
}
async function callEngine(kind, names, payload, label) {
  const mod = await loadEngine(kind);
  const fn = pickFn(mod, names);
  if (!fn) throw new Error(
    `${label} engine is not loaded yet (looked for ${names[0]} in ` +
    `studio/${kind} module). Nothing was faked or saved.`);
  // Known engines (studio/pdf-engine.js etc.) use positional signatures;
  // payload._args carries those, payload itself is the generic contract.
  return Array.isArray(payload?._args) ? fn(...payload._args) : fn(payload);
}
function toBlob(result, fallbackName, fallbackMime) {
  if (!result && result !== "") return null;
  if (result instanceof Blob)
    return { blob: result, name: safeFilename(fallbackName),
      mime: result.type || fallbackMime };
  if (result instanceof Uint8Array || result instanceof ArrayBuffer)
    return { blob: new Blob([result], { type: fallbackMime }),
      name: safeFilename(fallbackName), mime: fallbackMime };
  if (typeof result === "string")
    return { blob: new Blob([result], { type: fallbackMime }),
      name: safeFilename(fallbackName), mime: fallbackMime, text: result };
  if (typeof result === "object") {
    const mime = result.mime || result.mimeType || result.type || fallbackMime;
    const name = safeFilename(result.filename || result.name || fallbackName);
    if (result.blob instanceof Blob) return { blob: result.blob, name, mime };
    const data = result.data ?? result.bytes ?? result.content;
    if (data instanceof Blob) return { blob: data, name, mime };
    if (data instanceof Uint8Array || data instanceof ArrayBuffer)
      return { blob: new Blob([data], { type: mime }), name, mime };
    if (typeof data === "string")
      return { blob: new Blob([data], { type: mime }), name, mime, text: data };
    if (result.contentBase64 || result.base64 || result.imageBase64) {
      const bytes = base64ToBytes(
        result.contentBase64 || result.base64 || result.imageBase64);
      return { blob: new Blob([bytes], { type: mime }), name, mime };
    }
    if (typeof result.text === "string")
      return { blob: new Blob([result.text], { type: mime }), name, mime,
        text: result.text };
  }
  return null;
}

/* ---------------- authenticated API / AI text / Drive ---------------- */
let apiModulePromise = null;
async function appApi() {
  if (config.api) return { api: config.api, live: null };
  if (!apiModulePromise)
    apiModulePromise = import("../api.js").catch(() => null);
  const mod = await apiModulePromise;
  return mod?.api ? { api: mod.api, live: mod.live || null } : null;
}
async function apiPost(path, body) {
  const app = await appApi();
  if (app) return app.api(path, { method: "POST", body: JSON.stringify(body) });
  const res = await fetch(path, { method: "POST", credentials: "include",
    cache: "no-store", headers: { "content-type": "application/json",
      "x-nexus-request": "1" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(
    new Error(data.error || `HTTP ${res.status}`), { status: res.status, data });
  return data;
}
async function aiText(prompt) {
  if (config.chat) {
    const r = await config.chat(prompt);
    return typeof r === "string" ? r : (r?.text || r?.reply || r?.content || "");
  }
  const app = await appApi();
  const r = app?.live?.chat ? await app.live.chat(prompt)
    : await apiPost("/chat", { prompt });
  const text = typeof r === "string" ? r
    : (r?.text || r?.reply || r?.content || r?.message || "");
  if (!text) throw new Error("AI returned no text. Nothing was changed.");
  return text;
}
async function driveSave(output) {
  const bytes = new Uint8Array(await output.blob.arrayBuffer());
  const payload = { name: output.name, contentBase64: bytesToBase64(bytes),
    mimeType: output.mime || output.blob.type || "application/octet-stream",
    project: "nexus-studio" };
  const res = config.driveUpload ? await config.driveUpload(payload)
    : await apiPost("/api/drive/upload", payload);
  return driveVerdict(res);
}

/* ---------------- volatile RAM state ---------------- */
const state = {
  root: null, tab: "pdf", busy: false, urls: new Set(),
  pdf: { files: [], output: null, info: "" },
  word: { file: null, output: null },
  ppt: { file: null, output: null, selected: 0 },
  image: { file: null, name: "image.png", output: null, tool: "brush",
    undo: [], redo: [], drawing: false, last: null, mask: null },
  generate: { output: null, history: [] },
};
const trackUrl = (blob) => {
  const url = URL.createObjectURL(blob); state.urls.add(url); return url;
};
const revokeUrl = (url) => {
  if (url && state.urls.delete(url)) URL.revokeObjectURL(url);
};
function setOutput(tab, output) {
  const slot = state[tab === "image-edit" ? "image" : tab];
  if (slot.output?.url &&
      !state.generate.history.some((h) => h.url === slot.output.url))
    revokeUrl(slot.output.url);
  slot.output = output ? { ...output, url: trackUrl(output.blob) } : null;
  return slot.output;
}
function clearStudioState() {
  for (const url of state.urls) URL.revokeObjectURL(url);
  state.urls.clear();
  state.pdf = { files: [], output: null, info: "" };
  state.word = { file: null, output: null };
  state.ppt = { file: null, output: null, selected: 0 };
  state.image = { file: null, name: "image.png", output: null,
    tool: "brush", undo: [], redo: [], drawing: false, last: null, mask: null };
  state.generate = { output: null, history: [] };
  engineCache.clear();
}

/* ---------------- template helpers (static labels only) ---------------- */
const f = (label, name, attrs = "", value = "") =>
  `<label class="nx-studio-field"><span>${escapeHtml(label)}</span>` +
  `<input class="nx-studio-input" data-field="${name}" ${attrs} ` +
  `value="${escapeHtml(value)}"></label>`;
const sel = (label, name, options, value) =>
  `<label class="nx-studio-field"><span>${escapeHtml(label)}</span>` +
  `<select class="nx-studio-select" data-field="${name}">` +
  options.map(([v, t]) => `<option value="${escapeHtml(v)}"` +
    `${v === value ? " selected" : ""}>${escapeHtml(t)}</option>`).join("") +
  `</select></label>`;
const area = (label, name, rows = 4, cls = "", placeholder = "") =>
  `<label class="nx-studio-field"><span>${escapeHtml(label)}</span>` +
  `<textarea class="nx-studio-area ${cls}" data-field="${name}" rows="${rows}"` +
  ` placeholder="${escapeHtml(placeholder)}"></textarea></label>`;
const btn = (act, label, cls = "") =>
  `<button type="button" class="nx-studio-btn ${cls}" data-act="${act}">` +
  `${escapeHtml(label)}</button>`;
const check = (label, name, checked = false) =>
  `<label class="nx-studio-check"><input type="checkbox" data-field="${name}"` +
  `${checked ? " checked" : ""}> ${escapeHtml(label)}</label>`;
const range = (label, name, min, max, value, step = 1) =>
  `<label class="nx-studio-field"><span>${escapeHtml(label)} ` +
  `<output data-out="${name}">${escapeHtml(value)}</output></span>` +
  `<input class="nx-studio-range" type="range" data-field="${name}" ` +
  `min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
const drop = (tab, accept, multiple, hint) =>
  `<div class="nx-studio-drop" data-drop="${tab}" tabindex="0" role="button" ` +
  `aria-label="${escapeHtml(hint)}">${escapeHtml(hint)}<br>` +
  `<span class="nx-studio-note">Tap to choose, or drop files here. ` +
  `RAM only - nothing is uploaded or stored.</span>` +
  `<input class="nx-studio-file" type="file" data-file="${tab}" ` +
  `accept="${accept}"${multiple ? " multiple" : ""}></div>`;
const card = (title, inner) =>
  `<section class="nx-studio-card"><h3>${escapeHtml(title)}</h3>${inner}</section>`;
const statusLine = (tab) =>
  `<p class="nx-studio-status" data-status="${tab}" role="status" aria-live="polite"></p>`;
const outputRow = (tab) =>
  `<div class="nx-studio-row">${btn(`${tab}-download`, "Download result", "is-primary")}` +
  `${btn(`${tab}-drive`, "Save result to Drive")}` +
  `<span class="nx-studio-count" data-output-info="${tab}"></span></div>`;

function pdfPanel() {
  return `<div class="nx-studio-panel" data-panel="pdf" role="tabpanel">
  ${drop("pdf", ".pdf,application/pdf,image/png,image/jpeg,image/webp", true,
    "Open PDF files (or images for images-to-PDF)")}
  <ul class="nx-studio-list" data-list="pdf-files"></ul>
  ${card("Pages", `
    <div class="nx-studio-grid">
      ${f("Pages (e.g. 1-3, 5)", "pages", 'placeholder="1-3, 5"')}
      ${f("New page order (e.g. 3,1,2)", "order", 'placeholder="3,1,2"')}
      ${sel("Rotate by", "rotate", [["90", "90 degrees"], ["180", "180 degrees"],
        ["270", "270 degrees"], ["-90", "-90 degrees"]], "90")}
      ${f("Output file name", "outName", "", "nexus-studio.pdf")}
    </div>
    <div class="nx-studio-row">
      ${btn("pdf-inspect", "Inspect")}${btn("pdf-merge", "Merge all", "is-primary")}
      ${btn("pdf-extract", "Extract pages")}${btn("pdf-delete", "Delete pages")}
      ${btn("pdf-rotate", "Rotate pages")}${btn("pdf-reorder", "Reorder")}
      ${btn("pdf-split", "Split by ranges")}${btn("pdf-images", "Images to PDF")}
    </div>`)}
  ${card("Mark up", `
    <div class="nx-studio-grid">
      ${f("Annotation / stamp text", "annotText", 'placeholder="Reviewed"')}
      ${f("On page", "annotPage", 'type="number" min="1" value="1"')}
      ${f("X %", "annotX", 'type="number" min="0" max="100" value="8"')}
      ${f("Y %", "annotY", 'type="number" min="0" max="100" value="8"')}
      ${f("Watermark text", "watermark", 'placeholder="DRAFT"')}
      ${range("Watermark opacity %", "wmOpacity", 5, 90, 25)}
      ${f("Redact page", "redactPage", 'type="number" min="1" value="1"')}
      ${f("Redact X % / Y %", "redactXY", 'placeholder="10, 20"')}
      ${f("Redact W % / H %", "redactWH", 'placeholder="40, 6"')}
    </div>
    <div class="nx-studio-row">
      ${btn("pdf-annotate", "Add text")}${btn("pdf-highlight", "Highlight area")}
      ${btn("pdf-watermark", "Add watermark")}${btn("pdf-numbers", "Page numbers")}
      ${btn("pdf-redact", "Redact box", "is-danger")}${btn("pdf-signature", "E-Signature")}${btn("pdf-draw", "Freehand draw")}${btn("pdf-image-stamp", "Image stamp")}
    </div>
    <p class="nx-studio-note">Redaction burns a solid box into the exported
    page. It does not promise forensic removal of underlying text in every
    source PDF structure - check the result before sharing.</p>`)}
  ${card("Document", `
    <div class="nx-studio-grid">
      ${f("Title", "metaTitle")}${f("Author", "metaAuthor")}
      ${f("Subject", "metaSubject")}${f("Keywords", "metaKeywords")}
      ${range("Compress quality %", "quality", 20, 100, 75)}
    </div>
    <div class="nx-studio-row">
      ${btn("pdf-metadata", "Set metadata")}${btn("pdf-compress", "Compress")}
      ${btn("pdf-to-text", "Extract text")}${btn("pdf-to-images", "Pages to images")}
      ${btn("pdf-clear", "Clear files", "is-danger")}${btn("pdf-ai-create", "Generate PDF from prompt")}${btn("pdf-ai-summary", "Summarize / extract tables")}
    </div>`)}
  ${outputRow("pdf")}${statusLine("pdf")}
  <div class="nx-studio-preview" data-preview="pdf">
    <div class="nx-studio-empty">Result preview appears here.</div></div>
  ${area("Extracted text", "extracted", 6, "", "Extract text lands here")}
  </div>`;
}
function wordPanel() {
  return `<div class="nx-studio-panel" data-panel="word" role="tabpanel" hidden>
  ${drop("word", ".docx,.txt,.md,.markdown,.html,.htm", false,
    "Open a Word .docx, text, Markdown or HTML file")}
  <div class="nx-studio-grid">
    ${f("Title", "title", "", "Untitled document")}${f("Author", "author")}
    ${sel("Template", "template", [["blank", "Blank"], ["report", "Report"],
      ["letter", "Letter"], ["resume", "Resume"], ["notes", "Notes"]], "blank")}
    ${sel("Page size", "pageSize", [["a4", "A4"], ["letter", "Letter"],
      ["legal", "Legal"]], "a4")}
    ${sel("Margins", "margins", [["normal", "Normal"], ["narrow", "Narrow"],
      ["wide", "Wide"]], "normal")}
    ${sel("Font", "font", [["Calibri", "Calibri"], ["Georgia", "Georgia"],
      ["Arial", "Arial"], ["Times New Roman", "Times New Roman"]], "Calibri")}
    ${f("Font size (pt)", "fontSize", 'type="number" min="8" max="36" value="11"')}
    ${sel("Line spacing", "lineSpacing", [["1", "Single"], ["1.15", "1.15"],
      ["1.5", "1.5"], ["2", "Double"]], "1.15")}
  </div>
  ${card("Write (Markdown: # heading, - bullet, **bold**)", `
    <div class="nx-studio-row">
      ${btn("word-h1", "Heading")}${btn("word-h2", "Subheading")}
      ${btn("word-bold", "Bold")}${btn("word-italic", "Italic")}
      ${btn("word-bullet", "Bullet")}${btn("word-numbered", "Numbered")}
      ${btn("word-table", "Table")}${btn("word-link", "Link")}
      ${btn("word-quote", "Quote")}${btn("word-code", "Code")}
      ${btn("word-break", "Page break")}
      <span class="nx-studio-count" data-count="word">0 words</span>
    </div>
    ${area("Document", "body", 12, "is-tall",
      "# Heading\n\nWrite here, or open a file above.")}
    <div class="nx-studio-grid">
      ${f("Find", "find")}${f("Replace with", "replace")}
    </div>
    <div class="nx-studio-row">${btn("word-replace", "Replace all")}
      ${btn("word-preview", "Preview")}</div>`)}
  ${card("AI text (free router via chat)", `
    ${area("Ask AI", "aiPrompt", 3, "",
      "e.g. Draft a one-page project report about RetailIQ")}
    <div class="nx-studio-row">
      ${btn("word-ai-draft", "Draft", "is-primary")}${btn("word-ai-rewrite", "Rewrite")}
      ${btn("word-ai-summarize", "Summarize")}${btn("word-ai-expand", "Expand")}
      ${btn("word-ai-grammar", "Fix grammar")}${btn("word-ai-outline", "Outline")}${btn("word-ai-shorten", "Shorten")}${btn("word-ai-professional", "Professional Tone")}${btn("word-ai-hinglish", "Hinglish to Crisp English")}
    </div>`)}
  ${card("Export", `<div class="nx-studio-row">
    ${btn("word-docx", "Export .docx", "is-primary")}${btn("word-pdf", "Export PDF")}
    ${btn("word-txt", "Export .txt")}${btn("word-md", "Export .md")}
    ${btn("word-html", "Export HTML")}</div>`)}
  ${outputRow("word")}${statusLine("word")}
  <div class="nx-studio-preview" data-preview="word">
    <div class="nx-studio-empty">Preview appears here.</div></div>
  </div>`;
}
function pptPanel() {
  return `<div class="nx-studio-panel" data-panel="ppt" role="tabpanel" hidden>
  ${drop("ppt", ".pptx,.md,.markdown,.txt,.json", false,
    "Open a .pptx, Markdown outline, text or JSON deck")}
  <div class="nx-studio-grid">
    ${f("Deck title", "title", "", "Untitled deck")}${f("Author", "author")}
    ${sel("Theme", "theme", [["nexus", "Executive Slate"], ["mono", "Clean Editorial"],
      ["midnight", "Midnight Tech"], ["coral", "Warm Minimal"]], "nexus")}
    ${f("Audience", "audience", 'placeholder="Students"')}
    ${sel("Layout", "layout", [["title","Title"],["bullets","Bullets"],["two_column","Two column"],["stat_cards","Stat cards"],["timeline","Timeline"],["comparison_table","Comparison table"],["image_split","Image split"],["closing","Closing"]], "bullets")}
    ${sel("Slide size", "size", [["16:9", "16:9 widescreen"],
      ["4:3", "4:3 standard"]], "16:9")}
    ${f("Selected slide #", "selected", 'type="number" min="1" value="1"')}
  </div>
  ${card("Slides (# title, - bullet, Notes: speaker notes, --- next slide)", `
    ${area("Deck outline", "deck", 12, "is-tall",
      "# Title slide\n- First point\n- Second point\nNotes: Say this\n---\n# Next slide\n- Point")}
    <div class="nx-studio-row">
      ${btn("ppt-add", "Add slide")}${btn("ppt-duplicate", "Duplicate")}
      ${btn("ppt-delete", "Delete", "is-danger")}${btn("ppt-up", "Move up")}
      ${btn("ppt-down", "Move down")}${btn("ppt-preview", "Refresh preview")}
      <span class="nx-studio-count" data-count="ppt"></span>
    </div>
    <div data-list="ppt-slides"></div>`)}
  ${card("AI deck (free router via chat)", `
    <div class="nx-studio-grid">
      ${f("Topic", "aiTopic", 'placeholder="RetailIQ decision layer"')}
      ${f("Slides", "aiCount", 'type="number" min="2" max="20" value="6"')}
      ${sel("Tone", "aiTone", [["clear", "Clear"], ["pitch", "Pitch"],
        ["teaching", "Teaching"], ["formal", "Formal"]], "clear")}
    </div>
    <div class="nx-studio-row">${btn("ppt-ai", "Draft deck with AI", "is-primary")}
      ${btn("ppt-ai-notes", "Add speaker notes with AI")}</div>`)}
  ${card("Export / present", `<div class="nx-studio-row">
    ${btn("ppt-pptx", "Export .pptx", "is-primary")}${btn("ppt-pdf", "Export PDF")}
    ${btn("ppt-html", "Export HTML slides")}${btn("ppt-images", "Slides to images")}
    ${btn("ppt-present", "Present preview")}${btn("ppt-insert-image", "Insert generated image")}</div>`)}
  ${outputRow("ppt")}${statusLine("ppt")}
  </div>`;
}
function imagePanel() {
  return `<div class="nx-studio-panel" data-panel="image-edit" role="tabpanel" hidden>
  ${drop("image-edit", "image/png,image/jpeg,image/webp,image/gif", false,
    "Open an image to edit")}
  <div class="nx-studio-canvas-wrap"><canvas class="nx-studio-canvas"
    data-canvas="image" width="640" height="400"
    aria-label="Image editing canvas"></canvas></div>
  ${card("Tools", `
    <div class="nx-studio-row" data-tools="image">
      ${btn("img-tool-brush", "Brush")}${btn("img-tool-eraser", "Eraser")}
      ${btn("img-tool-mask", "AI mask")}${btn("img-tool-text", "Tap = text")}${btn("img-tool-blur", "Privacy blur")}${btn("img-tool-pixelate", "Pixelate")}${btn("img-tool-arrow", "Arrow")}
      ${btn("img-undo", "Undo")}${btn("img-redo", "Redo")}
      ${btn("img-reset", "Reset", "is-danger")}
    </div>
    <div class="nx-studio-grid">
      <label class="nx-studio-field"><span>Brush colour</span>
        <input class="nx-studio-color" type="color" data-field="brushColor" value="#1E8E3E"></label>
      ${range("Brush size", "brushSize", 1, 80, 14)}
      ${f("Text overlay", "overlayText", 'placeholder="NEXUS"')}
      ${f("Text size", "overlaySize", 'type="number" min="8" max="200" value="42"')}
    </div>`)}
  ${card("Crop / resize / turn", `
    <div class="nx-studio-grid">
      ${f("Crop X %", "cropX", 'type="number" min="0" max="95" value="0"')}
      ${f("Crop Y %", "cropY", 'type="number" min="0" max="95" value="0"')}
      ${f("Crop W %", "cropW", 'type="number" min="1" max="100" value="100"')}
      ${f("Crop H %", "cropH", 'type="number" min="1" max="100" value="100"')}
      ${sel("Aspect", "aspect", [["free", "Free crop"], ["1:1", "1:1 square"],
        ["16:9", "16:9"], ["9:16", "9:16"], ["4:3", "4:3"], ["3:4", "3:4"], ["4:5", "4:5"], ["3:2", "3:2"]], "free")}
      ${f("Resize width px", "resizeW", 'type="number" min="1" placeholder="auto"')}
      ${f("Resize height px", "resizeH", 'type="number" min="1" placeholder="auto"')}
    </div>
    <div class="nx-studio-row">
      ${btn("img-crop", "Crop")}${btn("img-resize", "Resize")}
      ${btn("img-rot-l", "Rotate left")}${btn("img-rot-r", "Rotate right")}
      ${btn("img-flip-h", "Flip horizontal")}${btn("img-flip-v", "Flip vertical")}
    </div>`)}
  ${card("Adjust", `
    <div class="nx-studio-grid">
      ${range("Brightness %", "brightness", 20, 200, 100)}
      ${range("Contrast %", "contrast", 20, 200, 100)}
      ${range("Saturation %", "saturation", 0, 250, 100)}
      ${range("Hue deg", "hue", -180, 180, 0)}
      ${range("Blur px", "blur", 0, 12, 0)}
      ${range("Sharpen %", "sharpen", 0, 100, 0)}
      ${range("Opacity %", "opacity", 5, 100, 100)}
      ${sel("Filter preset", "preset", [["none", "None"], ["vivid", "Vivid"],
        ["mono", "Mono"], ["warm", "Warm"], ["cool", "Cool"],
        ["fade", "Fade"], ["noir", "Noir"], ["soft", "Soft"]], "none")}
      ${sel("Shape stamp", "shape", [["rect", "Rectangle"],
        ["circle", "Circle"], ["line", "Line"]], "rect")}
    </div>
    <div class="nx-studio-row">
      ${btn("img-adjust", "Apply adjustments", "is-primary")}
      ${btn("img-gray", "Grayscale")}${btn("img-sepia", "Sepia")}
      ${btn("img-invert", "Invert")}${btn("img-preset", "Apply preset")}
      ${btn("img-shape", "Stamp shape")}
      ${btn("img-metadata", "View metadata")}${btn("img-strip", "Strip metadata")}
      ${btn("img-bg", "Remove background (engine)")}
    </div>`)}
  ${card("AI edit (Workers AI, free Neuron guard, pending live test)", `
    ${area("Describe the edit", "aiPrompt", 3, "",
      "e.g. Make it sunset, keep the person unchanged")}
    <div class="nx-studio-grid">
      ${f("Negative prompt", "aiNegative", 'placeholder="blurry, watermark"')}
      ${range("Strength %", "aiStrength", 10, 100, 65)}
    </div>
    <div class="nx-studio-row">${check("Use painted AI mask (inpaint)", "aiMask")}
      ${btn("img-clear-mask", "Clear mask")}
      ${btn("img-ai", "AI edit", "is-primary")}</div>
    <p class="nx-studio-note">Paint with the AI mask tool over the area to
    change, then tick the box. AI edit models are pending_live_test until a
    real edit is run; failures are reported, never faked.</p>`)}
  ${card("Export", `
    <div class="nx-studio-grid">
      ${sel("Format", "format", [["image/png", "PNG"], ["image/jpeg", "JPEG"],
        ["image/webp", "WebP"]], "image/png")}
      ${range("Quality %", "quality", 30, 100, 92)}
      ${f("File name", "outName", "", "nexus-image.png")}
    </div>
    <div class="nx-studio-row">${btn("img-export", "Prepare export", "is-primary")}
      ${btn("img-to-generate", "Use as Generate reference note")}</div>`)}
  ${outputRow("image-edit")}${statusLine("image-edit")}
  </div>`;
}
function generatePanel() {
  return `<div class="nx-studio-panel" data-panel="generate" role="tabpanel" hidden>
  ${card("Generate image (Workers AI, Rs 0 Neuron guard)", `
    ${area("Prompt", "prompt", 4, "",
      "e.g. Clean product poster for a data dashboard app, green accents")}
    <div class="nx-studio-grid">
      ${f("Negative prompt", "negative", 'placeholder="blurry, watermark, text"')}
      ${sel("Style", "style", [["", "No style"], ["Photoreal", "Photoreal"],
        ["Clean UI", "Clean UI"], ["Logo / Icon", "Logo / Icon"],
        ["Poster", "Poster"], ["Illustration", "Illustration"],
        ["3D Product", "3D Product"]], "")}
      ${sel("Aspect ratio", "ratio", [["1:1", "1:1 square"],
        ["16:9", "16:9 wide"], ["9:16", "9:16 tall"], ["4:3", "4:3"],
        ["3:4", "3:4"]], "1:1")}
      ${f("File name", "outName", "", "nexus-generated.png")}
    </div>
    <div class="nx-studio-row">
      ${btn("gen-run", "Generate", "is-primary")}
      ${btn("gen-enhance", "Enhance prompt with AI text")}
      ${btn("gen-variation", "New variation")}
    </div>
    <p class="nx-studio-note">Free Workers AI only, checked against the
    shared daily Neuron estimate before calling (skips near the limit, no
    paid fallback). Models are pending_live_test until a real generation
    is run; failures are reported, never faked.</p>`)}
  <div class="nx-studio-preview" data-preview="generate">
    <div class="nx-studio-empty">Generated image appears here.</div></div>
  <div class="nx-studio-row">${btn("gen-to-edit", "Edit in Image Editor")}${btn("gen-to-ppt", "Insert into PPT Slide")}${btn("gen-to-word", "Insert into Word Doc")}
    ${btn("gen-clear", "Clear history", "is-danger")}</div>
  ${card("History (RAM only)", `<div class="nx-studio-history" data-list="gen-history">
    <p class="nx-studio-note">Nothing generated yet this session.</p></div>`)}
  ${outputRow("generate")}${statusLine("generate")}
  </div>`;
}

/* ---------------- overlay DOM ---------------- */
const $ = (sel, root = state.root) => root?.querySelector(sel);
const $$ = (sel, root = state.root) => [...(root?.querySelectorAll(sel) || [])];
const panelEl = (tab) => $(`[data-panel="${tab}"]`);
const field = (tab, name) =>
  panelEl(tab)?.querySelector(`[data-field="${name}"]`);
const val = (tab, name) => field(tab, name)?.value ?? "";
const num = (tab, name, fallback = 0) => {
  const n = Number(val(tab, name)); return Number.isFinite(n) ? n : fallback;
};
const setVal = (tab, name, value) => {
  const el = field(tab, name); if (el) el.value = value ?? "";
};
function status(tab, message, kind = "") {
  const el = $(`[data-status="${tab}"]`);
  if (el) { el.textContent = message; el.dataset.kind = kind; }
}
async function run(tab, label, fn) {
  if (state.busy) { status(tab, "Wait for the current task to finish.", "warn"); return; }
  state.busy = true;
  $$("[data-act]").forEach((b) => { b.disabled = true; });
  status(tab, `${label}...`);
  try { await fn(); }
  catch (e) { status(tab, String(e?.message || e), "error"); }
  finally {
    state.busy = false;
    $$("[data-act]").forEach((b) => { b.disabled = false; });
  }
}
function ensureCss() {
  if (document.querySelector("link[data-nx-studio-css]")) return;
  const link = document.createElement("link");
  link.rel = "stylesheet"; link.dataset.nxStudioCss = "1";
  link.href = new URL("./studio.css", import.meta.url).href;
  document.head.append(link);
}
function buildOverlay() {
  ensureCss();
  const root = document.createElement("section");
  root.className = "nx-studio"; root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true"); root.setAttribute("aria-label", "NEXUS Studio");
  root.innerHTML = `
    <div class="nx-studio-head">
      <div class="nx-studio-title">Studio
        <small>PDF - Word - PPT - Image - RAM only, explicit save only</small></div>
      <button type="button" class="nx-studio-btn" data-act="clear-all">Clear all</button>
      <button type="button" class="nx-studio-close" data-act="close"
        aria-label="Close Studio">&times;</button>
    </div>
    <div class="nx-studio-tabs" role="tablist" aria-label="Studio tools">
      ${STUDIO_TABS.map((t) => `<button type="button" role="tab"
        class="nx-studio-tab" data-tab="${t}" aria-selected="${t === state.tab}"
        >${escapeHtml(TAB_LABELS[t])}</button>`).join("")}
    </div>
    <div class="nx-studio-body">
      ${pdfPanel()}${wordPanel()}${pptPanel()}${imagePanel()}${generatePanel()}
    </div>`;
  document.body.append(root);
  state.root = root;
  root.addEventListener("click", onClick);
  root.addEventListener("input", onInput);
  root.addEventListener("change", onChange);
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeStudio();
    const dropEl = e.target.closest?.("[data-drop]");
    if (dropEl && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault(); dropEl.querySelector("input[type=file]")?.click();
    }
  });
  for (const dropEl of $$("[data-drop]", root)) {
    dropEl.addEventListener("click", (e) => {
      if (e.target.tagName !== "INPUT")
        dropEl.querySelector("input[type=file]")?.click();
    });
    dropEl.addEventListener("dragover", (e) => {
      e.preventDefault(); dropEl.classList.add("is-over");
    });
    dropEl.addEventListener("dragleave", () => dropEl.classList.remove("is-over"));
    dropEl.addEventListener("drop", (e) => {
      e.preventDefault(); dropEl.classList.remove("is-over");
      intake(dropEl.dataset.drop, [...(e.dataTransfer?.files || [])]);
    });
  }
  initCanvas();
  renderPdfList(); renderPptPreview(); updateCounts();
  return root;
}
export function openStudio(tab = "pdf", opts = {}) {
  if (opts && typeof opts === "object") configureStudio(opts);
  if (typeof document === "undefined") return null;
  if (!state.root || !state.root.isConnected) buildOverlay();
  state.tab = normalizeTab(tab);
  state.root.hidden = false;
  for (const t of STUDIO_TABS) {
    const p = panelEl(t); if (p) p.hidden = t !== state.tab;
    const b = $(`[data-tab="${t}"]`);
    if (b) b.setAttribute("aria-selected", String(t === state.tab));
  }
  $(`[data-tab="${state.tab}"]`)?.focus?.();
  return state.root;
}
export function closeStudio() {
  if (state.root) state.root.hidden = true;
}
export function installStudioHooks(opts = {}) {
  if (opts && typeof opts === "object") configureStudio(opts);
  if (typeof document === "undefined" || installStudioHooks.done)
    return { openStudio, closeStudio, configureStudio };
  installStudioHooks.done = true;
  document.addEventListener("click", (e) => {
    const el = e.target.closest?.("[data-open-studio],[data-studio-tab]");
    if (!el) return;
    e.preventDefault();
    openStudio(el.dataset.openStudio || el.dataset.studioTab || "pdf");
  });
  document.addEventListener("nexus:open-studio", (e) =>
    openStudio(e.detail?.tab || e.detail || "pdf"));
  if (typeof window !== "undefined")
    window.NEXUSStudio = { openStudio, closeStudio, configureStudio };
  return { openStudio, closeStudio, configureStudio };
}

/* ---------------- shared output actions ---------------- */
function downloadOutput(output) {
  const a = document.createElement("a");
  a.href = output.url || trackUrl(output.blob);
  a.download = safeFilename(output.name);
  document.body.append(a); a.click(); a.remove();
}
function slotFor(tab) {
  return state[tab === "image-edit" ? "image" : tab];
}
async function outputAction(tab, kind) {
  const output = slotFor(tab).output;
  if (!output) {
    status(tab, "No result yet. Create or export something first.", "warn");
    return;
  }
  if (kind === "download") {
    downloadOutput(output);
    status(tab, `Download started: ${output.name} (${fmtBytes(output.blob.size)}).`, "ok");
  } else {
    await run(tab, "Saving to Drive", async () => {
      const verdict = await driveSave(output);
      status(tab, verdict.message,
        verdict.saved ? "ok" : verdict.queued ? "warn" : "error");
    });
  }
}
function showOutput(tab, output, message) {
  const info = $(`[data-output-info="${tab}"]`);
  if (info) info.textContent = output
    ? `${output.name} - ${fmtBytes(output.blob.size)}` : "";
  const preview = $(`[data-preview="${tab}"]`);
  if (preview && output) {
    if ((output.mime || "").startsWith("image/"))
      preview.innerHTML = `<img alt="Studio result preview" src="${escapeHtml(output.url)}">`;
    else if (output.mime === "application/pdf")
      preview.innerHTML = `<iframe title="PDF result preview" src="${escapeHtml(output.url)}"></iframe>`;
    else if (typeof output.text === "string")
      preview.innerHTML = `<div class="nx-studio-empty" style="text-align:left;white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(output.text.slice(0, 8000))}</div>`;
  }
  if (message) status(tab, message, "ok");
}
async function engineOutput(tab, kind, names, payload, fallbackName,
    fallbackMime, label) {
  let result = await callEngine(kind, names, payload, label);
  if (Array.isArray(result) && result.length &&
      result.every((r) => r instanceof Uint8Array || r instanceof Blob)) {
    if (result.length === 1) result = result[0];
    else {
      const zip = await import("./zip.js").catch(() => null);
      if (!zip?.createZip) throw new Error(
        `${label} returned ${result.length} files and no zip writer is loaded.`);
      const ext = fallbackMime === "application/pdf" ? "pdf" : "bin";
      const entries = [];
      for (let i = 0; i < result.length; i++)
        entries.push({ name: `part-${i + 1}.${ext}`,
          data: result[i] instanceof Blob
            ? new Uint8Array(await result[i].arrayBuffer()) : result[i] });
      result = { data: zip.createZip(entries),
        filename: fallbackName.replace(/\.[^.]+$/, ".zip"),
        mime: "application/zip" };
    }
  }
  const output = toBlob(result, fallbackName, fallbackMime);
  if (!output) {
    if (result && typeof result === "object") return result; // info-only
    throw new Error(`${label} returned no file. Nothing was saved.`);
  }
  const saved = setOutput(tab, output);
  showOutput(tab, saved,
    `${label} done: ${saved.name} (${fmtBytes(saved.blob.size)}). ` +
    "Download it or save to Drive - it lives in RAM only.");
  return saved;
}

/* ---------------- file intake ---------------- */
async function fileBytes(file) {
  return new Uint8Array(await file.arrayBuffer());
}
async function intake(tab, files) {
  if (!files.length) return;
  try {
    if (tab === "pdf") {
      for (const file of files)
        state.pdf.files.push({ file, name: file.name, size: file.size,
          type: file.type, bytes: await fileBytes(file) });
      renderPdfList();
      status("pdf", `${state.pdf.files.length} file(s) in RAM. ` +
        "Merge, extract, mark up, then download or Drive-save.", "ok");
    } else if (tab === "word") await intakeWord(files[0]);
    else if (tab === "ppt") await intakePpt(files[0]);
    else if (tab === "image-edit") await loadImageFile(files[0]);
  } catch (e) { status(tab, String(e?.message || e), "error"); }
}
function renderPdfList() {
  const list = $(`[data-list="pdf-files"]`);
  if (!list) return;
  list.innerHTML = state.pdf.files.map((item, i) => `
    <li class="nx-studio-item"><div class="nx-studio-item-main">
      ${escapeHtml(item.name)}<small>${escapeHtml(fmtBytes(item.size))} - ${escapeHtml(item.type || "file")}</small></div>
      <button type="button" class="nx-studio-mini" data-act="pdf-up" data-i="${i}">Up</button>
      <button type="button" class="nx-studio-mini" data-act="pdf-down" data-i="${i}">Down</button>
      <button type="button" class="nx-studio-mini" data-act="pdf-remove" data-i="${i}">Remove</button>
    </li>`).join("") ||
    `<li class="nx-studio-note">No files yet.</li>`;
}
const stripHtmlToText = (html) => {
  const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
  doc.querySelectorAll("script,style,iframe,object,embed").forEach((n) => n.remove());
  return doc.body?.textContent?.replace(/\n{3,}/g, "\n\n").trim() || "";
};
async function intakeWord(file) {
  state.word.file = file;
  setVal("word", "title", file.name.replace(/\.[^.]+$/, ""));
  if (/\.docx$/i.test(file.name)) {
    const bytes = await fileBytes(file);
    const result = await callEngine("word",
      ["parseDocx", "importDocx", "readDocx", "docxToText", "extractText"],
      { file, bytes, name: file.name, _args: [bytes] }, "Word import");
    const text = typeof result === "string" ? result
      : (result?.text || result?.body || result?.content || "");
    if (!text) throw new Error("Word engine returned no text from that .docx.");
    if (result?.title) setVal("word", "title", result.title);
    if (result?.author) setVal("word", "author", result.author);
    setVal("word", "body", text);
  } else {
    const raw = await file.text();
    setVal("word", "body", /\.html?$/i.test(file.name) ? stripHtmlToText(raw) : raw);
  }
  updateCounts();
  status("word", `Opened ${file.name} in RAM. Edit, then export.`, "ok");
}
async function intakePpt(file) {
  state.ppt.file = file;
  setVal("ppt", "title", file.name.replace(/\.[^.]+$/, ""));
  if (/\.pptx$/i.test(file.name)) {
    const bytes = await fileBytes(file);
    const result = await callEngine("ppt",
      ["parsePptx", "importPptx", "readPptx", "pptxToSlides", "extractSlides"],
      { file, bytes, name: file.name, _args: [bytes] }, "PPT import");
    const slides = Array.isArray(result) ? result : result?.slides;
    if (!slides?.length) throw new Error("PPT engine returned no slides.");
    setVal("ppt", "deck", slidesToText(slides.map((s) => ({
      title: s.title || "Untitled",
      bullets: (s.bullets || s.items || []).map((b) => typeof b === "string" ? b : b.text || "").filter(Boolean),
      notes: s.notes || "", layout: s.layout || "titleContent" }))));
  } else if (/\.json$/i.test(file.name)) {
    const data = JSON.parse(await file.text());
    const slides = Array.isArray(data) ? data : data.slides || [];
    setVal("ppt", "deck", slidesToText(slides));
    if (data.title) setVal("ppt", "title", data.title);
  } else setVal("ppt", "deck", await file.text());
  renderPptPreview();
  status("ppt", `Opened ${file.name} in RAM. Edit, then export.`, "ok");
}

/* ---------------- PDF actions ---------------- */
const pdfPayload = (extra = {}) => ({
  files: state.pdf.files.map((x) => x.file),
  inputs: state.pdf.files.map((x) => ({ name: x.name, type: x.type,
    size: x.size, bytes: x.bytes, file: x.file })),
  bytes: state.pdf.files[0]?.bytes, file: state.pdf.files[0]?.file,
  name: state.pdf.files[0]?.name,
  pages: parsePageRanges(val("pdf", "pages")),
  pageSpec: val("pdf", "pages"),
  order: val("pdf", "order").split(",").map((s) => Number(s.trim()) - 1)
    .filter((n) => Number.isInteger(n) && n >= 0),
  ...extra,
});
function needPdfFiles(imagesOk = false) {
  const ok = imagesOk ? state.pdf.files.length
    : state.pdf.files.some((x) => /pdf$/i.test(x.name) ||
        x.type === "application/pdf");
  if (!ok) throw new Error(imagesOk
    ? "Open at least one image or PDF first."
    : "Open at least one PDF first.");
}
const pairPct = (spec, dx, dy) => {
  const [a, b] = String(spec || "").split(",").map((s) => Number(s.trim()));
  return [Number.isFinite(a) ? a / 100 : dx, Number.isFinite(b) ? b / 100 : dy];
};
async function pdfInfo() {
  const bytes = state.pdf.files.find((x) => /pdf$/i.test(x.name))?.bytes
    || state.pdf.files[0]?.bytes;
  try {
    return await callEngine("pdf", ["parsePdf", "inspectPdf", "pdfInfo"],
      { bytes, _args: [bytes] }, "PDF inspect");
  } catch { return null; }
}
async function pdfAnnotate(specs, outName, label) {
  const bytes = state.pdf.files[0].bytes;
  return engineOutput("pdf", "pdf", ["annotatePdf"],
    pdfPayload({ annotations: specs, _args: [bytes, specs] }),
    outName, "application/pdf", label);
}
async function pdfAction(act) {
  const outName = safeFilename(val("pdf", "outName") || "nexus-studio.pdf");
  const first = () => state.pdf.files.find((x) => /pdf$/i.test(x.name))?.bytes
    || state.pdf.files[0]?.bytes;
  const spec = () => val("pdf", "pages").trim() ||
    parsePageRanges(val("pdf", "pages"));
  const jobs = {
    "pdf-inspect": async () => {
      needPdfFiles(true);
      const r = await pdfInfo();
      if (!r) throw new Error("PDF inspect engine is not loaded yet.");
      const meta = r.metadata || {};
      status("pdf", `Inspect: ${r.pageCount ?? "?"} page(s)` +
        `${r.version ? `, PDF ${r.version}` : ""}` +
        `${meta.title ? `, title "${meta.title}"` : ""}` +
        `${r.encrypted ? ", encrypted" : ""}.`, "ok");
    },
    "pdf-merge": () => { needPdfFiles();
      const inputs = state.pdf.files.filter((x) => /pdf$/i.test(x.name))
        .map((x) => x.bytes);
      return engineOutput("pdf", "pdf", ["mergePdfs", "mergePdf", "merge"],
        pdfPayload({ _args: [inputs, {}] }),
        outName, "application/pdf", "Merge"); },
    "pdf-extract": () => { needPdfFiles();
      return engineOutput("pdf", "pdf", ["extractPages", "selectPages"],
        pdfPayload({ _args: [first(), spec()] }),
        outName, "application/pdf", "Extract pages"); },
    "pdf-delete": () => { needPdfFiles();
      return engineOutput("pdf", "pdf", ["deletePages", "removePages"],
        pdfPayload({ _args: [first(), spec()] }),
        outName, "application/pdf", "Delete pages"); },
    "pdf-rotate": () => { needPdfFiles();
      const pages = parsePageRanges(val("pdf", "pages"));
      return engineOutput("pdf", "pdf", ["rotatePages", "rotatePdf"],
        pdfPayload({ degrees: num("pdf", "rotate", 90),
          _args: [first(), num("pdf", "rotate", 90),
            pages.length ? pages : undefined] }),
        outName, "application/pdf", "Rotate"); },
    "pdf-reorder": () => { needPdfFiles();
      const order = pdfPayload().order;
      return engineOutput("pdf", "pdf", ["reorderPages", "reorder"],
        pdfPayload({ _args: [first(), order] }),
        outName, "application/pdf", "Reorder"); },
    "pdf-split": () => { needPdfFiles();
      const ranges = val("pdf", "pages").trim();
      return engineOutput("pdf", "pdf", ["splitPdf", "split"],
        pdfPayload({ ranges, _args: [first(),
          ranges ? ranges.split(";").map((x) => x.trim()).filter(Boolean)
            : undefined] }),
        outName.replace(/\.pdf$/i, ".zip"), "application/zip", "Split"); },
    "pdf-images": async () => { needPdfFiles(true);
      const images = state.pdf.files.filter((x) => !/pdf$/i.test(x.name));
      if (!images.length) throw new Error("Open at least one image first.");
      const pages = [];
      for (const item of images) {
        const jpeg = await imageBytesToJpeg(item);
        pages.push({ size: "a4", items: [{ type: "image",
          bytes: jpeg.bytes, format: "jpeg", x: 36, y: 36,
          width: 523, height: Math.min(770,
            523 * jpeg.height / Math.max(1, jpeg.width)) }] });
      }
      return engineOutput("pdf", "pdf",
        ["imagesToPdf", "generatePdf", "createPdf"],
        pdfPayload({ pages, _args: [{ title: outName, pages }] }),
        outName, "application/pdf", "Images to PDF"); },
    "pdf-annotate": async () => { needPdfFiles();
      const info = await pdfInfo();
      const page = num("pdf", "annotPage", 1) - 1;
      const dims = info?.pages?.[page] || { width: 595, height: 842 };
      return pdfAnnotate([{ kind: "text", page,
        text: val("pdf", "annotText") || "Note",
        x: dims.width * num("pdf", "annotX", 8) / 100,
        y: dims.height * num("pdf", "annotY", 8) / 100,
        width: dims.width * .6, height: 28, size: 13 }], outName, "Add text"); },
    "pdf-highlight": async () => { needPdfFiles();
      const info = await pdfInfo();
      const page = num("pdf", "redactPage", 1) - 1;
      const dims = info?.pages?.[page] || { width: 595, height: 842 };
      const [x, y] = pairPct(val("pdf", "redactXY"), .1, .2);
      const [w, h] = pairPct(val("pdf", "redactWH"), .4, .06);
      return pdfAnnotate([{ kind: "highlight", page, color: "#ffff00",
        x: x * dims.width, y: y * dims.height,
        width: w * dims.width, height: h * dims.height }],
        outName, "Highlight"); },
    "pdf-watermark": async () => { needPdfFiles();
      const info = await pdfInfo();
      const count = info?.pageCount || 1;
      const specs = Array.from({ length: count }, (_, page) => {
        const dims = info?.pages?.[page] || { width: 595, height: 842 };
        return { kind: "stamp", page,
          text: val("pdf", "watermark") || "DRAFT",
          x: dims.width * .22, y: dims.height * .44,
          width: dims.width * .56, height: 64, size: 34,
          opacity: num("pdf", "wmOpacity", 25) / 100 };
      });
      return pdfAnnotate(specs, outName, "Watermark"); },
    "pdf-numbers": async () => { needPdfFiles();
      const info = await pdfInfo();
      const count = info?.pageCount || 1;
      const specs = Array.from({ length: count }, (_, page) => {
        const dims = info?.pages?.[page] || { width: 595, height: 842 };
        return { kind: "text", page, text: `${page + 1} / ${count}`,
          x: dims.width / 2 - 24, y: dims.height - 34,
          width: 64, height: 18, size: 10 };
      });
      return pdfAnnotate(specs, outName, "Page numbers"); },
    "pdf-redact": async () => { needPdfFiles();
      const info = await pdfInfo();
      const page = num("pdf", "redactPage", 1) - 1;
      const dims = info?.pages?.[page] || { width: 595, height: 842 };
      const [x, y] = pairPct(val("pdf", "redactXY"), .1, .2);
      const [w, h] = pairPct(val("pdf", "redactWH"), .4, .06);
      return pdfAnnotate([{ kind: "redaction", page,
        x: x * dims.width, y: y * dims.height,
        width: w * dims.width, height: h * dims.height }],
        outName, "Redact box"); },
     "pdf-signature": async () => { needPdfFiles();
      const info = await pdfInfo(); const page = num("pdf", "annotPage", 1) - 1;
      const dims = info?.pages?.[page] || { width: 595, height: 842 };
      const x = dims.width * num("pdf", "annotX", 8) / 100;
      const y = dims.height * num("pdf", "annotY", 8) / 100;
      return pdfAnnotate([{ kind: "signature", page, x, y,
        width: 180, height: 48, text: val("pdf", "annotText") || "Signature",
        points: [[x,y+24],[x+45,y+6],[x+90,y+34],[x+135,y+10],[x+180,y+24]] }],
        outName, "E-Signature"); },
    "pdf-draw": async () => { needPdfFiles();
      const info = await pdfInfo(); const page = num("pdf", "annotPage", 1) - 1;
      const dims = info?.pages?.[page] || { width: 595, height: 842 };
      const x = dims.width * num("pdf", "annotX", 8) / 100;
      const y = dims.height * num("pdf", "annotY", 8) / 100;
      return pdfAnnotate([{ kind: "draw", page, x, y, width: 180, height: 60,
        points: [[x,y+30],[x+60,y],[x+120,y+55],[x+180,y+20]] }],
        outName, "Freehand draw"); },
    "pdf-image-stamp": async () => { needPdfFiles();
      const img = state.pdf.files.find((x) => !/pdf$/i.test(x.name));
      if (!img) throw new Error("Open an image/logo in the PDF tab first, then stamp it.");
      const jpeg = await imageBytesToJpeg(img);
      const page = num("pdf", "annotPage", 1) - 1;
      return pdfAnnotate([{ kind: "image", page, bytes: jpeg.bytes,
        format: "jpeg", x: 36, y: 36, width: 140,
        height: Math.min(180, 140 * jpeg.height / Math.max(1, jpeg.width)) }],
        outName, "Image stamp"); },
    "pdf-ai-create": async () => {
      const prompt = val("pdf", "annotText") || val("pdf", "metaTitle");
      if (!prompt) throw new Error("Type the PDF topic in Annotation text or Title first.");
      const text = await aiText("Create a clean structured document in Markdown " +
        "with # title, ## headings and - bullets about: " + prompt);
      setVal("pdf", "extracted", text);
      return engineOutput("pdf", "pdf", ["generatePdf", "createPdf"],
        pdfPayload({ _args: [{ title: prompt, pages: [{ size: "a4",
          items: text.split("\n").slice(0, 45).map((line, i) =>
            ({ type: "text", text: line.replace(/^#+\s*/, "").slice(0, 110),
              x: 48, y: 48 + i * 16, size: line.startsWith("#") ? 16 : 11 })) }] }] }),
        outName, "application/pdf", "Generate PDF from prompt"); },
    "pdf-ai-summary": async () => { needPdfFiles();
      const r = await callEngine("pdf", ["extractText"], pdfPayload({ _args: [first()] }), "PDF text extract");
      const text = typeof r === "string" ? r : (r?.text || val("pdf", "extracted"));
      if (!text) throw new Error("No extractable PDF text to summarize.");
      const summary = await aiText("Summarize this PDF and extract any tables as Markdown tables:\n\n" + text.slice(0, 12000));
      setVal("pdf", "extracted", summary);
      showOutput("pdf", setOutput("pdf", toBlob(summary, "pdf-summary.md", "text/markdown;charset=utf-8")), "Summary + tables ready for Word/Excel copy."); },
    "pdf-metadata": () => { needPdfFiles();
      const metadata = { title: val("pdf", "metaTitle"),
        author: val("pdf", "metaAuthor"), subject: val("pdf", "metaSubject"),
        keywords: val("pdf", "metaKeywords") };
      return engineOutput("pdf", "pdf",
        ["setPdfMetadata", "setMetadata", "mergePdfs"],
        pdfPayload({ metadata,
          _args: [[first()], { title: metadata.title,
            author: metadata.author }] }),
        outName, "application/pdf", "Metadata (title/author)"); },
    "pdf-compress": () => { needPdfFiles();
      return engineOutput("pdf", "pdf",
        ["compressPdf", "optimizePdf", "mergePdfs"],
        pdfPayload({ quality: num("pdf", "quality", 75) / 100,
          _args: [[first()], {}] }),
        outName, "application/pdf",
        "Compress (rebuild drops unused objects)"); },
    "pdf-to-text": async () => { needPdfFiles();
      const r = await callEngine("pdf",
        ["extractText", "pdfToText", "extractPdfText"],
        pdfPayload({ _args: [first()] }), "PDF text extract");
      const text = typeof r === "string" ? r : (r?.text || "");
      if (!text) throw new Error("No extractable text (scanned PDFs may need OCR).");
      setVal("pdf", "extracted", text);
      const saved = setOutput("pdf", toBlob(text,
        outName.replace(/\.pdf$/i, ".txt"), "text/plain;charset=utf-8"));
      showOutput("pdf", saved, `Extracted ${wordCount(text)} words.`);
    },
    "pdf-to-images": () => { needPdfFiles();
      return engineOutput("pdf", "pdf",
        ["pdfToImages", "renderPages", "pagesToImages"],
        pdfPayload({ _args: [first()] }),
        outName.replace(/\.pdf$/i, ".zip"), "application/zip",
        "Pages to images"); },
  };
  if (jobs[act]) await run("pdf", "Working", jobs[act]);
}
async function imageBytesToJpeg(item) {
  if (/jpe?g$/i.test(item.name) || item.type === "image/jpeg") {
    const url = trackUrl(new Blob([item.bytes], { type: "image/jpeg" }));
    try {
      const img = await loadHtmlImage(url);
      return { bytes: item.bytes, width: img.naturalWidth,
        height: img.naturalHeight };
    } finally { revokeUrl(url); }
  }
  const url = trackUrl(item.file || new Blob([item.bytes], { type: item.type }));
  try {
    const img = await loadHtmlImage(url);
    const c = document.createElement("canvas");
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", .92));
    return { bytes: new Uint8Array(await blob.arrayBuffer()),
      width: c.width, height: c.height };
  } finally { revokeUrl(url); }
}
const loadHtmlImage = (url) => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img); img.onerror = reject; img.src = url;
});

/* ---------------- Word actions ---------------- */
const wordDoc = () => {
  const body = val("word", "body");
  const blocks = [];
  for (const line of body.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    if (t.startsWith("## ")) blocks.push({ type: "heading", level: 2, text: t.slice(3) });
    else if (t.startsWith("# ")) blocks.push({ type: "heading", level: 1, text: t.slice(2) });
    else if (/^[-*•]\s/.test(t)) {
      const last = blocks[blocks.length - 1];
      if (last?.type === "bullets") last.items.push(t.replace(/^[-*•]\s*/, ""));
      else blocks.push({ type: "bullets", items: [t.replace(/^[-*•]\s*/, "")] });
    } else if (/^\d+[.)]\s/.test(t)) {
      const last = blocks[blocks.length - 1];
      if (last?.type === "numbered") last.items.push(t.replace(/^\d+[.)]\s*/, ""));
      else blocks.push({ type: "numbered", items: [t.replace(/^\d+[.)]\s*/, "")] });
    } else if (t.startsWith("> ")) blocks.push({ type: "quote", text: t.slice(2) });
    else if (t === "---page---") blocks.push({ type: "pageBreak" });
    else blocks.push({ type: "paragraph", text: t });
  }
  return { title: val("word", "title") || "Untitled document",
    author: val("word", "author"), body, text: body, content: body, blocks,
    sections: [{ heading: val("word", "title"), body }],
    options: { template: val("word", "template"), pageSize: val("word", "pageSize"),
      margins: val("word", "margins"), font: val("word", "font"),
      fontSize: num("word", "fontSize", 11),
      lineSpacing: Number(val("word", "lineSpacing")) || 1.15 } };
};
function insertWord(kind) {
  const el = field("word", "body"); if (!el) return;
  const s = el.selectionStart ?? el.value.length;
  const e = el.selectionEnd ?? s;
  const picked = el.value.slice(s, e) || "text";
  const snippets = { "word-h1": `\n# ${picked}\n`, "word-h2": `\n## ${picked}\n`,
    "word-bold": `**${picked}**`, "word-italic": `*${picked}*`,
    "word-bullet": `\n- ${picked}\n`, "word-numbered": `\n1. ${picked}\n`,
    "word-table": "\n| Column | Column |\n| --- | --- |\n| Cell | Cell |\n",
    "word-link": `[${picked}](https://example.com)`,
    "word-quote": `\n> ${picked}\n`, "word-code": `\`${picked}\``,
    "word-break": "\n---page---\n" };
  el.value = el.value.slice(0, s) + (snippets[kind] || "") + el.value.slice(e);
  el.focus(); updateCounts();
}
const mdToSafeHtml = (title, body) => {
  const lines = String(body || "").split("\n").map((line) => {
    const t = line.trim();
    if (!t) return "";
    const inline = escapeHtml(t)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>");
    if (t.startsWith("## ")) return `<h2>${escapeHtml(t.slice(3))}</h2>`;
    if (t.startsWith("# ")) return `<h1>${escapeHtml(t.slice(2))}</h1>`;
    if (/^[-*•]\s/.test(t)) return `<li>${inline.replace(/^[-*•]\s*/, "")}</li>`;
    if (t.startsWith("> ")) return `<blockquote>${escapeHtml(t.slice(2))}</blockquote>`;
    return `<p>${inline}</p>`;
  }).join("\n");
  return `<!doctype html><meta charset="utf-8"><title>${escapeHtml(title)}</title>` +
    `<body style="font:16px/1.6 system-ui,sans-serif;margin:32px">` +
    `<h1>${escapeHtml(title)}</h1>${lines}</body>`;
};
async function wordAction(act) {
  const doc = wordDoc();
  const base = safeFilename(doc.title || "document").replace(/\.[^.]+$/, "");
  if (act.startsWith("word-ai-")) {
    const mode = act.slice(8);
    await run("word", "Asking AI", async () => {
      const ask = val("word", "aiPrompt").trim();
      const prompts = {
        draft: `Write a complete document. Request: ${ask || doc.title}. ` +
          "Use Markdown: # headings, - bullets. Plain clear English, no filler.",
        rewrite: `Rewrite this clearly, keep every fact, Markdown only:\n\n${doc.body}`,
        summarize: `Summarize this in Markdown with # Summary and - bullets:\n\n${doc.body}`,
        expand: `Expand this with useful detail, keep facts, Markdown only:\n\n${doc.body}`,
        grammar: `Fix grammar and spelling only, return the full corrected text:\n\n${doc.body}`,
        outline: `Make a detailed Markdown outline for: ${ask || doc.title}`,
        shorten: `Shorten this, keep every key fact, Markdown only:\n\n${doc.body}`,
        professional: `Rewrite in a professional tone, keep facts, Markdown only:\n\n${doc.body}`,
        hinglish: `Convert this Hinglish to crisp English, keep meaning:\n\n${doc.body}`,
      };
      const text = await aiText(prompts[mode] || prompts.draft);
      setVal("word", "body", mode === "summarize"
        ? `${doc.body}\n\n${text}` : text);
      updateCounts();
      status("word", "AI text placed in the editor. Check it before exporting.", "ok");
    });
    return;
  }
  const jobs = {
    "word-docx": () => engineOutput("word", "word",
      ["generateDocx", "createDocx", "exportDocx", "buildDocx", "toDocx",
       "wordToDocx"], doc, `${base}.docx`,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Word export"),
    "word-pdf": async () => {
      try {
        await engineOutput("word", "word",
          ["wordToPdf", "exportPdf", "generatePdf", "toPdf"], doc,
          `${base}.pdf`, "application/pdf", "Word to PDF");
      } catch {
        await engineOutput("word", "pdf",
          ["createPdfFromText", "textToPdf", "generatePdf", "createPdf"],
          { title: doc.title, text: doc.body, body: doc.body, doc, _args: [doc.body, { title: doc.title }] },
          `${base}.pdf`, "application/pdf", "Word to PDF");
      }
    },
    "word-txt": async () => showOutput("word",
      setOutput("word", toBlob(doc.body, `${base}.txt`, "text/plain;charset=utf-8")),
      "Text export ready."),
    "word-md": async () => showOutput("word",
      setOutput("word", toBlob(`# ${doc.title}\n\n${doc.body}`, `${base}.md`,
        "text/markdown;charset=utf-8")), "Markdown export ready."),
    "word-html": async () => showOutput("word",
      setOutput("word", toBlob(mdToSafeHtml(doc.title, doc.body), `${base}.html`,
        "text/html;charset=utf-8")), "HTML export ready (escaped, no scripts)."),
    "word-preview": async () => {
      const preview = $(`[data-preview="word"]`);
      if (preview) preview.innerHTML =
        `<div class="nx-studio-empty" contenteditable="true" data-word-wysiwyg style="text-align:left;white-space:pre-wrap;overflow-wrap:anywhere">` +
        `${escapeHtml(doc.body.slice(0, 8000) || "Nothing to preview yet.")}</div>`;
      preview?.querySelector("[data-word-wysiwyg]")?.addEventListener("blur", (e) => {
        setVal("word", "body", e.target.innerText); updateCounts(); });
      status("word", `WYSIWYG preview editable: ${wordCount(doc.body)} words.`, "ok");
    },
    "word-replace": async () => {
      const find = val("word", "find");
      if (!find) throw new Error("Type what to find first.");
      const before = doc.body;
      setVal("word", "body", before.split(find).join(val("word", "replace")));
      updateCounts();
      status("word", `Replaced ${before.split(find).length - 1} match(es).`, "ok");
    },
  };
  if (jobs[act]) await run("word", "Working", jobs[act]);
}

/* ---------------- PPT actions ---------------- */
const pptDeck = () => {
  const layoutMap = { "title-bullets": "titleContent", title: "title",
    "two-col": "twoContent", section: "section",
    "title-only": "titleOnly", blank: "blank" };
  const chosen = val("ppt", "layout") || "bullets";
  const slides = parseSlides(val("ppt", "deck"), val("ppt", "title"))
    .map((s, i) => {
      const raw = s.layout === "titleContent" && i > 0 ? chosen : s.layout;
      const bullets = s.bullets || [];
      const half = Math.ceil(bullets.length / 2);
      const shapes = [];
      let layout = layoutMap[raw] || raw;
      if (raw === "bullets") layout = "titleContent";
      if (raw === "two_column" || raw === "image_split") layout = "twoContent";
      if (raw === "closing") layout = "section";
      if (raw === "stat_cards") { layout = "titleOnly";
        bullets.slice(0, 4).forEach((b, j) => shapes.push({ type: "rect",
          text: b, x: .7 + j * 3.1, y: 2.2, width: 2.8, height: 1.7 })); }
      if (raw === "timeline") { layout = "titleOnly";
        bullets.slice(0, 5).forEach((b, j) => shapes.push({ type: "ellipse",
          text: b, x: .7 + j * 2.5, y: 2.6, width: 2.2, height: 1.4 })); }
      if (raw === "comparison_table") { layout = "titleOnly";
        shapes.push({ type: "table", x: .7, y: 1.8, width: 11.9, height: 4.6,
          rows: [["Option", "Detail"], ...bullets.map((b) => {
            const [a, ...rest] = b.split(":"); return [a, rest.join(":") || b]; })] }); }
      if (raw === "image_split" && state.generate.bytes)
        shapes.push({ type: "image", bytes: state.generate.bytes,
          ext: (state.generate.output?.mime || "image/png").split("/")[1],
          x: 7, y: 1.7, width: 5.4, height: 4.8 });
      return { ...s, layout, shapes,
        left: layout === "twoContent" ? bullets.slice(0, half) : [],
        right: layout === "twoContent" ? bullets.slice(half) : [],
        bullets: ["stat_cards", "timeline", "comparison_table"].includes(raw)
          ? [] : bullets };
    });
  return { title: val("ppt", "title") || "Untitled deck",
    author: val("ppt", "author"), theme: val("ppt", "theme"),
    size: val("ppt", "size"), slideSize: val("ppt", "size"), slides,
    text: val("ppt", "deck"),
    sections: slides.map((s) => ({ heading: s.title, bullets: s.bullets })) };
};
function renderPptPreview() {
  const list = $(`[data-list="ppt-slides"]`);
  if (!list) return;
  const deck = pptDeck();
  const is43 = deck.size === "4:3";
  list.innerHTML = deck.slides.map((s, i) => `
    <div class="nx-studio-slide${is43 ? " is-43" : ""}" style="margin-bottom:8px">
      <span class="nx-studio-count">Slide ${i + 1} - ${escapeHtml(s.layout)}</span>
      <h4>${escapeHtml(s.title)}</h4>
      <ul>${s.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join("")}</ul>
      ${s.notes ? `<p class="nx-studio-note">Notes: ${escapeHtml(s.notes)}</p>` : ""}
    </div>`).join("");
  const count = $(`[data-count="ppt"]`);
  if (count) count.textContent = `${deck.slides.length} slide(s)`;
}
function editSlides(mutator) {
  const slides = parseSlides(val("ppt", "deck"), val("ppt", "title"));
  const idx = Math.max(0, Math.min(slides.length - 1,
    num("ppt", "selected", 1) - 1));
  mutator(slides, idx);
  setVal("ppt", "deck", slidesToText(slides));
  renderPptPreview();
}

async function normalizedDeck(deck) {
  const mod = await loadEngine("ppt").catch(() => null);
  const theme = mod?.THEMES?.[deck.theme] || mod?.default?.THEMES?.[deck.theme];
  return { ...deck, ...(theme ? { theme } : { theme: undefined }),
    slideSize: deck.slideSize === "4:3"
      ? { width: 10, height: 7.5 } : { width: 13.333, height: 7.5 },
    slides: deck.slides.map((s) => ({ layout: s.layout, title: s.title,
      subtitle: s.subtitle || "",
      bullets: s.bullets.map((b) => ({ text: b, level: 0 })),
      left: (s.left || []).map((b) => ({ text: b, level: 0 })),
      right: (s.right || []).map((b) => ({ text: b, level: 0 })),
      notes: s.notes || "", background: null, shapes: s.shapes || [] })) };
}
async function pptAction(act) {
  const deck = pptDeck();
  const base = safeFilename(deck.title).replace(/\.[^.]+$/, "");
  if (act === "ppt-ai" || act === "ppt-ai-notes") {
    await run("ppt", "Asking AI", async () => {
      const prompt = act === "ppt-ai"
        ? `Create a ${Math.max(5, Math.min(15, num("ppt", "aiCount", 6)))}-slide deck outline for audience ${val("ppt", "audience") || "general"}, ` +
          `${val("ppt", "aiTone")} tone, about: ${val("ppt", "aiTopic") || deck.title}. ` +
          "Exact format only: each slide starts with '# Title', then '- bullet' " +
          "lines (max 5, short), optional Layout: title|bullets|two_column|stat_cards|timeline|comparison_table|image_split|closing, then 'Notes: ...', slides separated by a line " +
          "containing only ---. No intro text."
        : `Add one short 'Notes:' speaker line to every slide, keep all ` +
          `titles and bullets exactly, same --- format:\n\n${val("ppt", "deck")}`;
      const text = await aiText(prompt);
      setVal("ppt", "deck", text.trim());
      renderPptPreview();
      status("ppt", "AI deck placed in the editor. Check every slide before exporting.", "ok");
    });
    return;
  }
  const jobs = {
    "ppt-pptx": () => engineOutput("ppt", "ppt",
      ["generatePptx", "createPptx", "exportPptx", "buildPptx", "toPptx",
       "slidesToPptx"], deck, `${base}.pptx`,
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "PPT export"),
    "ppt-pdf": async () => {
      try {
        const data = await callEngine("ppt",
          ["presentationToPdfData", "deckToPdfData"],
          { ...deck, _args: [await normalizedDeck(deck)] }, "PPT to PDF data");
        await engineOutput("ppt", "pdf", ["generatePdf", "createPdf"],
          { ...data, _args: [data] },
          `${base}.pdf`, "application/pdf", "PPT to PDF");
      } catch {
        await engineOutput("ppt", "pdf",
          ["generatePdf", "createPdf"],
          { title: deck.title,
            _args: [deck.slides.map((s) => `${s.title}\n${s.bullets.map((b) => "- " + b).join("\n")}`).join("\n\n"),
              { title: deck.title }] },
          `${base}.pdf`, "application/pdf", "PPT to PDF");
      }
    },
    "ppt-html": async () => {
      let html = null;
      try {
        html = await callEngine("ppt",
          ["presentationToHtml", "deckToHtml"],
          { ...deck, _args: [await normalizedDeck(deck), { includeNotes: true }] },
          "PPT to HTML");
      } catch { html = null; }
      if (typeof html !== "string" || !html)
        html = `<!doctype html><meta charset="utf-8">` +
          `<title>${escapeHtml(deck.title)}</title>` +
          `<body style="font:18px/1.6 system-ui,sans-serif;margin:32px">` +
          deck.slides.map((s) => `<section><h2>${escapeHtml(s.title)}</h2><ul>` +
            s.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join("") +
            `</ul>${s.notes ? `<p><em>${escapeHtml(s.notes)}</em></p>` : ""}</section>`)
            .join("<hr>") + "</body>";
      else if (!/^<!doctype/i.test(html))
        html = `<!doctype html><meta charset="utf-8">` +
          `<title>${escapeHtml(deck.title)}</title><body>${html}</body>`;
      showOutput("ppt", setOutput("ppt",
        toBlob(html, `${base}.html`, "text/html;charset=utf-8")),
        "HTML slides ready (escaped, no scripts).");
    },
    "ppt-images": () => engineOutput("ppt", "ppt",
      ["slidesToImages", "pptToImages", "renderSlides"], deck,
      `${base}.zip`, "application/zip", "Slides to images"),
    "ppt-present": async () => {
      renderPptPreview();
      const first = $(`[data-list="ppt-slides"] .nx-studio-slide`);
      if (first?.requestFullscreen) await first.requestFullscreen();
      status("ppt", "Presenting preview. Esc exits fullscreen.", "ok");
    },
  };
  if (jobs[act]) await run("ppt", "Working", jobs[act]);
}
function updateCounts() {
  const el = $(`[data-count="word"]`);
  if (el) el.textContent = `${wordCount(val("word", "body"))} words`;
}

/* ---------------- Image Edit (canvas, RAM) ---------------- */
const canvasEl = () => $(`[data-canvas="image"]`);
function snapshot() {
  const c = canvasEl(); if (!c) return;
  state.image.undo.push(c.toDataURL("image/png"));
  if (state.image.undo.length > 24) state.image.undo.shift();
  state.image.redo.length = 0;
}
function restore(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const c = canvasEl(); c.width = img.naturalWidth; c.height = img.naturalHeight;
      c.getContext("2d").drawImage(img, 0, 0); resolve();
    };
    img.onerror = () => resolve();
    img.src = dataUrl;
  });
}
async function loadImageBlob(blob, name) {
  const url = trackUrl(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i); i.onerror = reject; i.src = url;
    });
    const c = canvasEl();
    const scale = Math.min(1, 2048 / Math.max(img.naturalWidth, img.naturalHeight));
    c.width = Math.max(1, Math.round(img.naturalWidth * scale));
    c.height = Math.max(1, Math.round(img.naturalHeight * scale));
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    state.image.name = safeFilename(name || "image.png");
    state.image.undo = []; state.image.redo = []; state.image.mask = null;
    setVal("image-edit", "outName", state.image.name);
    setVal("image-edit", "resizeW", c.width); setVal("image-edit", "resizeH", c.height);
    status("image-edit",
      `Loaded ${state.image.name} (${c.width}x${c.height}) in RAM.`, "ok");
  } finally { revokeUrl(url); }
}
const loadImageFile = (file) => {
  state.image.file = file;
  return loadImageBlob(file, file.name);
};
function canvasBlob(type = "image/png", quality = .92) {
  return new Promise((resolve) =>
    canvasEl().toBlob(resolve, type, quality));
}
function initCanvas() {
  const c = canvasEl(); if (!c) return;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#EFEFEF"; ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = "#5F6368"; ctx.font = "600 20px system-ui,sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("Open an image above", c.width / 2, c.height / 2);
  const pos = (e) => {
    const r = c.getBoundingClientRect();
    return { x: (e.clientX - r.left) * c.width / r.width,
      y: (e.clientY - r.top) * c.height / r.height };
  };
  c.addEventListener("pointerdown", (e) => {
    const p = pos(e);
    if (state.image.tool === "text") {
      snapshot();
      const size = num("image-edit", "overlaySize", 42);
      ctx.fillStyle = val("image-edit", "brushColor") || "#1E8E3E";
      ctx.font = `700 ${size}px system-ui,sans-serif`; ctx.textAlign = "left";
      ctx.fillText(val("image-edit", "overlayText") || "NEXUS", p.x, p.y);
      return;
    }
    snapshot();
    state.image.drawing = true; state.image.last = p;
    c.setPointerCapture?.(e.pointerId);
    drawDot(p);
  });
  c.addEventListener("pointermove", (e) => {
    if (!state.image.drawing) return;
    const p = pos(e), last = state.image.last || p;
    const size = num("image-edit", "brushSize", 14);
    if (state.image.tool === "mask") {
      if (!state.image.mask) {
        state.image.mask = document.createElement("canvas");
        state.image.mask.width = c.width; state.image.mask.height = c.height;
        const m = state.image.mask.getContext("2d");
        m.fillStyle = "#000"; m.fillRect(0, 0, c.width, c.height);
      }
      const m = state.image.mask.getContext("2d");
      m.strokeStyle = "#fff"; m.lineWidth = size; m.lineCap = "round";
      m.beginPath(); m.moveTo(last.x, last.y); m.lineTo(p.x, p.y); m.stroke();
      ctx.strokeStyle = "rgba(30,142,62,.55)";
    } else if (state.image.tool === "blur" || state.image.tool === "pixelate") {
      const r = Math.max(8, size);
      const copy = document.createElement("canvas");
      copy.width = c.width; copy.height = c.height;
      copy.getContext("2d").drawImage(c, 0, 0);
      ctx.save(); ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.clip();
      if (state.image.tool === "blur") {
        ctx.filter = "blur(10px)"; ctx.drawImage(copy, 0, 0);
      } else {
        ctx.imageSmoothingEnabled = false;
        const sw = Math.max(2, Math.round(r / 4));
        ctx.drawImage(copy, p.x - r, p.y - r, r * 2, r * 2,
          p.x - r, p.y - r, sw, sw);
        ctx.drawImage(c, p.x - r, p.y - r, sw, sw, p.x - r, p.y - r, r * 2, r * 2);
      }
      ctx.restore(); state.image.last = p; return;
    } else {
      ctx.globalCompositeOperation =
        state.image.tool === "eraser" ? "destination-out" : "source-over";
      ctx.strokeStyle = val("image-edit", "brushColor") || "#1E8E3E";
    }
    ctx.lineWidth = size; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
    ctx.globalCompositeOperation = "source-over";
    state.image.last = p;
  });
  const stop = () => {
    if (state.image.tool === "arrow" && state.image.last) {
      const p = state.image.last, size = num("image-edit", "brushSize", 14);
      ctx.fillStyle = val("image-edit", "brushColor") || "#1E8E3E";
      ctx.beginPath(); ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - size, p.y - size / 2); ctx.lineTo(p.x - size, p.y + size / 2);
      ctx.closePath(); ctx.fill();
    }
    state.image.drawing = false; state.image.last = null;
  };
  c.addEventListener("pointerup", stop);
  c.addEventListener("pointercancel", stop);
  function drawDot(p) {
    const size = num("image-edit", "brushSize", 14);
    ctx.fillStyle = state.image.tool === "mask"
      ? "rgba(30,142,62,.55)" : (val("image-edit", "brushColor") || "#1E8E3E");
    ctx.beginPath(); ctx.arc(p.x, p.y, size / 2, 0, Math.PI * 2); ctx.fill();
    if (state.image.tool === "mask") {
      if (!state.image.mask) {
        state.image.mask = document.createElement("canvas");
        state.image.mask.width = c.width; state.image.mask.height = c.height;
        const m = state.image.mask.getContext("2d");
        m.fillStyle = "#000"; m.fillRect(0, 0, c.width, c.height);
      }
      const m = state.image.mask.getContext("2d");
      m.fillStyle = "#fff"; m.beginPath();
      m.arc(p.x, p.y, size / 2, 0, Math.PI * 2); m.fill();
    }
  }
}
function transformCanvas(w, h, draw) {
  const c = canvasEl(), copy = document.createElement("canvas");
  copy.width = c.width; copy.height = c.height;
  copy.getContext("2d").drawImage(c, 0, 0);
  snapshot();
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  draw(c.getContext("2d"), copy);
}
async function imageAction(act) {
  const c = canvasEl();
  const simple = {
    "img-undo": async () => {
      const prev = state.image.undo.pop();
      if (!prev) return status("image-edit", "Nothing to undo.", "warn");
      state.image.redo.push(c.toDataURL("image/png")); await restore(prev);
    },
    "img-redo": async () => {
      const next = state.image.redo.pop();
      if (!next) return status("image-edit", "Nothing to redo.", "warn");
      state.image.undo.push(c.toDataURL("image/png")); await restore(next);
    },
    "img-reset": async () => {
      if (state.image.file) await loadImageFile(state.image.file);
      else status("image-edit", "Open an image first.", "warn");
    },
    "img-clear-mask": async () => {
      state.image.mask = null;
      status("image-edit", "AI mask cleared. Painted preview stays until undo/reset.", "ok");
    },
    "img-crop": async () => {
      let w = c.width * num("image-edit", "cropW", 100) / 100;
      let h = c.height * num("image-edit", "cropH", 100) / 100;
      const aspect = val("image-edit", "aspect");
      if (aspect !== "free") {
        const [aw, ah] = aspect.split(":").map(Number);
        if (w / h > aw / ah) w = h * aw / ah; else h = w * ah / aw;
      }
      const x = Math.min(c.width - w, c.width * num("image-edit", "cropX") / 100);
      const y = Math.min(c.height - h, c.height * num("image-edit", "cropY") / 100);
      transformCanvas(w, h, (ctx, copy) =>
        ctx.drawImage(copy, x, y, w, h, 0, 0, w, h));
      status("image-edit", `Cropped to ${c.width}x${c.height}.`, "ok");
    },
    "img-resize": async () => {
      const w = num("image-edit", "resizeW") || c.width;
      const h = num("image-edit", "resizeH") ||
        Math.round(c.height * w / c.width);
      transformCanvas(w, h, (ctx, copy) => ctx.drawImage(copy, 0, 0, w, h));
      status("image-edit", `Resized to ${c.width}x${c.height}.`, "ok");
    },
    "img-rot-l": async () => transformCanvas(c.height, c.width, (ctx, copy) => {
      ctx.translate(0, copy.width); ctx.rotate(-Math.PI / 2);
      ctx.drawImage(copy, 0, 0); }),
    "img-rot-r": async () => transformCanvas(c.height, c.width, (ctx, copy) => {
      ctx.translate(copy.height, 0); ctx.rotate(Math.PI / 2);
      ctx.drawImage(copy, 0, 0); }),
    "img-flip-h": async () => transformCanvas(c.width, c.height, (ctx, copy) => {
      ctx.translate(copy.width, 0); ctx.scale(-1, 1); ctx.drawImage(copy, 0, 0); }),
    "img-flip-v": async () => transformCanvas(c.width, c.height, (ctx, copy) => {
      ctx.translate(0, copy.height); ctx.scale(1, -1); ctx.drawImage(copy, 0, 0); }),
    "img-adjust": async () => {
      const filter = `brightness(${num("image-edit", "brightness", 100)}%) ` +
        `contrast(${num("image-edit", "contrast", 100)}%) ` +
        `saturate(${num("image-edit", "saturation", 100)}%) ` +
        `hue-rotate(${num("image-edit", "hue")}deg) ` +
        `blur(${num("image-edit", "blur")}px) ` +
        `opacity(${num("image-edit", "opacity", 100)}%)`;
      transformCanvas(c.width, c.height, (ctx, copy) => {
        ctx.filter = filter; ctx.drawImage(copy, 0, 0); ctx.filter = "none";
      });
      const sharp = num("image-edit", "sharpen");
      if (sharp > 0) {
        try {
          const ctx = c.getContext("2d");
          const imageData = ctx.getImageData(0, 0, c.width, c.height);
          const r = await callEngine("image",
            ["sharpenPixels", "sharpenImage", "sharpen"],
            { pixels: imageData, amount: sharp / 100,
              _args: [{ data: imageData.data, width: c.width,
                height: c.height }, sharp / 100] }, "Sharpen");
          if (r?.data) ctx.putImageData(
            new ImageData(r.data, r.width || c.width, r.height || c.height),
            0, 0);
          else {
            const out = toBlob(r, state.image.name, "image/png");
            if (out) await loadImageBlob(out.blob, out.name);
          }
        } catch (e) {
          status("image-edit",
            `Adjustments applied. Sharpen skipped: ${e.message}`, "warn");
          return;
        }
      }
      status("image-edit", "Adjustments applied. Undo is available.", "ok");
    },
    "img-gray": async () => transformCanvas(c.width, c.height, (ctx, copy) => {
      ctx.filter = "grayscale(1)"; ctx.drawImage(copy, 0, 0); }),
    "img-sepia": async () => transformCanvas(c.width, c.height, (ctx, copy) => {
      ctx.filter = "sepia(1)"; ctx.drawImage(copy, 0, 0); }),
    "img-invert": async () => transformCanvas(c.width, c.height, (ctx, copy) => {
      ctx.filter = "invert(1)"; ctx.drawImage(copy, 0, 0); }),
    "img-preset": async () => {
      const presets = { none: "", vivid: "saturate(140%) contrast(112%) brightness(104%)",
        mono: "grayscale(1) contrast(110%)", warm: "sepia(35%) saturate(115%) brightness(105%)",
        cool: "hue-rotate(-12deg) saturate(110%) brightness(102%)",
        fade: "contrast(82%) brightness(112%) saturate(78%)",
        noir: "grayscale(1) contrast(135%) brightness(94%)",
        soft: "blur(1.5px) brightness(106%) saturate(92%)" };
      const filter = presets[val("image-edit", "preset")] || "";
      if (filter) transformCanvas(c.width, c.height, (ctx, copy) => {
        ctx.filter = filter; ctx.drawImage(copy, 0, 0); });
      status("image-edit", `Preset applied: ${val("image-edit", "preset")}.`, "ok");
    },
    "img-shape": async () => {
      snapshot();
      const ctx = c.getContext("2d");
      ctx.strokeStyle = val("image-edit", "brushColor") || "#1E8E3E";
      ctx.lineWidth = Math.max(2, num("image-edit", "brushSize", 14) / 3);
      const w = c.width * .36, h = c.height * .36;
      const x = (c.width - w) / 2, y = (c.height - h) / 2;
      ctx.beginPath();
      if (val("image-edit", "shape") === "circle")
        ctx.ellipse(c.width / 2, c.height / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      else if (val("image-edit", "shape") === "line") {
        ctx.moveTo(x, c.height / 2); ctx.lineTo(x + w, c.height / 2);
      } else ctx.rect(x, y, w, h);
      ctx.stroke();
      status("image-edit", "Shape stamped at centre. Undo is available.", "ok");
    },
    "img-metadata": async () => {
      if (!state.image.file) throw new Error("Open an image first.");
      const bytes = new Uint8Array(await state.image.file.arrayBuffer());
      const r = await callEngine("image",
        ["parseImageMetadata", "getMetadata"],
        { bytes, _args: [bytes] }, "Image metadata");
      status("image-edit", `Metadata: ${JSON.stringify(r).slice(0, 500)}`, "ok");
    },
    "img-strip": async () => {
      if (!state.image.file) throw new Error("Open an image first.");
      const bytes = new Uint8Array(await state.image.file.arrayBuffer());
      const r = await callEngine("image", ["stripMetadata"],
        { bytes, _args: [bytes] }, "Strip metadata");
      const out = toBlob(r, state.image.name,
        state.image.file.type || "image/png");
      if (!out) throw new Error("Strip metadata returned no image.");
      const saved = setOutput("image-edit", out);
      showOutput("image-edit", saved,
        "Metadata-stripped copy ready. Download or Drive-save.");
    },
    "img-bg": async () => {
      const blob = await canvasBlob("image/png");
      const r = await callEngine("image",
        ["removeBackground", "backgroundRemove", "cutout"],
        { blob, bytes: new Uint8Array(await blob.arrayBuffer()) },
        "Background remove");
      const out = toBlob(r, "cutout.png", "image/png");
      if (!out) throw new Error("Background engine returned no image.");
      await loadImageBlob(out.blob, out.name);
    },
    "img-export": async () => {
      const type = val("image-edit", "format") || "image/png";
      const blob = await canvasBlob(type, num("image-edit", "quality", 92) / 100);
      if (!blob) throw new Error("Export failed in this browser.");
      let name = safeFilename(val("image-edit", "outName") || "nexus-image.png");
      const ext = { "image/png": ".png", "image/jpeg": ".jpg",
        "image/webp": ".webp" }[type];
      if (!name.toLowerCase().endsWith(ext))
        name = name.replace(/\.[^.]+$/, "") + ext;
      const saved = setOutput("image-edit", { blob, name, mime: type });
      showOutput("image-edit", saved,
        `Export ready: ${name} (${fmtBytes(blob.size)}). Download or Drive-save.`);
    },
    "img-ai": async () => {
      const prompt = val("image-edit", "aiPrompt").trim();
      if (!prompt) throw new Error("Describe the AI edit first.");
      const blob = await canvasBlob("image/png");
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const body = { prompt, negativePrompt: val("image-edit", "aiNegative"),
        imageBase64: bytesToBase64(bytes),
        strength: num("image-edit", "aiStrength", 65) / 100 };
      const useMask = field("image-edit", "aiMask")?.checked;
      if (useMask) {
        if (!state.image.mask)
          throw new Error("Paint an AI mask first, or untick the mask box.");
        const maskBlob = await new Promise((res) =>
          state.image.mask.toBlob(res, "image/png"));
        body.maskBase64 = bytesToBase64(
          new Uint8Array(await maskBlob.arrayBuffer()));
      }
      const r = await apiPost("/api/studio/image-edit", body);
      const out = toBlob(r, "nexus-ai-edit.png", r.mime || "image/png");
      if (!out) throw new Error("AI edit returned no image. Nothing changed.");
      snapshot();
      await loadImageBlob(out.blob, out.name);
      const saved = setOutput("image-edit", out);
      showOutput("image-edit", saved,
        `AI edit done${r.model ? ` (${r.model})` : ""}. ` +
        "Download or Drive-save; undo returns to the pre-edit canvas copy in history.");
    },
    "img-to-generate": async () => {
      openStudio("generate");
      status("generate",
        "Reference note: describe this image in the prompt; generation is text-to-image.", "warn");
    },
  };
  if (act.startsWith("img-tool-")) {
    state.image.tool = act.slice(9);
    $$("[data-tools] [data-act]").forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.act === act)));
    status("image-edit", `Tool: ${state.image.tool}. Draw on the canvas.`, "ok");
    return;
  }
  if (simple[act]) await run("image-edit", "Working", simple[act]);
}

/* ---------------- Generate actions ---------------- */
async function generateAction(act) {
  const jobs = {
    "gen-run": async () => {
      const prompt = val("generate", "prompt").trim();
      if (!prompt) throw new Error("Write a prompt first.");
      const r = await apiPost("/api/studio/image-generate", {
        prompt, negativePrompt: val("generate", "negative"),
        style: val("generate", "style"), ratio: val("generate", "ratio") });
      const out = toBlob(r, safeFilename(val("generate", "outName") ||
        "nexus-generated.png"), r.mime || "image/png");
      if (!out) throw new Error("Generation returned no image. Nothing was faked.");
      const saved = setOutput("generate", out);
      state.generate.bytes = new Uint8Array(await out.blob.arrayBuffer());
      state.generate.history.unshift({ ...saved });
      if (state.generate.history.length > 12) {
        const dropped = state.generate.history.pop();
        if (dropped.url !== saved.url) revokeUrl(dropped.url);
      }
      renderGenHistory();
      showOutput("generate", saved,
        `Generated${r.model ? ` with ${r.model}` : ""}` +
        `${r.neurons?.reason ? ` - ${r.neurons.reason}` : ""}. ` +
        "Download, Drive-save, or send to Image Edit.");
    },
    "gen-variation": async () => jobs["gen-run"](),
    "gen-enhance": async () => {
      const prompt = val("generate", "prompt").trim();
      if (!prompt) throw new Error("Write a rough prompt first.");
      const text = await aiText(
        "Improve this image-generation prompt. Return only the improved " +
        `prompt, one paragraph, no quotes:\n\n${prompt}`);
      setVal("generate", "prompt", text.trim());
      status("generate", "Prompt enhanced. Check it, then Generate.", "ok");
    },
    "gen-to-edit": async () => {
      const out = state.generate.output;
      if (!out) throw new Error("Generate an image first.");
      openStudio("image-edit");
      await loadImageBlob(out.blob, out.name);
    },
     "gen-to-ppt": async () => { if (!state.generate.output) throw new Error("Generate an image first.");
      openStudio("ppt"); status("ppt", "Generated image ready. Use Insert generated image.", "ok"); },
    "gen-to-word": async () => { if (!state.generate.output) throw new Error("Generate an image first.");
      openStudio("word"); setVal("word", "body", val("word", "body") + "\n\n[Generated image inserted from Studio Generate]");
      status("word", "Generated image noted in document; export keeps text layout.", "ok"); },
    "gen-clear": async () => {
      for (const item of state.generate.history)
        if (item.url !== state.generate.output?.url) revokeUrl(item.url);
      state.generate.history = [];
      renderGenHistory();
      status("generate", "History cleared from RAM.", "ok");
    },
  };
  if (jobs[act]) await run("generate", "Working", jobs[act]);
}
function renderGenHistory() {
  const list = $(`[data-list="gen-history"]`);
  if (!list) return;
  list.innerHTML = state.generate.history.length
    ? state.generate.history.map((item, i) =>
      `<button type="button" data-act="gen-pick" data-i="${i}" ` +
      `aria-label="Use generated image ${i + 1}">` +
      `<img alt="" src="${escapeHtml(item.url)}"></button>`).join("")
    : `<p class="nx-studio-note">Nothing generated yet this session.</p>`;
}

/* ---------------- event routing ---------------- */
function onInput(e) {
  const el = e.target;
  if (el.matches?.("[data-field]")) {
    const out = panelEl(state.tab)?.querySelector(
      `[data-out="${el.dataset.field}"]`);
    if (out) out.textContent = el.value;
  }
  if (el === field("word", "body")) updateCounts();
  if (el === field("ppt", "deck") || el === field("ppt", "size"))
    renderPptPreview();
}
function onChange(e) {
  const input = e.target.closest?.("input[type=file][data-file]");
  if (input) {
    intake(input.dataset.file, [...(input.files || [])]);
    input.value = "";
  }
}
async function onClick(e) {
  const tabBtn = e.target.closest?.("[data-tab]");
  if (tabBtn) { openStudio(tabBtn.dataset.tab); return; }
  const el = e.target.closest?.("[data-act]");
  if (!el) return;
  const act = el.dataset.act;
  if (act === "close") return closeStudio();
  if (act === "clear-all") {
    clearStudioState();
    if (state.root) { state.root.remove(); state.root = null; }
    openStudio(state.tab);
    status(state.tab, "Studio cleared. All RAM files and results removed.", "ok");
    return;
  }
  const outputMatch = act.match(/^(pdf|word|ppt|image-edit|generate)-(download|drive)$/);
  if (outputMatch) return outputAction(outputMatch[1], outputMatch[2]);
  if (act === "pdf-up" || act === "pdf-down" || act === "pdf-remove") {
    const i = Number(el.dataset.i), files = state.pdf.files;
    if (act === "pdf-remove") files.splice(i, 1);
    else {
      const j = act === "pdf-up" ? i - 1 : i + 1;
      if (j >= 0 && j < files.length) [files[i], files[j]] = [files[j], files[i]];
    }
    renderPdfList(); return;
  }
  if (act === "pdf-clear") {
    state.pdf.files = []; setOutput("pdf", null); renderPdfList();
    status("pdf", "PDF files cleared from RAM.", "ok"); return;
  }
  if (act.startsWith("pdf-")) return pdfAction(act);
  if (["word-h1", "word-h2", "word-bold", "word-italic", "word-bullet",
       "word-numbered", "word-table", "word-link", "word-quote",
       "word-code", "word-break"].includes(act)) return insertWord(act);
  if (act.startsWith("word-")) return wordAction(act);
  if (act === "ppt-add") return editSlides((s, i) =>
    s.splice(i + 1, 0, { title: "New slide", bullets: ["Point"],
      notes: "", layout: "titleContent" }));
  if (act === "ppt-duplicate") return editSlides((s, i) =>
    s.splice(i + 1, 0, JSON.parse(JSON.stringify(s[i]))));
  if (act === "ppt-delete") return editSlides((s, i) => {
    if (s.length > 1) s.splice(i, 1); });
  if (act === "ppt-up") return editSlides((s, i) => {
    if (i > 0) [s[i - 1], s[i]] = [s[i], s[i - 1]]; });
  if (act === "ppt-down") return editSlides((s, i) => {
    if (i < s.length - 1) [s[i + 1], s[i]] = [s[i], s[i + 1]]; });
  if (act === "ppt-preview") { renderPptPreview();
    return status("ppt", "Preview refreshed.", "ok"); }
  if (act === "ppt-insert-image") {
    if (!state.generate.output) { status("ppt", "Generate an image first, then insert it.", "warn"); return; }
    const deck = val("ppt", "deck");
    setVal("ppt", "deck", deck + "\n\n---\n# Image\n- Generated image inserted from Studio Generate (RAM)\nNotes: Image file is attached on export when media is present.");
    status("ppt", "Generated image queued for selected deck export.", "ok"); return;
  }
  if (act.startsWith("ppt-")) return pptAction(act);
  if (act.startsWith("img-")) return imageAction(act);
  if (act === "gen-pick") {
    const item = state.generate.history[Number(el.dataset.i)];
    if (item) {
      const saved = setOutput("generate",
        { blob: item.blob, name: item.name, mime: item.mime });
      showOutput("generate", saved, "History image selected.");
    }
    return;
  }
  if (act.startsWith("gen-")) return generateAction(act);
}
export default { openStudio, closeStudio, installStudioHooks, configureStudio,
  STUDIO_TABS };
