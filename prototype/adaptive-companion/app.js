import "./workspaces.js";
import { getWorkspace, listWorkspaces, MODES } from "./registry.js";

const params = new URLSearchParams(location.search);
const state = {
  view: getWorkspace(params.get("view")) ? params.get("view") : "home",
  mode: MODES.includes(params.get("mode")) ? params.get("mode") : null,
  conversationVisible: true,
  messages: [
    { role: "assistant", text: "Prototype conversation. This thread stays with you when the workspace expands." },
    { role: "user", text: "Search my inbox for NEXUS, read-only." },
    { role: "assistant", text: "Sample result: 51 rows observed. Open the Browser workspace to see the execution view." }
  ]
};
if (!state.mode) state.mode = getWorkspace(state.view).defaultMode;

const shell = document.querySelector("#shell");
const conversationSlot = document.querySelector("#conversationSlot");
const workspaceSlot = document.querySelector("#workspaceSlot");
const nav = document.querySelector("#viewNav");

// One conversation DOM node for the whole session: moving between
// inline / split / full-screen never recreates or loses the thread.
const conversationNode = document.querySelector("#conversationTemplate").content.firstElementChild.cloneNode(true);
conversationSlot.append(conversationNode);
const messagesEl = conversationNode.querySelector("#messages");

function renderMessages() {
  messagesEl.innerHTML = state.messages.map(m =>
    `<div class="msg ${m.role}"><small>${m.role === "user" ? "You" : "NEXUS"} - prototype</small>${m.text.replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]))}</div>`).join("");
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
conversationNode.querySelectorAll("[data-prompt]").forEach(b =>
  b.addEventListener("click", () => send(b.dataset.prompt)));

const ctx = {
  send,
  open(id) { state.view = id; state.mode = getWorkspace(id).defaultMode; render(); },
  setMode(mode) { if (MODES.includes(mode)) { state.mode = mode; render(); } }
};

function render() {
  document.body.classList.toggle("view-home", state.view === "home");
  shell.className = `shell mode-${state.mode}${state.conversationVisible ? "" : " conversation-hidden"}`;
  document.querySelectorAll("[data-mode]").forEach(b =>
    b.setAttribute("aria-pressed", String(b.dataset.mode === state.mode)));
  nav.innerHTML = listWorkspaces().map(w =>
    `<button data-view="${w.id}" aria-current="${w.id === state.view ? "page" : "false"}" title="${w.description}">${w.label}</button>`).join("");
  nav.querySelectorAll("[data-view]").forEach(b => b.onclick = () => ctx.open(b.dataset.view));
  workspaceSlot.innerHTML = "";
  getWorkspace(state.view).render(workspaceSlot, ctx);
  const url = new URL(location.href);
  url.searchParams.set("view", state.view);
  url.searchParams.set("mode", state.mode);
  history.replaceState(null, "", url);
}
document.querySelectorAll("[data-mode]").forEach(b =>
  b.addEventListener("click", () => ctx.setMode(b.dataset.mode)));
document.querySelector("#conversationToggle").addEventListener("click", e => {
  state.conversationVisible = !state.conversationVisible;
  e.currentTarget.setAttribute("aria-expanded", String(state.conversationVisible));
  render();
});
renderMessages();
render();
