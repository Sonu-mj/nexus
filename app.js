import { getWorkspace, registerWorkspace, MODES } from "./registry.js";
// Startup: shell workspaces register immediately so the composer is
// usable at first paint; the heavy workspace renderers (workspaces.js,
// ~81KB + qr.js) lazy-load on first workspace open / idle prefetch.
registerWorkspace({ id: "home", label: "Home", defaultMode: "inline",
  description: "New chat hero (shell-owned)", render(el) { el.innerHTML = ""; } });
registerWorkspace({ id: "chat", label: "Conversation", defaultMode: "inline",
  description: "Conversation thread (shell-owned)", render(el) { el.innerHTML = ""; } });
const WORKSPACE_MODES = { home: "inline", chat: "inline", files: "split",
  browser: "split", dev: "split", research: "split", activity: "split",
  memory: "split", engine: "full" };
const knownWorkspace = id => Boolean(WORKSPACE_MODES[id]);
const workspaceMode = id => getWorkspace(id)?.defaultMode || WORKSPACE_MODES[id] || "inline";
let workspacesPromise = null;
function ensureWorkspaces() {
  if (!workspacesPromise) workspacesPromise = import("./workspaces.js")
    .catch(err => { workspacesPromise = null; throw err; });
  return workspacesPromise;
}
const idle = (fn, timeout = 2000) => ("requestIdleCallback" in window
  ? requestIdleCallback(fn, { timeout }) : setTimeout(fn, Math.min(timeout, 1200)));
import { api, live, login, logout, hasSession, connectBrain, enablePush, disablePush, currentPushEndpoint, pushSupported, pairRedeem, probeSession, ensureSession, sessionState, onSessionState, clearRamSession, setPairCode, getPairCode, clearPairCode } from "./api.js";
import { wipeLegacyChatStorage, syncBadgeLabel } from "./chat-storage-client.js";
import { createSender, renderMarkdown, escapeHtml, createThreadStore,
  titleFromPrompt, groupLabel, validateAttachment, readImageDataUrl,
  quotaResetIn } from "./companion-core.js";
import { icon } from "./icons.js";
import { validateFileMeta, extractFileText, kindOf, formatBytes,
  MAX_ATTACHMENTS } from "./file-parser.js";

const $ = s => document.querySelector(s);
const params = new URLSearchParams(location.search);
// Zero-local chat: wipe legacy chat/session keys + nexus IndexedDB,
// then keep threads in volatile RAM only. Backend history loads after
// the session probe; durable copy is the encrypted Drive bundle.
wipeLegacyChatStorage({ local: window.localStorage,
  session: window.sessionStorage, indexedDBRef: window.indexedDB });
const threads = createThreadStore([]);
let activeThreadId = threads.create("New chat").id;
// Temporary / incognito thread: memory only, never persisted, never
// given a backend conversation id.
let incognitoThread = null, preIncognitoId = null;
const activeThread = () => incognitoThread || threads.get(activeThreadId);
// Sync badge: honest backend state only (Synced to Drive / Syncing /
// Queued / Not synced). Refreshed after send/mutation/brain events.
function renderSyncBadge() {
  const el = document.querySelector("#syncBadge");
  if (!el) return;
  const t = incognitoThread ? null : threads.get(activeThreadId);
  const auth = sessionState();
  el.textContent = incognitoThread ? "Not saved"
    : auth === "checking" ? "Checking session"
    : auth === "unknown" ? "Session unknown"
    : !hasSession() ? "Not synced"
    : t?.sync ? syncBadgeLabel(t.sync) : "Ready to sync";
  el.dataset.state = incognitoThread ? "not_synced"
    : auth === "checking" || auth === "unknown" ? "checking"
    : !hasSession() ? "not_synced"
    : (t?.sync?.status || "ready");
}
let syncPollTimer = null, syncRefreshInFlight = null;
function refreshSyncBadge() {
  if (syncRefreshInFlight) return syncRefreshInFlight;
  syncRefreshInFlight = refreshSyncBadgeOnce()
    .finally(() => { syncRefreshInFlight = null; });
  return syncRefreshInFlight;
}
async function refreshSyncBadgeOnce() {
  renderSyncBadge();
  if (!hasSession()) return;
  try {
    const st = await live.chatStorageStatus();
    for (const row of st.conversations || []) {
      const t = threads.get(row.id);
      if (t) t.sync = row.sync;
    }
    renderSyncBadge(); renderRailHistory();
  } catch { /* badge keeps last honest backend state */ }
}
function pollSyncBadge() {
  // Background only: one refresh, then keep polling solely while a
  // thread is genuinely queued/syncing (never a permanent boot timer).
  refreshSyncBadge().then(() => {
    clearTimeout(syncPollTimer);
    const busy = threads.list().some(t =>
      ["queued", "syncing"].includes(t.sync?.status));
    if (busy && hasSession())
      syncPollTimer = setTimeout(pollSyncBadge, 4000);
  });
}

const state = {
  view: knownWorkspace(params.get("view")) ? params.get("view") : "home",
  mode: MODES.includes(params.get("mode")) ? params.get("mode") : null,
  conversationVisible: true,
  engineTab: params.get("tab") || "overview",
  composerMode: null,
  deepMode: false,
  running: 0,
  model: { provider: "", model: "", label: "Auto", tier: "Best Free" }
};
if (!state.mode) state.mode = workspaceMode(state.view);
state.conversationVisible = state.mode !== "full";
if (state.view === "chat" && !activeThread().messages.length) state.view = "home";

const shell = $("#shell"), workspaceSlot = $("#workspaceSlot"),
  heroSlot = $("#heroSlot"), threadCol = $("#threadCol"),
  messagesEl = $("#messages"), fab = $("#conversationFab"), toastEl = $("#toast");
let toastTimer = null;
function toast(text) {
  toastEl.textContent = text; toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 4200);
}

// ---- Shared composer: one node, moved home -> chat -> split ----
const composer = $("#composerTemplate").content.firstElementChild.cloneNode(true);
const composerInput = composer.querySelector("textarea");
const actionBtn = composer.querySelector("[data-action]");
const noteEl = composer.querySelector("[data-note]");
const fileInputs = { image: composer.querySelector("[data-file-image]"),
  doc: composer.querySelector("[data-file-doc]"),
  zip: composer.querySelector("[data-file-zip]") };
// Pending attachments live in volatile RAM only. Nothing file-related is
// written to localStorage/sessionStorage/IndexedDB, ever.
let pendingAttachments = [];
composer.querySelector("[data-plus]").innerHTML = icon("plus", 20);

const attribution = m => {
  if (m.role !== "assistant" || !m.meta?.provider) return "";
  const parts = [m.meta.provider, m.meta.model,
    m.meta.latencyMs != null ? `${m.meta.latencyMs}ms` : null,
    m.meta.cached ? "cached" : null, m.meta.skills?.length ? "Skills: " + m.meta.skills.join(",") : null].filter(Boolean);
  const failed = (m.meta.attempts || []).filter(a => a.status === "rate_limited" || a.status === "error");
  const fb = failed.length ? `Fallback: ${failed.map(a => a.provider).join(" -> ")} -> ${m.meta.provider}` : "";
  return `<div class="msg-meta">${escapeHtml(parts.join(" · "))}${fb ? ` · ${escapeHtml(fb)}` : ""}</div>`;
};

const mapBackendMessage = m => ({ id: m.id || null, role: m.role, text: m.content,
  meta: m.role === "assistant" && m.provider ? { provider: m.provider, model: m.model, latencyMs: null, attempts: [], usage: m.usage || null } : null, usage: m.usage || null });
function renderMessages(stick = false) {
  if (hasSession()) {
    for (const t of threads.list())
      t.messages = t.messages.filter(m => m.kind !== "auth");
  }
  const nearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 140;
  const msgs = activeThread().messages;
  $("#topbarTitle").textContent = state.view === "home" ? "NEXUS" : (activeThread().title || "NEXUS");
  messagesEl.innerHTML = (msgs.length ? "" :
    `<div class="thread-empty">Your conversation stays here while the workspace works beside it.</div>`) +
    msgs.map((m, i) => {
    if (m.kind === "auth") return `<div class="msg alert" role="alert">
      ${icon("alert", 18)}<div><strong>Sign in needed</strong><p>${escapeHtml(m.text)}</p>
      <button type="button" class="primary-btn" data-signin>Sign in</button></div></div>`;
    const body = m.role === "assistant"
      ? (m.text ? renderMarkdown(m.text) : `<span class="shimmer" aria-label="Working"></span>`) +
        (m.statusText ? `<div class="msg-status"><span class="status-chip">${escapeHtml(m.statusText)}</span></div>` : "") +
        ((m.meta?.usage || m.usage) ? `<div class="msg-usage fine">${escapeHtml(m.meta?.model || m.model || "")} ${m.meta?.latencyMs ? Math.round(m.meta.latencyMs) + "ms - " : ""}${(m.meta?.usage || m.usage).inputTokens} in - ${(m.meta?.usage || m.usage).outputTokens} out${(m.meta?.usage || m.usage).accuracy === "estimated" ? " ~est" : ""}</div>` : "")
      : escapeHtml(m.text).replace(/\n/g, "<br>");
    const actions = m.status === "working" ? "" : `<div class="msg-actions">
      <button type="button" data-msg-action="copy" data-i="${i}" aria-label="Copy message">${icon("copy", 15)} Copy</button>
      ${m.role === "assistant" ? `<button type="button" data-msg-action="regenerate" data-i="${i}">${icon("refresh", 15)} Regenerate</button>
      <button type="button" data-msg-action="teach" data-i="${i}">Teach</button>
      <button type="button" data-msg-action="fix" data-i="${i}">Fix</button>` : ""}
      ${m.teachOpen ? `<form class="memory-edit" data-teach-form="${i}">
        <label class="fine">Ideal reply
          <textarea name="ideal" rows="3">${escapeHtml(m.teachDraft ?? m.text)}</textarea></label>
        <label class="fine">Lesson (optional, 1 line)
          <input name="lesson" maxlength="300" placeholder="What should NEXUS learn?"></label>
        <button class="primary-btn" type="submit">Save golden example</button>
        <button class="quiet-btn" type="button" data-teach-cancel="${i}">Cancel</button>
      </form>` : ""}
      ${m.versions?.length > 1 ? `<span class="version-toggle">
        <button type="button" data-version="-1" data-i="${i}" aria-label="Previous version">&lt;</button>
        <span>${(m.versionIndex ?? m.versions.length - 1) + 1}/${m.versions.length}</span>
        <button type="button" data-version="1" data-i="${i}" aria-label="Next version">&gt;</button></span>` : ""}
      ${m.role === "user" ? `<button type="button" data-msg-action="edit" data-i="${i}">${icon("edit", 15)} Edit prompt</button>` : ""}
    </div>`;
    return `<div class="msg ${m.role}"><div class="msg-body">${body}</div>${attribution(m)}${actions}</div>`;
  }).join("");
  // Sign in goes straight to Providers & Settings (Engine Room gate).
  messagesEl.querySelectorAll("[data-signin]").forEach(b => b.onclick = () => ctx.open("engine"));
  messagesEl.querySelectorAll("[data-copy-code]").forEach(b => b.onclick = async () => {
    const code = b.closest(".code-block")?.querySelector("code")?.textContent || "";
    try { await navigator.clipboard.writeText(code); b.textContent = "Copied"; }
    catch { toast("Copy failed in this browser."); }
    setTimeout(() => { b.textContent = "Copy code"; }, 1600);
  });
  messagesEl.querySelectorAll("[data-msg-action]").forEach(b => b.onclick = async () => {
    const i = Number(b.dataset.i), m = msgs[i];
    if (b.dataset.msgAction === "copy") {
      try { await navigator.clipboard.writeText(m.text); toast("Copied.");
        if (m.role === "assistant" && hasSession())
          live.feedbackSignal({ type: "copy", reply: m.text }).catch(() => {});
      } catch { toast("Copy failed in this browser."); }
    }
    if (b.dataset.msgAction === "edit") {
      pendingEditOriginal = m.text; prefillComposer(m.text);
    }
    if (b.dataset.msgAction === "regenerate") regenerateMessage(i);
    if (b.dataset.msgAction === "teach" || b.dataset.msgAction === "fix") {
      const prevUser = [...msgs.slice(0, i)].reverse()
        .find(x => x.role === "user");
      if (!hasSession()) { toast("Sign in first to teach NEXUS."); return; }
      if (b.dataset.msgAction === "teach") {
        try {
          await live.saveGolden({ prompt: prevUser?.text || "",
            idealReply: m.text, source: "teach" });
          toast("Saved as ideal golden example.");
        } catch (e) { toast("Teach failed: " + e.message); }
      } else {
        m.teachOpen = true; m.teachDraft = m.text; renderMessages();
      }
    }
  });
  messagesEl.querySelectorAll("[data-version]").forEach(b => b.onclick = () => {
    const m = msgs[Number(b.dataset.i)];
    if (!m?.versions?.length) return;
    const next = Math.max(0, Math.min(m.versions.length - 1,
      (m.versionIndex ?? m.versions.length - 1) + Number(b.dataset.version)));
    m.versionIndex = next;
    m.text = m.versions[next].content;
    if (m.versions[next].provider)
      m.meta = { ...(m.meta || {}), provider: m.versions[next].provider,
        model: m.versions[next].model };
    renderMessages();
  });
  messagesEl.querySelectorAll("[data-teach-cancel]").forEach(b =>
    b.onclick = () => { msgs[Number(b.dataset.teachCancel)].teachOpen = false;
      renderMessages(); });
  messagesEl.querySelectorAll("[data-teach-form]").forEach(form =>
    form.onsubmit = async e => {
      e.preventDefault();
      const i = Number(form.dataset.teachForm), m = msgs[i];
      const prevUser = [...msgs.slice(0, i)].reverse()
        .find(x => x.role === "user");
      try {
        await live.saveGolden({ prompt: prevUser?.text || "",
          idealReply: form.ideal.value, rejectedReply: m.text,
          failureLesson: form.lesson.value, source: "fix" });
        m.teachOpen = false; toast("Golden example saved. Drive sync queued.");
      } catch (err) { toast("Save failed: " + err.message); }
      renderMessages();
    });
  if (stick || nearBottom) messagesEl.scrollTop = messagesEl.scrollHeight;
  updateScrollBottom();
  updateActionButton();
}
const scrollBottomBtn = $("#scrollBottom");
scrollBottomBtn.innerHTML = icon("arrowDown", 18);
function updateScrollBottom() {
  const far = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight > 240;
  scrollBottomBtn.hidden = !far || state.view === "home";
}
let loadingOlder = false;
messagesEl.addEventListener("scroll", async () => {
  updateScrollBottom();
  const t = activeThread();
  if (loadingOlder || messagesEl.scrollTop > 40 || !t?.nextCursor ||
      !t.liveId || !hasSession() || incognitoThread) return;
  loadingOlder = true;
  const prevHeight = messagesEl.scrollHeight;
  try {
    const data = await live.conversation(t.liveId,
      { limit: 30, before: t.nextCursor });
    const older = (data.messages || []).map(mapBackendMessage);
    t.messages = [...older, ...t.messages];
    t.nextCursor = data.nextCursor || null;
    if (data.sync) t.sync = data.sync;
    renderMessages(); renderSyncBadge();
    messagesEl.scrollTop = messagesEl.scrollHeight - prevHeight;
  } catch { toast("Could not load older messages from the backend."); }
  loadingOlder = false;
});
scrollBottomBtn.onclick = () => { messagesEl.scrollTop = messagesEl.scrollHeight; updateScrollBottom(); };

// Per-request reply slots (companion-core): concurrent sends completing
// out of order can never overwrite each other.
let abortCurrent = null;
let pendingEditOriginal = null;
async function send(text, attachment = null) {
  await ensureSession(); // never emit Sign in needed while boot probe runs
  let thread = activeThread();
  const clean = String(text || "").trim();
  const attachments = Array.isArray(attachment) ? attachment
    : attachment ? [attachment] : [];
  if ((clean || attachments.length) && thread.messages.every(m => m.role !== "user"))
    thread.title = titleFromPrompt(clean || attachments[0].name);
  if (state.view === "home") { state.view = "chat"; state.mode = "inline"; render(); }
  threads.touch(thread.id); renderRailHistory();
  const ctrl = new AbortController();
  abortCurrent = ctrl;
  state.running++; updateActionButton();
  try {
    if (hasSession() && !thread.liveId && !incognitoThread) {
      try {
        const created = await live.createConversation(thread.title);
        thread.liveId = created.conversation?.id || null;
        thread.sync = created.sync || { status: "queued", label: "Queued" };
        if (thread.liveId && thread.id !== thread.liveId) {
          // Re-key the RAM thread to its backend id (still RAM only).
          threads.remove(thread.id);
          thread.id = thread.liveId;
          // Adopt the store's merged object so the sender, the rail and
          // renderMessages all read the SAME thread + messages array.
          thread = threads.upsert(thread);
          if (!incognitoThread) activeThreadId = thread.id;
        }
      } catch { /* local thread still works; backend sync retried next send */ }
    }
    if (hasSession() && thread.liveId)
      for (const a of attachments)
        if (a.fileId) live.linkFile(a.fileId, thread.liveId).catch(() => {});
    const sender = createSender({ messages: thread.messages, chat: live.chat,
      chatStream: live.chatStream, vision: live.vision, hasSession,
      render: () => { renderMessages(true); } });
    const editSignal = pendingEditOriginal && clean &&
      pendingEditOriginal.trim() !== clean
      ? { original: pendingEditOriginal, edited: clean } : undefined;
    pendingEditOriginal = null;
    return await sender(text, attachments, {
      deep: state.deepMode || undefined,
      mode: state.deepMode ? "apex" : undefined,
      editSignal,
      fileIds: attachments.map(a => a.fileId).filter(Boolean),
      attachments: attachments.filter(a => !a.imageDataUrl).map(a => ({
        fileId: a.fileId || undefined, name: a.name, type: a.type,
        text: a.text || undefined, pdfBase64: a.pdfBase64 || undefined })),
      provider: state.model.provider || undefined,
      model: state.model.model || undefined,
      conversationId: incognitoThread ? undefined : (thread.liveId || undefined),
      messages: [...thread.messages.filter(m => m.text && m.status !== "working")
        .slice(-29).map(m => ({ role: m.role, content: m.text })),
        ...(clean ? [{ role: "user", content: clean }] : [])],
      signal: ctrl.signal });
  } finally {
    state.running = Math.max(0, state.running - 1);
    if (abortCurrent === ctrl) abortCurrent = null;
    thread = threads.get(thread.id) || thread;
    thread.loaded = true;
    threads.touch(thread.id);
    const lastMeta = [...thread.messages].reverse()
      .find(m => m.meta?.sync)?.meta;
    if (lastMeta?.sync) thread.sync = lastMeta.sync;
    renderMessages(true); renderRailHistory(); pollSyncBadge();
  }
}

// Regenerate replaces the assistant reply in place (version toggle
// keeps the old one). Never re-sends the user bubble as a new message.
async function regenerateMessage(i) {
  await ensureSession();
  const thread = activeThread();
  const slot = thread.messages[i];
  if (!slot || slot.role !== "assistant" || slot.status === "working") return;
  const prevUser = [...thread.messages.slice(0, i)].reverse()
    .find(x => x.role === "user");
  if (!prevUser) return;
  const ctrl = new AbortController();
  abortCurrent = ctrl;
  state.running++; updateActionButton();
  try {
    const sender = createSender({ messages: thread.messages, chat: live.chat,
      chatStream: live.chatStream, vision: live.vision, hasSession,
      render: () => { renderMessages(true); } });
    const upto = thread.messages.slice(0, i)
      .filter(m => m.text && m.status !== "working");
    return await sender(prevUser.text, [], {
      regenerate: true, skipCache: true, regenerateSlot: slot,
      targetMessageId: slot.id || undefined,
      previousReply: slot.text,
      previousProvider: slot.meta?.provider || undefined,
      previousModel: slot.meta?.model || undefined,
      provider: state.model.provider || undefined,
      model: state.model.model || undefined,
      conversationId: incognitoThread ? undefined : (thread.liveId || undefined),
      messages: upto.map(m => ({ role: m.role, content: m.text })),
      signal: ctrl.signal });
  } finally {
    state.running = Math.max(0, state.running - 1);
    if (abortCurrent === ctrl) abortCurrent = null;
    renderMessages(true); pollSyncBadge();
  }
}

// Action button morphs: mic (empty) -> send (text) -> stop (streaming).
function updateActionButton() {
  const hasText = composerInput.value.trim().length > 0 || pendingAttachments.length > 0;
  const stopping = state.running > 0 && !hasText;
  actionBtn.innerHTML = icon(stopping ? "stop" : hasText ? "arrowUp" : "mic", 19);
  actionBtn.classList.toggle("is-send", hasText && !stopping);
  actionBtn.classList.toggle("is-stop", stopping);
  actionBtn.setAttribute("aria-label", stopping ? "Stop" : hasText ? "Send" : "Voice input");
  actionBtn.title = stopping ? "Stop" : hasText ? "Send" : "Voice input";
  composer.classList.toggle("is-multiline",
    composerInput.value.includes("\n") || composerInput.scrollHeight > 52);
}
function autoGrow() {
  composerInput.style.height = "auto";
  composerInput.style.height = Math.min(composerInput.scrollHeight, 144) + "px"; // up to 6 lines
}
function prefillComposer(text, mode = null) {
  composerInput.value = text;
  setComposerMode(mode);
  autoGrow(); updateActionButton(); composerInput.focus();
}
function setComposerMode(mode) {
  state.composerMode = mode;
  const pill = composer.querySelector("[data-mode-pill]");
  pill.hidden = !mode;
  pill.innerHTML = mode ? `${escapeHtml(mode)} <button type="button" aria-label="Clear mode">${icon("x", 13)}</button>` : "";
  syncComposerTop();
  const clear = pill.querySelector("button");
  if (clear) clear.onclick = () => { state.deepMode = false;
    setComposerMode(null); };
}
function syncComposerTop() {
  const top = composer.querySelector(".composer-top");
  top.hidden = composer.querySelector("[data-mode-pill]").hidden &&
    composer.querySelector("[data-attach-chips]").hidden;
}
function renderAttachChips() {
  const wrap = composer.querySelector("[data-attach-chips]");
  wrap.hidden = !pendingAttachments.length;
  wrap.innerHTML = pendingAttachments.map((a, i) => `
    <span class="attach-chip" title="${escapeHtml(a.note || a.status)}">
      ${icon("paperclip", 14)}
      <span class="attach-name">${escapeHtml(a.name)}</span>
      <span class="attach-badge">${escapeHtml((a.kind || "file").toUpperCase())}</span>
      <span class="attach-size">${escapeHtml(formatBytes(a.size || 0))}</span>
      <span class="attach-state">${escapeHtml(a.status)}</span>
      <button type="button" data-remove-attach="${i}" aria-label="Remove ${escapeHtml(a.name)}">${icon("x", 13)}</button>
    </span>`).join("");
  wrap.querySelectorAll("[data-remove-attach]").forEach(b =>
    b.onclick = () => { pendingAttachments.splice(Number(b.dataset.removeAttach), 1);
      renderAttachChips(); syncComposerTop(); updateActionButton(); });
  syncComposerTop(); updateActionButton();
}
const bytesToB64 = (bytes) => {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
};
async function addFiles(fileList) {
  const files = [...(fileList || [])];
  for (const f of files) {
    if (pendingAttachments.length >= MAX_ATTACHMENTS) {
      noteEl.textContent = `Max ${MAX_ATTACHMENTS} attachments per turn.`; break;
    }
    const check = validateFileMeta({ name: f.name, size: f.size });
    if (!check.ok) { noteEl.textContent = check.error; continue; }
    const item = { name: f.name, type: f.type || check.kind, size: f.size,
      kind: check.kind, status: "Reading...", text: null, manifest: null,
      fileId: null, pdfBase64: null, imageDataUrl: null, note: "" };
    pendingAttachments.push(item); renderAttachChips();
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      if (check.kind === "image")
        item.imageDataUrl = await readImageDataUrl(f);
      const extracted = await extractFileText(f.name, bytes);
      item.text = extracted.text; item.manifest = extracted.manifest;
      item.note = extracted.note;
      if (check.kind === "pdf") item.pdfBase64 = bytesToB64(bytes);
      if (hasSession() && !incognitoThread) {
        item.status = "Uploading..."; renderAttachChips();
        const up = await live.uploadFile({ name: f.name, type: item.type,
          contentBase64: bytesToB64(bytes), extractedText: item.text,
          manifest: item.manifest,
          conversationId: activeThread().liveId || undefined });
        item.fileId = up.file?.id || null;
        item.status = up.file?.driveSaved ? "Saved to Drive (encrypted)"
          : "Indexed, Drive pending";
        item.note = up.driveNote || item.note;
      } else {
        item.status = incognitoThread ? "Ready (temporary, not saved)" : "Ready";
      }
    } catch (err) {
      item.status = "Failed";
      item.note = err.message;
      noteEl.textContent = `${f.name}: ${err.message}`;
    }
    renderAttachChips();
  }
  if (pendingAttachments.length)
    noteEl.textContent = "Attachments stay in memory here and are sent only when you press send.";
}
function attachStoredFile(file, extractedText) {
  if (pendingAttachments.length >= MAX_ATTACHMENTS) {
    toast(`Max ${MAX_ATTACHMENTS} attachments per turn.`); return;
  }
  pendingAttachments.push({ name: file.name, type: file.type,
    size: file.sizeBytes, kind: file.kind || kindOf(file.name),
    status: file.driveSaved ? "Saved to Drive (encrypted)" : "Indexed, Drive pending",
    text: extractedText || null, manifest: file.manifest || null,
    fileId: file.id, pdfBase64: null, imageDataUrl: null,
    note: "Re-attached from My Space Files." });
  renderAttachChips();
  toast("Attached " + file.name);
}
composer.addEventListener("submit", async e => {
  e.preventDefault();
  const ready = pendingAttachments.filter(a => a.status !== "Failed" &&
    !a.status.endsWith("..."));
  if (pendingAttachments.some(a => a.status.endsWith("..."))) {
    noteEl.textContent = "Wait for attachments to finish processing."; return;
  }
  const text = composerInput.value;
  if (!text.trim() && !ready.length) return;
  composerInput.value = "";
  pendingAttachments = [];
  renderAttachChips();
  noteEl.textContent = ""; autoGrow(); syncComposerTop(); updateActionButton();
  const mode = state.composerMode;
  if (mode && knownWorkspace(mode)) { ctx.open(mode); }
  send(text, ready);
});
actionBtn.addEventListener("click", () => {
  if (actionBtn.classList.contains("is-stop") && abortCurrent) { abortCurrent.abort(); return; }
  if (actionBtn.classList.contains("is-send")) { composer.requestSubmit(); return; }
  openVoice();
});
composerInput.addEventListener("input", () => { autoGrow(); updateActionButton(); });
composerInput.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); composer.requestSubmit(); }
});
// Plus menu: attach image/file/ZIP or toggle a tool mode (never auto-sends).
const plusBtn = composer.querySelector("[data-plus]");
const plusMenu = composer.querySelector("[data-plus-menu]");
plusBtn.onclick = () => {
  plusMenu.hidden = !plusMenu.hidden;
  plusBtn.setAttribute("aria-expanded", String(!plusMenu.hidden));
};
composer.querySelectorAll("[data-attach]").forEach(b =>
  b.onclick = () => { plusMenu.hidden = true; fileInputs[b.dataset.attach]?.click(); });
composer.querySelector("[data-deep-toggle]")?.addEventListener("click", () => {
  plusMenu.hidden = true;
  state.deepMode = !state.deepMode;
  setComposerMode(state.deepMode ? "APEX" : null);
  noteEl.textContent = state.deepMode
    ? "APEX on: 2 model families + verifier. Uses more free quota."
    : "";
});
composer.querySelectorAll("[data-chip-mode]").forEach(b =>
  b.addEventListener("click", () => {
    plusMenu.hidden = true;
    const mode = b.dataset.chipMode;
    if (state.composerMode === mode) { setComposerMode(null); return; }
    prefillComposer(b.dataset.chipPrompt, mode);
  }));
for (const input of Object.values(fileInputs))
  input.onchange = () => { addFiles(input.files); input.value = ""; };
// Desktop drag-and-drop onto the chat area / composer (RAM only).
for (const target of [composer, messagesEl, shell]) {
  target.addEventListener("dragover", e => {
    if (e.dataTransfer?.types?.includes("Files")) {
      e.preventDefault(); composer.classList.add("is-dragover");
    }
  });
  target.addEventListener("dragleave", () =>
    composer.classList.remove("is-dragover"));
  target.addEventListener("drop", e => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault(); composer.classList.remove("is-dragover");
    addFiles(e.dataTransfer.files);
  });
}
document.addEventListener("click", e => {
  if (!composer.contains(e.target)) { plusMenu.hidden = true; modelMenu.hidden = true; }
});

// Model / routing selector inside the pill.
const modelBtn = composer.querySelector("[data-model-btn]");
const modelMenu = composer.querySelector("[data-model-menu]");
let modelOptions = [];
function renderModelBtn() {
  modelBtn.innerHTML = `<span class="model-name">${escapeHtml(state.model.label)}</span>
    <span class="model-tier">${escapeHtml(state.model.tier)}</span>${icon("chevronDown", 15)}`;
}
function renderModelMenu() {
  const dot = o => o.cooldown ? "is-cooldown" : o.keyConfigured === false ? "is-off" : "is-ok";
  modelMenu.innerHTML = `
    <button type="button" role="option" aria-selected="${!state.model.provider}" data-model="">
      <span class="status-dot is-ok"></span><span><strong>Auto</strong> <small>Best Free</small></span></button>
    ${modelOptions.map(o => `
    <button type="button" role="option" data-model="${escapeHtml(o.provider)}|${escapeHtml(o.model)}"
      aria-selected="${state.model.provider === o.provider && state.model.model === o.model}">
      <span class="status-dot ${dot(o)}"></span>
      <span><strong>${escapeHtml(o.provider)}</strong> <small>${escapeHtml(o.model)}${o.cooldown ? " - cooling down" : ""}</small></span>
    </button>`).join("")}`;
  modelMenu.querySelectorAll("[data-model]").forEach(b => b.onclick = () => {
    const [provider, model] = (b.dataset.model || "").split("|");
    state.model = provider
      ? { provider, model, label: provider, tier: model }
      : { provider: "", model: "", label: "Auto", tier: "Best Free" };
    modelMenu.hidden = true; renderModelBtn(); composerInput.focus();
  });
}
modelBtn.onclick = () => {
  loadModelOptions().then(() => { if (!modelMenu.hidden) renderModelMenu(); });
  renderModelMenu();
  modelMenu.hidden = !modelMenu.hidden;
  modelBtn.setAttribute("aria-expanded", String(!modelMenu.hidden));
};
renderModelBtn();
let modelOptionsPromise = null;
function loadModelOptions() {
  if (modelOptionsPromise) return modelOptionsPromise;
  modelOptionsPromise = loadModelOptionsOnce();
  return modelOptionsPromise;
}
async function loadModelOptionsOnce() {
  try {
    const m = await live.models();
    const seen = new Set();
    for (const r of (m.ranked || [])) {
      const key = `${r.provider}|${r.model}`;
      if (seen.has(key) || !r.keyConfigured) continue;
      seen.add(key); modelOptions.push(r);
      if (modelOptions.length >= 24) break;
    }
  } catch { /* Auto stays available offline */ }
}

async function openThread(id) {
  const t = threads.get(id);
  if (!t) return;
  incognitoThread = null; syncIncognito();
  activeThreadId = id; 
  if (t.liveId && hasSession() && (!t.loaded || !t.messages.length)) {
    try {
      const data = await live.conversation(t.liveId, { limit: 30 });
      const fetched = (data.messages || []).map(mapBackendMessage);
      if (fetched.length >= t.messages.length) t.messages = fetched;
      t.nextCursor = data.nextCursor || null;
      t.loaded = true;
      if (data.sync) t.sync = data.sync;
    } catch { toast("Could not load that conversation from the backend."); }
  }
  closeHistory(); closeRailMobile();
  // Restore the thread's own workspace + mode with its transcript.
  const target = t.target && knownWorkspace(t.target) ? t.target : "chat";
  state.view = t.messages.length || target !== "chat" ? target : "home";
  state.mode = MODES.includes(t.mode) ? t.mode : workspaceMode(state.view);
  state.conversationVisible = state.mode !== "full";
  render(); renderMessages(true); renderRailHistory();
}
function newChat() {
  incognitoThread = null; syncIncognito();
  const t = threads.create("New chat");
  activeThreadId = t.id; 
  closeHistory(); closeRailMobile();
  state.view = "home"; state.mode = "inline"; state.conversationVisible = true;
  setComposerMode(null);
  render(); renderMessages(true); renderRailHistory();
  composerInput.focus();
}

const ctx = {
  send, api, live, login, logout, hasSession, attachStoredFile, sessionState, probeSession, toast, prefillComposer, newChat, openThread,
  getPairCode, clearPairCode,
  onSessionChanged(loggedIn) {
    if (loggedIn) { loadLiveHistory(); idle(() => { startBrain(); pollSyncBadge(); }, 1500); }
    else {
      threads.clear(); incognitoThread = null;
      activeThreadId = threads.create("New chat").id;
      state.view = "home"; state.mode = "inline";
      renderRailHistory(); renderMessages(true); renderSyncBadge();
    }
  },
  enablePush, disablePush, currentPushEndpoint, pushSupported, pairRedeem,
  get mode() { return state.mode; },
  get engineUnlocked() { return hasSession(); },
  get engineTab() { return state.engineTab; },
  setEngineTab(tab) { state.engineTab = tab; syncUrl(); },
  open(id) {
    if (!knownWorkspace(id)) return;
    const t = activeThread();
    if (t && !incognitoThread) { t.target = id; }
    state.view = id;
    state.mode = workspaceMode(id);
    if (!getWorkspace(id)) ensureWorkspaces()
      .then(() => { if (state.view === id) render(); })
      .catch(() => toast("Workspace failed to load. Check connection and retry."));
    if (t && !incognitoThread) t.mode = state.mode;
    state.conversationVisible = state.mode !== "full";
    
    render();
  },
  setMode(mode) {
    if (!MODES.includes(mode)) return;
    state.mode = mode;
    const t = activeThread();
    if (t && !incognitoThread) { t.mode = mode; }
    render();
  },
  toggleConversation() { state.conversationVisible = !state.conversationVisible; render(); },
  openHistory() { openHistory(); },
  openVoice() { openVoice(); },
  unlockEngine() { render(); },
  lockEngine() { ctx.open("memory"); },
  bindControls(el) {
    el.querySelectorAll("[data-open]").forEach(b => b.onclick = () => ctx.open(b.dataset.open));
    el.querySelectorAll("[data-mode]").forEach(b => b.onclick = () => ctx.setMode(b.dataset.mode));
    el.querySelectorAll("[data-toggle-conversation]").forEach(b => b.onclick = () => ctx.toggleConversation());
  }
};

function syncUrl() {
  const url = new URL(location.href);
  url.searchParams.set("view", state.view);
  url.searchParams.set("mode", state.mode);
  if (state.view === "engine") url.searchParams.set("tab", state.engineTab);
  else url.searchParams.delete("tab");
  history.replaceState(null, "", url);
}
function render() {
  const home = state.view === "home";
  document.body.className = `view-${state.view}`;
  shell.className = `shell mode-${state.mode}${state.conversationVisible ? "" : " conversation-hidden"}`;
  heroSlot.hidden = !home;
  threadCol.hidden = home || !state.conversationVisible;
  const split = state.mode === "split" && !home;
  workspaceSlot.hidden = home || state.view === "chat";
  $("#splitDivider").hidden = !split || !state.conversationVisible;
  // The exact same composer node: hero center on home, docked otherwise.
  (home ? $("#heroComposerSlot") : $("#dockComposerSlot")).append(composer);
  composerInput.placeholder = home && window.innerWidth >= 768
    ? "Ask, create, learn, or get something done..." : "Ask NEXUS...";
  const showFab = !home && !state.conversationVisible;
  fab.hidden = !showFab;
  fab.innerHTML = `${icon("chat", 17)} Conversation`;
  fab.setAttribute("aria-expanded", String(state.conversationVisible));
  if (!workspaceSlot.hidden) {
    workspaceSlot.innerHTML = "";
    const ws = getWorkspace(state.view);
    if (ws) ws.render(workspaceSlot, ctx);
    else { // honest loading state while the lazy chunk arrives
      workspaceSlot.innerHTML = `<div class="workspace"><p class="fine" role="status">Loading workspace...</p></div>`;
      ensureWorkspaces().then(() => { if (state.view !== "home" && state.view !== "chat") render(); }).catch(() => {});
    }
    // Mobile: workspaces are full-screen views (CSS), so give an
    // explicit way back to the conversation. Hidden on desktop.
    const back = document.createElement("button");
    back.type = "button";
    back.className = "mobile-back";
    back.innerHTML = `${icon("arrowLeft", 17)} Back to chat`;
    back.onclick = () => ctx.open(activeThread().messages.length ? "chat" : "home");
    workspaceSlot.prepend(back);
  }
  document.querySelectorAll("[data-rail-open]").forEach(b => {
    const active = b.dataset.railOpen === state.view;
    b.classList.toggle("is-active", active);
    if (active) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  $("#segChat").setAttribute("aria-selected", String(home));
  $("#segTask").setAttribute("aria-selected", String(!home));
  renderMessages();
  renderSyncBadge();
  syncUrl();
}
fab.addEventListener("click", () => ctx.toggleConversation());

// Resizable split divider (pointer + keyboard), width persisted.
const divider = $("#splitDivider");
const savedSplit = Number(localStorage.getItem("nexus_split_w"));
if (savedSplit >= 300 && savedSplit <= 720)
  shell.style.setProperty("--split-w", savedSplit + "px");
divider.addEventListener("pointerdown", e => {
  e.preventDefault();
  const startX = e.clientX, startW = threadCol.getBoundingClientRect().width;
  const move = ev => {
    const w = Math.max(300, Math.min(720, startW + ev.clientX - startX));
    shell.style.setProperty("--split-w", w + "px");
    localStorage.setItem("nexus_split_w", String(Math.round(w)));
  };
  const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); };
  addEventListener("pointermove", move); addEventListener("pointerup", up);
});
divider.addEventListener("keydown", e => {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  const cur = threadCol.getBoundingClientRect().width;
  const w = Math.max(300, Math.min(720, cur + (e.key === "ArrowRight" ? 24 : -24)));
  shell.style.setProperty("--split-w", w + "px");
  localStorage.setItem("nexus_split_w", String(Math.round(w)));
});

// ---- Hero ----
const hour = new Date().getHours();
$("#heroGreeting").textContent = hour < 12 ? "Good morning."
  : hour < 17 ? "Good afternoon." : "Good evening.";
const suggestion = $("#suggestionPill");
suggestion.innerHTML = `${icon("sparkles", 16)} Find some project ideas for my data science portfolio`;
suggestion.onclick = () => prefillComposer("Find some project ideas for my data science portfolio");
$("#segChat").onclick = () => { if (state.view !== "home") ctx.open("home"); };
$("#segTask").onclick = () => ctx.open("activity");

// ---- Provider pill + quota drawer (live health, resolved once) ----
let healthData = null;
async function loadHealth() {
  try {
    healthData = await live.health();
    const ready = (healthData.providers || []).filter(p => p.keyConfigured && p.health === "ok").length;
    $("#providerPillText").textContent = healthData.ok ? `${ready} Providers Ready` : "Backend unreachable";
    $("#providerDot").className = "provider-dot " + (healthData.ok && ready ? "is-ok" : "is-off");
    $("#heroNote").textContent = healthData.ok
      ? (hasSession() ? "Live backend connected. Rs 0 guard on."
        : "Backend available. Sign in from Providers & Settings for live data.")
      : "Backend unreachable right now.";
  } catch {
    $("#providerPillText").textContent = "Backend unreachable";
    $("#providerDot").className = "provider-dot is-off";
    $("#heroNote").textContent = "Backend unreachable right now.";
  }
}
const quotaDrawer = $("#quotaDrawer"), quotaScrim = $("#quotaScrim");
$("#quotaClose").innerHTML = icon("x", 18);
async function openQuota() {
  if (!healthData) loadHealth();
  quotaDrawer.hidden = false; quotaScrim.hidden = false;
  const list = $("#quotaList"), note = $("#quotaNote");
  list.innerHTML = `<p class="fine">Loading live providers...</p>`;
  let providers = null;
  if (hasSession()) {
    try { providers = (await live.routerSettings()).providers; } catch {}
  }
  if (providers) {
    note.textContent = "Live free-quota status. Remaining is observed usage (estimate); unknown stays unknown.";
    list.innerHTML = providers.map(p => {
      const used = p.quotaLimit?.unit === "tokens" ? p.usage.tokensEst : p.usage.requests;
      const pct = p.quotaLimit ? Math.min(100, Math.round(used / p.quotaLimit.limit * 100)) : null;
      const dot = p.disabled || p.ownerDisabled ? "is-off" : p.health === "cooldown" ? "is-cooldown"
        : p.keyConfigured ? "is-ok" : "is-off";
      const cd = quotaResetIn(p.quotaReset);
      return `<article class="quota-row">
        <div class="row between"><strong><span class="status-dot ${dot}"></span>${escapeHtml(p.id)}</strong>
        <span class="status">${p.disabled ? "Disabled" : p.health === "cooldown" ? "Rate-limited" : p.keyConfigured ? "Healthy" : "Not connected"}</span></div>
        ${pct != null ? `<div class="quota-meter" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="${escapeHtml(p.id)} quota used"><span style="width:${pct}%"></span></div>
        <small class="fine">${used.toLocaleString("en-IN")} / ${p.quotaLimit.limit.toLocaleString("en-IN")} ${p.quotaLimit.unit} this ${p.quotaLimit.window} (observed)</small>`
        : `<small class="fine">${escapeHtml(p.quota)}</small>`}
        <small class="fine">Resets ${escapeHtml(p.quotaReset)}${cd ? ` - in about ${cd}` : ""}</small>
      </article>`;
    }).join("");
  } else {
    const rows = healthData?.providers || [];
    note.textContent = hasSession() ? "Quota detail unavailable right now."
      : "Sign in for quota meters. Provider health below is live.";
    list.innerHTML = rows.map(p => `<article class="quota-row">
      <div class="row between"><strong><span class="status-dot ${p.keyConfigured && p.health === "ok" ? "is-ok" : "is-off"}"></span>${escapeHtml(p.id)}</strong>
      <span class="status">${escapeHtml(p.connection)}</span></div>
      <small class="fine">${p.modelCount} free models</small></article>`).join("") ||
      `<p class="fine">No provider data yet.</p>`;
  }
}
function closeQuota() { quotaDrawer.hidden = true; quotaScrim.hidden = true; }
$("#providerPill").onclick = openQuota;
$("#quotaClose").onclick = closeQuota;
quotaScrim.onclick = closeQuota;
$("#quotaEngine").onclick = () => { closeQuota(); ctx.open("engine"); };

// ---- Incognito ----
const incognitoBtn = $("#incognitoBtn");
incognitoBtn.innerHTML = icon("eyeOff", 19);
function syncIncognito() {
  incognitoBtn.setAttribute("aria-pressed", String(Boolean(incognitoThread)));
  incognitoBtn.classList.toggle("is-active", Boolean(incognitoThread));
  $("#incognitoTag").hidden = !incognitoThread;
}
incognitoBtn.onclick = () => {
  if (incognitoThread) {
    incognitoThread = null;
    activeThreadId = preIncognitoId && threads.get(preIncognitoId) ? preIncognitoId : activeThreadId;
    state.view = activeThread().messages.length ? "chat" : "home";
    state.mode = "inline";
    toast("Temporary chat discarded. Nothing was saved.");
  } else {
    preIncognitoId = activeThreadId;
    incognitoThread = { id: "incognito", title: "Temporary chat", messages: [],
      pinned: false, archived: false, target: "chat", mode: "inline", updatedAt: Date.now() };
    state.view = "home"; state.mode = "inline";
    toast("Temporary chat: not saved, no backend conversation.");
  }
  syncIncognito(); render(); renderMessages(true); composerInput.focus();
};

// ---- Left rail: 56px collapsed / 260px expanded, drawer on mobile ----
const rail = $("#sideRail"), railToggle = $("#railToggle"), railScrim = $("#railScrim");
let railCollapsed = localStorage.getItem("nexus_rail") !== "expanded";
function applyRail() {
  rail.classList.toggle("is-collapsed", railCollapsed);
  railToggle.innerHTML = `${icon("logo", 22)}<span class="rail-label">NEXUS</span>`;
  railToggle.setAttribute("aria-expanded", String(!railCollapsed));
  railToggle.setAttribute("aria-label", railCollapsed ? "Expand sidebar" : "Collapse sidebar");
  localStorage.setItem("nexus_rail", railCollapsed ? "collapsed" : "expanded");
}
railToggle.onclick = () => {
  if (window.innerWidth < 768) { closeRailMobile(); return; }
  railCollapsed = !railCollapsed; applyRail();
};
function expandRail() {
  if (window.innerWidth < 768) { rail.classList.add("is-open-mobile"); railScrim.hidden = false; }
  else if (railCollapsed) { railCollapsed = false; applyRail(); }
}
function closeRailMobile() { rail.classList.remove("is-open-mobile"); railScrim.hidden = true; }
railScrim.onclick = closeRailMobile;
const railOpen = $("#railOpen");
railOpen.innerHTML = icon("menu", 20);
railOpen.onclick = () => { rail.classList.add("is-open-mobile"); railScrim.hidden = false; };
const railItem = (el, ic, label) => { el.innerHTML = `${icon(ic, 20)}<span class="rail-label">${label}</span>`; };
railItem($("#newChatBtn"), "plus", "New chat");
$("#newChatBtn").onclick = newChat;
railItem($("#railSearchBtn"), "search", "Search");
$("#railSearchBtn").onclick = () => { expandRail(); $("#railSearch").focus(); };
railItem($("#workspacesBtn"), "grid", "Workspaces");
const wsMenu = $("#workspacesMenu");
const wsLabels = { research: ["search", "Research"], browser: ["history", "Browser task"],
  dev: ["edit", "Build app"], activity: ["activity", "Activity"] };
wsMenu.querySelectorAll("[data-open-view]").forEach(b => {
  const [ic, label] = wsLabels[b.dataset.openView];
  b.innerHTML = `${icon(ic, 17)} ${label}`;
  b.onclick = () => { wsMenu.hidden = true; closeRailMobile(); ctx.open(b.dataset.openView); };
});
$("#workspacesBtn").onclick = () => {
  wsMenu.hidden = !wsMenu.hidden;
  $("#workspacesBtn").setAttribute("aria-expanded", String(!wsMenu.hidden));
};
document.addEventListener("click", e => {
  if (!e.target.closest(".rail-menu-wrap")) wsMenu.hidden = true;
});
railItem($("#railHistoryBtn"), "clock", "Recent");
$("#railHistoryBtn").onclick = () => { expandRail(); renderRailHistory(); };
const railLabels = { files: ["folder", "Files"], engine: ["settings", "Providers & Settings"] };
document.querySelectorAll("[data-rail-open]").forEach(b => {
  if (railLabels[b.dataset.railOpen]) railItem(b, ...railLabels[b.dataset.railOpen]);
  b.onclick = () => { closeRailMobile(); ctx.open(b.dataset.railOpen); };
});
const themeToggle = $("#themeToggle");
function applyTheme() {
  const dark = document.documentElement.dataset.theme === "dark";
  document.querySelectorAll('meta[name="theme-color"]').forEach(m =>
    m.content = dark ? "#131314" : "#E9ECEF");
  railItem(themeToggle, dark ? "sun" : "moon", dark ? "Light mode" : "Dark mode");
  themeToggle.setAttribute("aria-pressed", String(dark));
  themeToggle.title = dark ? "Light mode" : "Dark mode";
}
themeToggle.onclick = () => {
  const dark = document.documentElement.dataset.theme === "dark";
  document.documentElement.dataset.theme = dark ? "light" : "dark";
  localStorage.setItem("nexus_theme", dark ? "light" : "dark");
  applyTheme();
};
applyTheme(); applyRail();

let railQuery = "";
$("#railSearch").addEventListener("input", e => {
  railQuery = e.target.value.trim().toLowerCase(); renderRailHistory();
});
function threadGroups(query, showArchived) {
  const visible = threads.list().filter(t =>
    (!query || t.title.toLowerCase().includes(query)) && (showArchived || !t.archived));
  return [["Pinned", visible.filter(t => t.pinned && !t.archived)],
    ...["Today", "Yesterday", "Earlier"].map(g =>
      [g, visible.filter(t => groupLabel(t.updatedAt) === g && !t.pinned && !t.archived)]),
    ["Archived", visible.filter(t => t.archived)]].filter(([, items]) => items.length);
}
function renderRailHistory() {
  const el = $("#railHistory");
  const groups = threadGroups(railQuery, true);
  el.innerHTML = (groups.length ? groups.map(([g, items]) => `
    <p class="rail-group">${g}</p>
    ${items.map(t => `<div class="rail-thread-row${t.id === activeThreadId && !incognitoThread ? " is-active" : ""}">
      <button type="button" class="rail-thread" data-thread="${t.id}"
        ${t.id === activeThreadId && !incognitoThread ? 'aria-current="page"' : ""} title="${escapeHtml(t.title)}">
        ${icon("chat", 16)}<span>${escapeHtml(t.title)}</span></button>
      <span class="rail-thread-actions">
        <button type="button" data-rail-act="pin" data-id="${t.id}" aria-label="${t.pinned ? "Unpin" : "Pin"} ${escapeHtml(t.title)}" title="${t.pinned ? "Unpin" : "Pin"}">${icon("pin", 14)}</button>
        <button type="button" data-rail-act="archive" data-id="${t.id}" aria-label="${t.archived ? "Restore" : "Archive"} ${escapeHtml(t.title)}" title="${t.archived ? "Restore" : "Archive"}">${icon("archive", 14)}</button>
        <button type="button" data-rail-act="delete" data-id="${t.id}" aria-label="Delete ${escapeHtml(t.title)}" title="Delete">${icon("trash", 14)}</button>
      </span></div>`).join("")}`).join("")
    : `<p class="fine rail-empty">No chats match.</p>`) +
    `<button type="button" class="rail-manage" id="railManage">Manage history</button>`;
  el.querySelectorAll("[data-thread]").forEach(b => b.onclick = () => openThread(b.dataset.thread));
  el.querySelectorAll("[data-rail-act]").forEach(b => b.onclick = () => {
    const t = threads.get(b.dataset.id), act = b.dataset.railAct;
    if (!t) return;
    const sync = patch => { if (t.liveId && hasSession())
      live.updateConversation(t.liveId, patch)
        .then(r => { if (r.sync) t.sync = r.sync; pollSyncBadge(); })
        .catch(() => toast("Backend sync failed; change was not saved.")); };
    if (act === "pin") { t.pinned = !t.pinned; sync({ pinned: t.pinned }); }
    if (act === "archive") { t.archived = !t.archived; sync({ archived: t.archived }); }
    if (act === "delete") {
      if (b.dataset.confirm !== "1") { b.dataset.confirm = "1"; b.title = "Click again to confirm delete"; toast("Click delete again to confirm."); return; }
      if (t.liveId && hasSession()) live.deleteConversation(t.liveId).catch(() => toast("Backend delete failed."));
      threads.remove(t.id);
      if (activeThreadId === t.id) {
        const next = threads.list()[0] || threads.create("New chat");
        activeThreadId = next.id; state.view = "home"; state.mode = "inline"; render();
      }
    }
    renderRailHistory();
  });
  el.querySelector("#railManage").onclick = () => { closeRailMobile(); openHistory(); };
}

// ---- History drawer: rename + full actions ----
const drawer = $("#historyDrawer"), scrim = $("#historyScrim");
let historyQuery = "", showArchived = false, confirmDelete = null, renaming = null;
const historyNote = { text: "" };
$("#historyClose").innerHTML = icon("x", 18);
$("#historySearchIcon").innerHTML = icon("search", 16);
function renderHistory() {
  $("#historyNote").textContent = historyNote.text;
  const groups = threadGroups(historyQuery, showArchived);
  $("#historyList").innerHTML = (groups.length ? groups.map(([g, items]) => `
    <h3 class="section-title">${g}</h3>
    <div class="list">${items.map(t => `
      <div class="list-item history-row">
        ${renaming === t.id ? `<form data-rename="${t.id}" class="memory-edit">
            <label class="sr" for="rename-${t.id}">New name</label>
            <input id="rename-${t.id}" value="${escapeHtml(t.title)}">
            <button class="primary-btn" type="submit">Save</button></form>`
          : `<button class="history-open" data-open-history="${t.id}">
               <strong>${escapeHtml(t.title)}</strong>
               <small>${t.archived ? "Archived - " : ""}${t.liveId ? syncBadgeLabel(t.sync) : "Not synced - sign in to save"} - opens its messages and workspace</small></button>`}
        <div class="task-actions">
          <button class="quiet-btn" data-h="pin" data-id="${t.id}">${t.pinned ? "Unpin" : "Pin"}</button>
          <button class="quiet-btn" data-h="rename" data-id="${t.id}">Rename</button>
          <button class="quiet-btn" data-h="archive" data-id="${t.id}">${t.archived ? "Restore" : "Archive"}</button>
          ${confirmDelete === t.id
            ? `<button class="danger-btn" data-h="delete" data-id="${t.id}">Confirm delete</button>
               <button class="quiet-btn" data-h="cancel" data-id="${t.id}">Keep</button>`
            : `<button class="quiet-btn" data-h="askDelete" data-id="${t.id}">Delete</button>`}
        </div>
      </div>`).join("")}</div>`).join("")
    : `<p class="fine">No conversation matches that search.</p>`) +
    `<div class="task-actions"><button class="quiet-btn" id="toggleArchived">
       ${showArchived ? "Hide archived" : "Show archived"}</button></div>`;
  drawer.querySelectorAll("[data-open-history]").forEach(b =>
    b.onclick = () => openThread(b.dataset.openHistory));
  drawer.querySelectorAll("[data-h]").forEach(b => b.onclick = () => {
    const t = threads.get(b.dataset.id), act = b.dataset.h;
    if (!t) return;
    const sync = patch => { if (t.liveId && hasSession())
      live.updateConversation(t.liveId, patch)
        .then(r => { if (r.sync) t.sync = r.sync; pollSyncBadge(); })
        .catch(() => toast("Backend sync failed; change was not saved.")); };
    if (act === "pin") { t.pinned = !t.pinned; sync({ pinned: t.pinned });
      historyNote.text = `${t.pinned ? "Pinned" : "Unpinned"}: ${t.title}`; }
    if (act === "rename") renaming = t.id;
    if (act === "archive") { t.archived = !t.archived; sync({ archived: t.archived });
      historyNote.text = `${t.archived ? "Archived" : "Restored"}: ${t.title}`; }
    if (act === "askDelete") confirmDelete = t.id;
    if (act === "cancel") confirmDelete = null;
    if (act === "delete") {
      if (t.liveId && hasSession())
        live.deleteConversation(t.liveId).catch(() => toast("Backend delete failed."));
      threads.remove(t.id); confirmDelete = null;
      historyNote.text = `Deleted: ${t.title}`;
      if (activeThreadId === t.id) {
        const next = threads.list()[0] || threads.create("New chat");
        activeThreadId = next.id; state.view = "home"; state.mode = "inline"; render();
      }
    }
    renderHistory(); renderRailHistory();
  });
  drawer.querySelectorAll("[data-rename]").forEach(f => f.onsubmit = e => {
    e.preventDefault();
    const t = threads.get(f.dataset.rename), value = f.querySelector("input").value.trim();
    if (t && value) {
      t.title = value;
      if (t.liveId && hasSession()) live.updateConversation(t.liveId, { title: value }).catch(() => {});
      historyNote.text = `Renamed to: ${value}`;
    }
    renaming = null; renderHistory(); renderRailHistory();
  });
  drawer.querySelector("#toggleArchived").onclick = () => { showArchived = !showArchived; renderHistory(); };
}
let liveHistoryInFlight = null;
function loadLiveHistory() {
  if (!hasSession()) return Promise.resolve();
  if (liveHistoryInFlight) return liveHistoryInFlight;
  liveHistoryInFlight = loadLiveHistoryOnce()
    .finally(() => { liveHistoryInFlight = null; });
  return liveHistoryInFlight;
}
async function loadLiveHistoryOnce() {
  try {
    const rows = await live.conversations();
    if (!Array.isArray(rows)) return;
    const placeholder = threads.get(activeThreadId);
    for (const r of rows) threads.upsert({ id: r.id, liveId: r.id,
      title: r.title || "Conversation",
      createdAt: Date.parse(r.createdAt) || Date.now(),
      updatedAt: Date.parse(r.updatedAt) || Date.now(),
      pinned: Boolean(r.pinned), archived: Boolean(r.archived),
      target: r.target || "chat", sync: r.sync || null,
      loaded: threads.get(r.id)?.loaded || false,
      nextCursor: threads.get(r.id)?.nextCursor || null });
    if (rows.length && placeholder && !placeholder.liveId &&
        !placeholder.messages.length && !state.running) {
      threads.remove(placeholder.id);
      if (activeThreadId === placeholder.id) activeThreadId = rows[0].id;
    }
    historyNote.text = "Live conversations from your NEXUS backend. " +
      "Chat is not stored on this device.";
    renderHistory(); renderRailHistory(); renderSyncBadge();
    // Prefetch top-3 thread bodies in idle time so they never compete
    // with shell/auth/history-metadata on the startup critical path.
    await new Promise(r => idle(r, 1500));
    await Promise.allSettled(rows.slice(0, 3).map(async r => {
      const t = threads.get(r.id);
      if (!t || t.loaded) return;
      const data = await live.conversation(r.id, { limit: 30 });
      const fetched = (data.messages || []).map(mapBackendMessage);
      if (fetched.length > t.messages.length &&
          !(t.id === activeThreadId && state.running))
        t.messages = fetched;
      t.nextCursor = data.nextCursor || null;
      t.loaded = true;
      if (data.sync) t.sync = data.sync;
    }));
    renderRailHistory(); renderSyncBadge();
    if (state.view === "chat") renderMessages(true);
  } catch { /* badge/history keep last honest backend state */ }
}
function openHistory() {
  drawer.hidden = false; scrim.hidden = false;
  renderHistory(); loadLiveHistory();
  $("#historySearch").focus();
}
function closeHistory() { drawer.hidden = true; scrim.hidden = true; }
$("#historyClose").addEventListener("click", closeHistory);
$("#historyNewChat").addEventListener("click", newChat);
scrim.addEventListener("click", closeHistory);
document.addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  if (!drawer.hidden) closeHistory();
  if (!quotaDrawer.hidden) closeQuota();
  closeRailMobile();
});
$("#historySearch").addEventListener("input", e => {
  historyQuery = e.target.value.trim().toLowerCase(); renderHistory();
});
if (params.get("history") === "open") openHistory();

// ---- Voice: waveform/orb reflect actual recognition state ----
const voiceOverlay = $("#voiceOverlay"), voiceOrb = $("#voiceOrb"),
  voiceState = $("#voiceState"), voiceTranscript = $("#voiceTranscript"),
  voiceNote = $("#voiceNote");
$("#voiceClose").innerHTML = icon("x", 20);
$("#voiceKeyboard").innerHTML = icon("keyboard", 22);
$("#voiceMic").innerHTML = icon("mic", 26);
$("#voiceStop").innerHTML = icon("stop", 20);
let recognition = null, voiceTranscriptText = "";
function setVoice(stateName, label) {
  voiceOrb.dataset.state = stateName;
  voiceState.textContent = label;
  $("#voiceWave").classList.toggle("is-live", stateName === "listening");
  $("#voiceMic").classList.toggle("is-recording", stateName === "listening");
}
function stopVoice(label = "Tap the mic to talk.") {
  if (recognition) { try { recognition.stop(); } catch {} recognition = null; }
  setVoice("idle", label);
}
function openVoice(sample = false) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR && !sample) { toast("Voice input is not supported in this browser. Type instead."); return; }
  voiceOverlay.hidden = false;
  if (sample) {
    setVoice("listening", "I'm listening.");
    voiceTranscript.textContent = "\u201CFind some project ideas for my data science portfolio...\u201D";
    return;
  }
  startVoice();
}
function closeVoice() { stopVoice(); voiceOverlay.hidden = true; }
function startVoice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    setVoice("idle", "Voice is not supported here.");
    voiceTranscript.textContent = "";
    voiceNote.textContent = "This browser has no speech recognition. Use the keyboard instead.";
    return;
  }
  recognition = new SR();
  recognition.interimResults = true;
  recognition.onstart = () => setVoice("listening", "I'm listening.");
  recognition.onresult = e => {
    voiceTranscriptText = [...e.results].map(r => r[0].transcript).join("");
    voiceTranscript.textContent = `\u201C${voiceTranscriptText}\u201D`;
  };
  recognition.onend = () => { recognition = null; setVoice("idle", voiceTranscriptText ? "Got it." : "Tap the mic to talk."); };
  recognition.onerror = e => {
    recognition = null;
    const denied = e.error === "not-allowed" || e.error === "service-not-allowed";
    setVoice("idle", denied ? "Microphone permission denied." : "I could not hear that.");
    voiceNote.textContent = denied
      ? "Allow microphone access in your browser settings, or type instead." : "";
    if (denied) toast("Microphone permission denied.");
  };
  try { recognition.start(); }
  catch { recognition = null; setVoice("idle", "Voice could not start."); }
}
$("#voiceClose").addEventListener("click", closeVoice);
$("#voiceStop").addEventListener("click", () => stopVoice("Stopped."));
$("#voiceMic").addEventListener("click", () =>
  recognition ? stopVoice("Got it.") : startVoice());
$("#voiceKeyboard").addEventListener("click", () => {
  const text = voiceTranscriptText;
  closeVoice();
  if (text) prefillComposer(text); else composerInput.focus();
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && !voiceOverlay.hidden) closeVoice();
});
if (params.get("voice") === "open") openVoice(true);

let brainStarted = false;
function startBrain() {
  if (brainStarted || !hasSession()) return;
  brainStarted = true;
  connectBrain(ev => {
    if (["activity", "engine", "memory"].includes(state.view)) render();
    if (ev?.type === "thread") { loadLiveHistory(); pollSyncBadge(); }
    if (ev?.type === "approval" && ev.status === "pending")
      toast("Approval needed - open Activity to review.");
  });
}
const clearRamChat = () => {
  clearRamSession();
  threads.clear();
  if (incognitoThread) incognitoThread.messages.length = 0;
  incognitoThread = null;
  composerInput.value = "";
};
addEventListener("pagehide", clearRamChat);
addEventListener("beforeunload", clearRamChat);

onSessionState(auth => {
  // One authoritative transition re-renders every auth-dependent surface:
  // Engine gate, My Space, history, messages and sync badge can no longer
  // disagree until the owner happens to navigate.
  render(); renderRailHistory(); renderSyncBadge();
  if (auth === "authenticated") {
    loadLiveHistory();
    idle(() => { startBrain(); pollSyncBadge(); }, 1500);
  }
});
// Android keyboard: size the shell to the visual viewport so the
// header stays put and the composer + latest message stay visible.
function syncVisualViewport() {
  const vv = window.visualViewport;
  const h = vv ? vv.height : window.innerHeight;
  document.documentElement.style.setProperty("--app-height", `${Math.round(h)}px`);
  if (document.activeElement === composerInput)
    messagesEl.scrollTop = messagesEl.scrollHeight;
}
if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", syncVisualViewport);
  window.visualViewport.addEventListener("scroll", syncVisualViewport);
}
addEventListener("resize", syncVisualViewport);
composerInput.addEventListener("focus", () =>
  setTimeout(syncVisualViewport, 60));
syncVisualViewport();
render();
renderRailHistory();
renderSyncBadge();
probeSession().then(() => { render(); renderSyncBadge(); });
// Non-critical startup work runs in idle time, in parallel, and never
// blocks the composer: provider health, model picker options, and the
// lazy workspace chunk (skipped on Save-Data / slow connections).
idle(() => { loadHealth(); loadModelOptions(); }, 1200);
idle(() => {
  const c = navigator.connection;
  if (!c?.saveData && !/2g/.test(c?.effectiveType || "")) ensureWorkspaces().catch(() => {});
}, 3000);
// Pairing QR deep link: ?pair=123456 -> open My Space > Security with the
// code prefilled, then strip it from the URL/history immediately.
if (/^\d{6}$/.test(params.get("pair") || "")) {
  setPairCode(params.get("pair")); // RAM only
  history.replaceState(null, "", location.pathname + location.hash);
  ctx.open("memory");
  toast("Pairing code received - confirm in My Space > Security within 60 seconds.");
}
