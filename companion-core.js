// Production companion chat core: per-request reply slots and honest
// image attachment handling. Used by app.js / workspaces.js (served by
// index.html) and unit-tested with mocked handlers. Rs 0: reuses the
// existing authenticated /api/vision flow (png/jpeg/webp, max 1.5MB,
// image never stored server-side).

export const SUPPORTED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const MAX_IMAGE_BYTES = 1500000;
export const DEFAULT_IMAGE_PROMPT =
  "Describe this image: visible text, buttons, layout, any error, and the next action.";

export function validateAttachment(file) {
  if (!file) return { ok: false, error: "No image selected." };
  if (!SUPPORTED_IMAGE_TYPES.includes(file.type))
    return { ok: false, error: `Unsupported file type${file.type ? ` (${file.type})` : ""}. Attach a PNG, JPEG or WebP image.` };
  if (!file.size) return { ok: false, error: "That image is empty." };
  if (file.size > MAX_IMAGE_BYTES)
    return { ok: false, error: `Image too large: ${(file.size / 1000000).toFixed(1)}MB. Max 1.5MB.` };
  return { ok: true };
}

export function readImageDataUrl(file, Reader = globalThis.FileReader) {
  return new Promise((resolve, reject) => {
    if (!Reader) return reject(new Error("This browser cannot read image files."));
    const reader = new Reader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Could not read that image file."));
    reader.readAsDataURL(file);
  });
}

// Every outgoing request owns its assistant reply slot (object identity),
// so concurrent sends completing out of order can never overwrite each
// other or leave a stale "Working..." behind.
export function createSender({ messages, chat, vision, hasSession, render = () => {}, chatStream = null }) {
  return async function send(text, attachment = null, opts = {}) {
    const clean = String(text || "").trim();
    if (!clean && !attachment) return false;
    if (attachment) {
      const check = validateAttachment(attachment);
      if (!check.ok || !attachment.imageDataUrl) {
        messages.push({ role: "user", text: clean || `[Image: ${attachment.name || "attachment"}]` });
        messages.push({ role: "assistant",
          text: check.ok ? "Image was not read, so nothing was sent." : check.error });
        render();
        return false;
      }
    }
    messages.push({ role: "user",
      text: clean || `[Image: ${attachment.name || "attachment"}]` });
    if (!hasSession()) {
      messages.push({ role: "assistant", kind: "auth",
        text: "Sign in to use the live backend. Nothing was executed." });
      render();
      return true;
    }
    const slot = { role: "assistant", text: "", status: "working",
      statusText: "Working...", meta: null };
    messages.push(slot);
    render();
    const finish = r => {
      slot.text = r.text || r.reply || slot.text ||
        (r.plan?.note ? `Paused: ${r.plan.note}` : "Done.");
      slot.status = "done"; slot.statusText = "";
      slot.meta = { provider: r.provider || null, model: r.servedModel || r.model || null,
        latencyMs: r.latencyMs ?? r.totalLatencyMs ?? null,
        attempts: Array.isArray(r.attempts) ? r.attempts : [],
        cached: Boolean(r.cached) };
    };
    try {
      if (attachment) {
        finish(await vision({ imageDataUrl: attachment.imageDataUrl,
          prompt: clean || DEFAULT_IMAGE_PROMPT, forceVision: true }));
      } else if (opts.stream !== false && chatStream) {
        // Real SSE deltas from the Worker; status events surface 429
        // failover ("Switching to groq...") instead of hiding it.
        const r = await chatStream(clean, { ...opts,
          onDelta: d => { slot.text += d; slot.statusText = ""; render(); },
          onStatus: st => { slot.statusText = st; render(); } });
        finish(r);
      } else {
        finish(await chat(clean, opts));
      }
    } catch (e) {
      if (e && e.name === "AbortError") {
        slot.status = "stopped"; slot.statusText = "";
        slot.text = slot.text || "Stopped.";
      } else if (e && (e.status === 401 || /unauthor|log in|sign in/i.test(e.message || ""))) {
        slot.kind = "auth"; slot.status = "error"; slot.statusText = "";
        slot.text = "Your session expired. Sign in again to continue. Nothing was charged.";
      } else {
        slot.status = "error"; slot.statusText = "";
        slot.text = `${attachment ? "Image request" : "Live request"} failed: ${e.message}. Nothing was charged; Rs 0 guard stays on.`;
      }
    }
    render();
    return true;
  };
}

// ---- Safe Markdown rendering (escape first, then format) ----
// Supports headings, bold/italic, inline code, fenced code with copy
// button, lists, tables, links (http/https only), blockquotes, rules.
// Raw HTML in model output can never execute: everything is escaped
// before any tag is generated here.
export const escapeHtml = text => String(text ?? "").replace(/[&<>"]/g,
  c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function inlineMd(s) {
  return s
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
}

export function renderMarkdown(text) {
  const lines = escapeHtml(text).split("\n");
  const out = [];
  let i = 0, list = null;
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      closeList();
      const lang = line.slice(3).trim().replace(/[^a-z0-9+-]/gi, "");
      const buf = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push(`<div class="code-block"><div class="code-head"><span>${lang || "code"}</span>` +
        `<button type="button" class="code-copy" data-copy-code>Copy code</button></div>` +
        `<pre><code>${buf.join("\n")}</code></pre></div>`);
      continue;
    }
    const tableHead = /^\|.*\|\s*$/.test(line) && i + 1 < lines.length &&
      /^\|[\s:|-]+\|\s*$/.test(lines[i + 1]);
    if (tableHead) {
      closeList();
      const cells = r => r.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim());
      const head = cells(line); i += 2;
      const rows = [];
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
      out.push(`<div class="md-table"><table><thead><tr>${head.map(h => `<th>${inlineMd(h)}</th>`).join("")}</tr></thead>` +
        `<tbody>${rows.map(r => `<tr>${r.map(c => `<td>${inlineMd(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) { closeList(); out.push(`<h${h[1].length + 2}>${inlineMd(h[2])}</h${h[1].length + 2}>`); i++; continue; }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { closeList(); out.push("<hr>"); i++; continue; }
    if (/^&gt;\s?/.test(line)) { closeList(); out.push(`<blockquote>${inlineMd(line.replace(/^&gt;\s?/, ""))}</blockquote>`); i++; continue; }
    const ul = line.match(/^\s*[-*]\s+(.*)$/), ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ul || ol) {
      const kind = ul ? "ul" : "ol";
      if (list !== kind) { closeList(); out.push(`<${kind}>`); list = kind; }
      out.push(`<li>${inlineMd((ul || ol)[1])}</li>`); i++; continue;
    }
    closeList();
    if (line.trim()) out.push(`<p>${inlineMd(line)}</p>`);
    i++;
  }
  closeList();
  return out.join("");
}

// ---- Thread-keyed conversation store ----
// Transcripts are keyed by threadId so switching threads can never show
// another thread's messages. Persisted to localStorage by the caller;
// live backend conversations merge in by id.
export const titleFromPrompt = prompt =>
  String(prompt || "New chat").trim().replace(/\s+/g, " ").slice(0, 48) || "New chat";

export function groupLabel(ts, now = Date.now()) {
  const d = new Date(ts), n = new Date(now);
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(n) - day(d)) / 86400000);
  return diff <= 0 ? "Today" : diff === 1 ? "Yesterday" : "Earlier";
}

export function createThreadStore(saved = []) {
  const threads = new Map();
  for (const t of saved) if (t && t.id) threads.set(t.id, { messages: [], ...t });
  let counter = 0;
  return {
    list: () => [...threads.values()].sort((a, b) =>
      (b.pinned - a.pinned) || (b.updatedAt - a.updatedAt)),
    get: id => threads.get(id) || null,
    create(title = "New chat", now = Date.now()) {
      const id = `local_${now.toString(36)}_${(counter++).toString(36)}`;
      const t = { id, title, messages: [], createdAt: now, updatedAt: now,
        pinned: false, archived: false, target: "chat" };
      threads.set(id, t);
      return t;
    },
    upsert(t) {
      const prev = threads.get(t.id);
      const merged = { messages: [], pinned: false, archived: false, ...prev, ...t,
        messages: t.messages?.length ? t.messages : (prev?.messages || []) };
      threads.set(t.id, merged);
      return merged;
    },
    touch(id, now = Date.now()) { const t = threads.get(id); if (t) t.updatedAt = now; },
    remove: id => threads.delete(id),
    serialize: () => [...threads.values()].slice(0, 60).map(t => ({
      ...t, messages: t.messages.slice(-80).map(m =>
        ({ role: m.role, text: m.text, meta: m.meta || null, kind: m.kind || null })) }))
  };
}

// Single-source derived numbers (approval counts, expense totals) so
// headers and lists can never disagree.
export const approvalCount = tasks => tasks.filter(t => t.group === "approval").length;
export const sumExpenses = items => items.reduce((s, [, amount]) => s + amount, 0);
export const formatRs = n => "Rs " + n.toLocaleString("en-IN");
