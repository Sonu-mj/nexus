import "./workspaces.js";
import { getWorkspace, MODES } from "./registry.js";
import { api, live, login, logout, hasSession } from "./api.js";

const params = new URLSearchParams(location.search);
const state = {
  view: getWorkspace(params.get("view")) ? params.get("view") : "home",
  mode: MODES.includes(params.get("mode")) ? params.get("mode") : null,
  conversationVisible: true,
  engineUnlocked: sessionStorage.getItem("nexus-engine-unlocked") === "unlocked",
  messages: [
    { role: "assistant", text: "This thread stays with you when the workspace expands." },
    { role: "user", text: "Search my inbox for NEXUS, read-only." },
    { role: "assistant", text: "Sample result: 51 rows observed. The browser workspace shows each verified step." }
  ]
};
if (!state.mode) state.mode = getWorkspace(state.view).defaultMode;
state.conversationVisible = state.mode !== "full";

const shell = document.querySelector("#shell");
const conversationSlot = document.querySelector("#conversationSlot");
const workspaceSlot = document.querySelector("#workspaceSlot");
const fab = document.querySelector("#conversationFab");

// One conversation DOM node for the whole session: moving between
// inline / split / full-screen never recreates or loses the thread.
const conversationNode = document.querySelector("#conversationTemplate").content.firstElementChild.cloneNode(true);
conversationSlot.append(conversationNode);
const messagesEl = conversationNode.querySelector("#messages");
const escapeHtml = text => text.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function renderMessages() {
  messagesEl.innerHTML = state.messages.map(m =>
    `<div class="msg ${m.role}"><small>${m.role === "user" ? "You" : "NEXUS"}</small>${escapeHtml(m.text)}</div>`).join("");
  messagesEl.scrollTop = messagesEl.scrollHeight;
}
async function send(text) {
  const clean = text.trim();
  if (!clean) return;
  state.messages.push({ role: "user", text: clean });
  if (!hasSession()) {
    state.messages.push({ role: "assistant", text: "Log in from My space to use the live backend. Nothing was executed." });
    renderMessages(); return;
  }
  state.messages.push({ role: "assistant", text: "Working..." });
  renderMessages();
  try {
    const r = await live.chat(clean);
    state.messages[state.messages.length - 1] =
      { role: "assistant", text: r.text || r.reply || "Done." };
  } catch (e) {
    state.messages[state.messages.length - 1] =
      { role: "assistant", text: `Live request failed: ${e.message}. Nothing was charged; Rs 0 guard stays on.` };
  }
  renderMessages();
}
conversationNode.querySelector("#composer").addEventListener("submit", e => {
  e.preventDefault();
  const input = conversationNode.querySelector("#composerInput");
  send(input.value); input.value = "";
});
conversationNode.querySelector("#conversationHistory").addEventListener("click", () => ctx.openHistory());
conversationNode.querySelector("#conversationHome").addEventListener("click", () => ctx.open("home"));
conversationNode.querySelectorAll("[data-prompt]").forEach(b =>
  b.addEventListener("click", () => { send(b.dataset.prompt); ctx.open(b.dataset.open); }));

const ctx = {
  send, api, live, login, logout, hasSession,
  get mode() { return state.mode; },
  get engineUnlocked() { return state.engineUnlocked; },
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
  unlockEngine() {
    state.engineUnlocked = true;
    sessionStorage.setItem("nexus-engine-unlocked", "unlocked");
    render();
  },
  lockEngine() {
    state.engineUnlocked = false;
    sessionStorage.removeItem("nexus-engine-unlocked");
    render();
  },
  // Contextual workspace controls replace the temporary global navigation:
  // every workspace header carries only the actions that fit that task.
  bindControls(el) {
    el.querySelectorAll("[data-open]").forEach(b => b.onclick = () => ctx.open(b.dataset.open));
    el.querySelectorAll("[data-mode]").forEach(b => b.onclick = () => ctx.setMode(b.dataset.mode));
    el.querySelectorAll("[data-toggle-conversation]").forEach(b => b.onclick = () => ctx.toggleConversation());
  }
};

function render() {
  document.body.className = `view-${state.view}`;
  shell.className = `shell mode-${state.mode}${state.conversationVisible ? "" : " conversation-hidden"}`;
  const showFab = state.view !== "home" && !state.conversationVisible;
  fab.hidden = !showFab;
  fab.setAttribute("aria-expanded", String(state.conversationVisible));
  fab.lastChild.textContent = state.conversationVisible ? " Hide conversation" : " Conversation";
  workspaceSlot.innerHTML = "";
  getWorkspace(state.view).render(workspaceSlot, ctx);
  const url = new URL(location.href);
  url.searchParams.set("view", state.view);
  url.searchParams.set("mode", state.mode);
  history.replaceState(null, "", url);
}
fab.addEventListener("click", () => ctx.toggleConversation());

// History drawer: overlay on desktop, full view on mobile. Never a
// permanent sidebar. Searchable, grouped by date, restores workspaces.
const drawer = document.querySelector("#historyDrawer");
const scrim = document.querySelector("#historyScrim");
let historyItems = [
  { title: "Search my inbox for NEXUS", group: "Today", target: "browser", pinned: true },
  { title: "Drive backup and restore test", group: "Today", target: "memory" },
  { title: "Expense tracker update", group: "Today", target: "dev" },
  { title: "Free browser capacity research", group: "Yesterday", target: "research" },
  { title: "Internship application draft", group: "Yesterday", target: "chat" },
  { title: "Provider onboarding plan", group: "Earlier", target: "memory" },
  { title: "Daily improvement report", group: "Earlier", target: "activity" }
];
let historyQuery = "", showArchived = false, confirmDelete = null, renaming = null;
const historyNote = { text: "" };
function renderHistory() {
  document.querySelector("#historyNote").textContent = historyNote.text;
  const match = h => !historyQuery || h.title.toLowerCase().includes(historyQuery);
  const visible = historyItems.filter(h => match(h) && (showArchived || !h.archived));
  const groups = [["Pinned", visible.filter(h => h.pinned && !h.archived)],
    ...["Today", "Yesterday", "Earlier"].map(g =>
      [g, visible.filter(h => h.group === g && !h.pinned && !h.archived)]),
    ["Archived", visible.filter(h => h.archived)]].filter(([, items]) => items.length);
  document.querySelector("#historyList").innerHTML = (groups.length ? groups.map(([g, items]) => `
    <h3 class="section-title">${g}</h3>
    <div class="list">${items.map(h => { const i = historyItems.indexOf(h); return `
      <div class="list-item history-row">
        ${renaming === i ? `<form data-rename="${i}" class="memory-edit">
            <label class="sr" for="rename${i}">New name</label>
            <input id="rename${i}" value="${escapeHtml(h.title)}">
            <button class="primary-btn" type="submit">Save</button></form>`
          : `<button class="history-open" data-open-history="${i}">
               <strong>${escapeHtml(h.title)}</strong>
               <small>${h.archived ? "Archived - " : ""}Opens its workspace - sample</small></button>`}
        <div class="task-actions">
          <button class="quiet-btn" data-h="pin" data-i="${i}">${h.pinned ? "Unpin" : "Pin"}</button>
          <button class="quiet-btn" data-h="rename" data-i="${i}">Rename</button>
          <button class="quiet-btn" data-h="archive" data-i="${i}">${h.archived ? "Restore" : "Archive"}</button>
          ${confirmDelete === i
            ? `<button class="danger-btn" data-h="delete" data-i="${i}">Confirm delete</button>
               <button class="quiet-btn" data-h="cancel" data-i="${i}">Keep</button>`
            : `<button class="quiet-btn" data-h="askDelete" data-i="${i}">Delete</button>`}
        </div>
      </div>`; }).join("")}</div>`).join("")
    : `<p class="fine">No conversation matches that search.</p>`) +
    `<div class="task-actions"><button class="quiet-btn" id="toggleArchived">
       ${showArchived ? "Hide archived" : "Show archived"}</button></div>`;
  drawer.querySelectorAll("[data-open-history]").forEach(b => b.onclick = () => {
    const h = historyItems[Number(b.dataset.openHistory)];
    closeHistory(); ctx.open(h.target);
  });
  drawer.querySelectorAll("[data-h]").forEach(b => b.onclick = () => {
    const i = Number(b.dataset.i), h = historyItems[i], act = b.dataset.h;
    if (act === "pin") { h.pinned = !h.pinned; historyNote.text = `${h.pinned ? "Pinned" : "Unpinned"}: ${h.title} (saved on this device only).`; }
    if (act === "rename") renaming = i;
    if (act === "archive") { h.archived = !h.archived; historyNote.text = `${h.archived ? "Archived" : "Restored"}: ${h.title} (saved on this device only).`; }
    if (act === "askDelete") confirmDelete = i;
    if (act === "cancel") confirmDelete = null;
    if (act === "delete") { historyItems.splice(i, 1); confirmDelete = null;
      historyNote.text = `Deleted: ${h.title} (saved on this device only).`; }
    renderHistory();
  });
  drawer.querySelectorAll("[data-rename]").forEach(f => f.onsubmit = e => {
    e.preventDefault();
    const i = Number(f.dataset.rename), value = f.querySelector("input").value.trim();
    if (value) { historyItems[i].title = value; historyNote.text = `Renamed to: ${value} (saved on this device only).`; }
    renaming = null; renderHistory();
  });
  drawer.querySelector("#toggleArchived").onclick = () => { showArchived = !showArchived; renderHistory(); };
}
async function loadLiveHistory() {
  if (!hasSession()) return;
  try {
    const rows = await live.conversations();
    if (Array.isArray(rows) && rows.length) {
      historyItems = rows.map(r => ({ title: r.title || "Conversation",
        group: "Earlier", target: "chat", liveId: r.id }));
      historyNote.text = "Live conversations from your NEXUS backend.";
      renderHistory();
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
scrim.addEventListener("click", closeHistory);
document.addEventListener("keydown", e => { if (e.key === "Escape" && !drawer.hidden) closeHistory(); });
document.querySelector("#historySearch").addEventListener("input", e => {
  historyQuery = e.target.value.trim().toLowerCase(); renderHistory();
});
if (params.get("history") === "open") openHistory();

// Voice interface: orb rings, waveform and transcript reflect the actual
// recognition state. Unsupported browsers say so instead of faking it.
const voiceOverlay = document.querySelector("#voiceOverlay");
const voiceOrb = document.querySelector("#voiceOrb");
const voiceState = document.querySelector("#voiceState");
const voiceTranscript = document.querySelector("#voiceTranscript");
const voiceNote = document.querySelector("#voiceNote");
let recognition = null, voiceTranscriptText = "";
function setVoice(state, label) {
  voiceOrb.dataset.state = state;
  voiceState.textContent = label;
  document.querySelector("#voiceWave").classList.toggle("is-live", state === "listening");
}
function stopVoice(label = "Tap the mic to talk.") {
  if (recognition) { try { recognition.stop(); } catch {} recognition = null; }
  setVoice("idle", label);
}
function openVoice(sample = false) {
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
  recognition.onerror = () => { recognition = null; setVoice("idle", "I could not hear that."); };
  recognition.start();
}
document.querySelector("#voiceClose").addEventListener("click", closeVoice);
document.querySelector("#voiceStop").addEventListener("click", () => stopVoice("Stopped."));
document.querySelector("#voiceMic").addEventListener("click", () =>
  recognition ? stopVoice("Got it.") : startVoice());
document.querySelector("#voiceKeyboard").addEventListener("click", () => {
  const text = voiceTranscriptText;
  closeVoice();
  ctx.open("chat");
  const input = conversationNode.querySelector("#composerInput");
  if (text) input.value = text;
  input.focus();
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && !voiceOverlay.hidden) closeVoice();
});
if (params.get("voice") === "open") openVoice(true);
renderMessages();
render();
