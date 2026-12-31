import "./workspaces.js";
import { getWorkspace, MODES } from "./registry.js";

const params = new URLSearchParams(location.search);
const state = {
  view: getWorkspace(params.get("view")) ? params.get("view") : "home",
  mode: MODES.includes(params.get("mode")) ? params.get("mode") : null,
  conversationVisible: true,
  engineUnlocked: sessionStorage.getItem("nexus-prototype-engine") === "unlocked",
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
function send(text) {
  const clean = text.trim();
  if (!clean) return;
  state.messages.push({ role: "user", text: clean });
  state.messages.push({ role: "assistant", text: "Prototype reply only - no backend is connected, so nothing was executed." });
  renderMessages();
}
conversationNode.querySelector("#composer").addEventListener("submit", e => {
  e.preventDefault();
  const input = conversationNode.querySelector("#composerInput");
  send(input.value); input.value = "";
});
conversationNode.querySelector("#conversationHome").addEventListener("click", () => ctx.open("home"));
conversationNode.querySelectorAll("[data-prompt]").forEach(b =>
  b.addEventListener("click", () => { send(b.dataset.prompt); ctx.open(b.dataset.open); }));

const ctx = {
  send,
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
  unlockEngine() {
    state.engineUnlocked = true;
    sessionStorage.setItem("nexus-prototype-engine", "unlocked");
    render();
  },
  lockEngine() {
    state.engineUnlocked = false;
    sessionStorage.removeItem("nexus-prototype-engine");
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
renderMessages();
render();
