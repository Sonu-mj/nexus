// Frozen thin-shell host (Driver v1). All UI lives in the cloud Worker;
// this file only bridges origin-locked postMessages to background.js.
// It never executes remote code and stores nothing.
const WORKER_ORIGIN = "https://nexus-api.crazzyjadu.workers.dev";
const ALLOWED = new Set(["nexus-driver-command","nexus-task-control",
  "nexus-approve","nexus-config-refresh"]);
window.addEventListener("message", (event) => {
  if (event.origin !== WORKER_ORIGIN) return; // drop all other origins
  const msg = event.data;
  if (!msg || typeof msg !== "object" || !ALLOWED.has(msg.type)) return;
  chrome.runtime.sendMessage(msg).then((res) => {
    document.getElementById("cloud").contentWindow.postMessage(
      { type: "nexus-driver-result", id: msg.id || null, result: res || null },
      WORKER_ORIGIN);
  }).catch(() => {});
});
chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "nexus-active-tab")
    document.getElementById("cloud").contentWindow.postMessage(
      { type: "nexus-active-tab", activeTab: msg.activeTab }, WORKER_ORIGIN);
});
chrome.runtime.sendMessage({ type: "nexus-config-refresh" }).then((res) => {
  const badge = document.getElementById("badge");
  if (res && res.compatible === false) {
    badge.textContent = "Driver update needed: reload the extension once.";
    badge.className = "alert";
  } else if (res && res.badge) badge.textContent = res.badge;
}).catch(() => {});
