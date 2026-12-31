// NEXUS Auto-Browse side panel (v2.1.1).
// Pairing (api/token) is read from chrome.storage.local and never written
// here. Transient UI state (selected tabs) lives in chrome.storage.session
// only. No page-storage APIs are used anywhere in this extension.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
// Status mirrors next to Send and the permission button too: the top
// line is off-screen when scrolled down, which read as "nothing reacts".
const status = (m) => { for (const id of ["status", "sendstatus", "permstatus"]) {
  const n = $(id); if (n) n.textContent = m || ""; } };

$("ver").textContent = "v" + chrome.runtime.getManifest().version;

let selected = new Set();

async function renderTabs() {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const active = tabs.find((t) => t.active);
  if (active) {
    $("activetab").innerHTML =
      "<b>" + esc(active.title || "(untitled)") + "</b><br><span style='font-size:11px;color:#9fb0e8'>" +
      esc(active.url || "") + "</span>";
  }
  // Restore transient selection; default to the active tab only.
  const { nexusSelectedTabs } = await chrome.storage.session.get(["nexusSelectedTabs"]);
  const valid = new Set(tabs.map((t) => t.id));
  selected = new Set((nexusSelectedTabs || []).filter((id) => valid.has(id)));
  if (!selected.size && active) selected.add(active.id);

  $("tabs").innerHTML = tabs.map((t) =>
    '<label class="tab"><input type="checkbox" data-tabid="' + t.id + '"' +
    (selected.has(t.id) ? " checked" : "") + ">" +
    '<span><span class="t">' + esc(t.title || "(untitled)") + "</span>" +
    (t.active ? '<span class="badge">active</span>' : "") +
    '<br><span class="u">' + esc(t.url || "") + "</span></span></label>"
  ).join("");
  for (const box of $("tabs").querySelectorAll("input[type=checkbox]")) {
    box.onchange = async () => {
      const id = Number(box.getAttribute("data-tabid"));
      if (box.checked) selected.add(id); else selected.delete(id);
      await chrome.storage.session.set({ nexusSelectedTabs: [...selected] });
      renderInclude();
    };
  }
  renderInclude();
}
function renderInclude() {
  $("includelabel").textContent = "Include " + selected.size + " selected tab" +
    (selected.size === 1 ? "" : "s");
  $("send").textContent = "Send to NEXUS (include " + selected.size + " selected tab" +
    (selected.size === 1 ? "" : "s") + ")";
}

// Optional all-sites host permission: requested ONLY from this explicit
// click, so NEXUS can read the tabs you selected. Declining changes nothing.
async function renderHostPerm() {
  const origins = ["http://*/*", "https://*/*"];
  const granted = await chrome.permissions.contains({ origins }).catch(() => false);
  $("hostpermstate").textContent = granted
    ? "All-sites read permission: granted by you."
    : "All-sites read permission: not granted. Multi-tab read needs it; " +
      "without it only the active tab (activeTab) can be read.";
  $("hostperm").style.display = granted ? "none" : "block";
}
$("hostperm").onclick = async () => {
  const ok = await chrome.permissions.request({ origins: ["http://*/*", "https://*/*"] })
    .catch(() => false);
  status(ok ? "Permission granted." : "Permission declined. Nothing changed.");
  renderHostPerm();
};

$("send").onclick = async () => {
  const goal = $("goal").value.trim();
  if (!goal) return status("Write a goal first.");
  const { api, token } = await chrome.storage.local.get(["api", "token"]);
  if (!api || !token) return status("Not paired yet. Pair in the extension popup first.");
  status("Sending to NEXUS...");
  try {
    // Device-token auth; the server endpoint also accepts an admin session.
    const r = await fetch(api.replace(/\/$/, "") + "/api/browser/tasks", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify({ goal, tabIds: [...selected], source: "sidepanel" }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return status("Server " + r.status + ": " + (data.error || "request failed"));
    status("Task sent" + (data.taskId || data.id ? " (" + (data.taskId || data.id) + ")" : "") + ".");
    await chrome.runtime.sendMessage({ type: "nexus-task-control", action: "start",
      goal, taskId: data.taskId || data.id || null }).catch(() => {});
    renderState();
  } catch (e) { status("Send failed: " + String(e.message || e)); }
};

for (const action of ["pause", "takeover", "resume", "stop"]) {
  $(action).onclick = async () => {
    await chrome.runtime.sendMessage({ type: "nexus-task-control", action }).catch(() => {});
    renderState();
  };
}

let pendingApproval = null;
$("approve").onclick = async () => {
  if (!pendingApproval) return;
  const r = await chrome.runtime.sendMessage(
    { type: "nexus-approve", id: pendingApproval.id }).catch(() => null);
  status(r && r.ok
    ? "Approved. NEXUS re-issues this exact action with approval; nothing else is approved."
    : "Approve failed: " + ((r && r.error) || "no response"));
  renderState();
};

async function renderState() {
  const s = await chrome.storage.session.get(
    ["nexusTask", "nexusLog", "nexusPendingApproval"]);
  const task = s.nexusTask || { state: "idle" };
  $("taskstate").textContent = "Task state: " + task.state +
    (task.goal ? " - " + task.goal : "");
  const log = s.nexusLog || [];
  $("log").textContent = log.length
    ? log.map((e) => e.at.slice(11, 19) + "  " + e.message).join("\n")
    : "No steps yet.";
  $("log").scrollTop = $("log").scrollHeight;
  pendingApproval = (s.nexusPendingApproval &&
    s.nexusPendingApproval.status === "pending") ? s.nexusPendingApproval : null;
  if (pendingApproval) {
    $("approval").style.display = "block";
    $("approvaldetail").innerHTML =
      esc(pendingApproval.action) + " <b>" + esc(pendingApproval.label) + "</b> (" +
      esc(pendingApproval.ref) + ")<br>" + esc(pendingApproval.url || "");
  } else {
    $("approval").style.display = "none";
  }
}

// Live relay: worker writes session state; we re-render on change.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" &&
      (changes.nexusTask || changes.nexusLog || changes.nexusPendingApproval))
    renderState();
});
chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === "nexus-state-update") renderState();
  if (msg && msg.type === "nexus-preview-frame") renderStageFrame(msg.frame);
});
// Live stage: frames are RAM only, never stored. Subscribe as a viewer so
// the streamer runs only while this panel (or the phone) is watching.
function renderStageFrame(f) {
  if (!f) return;
  const t = f.telemetry || {}, img = $("stageimg");
  $("stageredacted").hidden = f.redacted !== true;
  if (f.image && !f.redacted) { img.src = f.image; img.hidden = false; }
  const verb = { click: "Tapping", type: "Typing", scroll: "Scrolling",
    upload: "Uploading", navigate: "Opening", select: "Selecting" }[t.type] || "Working";
  $("stagepill").textContent = f.redacted ? "Sensitive screen: your turn"
    : verb + (t.label ? " " + t.label : "") + "...";
  const cursor = $("stagecursor"); cursor.hidden = false;
  cursor.style.left = ((t.xNorm ?? 0.5) * 100) + "%";
  cursor.style.top = ((t.yNorm ?? 0.5) * 100) + "%";
  const hl = $("stagehl");
  if (Array.isArray(t.boxNorm)) { hl.hidden = false;
    hl.style.left = (t.boxNorm[0] * 100) + "%";
    hl.style.top = (t.boxNorm[1] * 100) + "%";
    hl.style.width = (t.boxNorm[2] * 100) + "%";
    hl.style.height = (t.boxNorm[3] * 100) + "%";
  } else hl.hidden = true;
  const li = document.createElement("li");
  li.textContent = $("stagepill").textContent;
  const steps = $("stagesteps"); steps.appendChild(li);
  while (steps.children.length > 30) steps.firstChild.remove();
}
chrome.runtime.sendMessage({ type: "nexus-preview-subscribe", subscribed: true })
  .catch(() => {});
addEventListener("beforeunload", () => {
  chrome.runtime.sendMessage({ type: "nexus-preview-subscribe", subscribed: false })
    .catch(() => {});
});
chrome.tabs.onActivated.addListener(() => renderTabs());
chrome.tabs.onUpdated.addListener((_id, info) => { if (info.title || info.url) renderTabs(); });
chrome.tabs.onRemoved.addListener(() => renderTabs());

renderTabs();
renderHostPerm();
renderState();
