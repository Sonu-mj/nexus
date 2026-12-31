// Self-contained HTML slides: inline CSS/JS only, no CDN, no external
// assets. Keyboard (arrows/space/Home/End), swipe, click zones, progress
// bar, slide counter, and print CSS with exactly one slide per page.
// All user text is escaped; any raw `html` field passes sanitizeHtml.

import { escapeHtml, sanitizeHtml } from './sanitize.js';
import { normalizeDocument } from './document.js';

function slideBody(slide) {
  const parts = [];
  const body = slide.body ?? slide.text ?? slide.content;
  if (typeof body === 'string' && body.trim()) {
    body.split(/\n{2,}/).forEach((p) => parts.push(`<p>${escapeHtml(p.trim())}</p>`));
  }
  const bullets = slide.bullets ?? slide.items ?? slide.points;
  if (Array.isArray(bullets) && bullets.length) {
    parts.push(`<ul>${bullets.map((b) =>
      `<li>${escapeHtml(typeof b === 'object' ? b.text ?? b.value ?? '' : b)}</li>`).join('')}</ul>`);
  }
  if (Array.isArray(slide.blocks)) {
    const doc = normalizeDocument({ blocks: slide.blocks });
    for (const block of doc.blocks) {
      if (block.type === 'heading') parts.push(`<h3>${escapeHtml(block.text)}</h3>`);
      else if (block.type === 'paragraph') parts.push(`<p>${escapeHtml(block.text)}</p>`);
      else if (block.type === 'bullets' || block.type === 'numbered') {
        const tag = block.type === 'bullets' ? 'ul' : 'ol';
        parts.push(`<${tag}>${block.items.map((i) => `<li>${escapeHtml(i)}</li>`).join('')}</${tag}>`);
      } else if (block.type === 'quote') parts.push(`<blockquote>${escapeHtml(block.text)}</blockquote>`);
      else if (block.type === 'table') {
        const head = block.headers.some(Boolean)
          ? `<thead><tr>${block.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>` : '';
        const rows = block.rows.map((r) =>
          `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('');
        parts.push(`<table>${head}<tbody>${rows}</tbody></table>`);
      }
    }
  }
  if (typeof slide.html === 'string' && slide.html.trim()) {
    parts.push(`<div class="rich">${sanitizeHtml(slide.html)}</div>`);
  }
  return parts.join('\n');
}

function normalizeSlides(input) {
  if (input && Array.isArray(input.slides)) {
    return { title: input.title || '', subtitle: input.subtitle || '', slides: input.slides };
  }
  if (Array.isArray(input)) return { title: '', subtitle: '', slides: input };
  // Fall back to a document: title slide + one slide per top heading.
  const doc = normalizeDocument(input);
  const slides = [];
  let current = null;
  for (const block of doc.blocks) {
    if (block.type === 'heading' && block.level <= 2) {
      current = { title: block.text, blocks: [] };
      slides.push(current);
    } else {
      if (!current) { current = { title: doc.title || 'Overview', blocks: [] }; slides.push(current); }
      current.blocks.push(block);
    }
  }
  if (doc.sources.length) {
    slides.push({
      title: 'Sources',
      bullets: doc.sources.map((s) => `[${s.n}] ${s.title}${s.url && s.title !== s.url ? ` — ${s.url}` : ''}`),
    });
  }
  return { title: doc.title, subtitle: doc.subtitle, slides };
}

/** Generate a standalone HTML slide deck. Returns a string. */
export function generateHtmlSlides(input, options = {}) {
  const { title, subtitle, slides: rawSlides } = normalizeSlides(input);
  const slides = rawSlides.length ? rawSlides : [{ title: title || 'Untitled', body: '' }];
  const deckTitle = title || slides[0]?.title || 'Slides';

  const sections = slides.map((slide, i) => {
    const heading = slide.title ?? slide.heading ?? '';
    const notes = slide.notes ? `<aside class="notes">${escapeHtml(slide.notes)}</aside>` : '';
    return `<section class="slide${i === 0 ? ' active' : ''}" data-index="${i}" aria-label="Slide ${i + 1} of ${slides.length}">` +
      (heading ? `<h2>${escapeHtml(heading)}</h2>` : '') +
      (i === 0 && subtitle ? `<p class="subtitle">${escapeHtml(subtitle)}</p>` : '') +
      slideBody(slide) + notes + '</section>';
  }).join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(deckTitle)}</title>
<style>
  :root { --bg:#f4f1ea; --ink:#17352a; --muted:#5b6b62; --accent:#1d7a4f; --card:#fffdf8; }
  * { box-sizing:border-box; }
  body { margin:0; font-family:Georgia,'Times New Roman',serif; background:var(--bg); color:var(--ink); }
  #deck { min-height:100vh; min-height:100dvh; display:flex; align-items:center; justify-content:center; padding:4vh 5vw 9vh; }
  .slide { display:none; width:min(960px,100%); background:var(--card); border:1px solid #ddd5c4;
    border-radius:18px; padding:clamp(24px,5vw,56px); box-shadow:0 18px 50px rgba(23,53,42,.12); }
  .slide.active { display:block; }
  .slide h2 { font-size:clamp(28px,4.5vw,44px); line-height:1.15; margin:0 0 20px; }
  .slide h3 { font-size:clamp(20px,3vw,26px); margin:22px 0 10px; }
  .slide p, .slide li { font-size:clamp(17px,2.4vw,22px); line-height:1.55; }
  .subtitle { color:var(--muted); font-style:italic; }
  .slide ul, .slide ol { padding-left:1.3em; }
  .slide li { margin:.45em 0; }
  .slide table { border-collapse:collapse; width:100%; font-size:clamp(14px,2vw,18px); }
  .slide th, .slide td { border:1px solid #cfd8d1; padding:8px 10px; text-align:left; }
  .slide th { background:#e8ede9; }
  .slide blockquote { border-left:4px solid var(--accent); margin:16px 0; padding:4px 0 4px 16px; color:var(--muted); font-style:italic; }
  .notes { display:none; }
  #bar { position:fixed; top:0; left:0; height:4px; background:var(--accent); width:0; transition:width .25s; z-index:5; }
  #hud { position:fixed; bottom:16px; left:0; right:0; display:flex; justify-content:center; gap:14px;
    align-items:center; font-family:system-ui,sans-serif; font-size:14px; color:var(--muted); z-index:5; }
  #hud button { border:1px solid #c9d2cb; background:var(--card); color:var(--ink); border-radius:999px;
    padding:8px 16px; font-size:14px; cursor:pointer; }
  #hud button:focus-visible { outline:3px solid var(--accent); outline-offset:2px; }
  @media print {
    @page { size:landscape; margin:12mm; }
    body { background:#fff; }
    #deck { display:block; padding:0; min-height:auto; }
    .slide { display:block !important; box-shadow:none; border:none; border-radius:0; width:100%;
      page-break-after:always; break-after:page; page-break-inside:avoid; }
    .slide:last-child { page-break-after:auto; break-after:auto; }
    #bar, #hud { display:none !important; }
  }
</style>
</head>
<body>
<div id="bar" aria-hidden="true"></div>
<main id="deck">
${sections}
</main>
<nav id="hud" aria-label="Slide controls">
  <button id="prev" type="button">&larr; Prev</button>
  <span id="counter" aria-live="polite"></span>
  <button id="next" type="button">Next &rarr;</button>
</nav>
<script>
(function () {
  var slides = Array.prototype.slice.call(document.querySelectorAll('.slide'));
  var counter = document.getElementById('counter');
  var bar = document.getElementById('bar');
  var index = 0;
  function show(next) {
    index = Math.max(0, Math.min(slides.length - 1, next));
    slides.forEach(function (slide, i) { slide.classList.toggle('active', i === index); });
    counter.textContent = (index + 1) + ' / ' + slides.length;
    bar.style.width = (slides.length > 1 ? (index / (slides.length - 1)) * 100 : 100) + '%';
    if (history.replaceState) history.replaceState(null, '', '#' + (index + 1));
  }
  function fromHash() {
    var n = parseInt(location.hash.replace('#', ''), 10);
    show(Number.isFinite(n) ? n - 1 : 0);
  }
  document.getElementById('prev').addEventListener('click', function () { show(index - 1); });
  document.getElementById('next').addEventListener('click', function () { show(index + 1); });
  document.addEventListener('keydown', function (event) {
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].indexOf(event.key) >= 0) { event.preventDefault(); show(index + 1); }
    else if (['ArrowLeft', 'ArrowUp', 'PageUp'].indexOf(event.key) >= 0) { event.preventDefault(); show(index - 1); }
    else if (event.key === 'Home') show(0);
    else if (event.key === 'End') show(slides.length - 1);
  });
  var startX = null, startY = null;
  document.addEventListener('touchstart', function (event) {
    startX = event.changedTouches[0].clientX; startY = event.changedTouches[0].clientY;
  }, { passive: true });
  document.addEventListener('touchend', function (event) {
    if (startX === null) return;
    var dx = event.changedTouches[0].clientX - startX;
    var dy = event.changedTouches[0].clientY - startY;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) show(index + (dx < 0 ? 1 : -1));
    startX = startY = null;
  }, { passive: true });
  document.getElementById('deck').addEventListener('click', function (event) {
    if (event.target.closest('a,button')) return;
    show(index + (event.clientX > window.innerWidth / 2 ? 1 : -1));
  });
  window.addEventListener('hashchange', fromHash);
  fromHash();
})();
</script>
</body>
</html>
`;
}
export const createHtmlSlides = generateHtmlSlides;
export const toHtmlSlides = generateHtmlSlides;
export const generateSlides = generateHtmlSlides;

export default { generateHtmlSlides, createHtmlSlides, toHtmlSlides, generateSlides };
