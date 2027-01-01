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
    const attachments = Array.isArray(attachment) ? attachment
      : attachment ? [attachment] : [];
    if (!clean && !attachments.length) return false;
    const onlyImage = attachments.length === 1 && attachments[0].imageDataUrl;
    if (onlyImage) {
      const check = validateAttachment(attachments[0]);
      if (!check.ok) {
        messages.push({ role: "user", text: clean || `[Image: ${attachments[0].name || "attachment"}]` });
        messages.push({ role: "assistant", text: check.error });
        render();
        return false;
      }
    }
    const label = attachments.length
      ? attachments.map(a => `[${a.imageDataUrl ? "Image" : "File"}: ${a.name || "attachment"}]`).join(" ") : "";
    // Regenerate replaces the target assistant slot IN PLACE: the user
    // bubble is never duplicated and the old reply stays as a version.
    const regenSlot = opts.regenerateSlot || null;
    if (!regenSlot)
      messages.push({ role: "user", text: clean ? (label ? clean + "\n" + label : clean) : label });
    if (!hasSession()) {
      if (regenSlot) { regenSlot.kind = "auth"; regenSlot.status = "error";
        regenSlot.text = "Sign in to use the live backend. Nothing was executed."; }
      else messages.push({ role: "assistant", kind: "auth",
        text: "Sign in to use the live backend. Nothing was executed." });
      render();
      return true;
    }
    const slot = regenSlot || { role: "assistant", text: "", status: "working",
      statusText: "Thinking...", meta: null };
    if (regenSlot) {
      slot.versions = [...(slot.versions?.length ? slot.versions
        : [{ version: 1, content: slot.text,
            provider: slot.meta?.provider || null,
            model: slot.meta?.model || null }])];
      slot.versionIndex = slot.versions.length - 1;
      slot.text = ""; slot.status = "working";
      slot.statusText = "Regenerating..."; slot.kind = undefined;
    } else messages.push(slot);
    render();
    const finish = r => {
      slot.text = r.text || r.reply || slot.text ||
        (r.plan?.note ? `Paused: ${r.plan.note}` : "Done.");
      slot.status = "done"; slot.statusText = "";
      slot.meta = { provider: r.provider || null, model: r.servedModel || r.model || null,
        latencyMs: r.latencyMs ?? r.totalLatencyMs ?? null,
        attempts: Array.isArray(r.attempts) ? r.attempts : [],
        cached: Boolean(r.cached), sync: r.sync || null, usage: r.usage || null, skills: r.skills || [], timing: r.timing || null };
      if (r.messageId) slot.id = r.messageId;
      if (Array.isArray(r.versions) && r.versions.length) {
        slot.versions = r.versions;
        slot.versionIndex = r.versions.length - 1;
      } else if (regenSlot && slot.text) {
        slot.versions = [...slot.versions,
          { version: slot.versions.length + 1, content: slot.text,
            provider: slot.meta.provider, model: slot.meta.model }];
        slot.versionIndex = slot.versions.length - 1;
      }
    };
    try {
      if (onlyImage) {
        finish(await vision({ imageDataUrl: attachments[0].imageDataUrl,
          prompt: clean || DEFAULT_IMAGE_PROMPT, forceVision: true }));
      } else if (opts.stream !== false && !opts.deep && chatStream) {
        // Real SSE deltas from the Worker; status events surface 429
        // failover ("Switching to groq...") instead of hiding it.
        let lastRender = 0, renderTimer = null;
        const renderSoon = () => { // coalesce token renders (full
          // markdown re-render per token janks mobile streaming)
          const now = Date.now();
          if (now - lastRender >= 50) { lastRender = now; render(); return; }
          if (!renderTimer) renderTimer = setTimeout(() => {
            renderTimer = null; lastRender = Date.now(); render(); }, 50);
        };
        const r = await chatStream(clean, { ...opts,
          onDelta: d => { slot.text += d; slot.statusText = ""; renderSoon(); },
          onStatus: st => { slot.statusText = st; render(); },
          onStage: st => { if (!slot.text) slot.statusText = st; render(); } });
        if (renderTimer) clearTimeout(renderTimer);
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
        slot.text = `${attachments.length ? "File request" : "Live request"} failed: ${e.message}. Nothing was charged; Rs 0 guard stays on.`;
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
        `<pre><code>${highlightCode(buf.join("\n"))}</code></pre></div>`);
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

// Lightweight syntax highlighting over already-escaped code. Tokens are
// wrapped in spans; no raw HTML from the model can survive escapeHtml.
export function highlightCode(escaped) {
  return escaped.replace(
    /(\/\/[^\n]*|#[^\n]*)|(&quot;[^&]*?&quot;|'[^'\n]*')|\b(const|let|var|function|return|if|else|for|while|class|import|from|export|new|await|async|def|print|True|False|None|null|true|false)\b|\b(\d+(?:\.\d+)?)\b/g,
    (m, comment, str, kw, num) => comment ? `<span class="tok-c">${m}</span>`
      : str ? `<span class="tok-s">${m}</span>`
      : kw ? `<span class="tok-k">${m}</span>`
      : `<span class="tok-n">${m}</span>`);
}

// Quota reset countdown for windows we can compute honestly. Unknown
// windows return null; the UI then shows the documented reset text only.
export function quotaResetIn(quotaReset, now = new Date()) {
  const text = String(quotaReset || "").toLowerCase();
  let target = null;
  if (/00:00 utc|midnight utc|daily \(utc\)/.test(text))
    target = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  else if (/1st of month|monthly/.test(text))
    target = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  else if (/midnight pacific/.test(text)) {
    // Pacific midnight is 07:00 or 08:00 UTC depending on DST; use the
    // Intl-resolved offset for today rather than guessing.
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles",
      hour: "numeric", hourCycle: "h23" }).formatToParts(now);
    const hourPT = Number(parts.find(x => x.type === "hour")?.value || 0);
    const offsetH = ((now.getUTCHours() - hourPT) + 24) % 24;
    target = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(),
      offsetH) + (hourPT === 0 ? 86400000 : 0);
    if (target <= now.getTime()) target += 86400000;
  }
  if (!target) return null;
  const ms = target - now.getTime();
  if (ms <= 0) return null;
  const d = Math.floor(ms / 86400000), h = Math.floor(ms % 86400000 / 3600000),
    m = Math.floor(ms % 3600000 / 60000);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
}

// ---- Thread-keyed conversation store (volatile RAM only) ----
// Transcripts are keyed by threadId so switching threads can never show
// another thread's messages. Zero-local: never persisted to web storage
// or IndexedDB; live backend conversations merge in by id and the
// durable copy is the encrypted Drive bundle (DRIVE_CHAT_STORAGE.md).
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
        pinned: false, archived: false, target: "chat", mode: "inline", workspaceState: null };
      threads.set(id, t);
      return t;
    },
    upsert(t) {
      const prev = threads.get(t.id);
      // Preserve the exact messages array identity when either side is
      // empty: an in-flight sender holds a reference to that array, and
      // swapping in a fresh [] orphaned the optimistic user/assistant
      // bubbles (the mobile "hi" thread rendered empty). A non-empty
      // incoming transcript still wins over a shorter local one.
      const messages = t.messages?.length
        ? (prev?.messages?.length > t.messages.length ? prev.messages : t.messages)
        : (prev?.messages?.length ? prev.messages : (t.messages || prev?.messages || []));
      const merged = { messages: [], pinned: false, archived: false, ...prev, ...t,
        messages };
      threads.set(t.id, merged);
      return merged;
    },
    touch(id, now = Date.now()) { const t = threads.get(id); if (t) t.updatedAt = now; },
    remove: id => threads.delete(id),
    clear() { for (const t of threads.values()) t.messages.length = 0; threads.clear(); }
  };
}

// Single-source derived numbers (approval counts, expense totals) so
// headers and lists can never disagree.
export const approvalCount = tasks => tasks.filter(t => t.group === "approval").length;
export const sumExpenses = items => items.reduce((s, [, amount]) => s + amount, 0);
export const formatRs = n => "Rs " + n.toLocaleString("en-IN");

// ---- Composer routing: side panel defaults to Browser task ----
// In the frozen thin-shell side panel the composer sits next to the
// owner's active tab, so a prompt there means "do this on this page"
// unless he explicitly chose chat (mode pill cleared / "chat:" prefix).
// Outside the side panel nothing changes: plain chat stays plain chat,
// even for page-referring words, unless Browser task was picked.
export const isSidepanelSearch = search =>
  new URLSearchParams(String(search || "")).get("mode") === "sidepanel";
const PAGE_INTENT_RE = /\b(title|heading|headline|this page|the page|current page|active tab|this tab|scroll|click|tap|press|open|read|summarise|summarize|what('s| is) on|page par|is page|heading batao|title batao)\b/i;
export const hasPageIntent = text => PAGE_INTENT_RE.test(String(text || ""));
const BROWSER_INTENT_RE = /^(?:please\s+)?(?:open|go to|visit|navigate to|click|tap|press|scroll|type|fill|select|submit|check|show|read|summarise|summarize)\b|\b(?:this page|the page|current page|active tab|this tab|open tabs?|title of the page|page title|scroll down|scroll up|click search)\b/i;
export const hasBrowserIntent = text => BROWSER_INTENT_RE.test(String(text || "").trim());
export function browserChatContext({ sidepanel = false, browserView = false,
  driverConnected = false, activeTab = null, attachedTabs = [],
  contextOn = true } = {}) {
  const blocked = /\[blocked|bitwarden|bank|payment|checkout|paypal|wallet/i
    .test(String(activeTab?.title || "") + " " + String(activeTab?.url || ""));
  return { sidepanel: Boolean(sidepanel), browserView: Boolean(browserView),
    driverConnected: Boolean(driverConnected || sidepanel || activeTab),
    attachedTabs: (contextOn ? attachedTabs : []).slice(0, 8).map(t => ({
      tabId: t.tabId ?? null, title: String(t.title || "").slice(0, 160),
      url: /\[blocked|bitwarden|bank|payment/i.test(String(t.url || ""))
        ? "[blocked]" : String(t.url || "").slice(0, 400) })),
    activeTab: !contextOn ? null : activeTab ? (blocked
      ? { title: "[blocked - human takeover]", url: "[blocked]" }
      : { tabId: activeTab.tabId ?? null,
          title: String(activeTab.title || "").slice(0, 160),
          url: String(activeTab.url || "").slice(0, 400) }) : null };
}
// Deterministic open-goal plan (phone, no driver): known site or https
// URL + open intent -> executes automatically inside NEXUS (cloud
// fetch/preview/search), result in chat, no tap required. External
// link is secondary only. Mirrors src/device/android.js sites.
const OPEN_SITES = { wikipedia: "https://en.wikipedia.org/",
  youtube: "https://www.youtube.com/", google: "https://www.google.com/",
  github: "https://github.com/", chatgpt: "https://chatgpt.com/",
  linkedin: "https://www.linkedin.com/",
  instagram: "https://www.instagram.com/", x: "https://x.com/",
  twitter: "https://x.com/", reddit: "https://www.reddit.com/",
  amazon: "https://www.amazon.in/", flipkart: "https://www.flipkart.com/",
  maps: "https://www.google.com/maps", spotify: "https://open.spotify.com/" };
export function openLinkPlan(text) {
  const g = String(text || "").trim();
  if (!/\b(open|kholo|khol|visit|go to|launch|chalu|search|dhundho|dhoondo)\b/i.test(g))
    return null;
  const names = Object.keys(OPEN_SITES).join("|");
  let m = g.match(new RegExp(`\\b(${names})\\b[^.]*\\b(?:par|pe|mein|me)\\s+(.+?)\\s+(?:search|dhundho|dhoondo)(?:\\s+karo)?\\b`, "i"))
    || g.match(/(?:open\s+)?(youtube|google|github|wikipedia|reddit|amazon|flipkart|maps|spotify)(?:\s+and)?\s+(?:search|find)\s+(.+)/i)
    || g.match(/search\s+(.+?)\s+on\s+(youtube|google|github|wikipedia|reddit|amazon|flipkart|maps|spotify)/i);
  let url = null;
  if (m) {
    const site = (OPEN_SITES[(m[1]||"").toLowerCase()] ? m[1] : m[2]).toLowerCase();
    const q = encodeURIComponent((OPEN_SITES[(m[1]||"").toLowerCase()] ? m[2] : m[1]).trim());
    url = site === "youtube" ? "https://www.youtube.com/results?search_query=" + q
      : site === "github" ? "https://github.com/search?q=" + q
      : site === "wikipedia" ? "https://en.wikipedia.org/wiki/Special:Search?search=" + q
      : site === "reddit" ? "https://www.reddit.com/search/?q=" + q
      : site === "amazon" ? "https://www.amazon.in/s?k=" + q
      : site === "flipkart" ? "https://www.flipkart.com/search?q=" + q
      : site === "maps" ? "https://www.google.com/maps/search/" + q
      : site === "spotify" ? "https://open.spotify.com/search/" + q
      : "https://www.google.com/search?q=" + q;
  } else {
    const direct = (g.match(/https:\/\/[^\s)]+/) || [])[0];
    if (direct) { try { url = new URL(direct).href; } catch {} }
    if (!url) {
      m = g.match(new RegExp(`^(?:kholo|khol|open karo|chalu karo|open|go to|visit|launch)\\s+(${names})\\b`, "i"))
        || g.match(new RegExp(`\\b(${names})\\b\\s+(?:kholo|khol|open karo|chalu karo|khol do|kholo na)\\b`, "i"));
      if (m) url = OPEN_SITES[m[1].toLowerCase()];
    }
    if (!url) {
      // "open youtube in browser" / "browser me youtube kholo" /
      // "youtube ko browser me kholo": browser word + open intent +
      // known site anywhere -> in-app live browser auto execution.
      m = g.match(new RegExp(`\\b(${names})\\b`, "i"));
      if (m && /\bbrowser\b/i.test(g) &&
          /\b(open|kholo|khol|visit|go to|launch|chalu)\b/i.test(g))
        url = OPEN_SITES[m[1].toLowerCase()];
    }
    if (!url) {
      m = g.match(/\b([a-z0-9-]+\.[a-z]{2,})\b\s*(?:kholo|khol|open karo)?\b/i);
      if (m && /\b(open|kholo|khol|visit|go to|launch)\b/i.test(g))
        url = "https://" + m[1].toLowerCase() + "/";
    }
  }
  if (!url) return null;
  let host = url;
  try { host = new URL(url).hostname.replace(/^www\./, ""); } catch {}
  const name = ({en:"wikipedia",www:"site"})[host.split(".")[0]] || host.split(".")[0];
  const isSearch = /[?&](search|search_query|q)=/.test(url) ||
    /Special:Search/.test(url);
  return { url, label: "Open " + name.charAt(0).toUpperCase() +
    name.slice(1) + " \u2197", search: isSearch };
}
export function routeComposerPrompt({ text, sidepanel = false,
  browserView = false, driverConnected = false,
  explicitMode = null } = {}) {
  const raw = String(text || "").trim();
  const chatPrefix = raw.match(/^(?:chat|just chat)\s*:\s*/i);
  if (chatPrefix) return { route: "chat", goal: raw.slice(chatPrefix[0].length),
    reason: "explicit-chat-prefix" };
  const browserPrefix = raw.match(/^browser task\s*:\s*/i);
  if (browserPrefix) return { route: "browser",
    goal: raw.slice(browserPrefix[0].length), reason: "explicit-browser-prefix" };
  // Browser intent in the side panel / browser stage always dispatches
  // to the connected Driver, even if the mode pill was cleared earlier.
  // Only an explicit "chat:" prefix keeps it in plain chat.
  // Direct open/search: instant link card / cloud read, NEVER stage or
  // list_tabs, even if browser view is open or a stale activeTab exists.
  // Sidepanel (real driver beside tab) keeps native browser route.
  if (!sidepanel) {
    const plan = openLinkPlan(raw);
    if (plan) return { route: "cloud_open",
      goal: raw, openLink: plan, reason: "in-app-auto-execution" };
  }
  if ((sidepanel || browserView || driverConnected) && hasBrowserIntent(raw))
    return { route: "browser", goal: raw,
      reason: sidepanel ? "sidepanel-browser-intent" : "browser-view-intent" };
  if (explicitMode === "chat") return { route: "chat", goal: raw,
    reason: "explicit-chat" };
  if (explicitMode === "browser") return { route: "browser", goal: raw,
    reason: "explicit-browser" };
  if (sidepanel) return { route: "browser", goal: raw,
    reason: hasPageIntent(raw) ? "sidepanel-page-intent" : "sidepanel-default" };
  return { route: "chat", goal: raw, reason: "normal-chat" };
}
// Deterministic answer from a read_tab snapshot for title/heading asks:
// no model call, the observed page data is the answer.
export function browserSnapshotAnswer(goal, snap) {
  if (!snap || typeof snap !== "object") return null;
  const g = String(goal || "").toLowerCase();
  const title = String(snap.title || "").trim();
  const headings = Array.isArray(snap.headings) ? snap.headings.filter(Boolean) : [];
  if (/\btitle\b/.test(g) && title)
    return `Page title: ${title}` + (snap.url ? `\n${snap.url}` : "");
  if (/\b(heading|headline)\b/.test(g) && (headings[0] || title))
    return `Main heading: ${headings[0] || title}` +
      (snap.url ? `\n${snap.url}` : "");
  return null;
}
// Compact control chip above the side-panel composer (Claude-style):
// grant leases the active tab for browser tasks, release gives it back.
// Pure state -> label mapping so render/grant/release are testable.
export function tabLeaseChip({ sidepanel = false, activeTab = null,
  leasedTab = null } = {}) {
  if (!sidepanel) return { visible: false, label: "", action: null };
  const title = String((leasedTab || activeTab)?.title || "this tab")
    .slice(0, 48);
  if (leasedTab) return { visible: true, action: "release",
    label: "NEXUS can use this tab", title, button: "Stop" };
  return { visible: true, action: "grant",
    label: "Let NEXUS control this tab", title, button: "Allow" };
}

// 2-lane browser execution: Lane1 fast-fetch/open, Lane2 interactive.
export function browserLane(text) {
  const g = String(text || "").trim();
  const plan = openLinkPlan(g);
  if (plan && !plan.search) return { lane: "1A", plan };
  if (plan?.search || /\b(search|read|find|summarise|summarize|batao|what is|who is)\b/i.test(g))
    return { lane: "1B", plan };
  if (/\b(click|tap|fill|type|scroll|book|log ?in|submit|select|press|control)\b/i.test(g))
    return { lane: "2", plan: null };
  return { lane: "1B", plan };
}

// YouTube inline player helpers: strict 11-char id, nocookie embed only.
export const youtubeVideoId = url => {
  const m = String(url || "").match(/(?:youtube\.com\/(?:watch\?[^#]*v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/);
  return m && /^[A-Za-z0-9_-]{11}$/.test(m[1]) ? m[1] : null;
};
export function youtubeVideosFrom(sources = [], text = "") {
  const seen = new Set(), out = [];
  const add = (url, title = "") => { const id = youtubeVideoId(url);
    if (!id || seen.has(id)) return; seen.add(id);
    out.push({ videoId: id, title: String(title || "YouTube video").slice(0, 160),
      url: "https://www.youtube.com/watch?v=" + id,
      embedUrl: "https://www.youtube-nocookie.com/embed/" + id }); };
  for (const x of sources || []) add(x?.url, x?.title);
  for (const u of String(text || "").match(/https?:\/\/[^\s)\]]+/g) || []) add(u);
  return out.slice(0, 6);
}
