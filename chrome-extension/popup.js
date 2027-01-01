const $ = (id) => document.getElementById(id);
const out = (m) => { $("out").textContent = typeof m === "string" ? m : JSON.stringify(m, null, 1); };
chrome.storage.local.get(["api", "token"]).then(({ api, token }) => {
  $("api").value = api || "https://nexus-api.crazzyjadu.workers.dev";
  if (token) $("token").placeholder = "Device token saved (paste to replace)";
});
async function cfg() {
  const api = $("api").value.trim().replace(/\/$/, "");
  let token = $("token").value.trim();
  if (!token) token = (await chrome.storage.local.get(["token"])).token || "";
  return { api, token };
}
$("save").onclick = async () => {
  const { api, token } = await cfg();
  if (!token) return out("Paste the device token from the NEXUS dashboard Devices card first.");
  await chrome.storage.local.set({ api, token }); $("token").value = "";
  const r = await fetch(api + "/api/devices/heartbeat", { method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + token }, body: JSON.stringify({ extensionVersion: chrome.runtime.getManifest().version, protocolVersion: 2, supportedActions: ["snapshot","extract","scroll","click","type","navigate","gmail_search","som_snapshot","som_click","som_type","list_tabs","read_tab","read_multiple_tabs","click_ref","type_ref","select_ref","wait_for","screenshot_tab","read_page_diagnostics"] }) });
  out(await r.json());
};
async function inTab(fn, args) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || /nexus-api\.crazzyjadu\.workers\.dev/.test(tab.url || "") ||
      /^(chrome|chrome-extension|edge|about|devtools):/.test(tab.url || ""))
    throw new Error("SELF_LOCK_BLOCKED: switch to a non-NEXUS tab first");
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: fn, args });
  return { tab, result };
}
// Accessibility-first snapshot: roles/labels/headings/links/buttons/inputs.
// Input VALUES are never read; password fields are excluded entirely.
function snapshotPage() {
  const txt = (el) => (el.innerText || el.getAttribute("aria-label") || el.value || "").trim().slice(0, 120);
  return {
    url: location.href, title: document.title,
    headings: [...document.querySelectorAll("h1,h2,h3")].slice(0, 30).map(txt),
    links: [...document.querySelectorAll("a[href]")].slice(0, 50).map((a) => ({ text: txt(a), href: a.href })),
    buttons: [...document.querySelectorAll("button,[role=button]")].slice(0, 50).map(txt),
    inputs: [...document.querySelectorAll("input,textarea,select")]
      .filter((i) => i.type !== "password").slice(0, 50)
      .map((i) => ({ type: i.type || i.tagName, name: i.name || "", label: i.getAttribute("aria-label") || i.placeholder || "" })),
    text: document.body.innerText.replace(/\s+/g, " ").slice(0, 8000),
  };
}
$("snap").onclick = async () => {
  const { api, token } = await cfg();
  const { result } = await inTab(snapshotPage, []);
  out(result);
  if (token) {
    const r = await fetch(api + "/api/devices/snapshot", { method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify({ url: result.url, title: result.title, snapshot: result }) });
    out({ sent: await r.json(), title: result.title, headings: result.headings });
  }
};
$("click").onclick = async () => out((await inTab((sel) => {
  const el = document.querySelector(sel); if (!el) return "not found: " + sel;
  el.scrollIntoView(); el.click(); return "clicked " + sel;
}, [$("sel").value])).result);
$("type").onclick = async () => out((await inTab((sel, text) => {
  const el = document.querySelector(sel); if (!el) return "not found: " + sel;
  if (el.type === "password") return "refused: password field";
  el.focus(); el.value = text;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return "typed into " + sel;
}, [$("sel").value, $("txt").value])).result);
$("scroll").onclick = async () => out((await inTab(() => { scrollBy(0, innerHeight * 0.8); return "scrolled"; }, [])).result);

// --- free auto-update check (manifest on GitHub Pages) ---
$("ver").textContent = "v" + chrome.runtime.getManifest().version;
function showUpdate(info) {
  if (!info) return out("Update check failed (offline?). Try again.");
  if (!info.updateAvailable)
    return out("Extension is up to date: v" + info.current + " (latest v" + info.latest + ").");
  $("updatebox").style.display = "block";
  $("updatetitle").textContent = "Update available: v" + info.current + " -> v" + info.latest;
  $("updatenotes").textContent = info.notes || "";
  $("downloadupdate").onclick = () => chrome.tabs.create({ url: info.downloadUrl });
  $("downloadupdater").onclick = () => chrome.tabs.create({
    url: "https://nexus-api.crazzyjadu.workers.dev/chrome-extension/update-nexus-companion.bat" });
  out("Update v" + info.latest + " available. Run the one-click updater (fixed folder), then reload in chrome://extensions. Pairing stays.");
}
$("openext").onclick = async () => {
  try { await chrome.tabs.create({ url: "chrome://extensions" }); }
  catch (e) { out("Open a new tab and type chrome://extensions in the address bar, then click the reload icon on NEXUS Companion."); }
};
$("checkupdate").onclick = async () => {
  out("Checking for updates...");
  const info = await chrome.runtime.sendMessage({ type: "nexus-check-update" }).catch(() => null);
  showUpdate(info);
};
chrome.storage.local.get(["updateInfo"]).then(({ updateInfo }) => {
  if (updateInfo && updateInfo.updateAvailable) showUpdate(updateInfo);
});

// Optional permissions: requested ONLY from this explicit click, never
// silently. Pending optional permissions are reported in heartbeat.
(async () => {
  const optional = chrome.runtime.getManifest().optional_permissions || [];
  const granted = (await chrome.permissions.getAll().catch(() => ({}))).permissions || [];
  const pending = optional.filter((p) => !granted.includes(p));
  $("proto").textContent = "protocol v2, actions: snapshot/extract/scroll/click/type/navigate/gmail_search/som_*/list_tabs/read_tab/read_multiple_tabs/click_ref/type_ref/select_ref/wait_for/screenshot_tab/read_page_diagnostics" +
    (pending.length ? " | pending optional: " + pending.join(",") : " | no pending permissions");
  if (pending.length) { $("optperm").style.display = "block";
    $("optperm").onclick = async () => {
      const ok = await chrome.permissions.request({ permissions: pending });
      out(ok ? "Optional permission granted by you." : "Optional permission declined. Nothing changed.");
      if (ok) $("optperm").style.display = "none";
    }; }
})();

// Side panel is the Auto-Browse control surface. Chrome requires the
// user gesture for sidePanel.open(), and any await before the call can
// expire it, so cache the window id at popup load and open synchronously
// inside the click handler.
let cachedWindowId = null;
chrome.windows.getCurrent().then(win => { cachedWindowId = win?.id ?? null; })
  .catch(() => { cachedWindowId = null; });
$("opensidepanel").onclick = () => {
  if (cachedWindowId == null) {
    out("Side panel window not ready yet. Click Open Side Panel again.");
    chrome.windows.getCurrent().then(win => { cachedWindowId = win?.id ?? null; })
      .catch(() => {});
    return;
  }
  chrome.sidePanel.open({ windowId: cachedWindowId })
    .then(() => window.close())
    .catch(e => out("Side panel unavailable in this Chrome: " + String(e.message || e)));
};

$("opennexus").onclick = () =>
  chrome.tabs.create({ url: "https://nexus-api.crazzyjadu.workers.dev/" });
