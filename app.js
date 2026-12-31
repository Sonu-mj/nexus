import "./workspaces.js";
import { getWorkspace, MODES } from "./registry.js";
import { api, live, login, logout, hasSession } from "./api.js";
import { createSender, renderMarkdown, escapeHtml, createThreadStore,
  titleFromPrompt, groupLabel, validateAttachment, readImageDataUrl } from "./companion-core.js";
import { icon } from "./icons.js";

const params = new URLSearchParams(location.search);
const loadThreads = () => { try { return JSON.parse(localStorage.getItem("nexus_threads") || "[]"); } catch { return []; } };
const threads = createThreadStore(loadThreads());
let activeThreadId = localStorage.getItem("nexus_active_thread") || null;
if (!threads.get(activeThreadId)) {
  const first = threads.list()[0] || threads.create("Inbox search (sample)");
  if (!first.messages.length) first.messages.push(
    { role: "assistant", text: "This thread stays with you when the workspace expands." },
    { role: "user", text: "Search my inbox for NEXUS, read-only." },
    { role: "assistant", text: "Sample result: 51 rows observed. The browser workspace shows each verified step." });
  activeThreadId = first.id;
}
const activeThread = () => threads.get(activeThreadId);
const persistThreads = () => {
  try {
    localStorage.setItem("nexus_threads", JSON.stringify(threads.serialize()));
    localStorage.setItem("nexus_active_thread", activeThreadId);
  } catch { /* storage full: live backend remains source of truth */ }
};

const state = {
  view: getWorkspace(params.get("view")) ? params.get("view") : "home",
  mode: MODES.includes(params.get("mode")) ? params.get("mode") : null,
  conversationVisible: true,
  engineTab: params.get("tab") || "overview",
  composerMode: null,
  running: 0
};
if (!state.mode) state.mode = getWorkspace(state.view).defaultMode;
state.conversationVisible = state.mode !== "full";

const shell = document.querySelector("#shell");
const conversationSlot = document.querySelector("#conversationSlot");
const workspaceSlot = document.querySelector("#workspaceSlot");
const fab = document.querySelector("#conversationFab");
const toastEl = document.querySelector("#toast");
let toastTimer = null;
function toast(text) {
  toastEl.textContent = text; toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 4200);
}

// One conversation DOM node for the whole session; transcripts are
// keyed by threadId inside the store, so switching threads swaps the
// message list, never mixes it.
const conversationNode = document.querySelector("#conversationTemplate").content.firstElementChild.cloneNode(true);
conversationSlot.append(conversationNode);
const messagesEl = conversationNode.querySelector("#messages");
const composerInput = conversationNode.querySelector("#composerInput");
const composerSend = conversationNode.querySelector("#composerSend");
const composerNote = conversationNode.querySelector("#composerNote");
const modelSelect = conversationNode.querySelector("#modelSelect");
conversationNode.querySelector("#composerAttach").innerHTML = icon("paperclip");
conversationNode.querySelector("#composerMic").innerHTML = icon("mic");

const attribution = m => {
  if (!m.meta?.provider) return "";
  const parts = [m.meta.provider, m.meta.model,
    m.meta.latencyMs != null ? `${m.meta.latencyMs}ms` : null,
    m.meta.cached ? "cached" : null].filter(Boolean);
  const failed = (m.meta.attempts || []).filter(a => a.status === "rate_limited" || a.status === "error");
  const fb = failed.length ? `Fallback: ${failed.map(a => a.provider).join(" -> ")} -> ${m.meta.provider}` : "";
  return `<div class="msg-meta">${escapeHtml(parts.join(" · "))}${fb ? ` · ${escapeHtml(fb)}` : ""}</div>`;
};

function renderMessages(stick = false) {
  const nearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 140;
  const msgs = activeThread().messages;
  conversationNode.querySelector("#conversationTitle").textContent = activeThread().title || "NEXUS";
  messagesEl.innerHTML = msgs.map((m, i) => {
    if (m.kind === "auth") return `<div class="msg alert" role="alert">
      ${icon("alert", 18)}<div><strong>Sign in needed</strong><p>${escapeHtml(m.text)}</p>
      <button type="button" class="primary-btn" data-signin>Sign in</button></div></div>`;
    const body = m.role === "assistant"
      ? (m.text ? renderMarkdown(m.text) : `<span class="shimmer" aria-label="Working"></span>`) +
        (m.statusText ? `<div class="msg-status">${escapeHtml(m.statusText)}</div>` : "")
      : escapeHtml(m.text).replace(/\n/g, "<br>");
    const actions = m.status === "working" ? "" : `<div class="msg-actions">
      <button type="button" data-msg-action="copy" data-i="${i}" aria-label="Copy message">${icon("copy", 15)} Copy</button>
      ${m.role === "assistant" ? `<button type="button" data-msg-action="regenerate" data-i="${i}">${icon("refresh", 15)} Regenerate</button>` : ""}
      ${m.role === "user" ? `<button type="button" data-msg-action="edit" data-i="${i}">${icon("edit", 15)} Edit prompt</button>` : ""}
    </div>`;
    return `<div class="msg ${m.role}"><small>${m.role === "user" ? "You" : "NEXUS"}</small>
      <div class="msg-body">${body}</div>${attribution(m)}${actions}</div>`;
  }).join("");
  // Sign in goes straight to Providers & Settings (Engine Room gate),
  // where the admin-token form creates the revocable session. My space
  // buried it behind a collapsed Security row, so users saw nothing.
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
      try { await navigator.clipboard.writeText(m.text); toast("Copied."); }
      catch { toast("Copy failed in this browser."); }
    }
    if (b.dataset.msgAction === "edit") { prefillComposer(m.text); }
    if (b.dataset.msgAction === "regenerate") {
      const prevUser = [...msgs.slice(0, i)].reverse().find(x => x.role === "user");
      if (prevUser) send(prevUser.text);
    }
  });
  if (stick || nearBottom) messagesEl.scrollTop = messagesEl.scrollHeight;
  updateSendButton();
}

// Per-request reply slots (companion-core): concurrent sends completing
// out of order can never overwrite each other.
let abortCurrent = null;
async function send(text, attachment = null) {
  const thread = activeThread();
  const clean = String(text || "").trim();
  if ((clean || attachment) && thread.messages.every(m => m.role !== "user"))
    thread.title = titleFromPrompt(clean || attachment.name);
  threads.touch(thread.id); persistThreads(); renderRailHistory();
  const [provider, model] = (modelSelect.value || "").split("|");
  const ctrl = new AbortController();
  abortCurrent = ctrl;
  state.running++; updateSendButton();
  try {
    if (hasSession() && !thread.liveId && !attachment) {
      try {
        const created = await live.createConversation(thread.title);
        thread.liveId = created.conversation?.id || null;
      } catch { /* local thread still works; backend sync retried next send */ }
    }
    const sender = createSender({ messages: thread.messages, chat: live.chat,
      chatStream: live.chatStream, vision: live.vision, hasSession,
      render: () => { renderMessages(true); persistThreads(); } });
    return await sender(text, attachment, {
      provider: provider || undefined, model: model || undefined,
      conversationId: thread.liveId || undefined, signal: ctrl.signal });
  } finally {
    state.running = Math.max(0, state.running - 1);
    if (abortCurrent === ctrl) abortCurrent = null;
    threads.touch(thread.id); persistThreads();
    renderMessages(true); renderRailHistory();
  }
}

function updateSendButton() {
  const hasText = composerInput.value.trim().length > 0 ||
    conversationNode.querySelector("#composerFile").files.length > 0;
  const stopping = state.running > 0 && !hasText;
  composerSend.innerHTML = icon(stopping ? "stop" : "send", 18);
  composerSend.disabled = !hasText && !stopping;
  composerSend.classList.toggle("is-active", hasText);
  composerSend.classList.toggle("is-stop", stopping);
  composerSend.setAttribute("aria-label", stopping ? "Stop" : "Send");
  composerSend.type = stopping ? "button" : "submit";
}
function autoGrow() {
  composerInput.style.height = "auto";
  composerInput.style.height = Math.min(composerInput.scrollHeight, 160) + "px";
}
function prefillComposer(text, mode = null) {
  composerInput.value = text;
  setComposerMode(mode);
  autoGrow(); updateSendButton(); composerInput.focus();
}
function setComposerMode(mode) {
  state.composerMode = mode;
  const pill = conversationNode.querySelector("#composerMode");
  pill.hidden = !mode;
  pill.innerHTML = mode ? `${escapeHtml(mode)} <button type="button" aria-label="Clear mode">${icon("x", 13)}</button>` : "";
  const clear = pill.querySelector("button");
  if (clear) clear.onclick = () => setComposerMode(null);
}

conversationNode.querySelector("#composer").addEventListener("submit", async e => {
  e.preventDefault();
  const fileInput = conversationNode.querySelector("#composerFile");
  const f = fileInput.files[0];
  let attachment = null;
  if (f) {
    const check = validateAttachment(f);
    if (!check.ok) { composerNote.textContent = check.error; return; }
    try { attachment = { name: f.name, type: f.type, size: f.size, imageDataUrl: await readImageDataUrl(f) }; }
    catch (err) { composerNote.textContent = err.message; return; }
  }
  const text = composerInput.value;
  composerInput.value = ""; fileInput.value = "";
  conversationNode.querySelector("#composerAttachName").textContent = "";
  composerNote.textContent = ""; autoGrow(); updateSendButton();
  send(text, attachment);
});
composerSend.addEventListener("click", () => {
  if (composerSend.classList.contains("is-stop") && abortCurrent) abortCurrent.abort();
});
composerInput.addEventListener("input", () => { autoGrow(); updateSendButton(); });
composerInput.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    conversationNode.querySelector("#composer").requestSubmit();
  }
});
const composerFile = conversationNode.querySelector("#composerFile");
conversationNode.querySelector("#composerAttach").onclick = () => composerFile.click();
composerFile.onchange = () => {
  const f = composerFile.files[0];
  const name = conversationNode.querySelector("#composerAttachName");
  if (!f) { name.textContent = ""; updateSendButton(); return; }
  const check = validateAttachment(f);
  if (!check.ok) { composerFile.value = ""; name.textContent = ""; composerNote.textContent = check.error; }
  else { name.textContent = f.name; composerNote.textContent = "Image ready. Sent only when you press send."; }
  updateSendButton();
};
conversationNode.querySelector("#composerMic").onclick = () => openVoice();
conversationNode.querySelector("#conversationHistory").addEventListener("click", () => openHistory());
conversationNode.querySelector("#conversationHome").addEventListener("click", () => ctx.open("home"));
// Quick-action chips toggle a mode pill + editable prefill; they never
// fire a request by themselves.
conversationNode.querySelectorAll("[data-chip-mode]").forEach(b =>
  b.addEventListener("click", () => {
    const mode = b.dataset.chipMode;
    if (state.composerMode === mode) { setComposerMode(null); return; }
    prefillComposer(b.dataset.chipPrompt, mode);
  }));

// Model / routing selector: Auto (Best Free) default, manual picks are
// verified-free registry entries only.
async function loadModelOptions() {
  try {
    const m = await live.models();
    const seen = new Set(), opts = [];
    for (const r of (m.ranked || [])) {
      const key = `${r.provider}|${r.model}`;
      if (seen.has(key) || !r.keyConfigured) continue;
      seen.add(key); opts.push(r);
      if (opts.length >= 24) break;
    }
    modelSelect.innerHTML = `<option value="">Auto (Best Free)</option>` +
      opts.map(r => `<option value="${escapeHtml(r.provider)}|${escapeHtml(r.model)}">${escapeHtml(r.provider)} · ${escapeHtml(r.model)}</option>`).join("");
  } catch { /* Auto stays available offline */ }
}

async function openThread(id) {
  const t = threads.get(id);
  if (!t) return;
  activeThreadId = id; persistThreads();
  if (t.liveId && hasSession() && !t.messages.length) {
    try {
      const data = await live.conversation(t.liveId);
      t.messages = (data.messages || []).map(m => ({ role: m.role, text: m.content,
        meta: m.provider ? { provider: m.provider, model: m.model, latencyMs: null, attempts: [] } : null }));
      persistThreads();
    } catch { toast("Could not load that conversation from the backend."); }
  }
  closeHistory(); closeRailMobile();
  ctx.open(t.target && getWorkspace(t.target) ? t.target : "chat");
  renderMessages(true); renderRailHistory();
}
function newChat() {
  const t = threads.create("New chat");
  activeThreadId = t.id; persistThreads();
  closeHistory(); closeRailMobile();
  ctx.open("chat"); renderMessages(true); renderRailHistory();
  composerInput.focus();
}

const ctx = {
  send, api, live, login, logout, hasSession, toast, prefillComposer, newChat, openThread,
  get mode() { return state.mode; },
  get engineUnlocked() { return hasSession(); },
  get engineTab() { return state.engineTab; },
  setEngineTab(tab) { state.engineTab = tab; syncUrl(); },
  open(id) {
    if (!getWorkspace(id)) return;
    state.view = id;
    state.mode = getWorkspace(id).defaultMode;
    state.conversationVisible = state.mode !== "full";
    render();
  },
  setMode(mode) { if (MODES.includes(mode)) { state.mode = mode; render(); } },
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
  document.body.className = `view-${state.view}`;
  shell.className = `shell mode-${state.mode}${state.conversationVisible ? "" : " conversation-hidden"}`;
  const showFab = state.view !== "home" && !state.conversationVisible;
  fab.hidden = !showFab;
  fab.setAttribute("aria-expanded", String(state.conversationVisible));
  fab.lastChild.textContent = state.conversationVisible ? " Hide conversation" : " Conversation";
  workspaceSlot.innerHTML = "";
  getWorkspace(state.view).render(workspaceSlot, ctx);
  document.querySelectorAll("[data-rail-open]").forEach(b => {
    const active = b.dataset.railOpen === state.view ||
      (b.dataset.railOpen === "chat" && state.view === "home");
    if (active) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  syncUrl();
}
fab.addEventListener("click", () => ctx.toggleConversation());

// ---- Left rail (Gemini-style, collapsible 260px / 68px) ----
const rail = document.querySelector("#sideRail");
const railToggle = document.querySelector("#railToggle");
const railScrim = document.querySelector("#railScrim");
let railCollapsed = localStorage.getItem("nexus_rail") === "collapsed";
function applyRail() {
  rail.classList.toggle("is-collapsed", railCollapsed);
  railToggle.innerHTML = icon(railCollapsed ? "chevronRight" : "chevronLeft");
  railToggle.setAttribute("aria-expanded", String(!railCollapsed));
  railToggle.setAttribute("aria-label", railCollapsed ? "Expand sidebar" : "Collapse sidebar");
  localStorage.setItem("nexus_rail", railCollapsed ? "collapsed" : "expanded");
}
railToggle.onclick = () => {
  if (window.innerWidth <= 820) { closeRailMobile(); return; }
  railCollapsed = !railCollapsed; applyRail();
};
function closeRailMobile() {
  rail.classList.remove("is-open-mobile"); railScrim.hidden = true;
}
railScrim.onclick = closeRailMobile;
const railOpen = document.querySelector("#railOpen");
railOpen.innerHTML = icon("chat");
railOpen.onclick = () => { rail.classList.add("is-open-mobile"); railScrim.hidden = false; };
document.querySelector("#newChatBtn").innerHTML = `${icon("plus")}<span>New chat</span>`;
document.querySelector("#newChatBtn").onclick = newChat;
const railLabels = { chat: ["chat", "Talk"], activity: ["activity", "Activity"],
  memory: ["space", "My space"], engine: ["settings", "Providers & Settings"] };
document.querySelectorAll("[data-rail-open]").forEach(b => {
  const [ic, label] = railLabels[b.dataset.railOpen];
  b.innerHTML = `${icon(ic)}<span>${label}</span>`;
  b.onclick = () => { closeRailMobile(); ctx.open(b.dataset.railOpen); };
});
const themeToggle = document.querySelector("#themeToggle");
function applyTheme() {
  const dark = document.documentElement.dataset.theme === "dark";
  themeToggle.innerHTML = `${icon(dark ? "sun" : "moon")}<span>${dark ? "Light" : "Dark"} mode</span>`;
  themeToggle.setAttribute("aria-pressed", String(dark));
}
themeToggle.onclick = () => {
  const dark = document.documentElement.dataset.theme === "dark";
  document.documentElement.dataset.theme = dark ? "light" : "dark";
  localStorage.setItem("nexus_theme", dark ? "light" : "dark");
  applyTheme();
};
applyTheme(); applyRail();

let railQuery = "";
document.querySelector("#railSearch").addEventListener("input", e => {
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
  const el = document.querySelector("#railHistory");
  const groups = threadGroups(railQuery, false);
  el.innerHTML = groups.length ? groups.map(([g, items]) => `
    <p class="rail-group">${g}</p>
    ${items.map(t => `<button type="button" class="rail-thread${t.id === activeThreadId ? " is-active" : ""}"
      data-thread="${t.id}" ${t.id === activeThreadId ? 'aria-current="page"' : ""} title="${escapeHtml(t.title)}">
      ${icon("chat", 16)}<span>${escapeHtml(t.title)}</span></button>`).join("")}`).join("")
    : `<p class="fine rail-empty">No chats match.</p>`;
  el.querySelectorAll("[data-thread]").forEach(b => b.onclick = () => openThread(b.dataset.thread));
}

// ---- History drawer (same thread store, full actions) ----
const drawer = document.querySelector("#historyDrawer");
const scrim = document.querySelector("#historyScrim");
let historyQuery = "", showArchived = false, confirmDelete = null, renaming = null;
const historyNote = { text: "" };
function renderHistory() {
  document.querySelector("#historyNote").textContent = historyNote.text;
  const groups = threadGroups(historyQuery, showArchived);
  document.querySelector("#historyList").innerHTML = (groups.length ? groups.map(([g, items]) => `
    <h3 class="section-title">${g}</h3>
    <div class="list">${items.map(t => `
      <div class="list-item history-row">
        ${renaming === t.id ? `<form data-rename="${t.id}" class="memory-edit">
            <label class="sr" for="rename-${t.id}">New name</label>
            <input id="rename-${t.id}" value="${escapeHtml(t.title)}">
            <button class="primary-btn" type="submit">Save</button></form>`
          : `<button class="history-open" data-open-history="${t.id}">
               <strong>${escapeHtml(t.title)}</strong>
               <small>${t.archived ? "Archived - " : ""}${t.liveId ? "Synced to backend" : "On this device"} - opens its messages</small></button>`}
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
  drawer.querySelectorAll("[data-h]").forEach(b => b.onclick = async () => {
    const t = threads.get(b.dataset.id), act = b.dataset.h;
    if (!t) return;
    const sync = patch => { if (t.liveId && hasSession())
      live.updateConversation(t.liveId, patch).catch(() => toast("Backend sync failed; change kept on this device.")); };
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
        activeThreadId = next.id; renderMessages(true);
      }
    }
    persistThreads(); renderHistory(); renderRailHistory();
  });
  drawer.querySelectorAll("[data-rename]").forEach(f => f.onsubmit = e => {
    e.preventDefault();
    const t = threads.get(f.dataset.rename), value = f.querySelector("input").value.trim();
    if (t && value) {
      t.title = value;
      if (t.liveId && hasSession()) live.updateConversation(t.liveId, { title: value }).catch(() => {});
      historyNote.text = `Renamed to: ${value}`;
    }
    renaming = null; persistThreads(); renderHistory(); renderRailHistory();
  });
  drawer.querySelector("#toggleArchived").onclick = () => { showArchived = !showArchived; renderHistory(); };
}
async function loadLiveHistory() {
  if (!hasSession()) return;
  try {
    const rows = await live.conversations();
    if (Array.isArray(rows)) {
      for (const r of rows) threads.upsert({ id: r.id, liveId: r.id, title: r.title || "Conversation",
        createdAt: Date.parse(r.createdAt) || Date.now(),
        updatedAt: Date.parse(r.updatedAt) || Date.now(),
        pinned: Boolean(r.pinned), archived: Boolean(r.archived), target: r.target || "chat" });
      historyNote.text = "Live conversations from your NEXUS backend.";
      persistThreads(); renderHistory(); renderRailHistory();
    }
  } catch {}
}
function openHistory() {
  drawer.hidden = false; scrim.hidden = false;
  document.body.classList.add("drawer-open");
  renderHistory(); loadLiveHistory();
  document.querySelector("#historySearch").focus();
}
function closeHistory() {
  drawer.hidden = true; scrim.hidden = true;
  document.body.classList.remove("drawer-open");
}
document.querySelector("#historyClose").addEventListener("click", closeHistory);
document.querySelector("#historyNewChat").addEventListener("click", newChat);
scrim.addEventListener("click", closeHistory);
document.addEventListener("keydown", e => { if (e.key === "Escape" && !drawer.hidden) closeHistory(); });
document.querySelector("#historySearch").addEventListener("input", e => {
  historyQuery = e.target.value.trim().toLowerCase(); renderHistory();
});
if (params.get("history") === "open") openHistory();

// ---- Voice interface: state reflects actual recognition ----
const voiceOverlay = document.querySelector("#voiceOverlay");
const voiceOrb = document.querySelector("#voiceOrb");
const voiceState = document.querySelector("#voiceState");
const voiceTranscript = document.querySelector("#voiceTranscript");
const voiceNote = document.querySelector("#voiceNote");
document.querySelector("#voiceClose").innerHTML = icon("x");
document.querySelector("#voiceKeyboard").innerHTML = icon("keyboard", 22);
document.querySelector("#voiceMic").innerHTML = icon("mic", 26);
document.querySelector("#voiceStop").innerHTML = icon("stop", 20);
let recognition = null, voiceTranscriptText = "";
function setVoice(stateName, label) {
  voiceOrb.dataset.state = stateName;
  voiceState.textContent = label;
  document.querySelector("#voiceWave").classList.toggle("is-live", stateName === "listening");
  document.querySelector("#voiceMic").classList.toggle("is-recording", stateName === "listening");
}
function stopVoice(label = "Tap the mic to talk.") {
  if (recognition) { try { recognition.stop(); } catch {} recognition = null; }
  setVoice("idle", label);
}
function openVoice(sample = false) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR && !sample) { toast("Voice input is not supported in this browser. Type instead."); return; }
  voiceOverlay.hidden = false;
  document.body.classList.add("drawer-open");
  if (sample) {
    setVoice("listening", "I'm listening.");
    voiceTranscript.textContent = "\u201CFind some project ideas for my data science portfolio...\u201D";
    return;
  }
  startVoice();
}
function closeVoice() {
  stopVoice();
  voiceOverlay.hidden = true;
  document.body.classList.remove("drawer-open");
}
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
document.querySelector("#voiceClose").addEventListener("click", closeVoice);
document.querySelector("#voiceStop").addEventListener("click", () => stopVoice("Stopped."));
document.querySelector("#voiceMic").addEventListener("click", () =>
  recognition ? stopVoice("Got it.") : startVoice());
document.querySelector("#voiceKeyboard").addEventListener("click", () => {
  const text = voiceTranscriptText;
  closeVoice();
  ctx.open("chat");
  if (text) prefillComposer(text); else composerInput.focus();
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && !voiceOverlay.hidden) closeVoice();
});
if (params.get("voice") === "open") openVoice(true);

renderMessages(true);
renderRailHistory();
render();
loadModelOptions();
loadLiveHistory();
