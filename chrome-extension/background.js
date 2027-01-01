// Laptop execution worker: heartbeat + poll queued jobs every 30s while
// Chrome is open, execute in the active tab, report result. No paid hosting:
// when the laptop is offline jobs stay queued in D1 and resume on next poll.
// Token lives only in chrome.storage.local; server stores only its hash.
// Consequential jobs (click/type/navigate) were approved by the user at
// creation in the dashboard; password/banking are refused here and server-side.
const CAPS = ["dom", "accessibility", "screenshot", "click", "type", "scroll", "navigate", "extract", "sidepanel", "multi-tab", "ref-actions", "diagnostics"];
const EXT_VERSION = chrome.runtime.getManifest().version;
// Stable execution layer: predefined locally packaged actions only.
// Planning/workflows/models/site parameters live in the cloud backend;
// commands are strictly validated JSON. No remote JS, eval or scripts.
const PROTOCOL_VERSION = 2, ACTION_LIBRARY_VERSION = "2.5.1";
const ACTION_FIELDS = { snapshot: [], extract: [], scroll: [],
  click: ["selector"], type: ["selector", "text"],
  navigate: ["url", "callerSurface"], gmail_search: ["query"],
  som_snapshot: [], som_click: ["index"], som_type: ["index", "text"],
  // v2.1.0 auto-browse primitives. tabId/urlHash/domEpoch/approved are
  // optional (see OPTIONAL_FIELDS); tabIds is a CSV string of tab ids.
  list_tabs: [], read_tab: ["tabId", "windowId"], read_multiple_tabs: ["tabIds"],
  click_ref: ["ref", "tabId", "windowId", "urlHash", "domEpoch", "approved"],
  type_ref: ["ref", "text", "tabId", "windowId", "urlHash", "domEpoch", "approved", "pressEnter"],
  go_back: ["tabId", "windowId"],
  select_ref: ["ref", "value", "tabId", "windowId", "urlHash", "domEpoch", "approved"],
  wait_for: ["text", "tabId", "windowId"], screenshot_tab: ["tabId", "windowId"],
  upload_ref: ["ref", "fileName", "fileType", "fileDataUrl", "tabId", "windowId", "urlHash", "domEpoch", "approved"],
  scroll_ref: ["direction", "tabId", "windowId"],
  read_page_diagnostics: ["tabId", "windowId"],
  snapshot_tab: ["tabId", "windowId"], capture_frame: ["tabId", "windowId"],
  read_diagnostics: ["tabId", "windowId"],
  set_overlay_state: ["state", "label", "tabId", "windowId"] };
const OPTIONAL_FIELDS = new Set(["tabId", "windowId", "urlHash", "domEpoch", "approved", "direction", "fileType", "label", "callerSurface", "pressEnter"]);
const SUPPORTED_ACTIONS = Object.keys(ACTION_FIELDS);
function validateCommand(job) {
  const fields = ACTION_FIELDS[job && job.action];
  if (!fields) throw new Error("UNSUPPORTED_DRIVER_COMMAND: " + String(job && job.action).slice(0, 60));
  const payload = { ...((job.payload && typeof job.payload === "object") ? job.payload : {}) };
  // Chrome tab ids are numbers; the server sends them as numbers while
  // this layer works with strings. Normalize at the boundary (accept
  // either, coerce to string) so read_tab/click_ref/type_ref/scroll_ref
  // etc. never fail on type alone. Epoch/approval binding is unchanged:
  // the coerced id must still match the leased tab exactly.
  if (typeof payload.pressEnter === "boolean") payload.pressEnter = payload.pressEnter ? "1" : "";
  for (const idField of ["tabId", "windowId"]) {
    if (payload[idField] == null) continue;
    if (Number.isInteger(payload[idField]) && payload[idField] >= 0)
      payload[idField] = String(payload[idField]);
    else if (typeof payload[idField] !== "string" || !/^\d+$/.test(payload[idField]))
      throw new Error(job.action + " needs numeric " + idField);
  }
  if (Array.isArray(payload.tabIds))
    payload.tabIds = payload.tabIds.map((x) => String(x)).join(",");
  for (const k of Object.keys(payload))
    if (payload[k] != null && !fields.includes(k))
      throw new Error("field not allowed for " + job.action + ": " + k);
  for (const f of fields) {
    if (f === "index") {
      if (!Number.isInteger(payload[f]) || payload[f] < 1 || payload[f] > 60)
        throw new Error(job.action + " needs integer index 1..60");
    } else if (OPTIONAL_FIELDS.has(f)) {
      if (payload[f] != null && typeof payload[f] !== "string")
        throw new Error(job.action + " needs string " + f);
    } else if (typeof payload[f] !== "string" || !payload[f])
      throw new Error(job.action + " needs string " + f);
  }
  return payload;
}
// SELF-LOCK BAN: NEXUS own origin + chrome pages are never leased,
 // locked, overlaid or automated. Enforced here and in the Worker.
function isForbiddenSelfUrl(url) {
  try { const u = new URL(String(url || ""));
    return u.hostname === "nexus-api.crazzyjadu.workers.dev" ||
      (u.hostname === "sonu-mj.github.io" && u.pathname.startsWith("/nexus")) ||
      ["chrome:", "chrome-extension:", "edge:", "about:", "devtools:"]
        .includes(u.protocol);
  } catch { return false; }
}
const isSelfUrl = isForbiddenSelfUrl;
function assertAutomatable(tab, action) {
  if (!tab || isSelfUrl(tab.url))
    throw new Error("SELF_LOCK_BLOCKED: NEXUS/chrome pages are never leased, locked or automated (" +
      (action || "action") + ")");
  return tab;
}
async function bindTargetTab(tab, callerSurface) {
  assertAutomatable(tab, "lease");
  await sessionSet({ nexusTargetTab: { tabId: tab.id, windowId: tab.windowId,
    url: String(tab.url || "").slice(0, 300), callerSurface: callerSurface || null,
    at: new Date().toISOString() } });
  return tab;
}
const withTimeout = (p, ms, label) => Promise.race([p,
  new Promise((_, rej) => setTimeout(() => rej(new Error(
    "DRIVER_RPC_TIMEOUT: " + label + " took over " + ms + "ms; check Chrome Site Access for this site (extension details > Site access > On all sites), then retry")), ms))]);
async function ensureDriverInjected(tabId) {
  const tab = assertAutomatable(await chrome.tabs.get(tabId).catch(() => null), "inject");
  try {
    const [{ result: ready }] = await withTimeout(chrome.scripting.executeScript({
      target: { tabId }, func: () => Boolean(window.__NEXUS_DRIVER_READY__) }), 8000, "driver probe");
    if (!ready) {
      await withTimeout(chrome.scripting.executeScript({ target: { tabId },
        files: ["content/visual-overlay.js"] }), 8000, "driver inject");
      await chrome.scripting.executeScript({ target: { tabId },
        func: () => { window.__NEXUS_DRIVER_READY__ = true; return true; } });
    }
  } catch (e) {
    if (/DRIVER_RPC_TIMEOUT/.test(e.message)) throw e;
    throw new Error("DRIVER_INJECT_FAILED: Chrome Site Access is restricted for " +
      (tab.url || "this tab") + "; allow NEXUS Companion on all sites, then retry (" +
      String(e.message || e).slice(0, 120) + ")");
  }
  return tab;
}
async function ensureNexusTabGroup(tab) {
  if (!tab?.id || isSelfUrl(tab.url) || !chrome.tabs.group) return null;
  try {
    const groups = chrome.tabGroups?.query
      ? await chrome.tabGroups.query({ title: "NEXUS", windowId: tab.windowId }).catch(() => []) : [];
    const existing = (groups || [])[0];
    const groupId = existing
      ? await chrome.tabs.group({ tabIds: [tab.id], groupId: existing.id })
      : await chrome.tabs.group({ tabIds: [tab.id],
          createProperties: { windowId: tab.windowId } });
    if (chrome.tabGroups?.update)
      await chrome.tabGroups.update(groupId, { title: "NEXUS", color: "cyan" }).catch(() => {});
    return groupId;
  } catch (e) { return null; } // grouping is organization, never blocks task
}
async function targetTab() {
  const { nexusTargetTab } = await sessionGet(["nexusTargetTab"]);
  if (!nexusTargetTab?.tabId) return null;
  const tab = await chrome.tabs.get(nexusTargetTab.tabId).catch(() => null);
  return tab && !isSelfUrl(tab.url) ? tab : null;
}
// Pairing persistence: credentials in chrome.storage.local, trusted
// contexts only, migrations never overwrite api/token.
async function mostRecentTargetTab() {
  const tabs = await chrome.tabs.query({});
  return tabs.filter(t => !isForbiddenSelfUrl(t.url) &&
      !BLOCKED_RE.test(t.url || ""))
    .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0) ||
      Number(b.active) - Number(a.active))[0] || null;
}
async function migrateStorage() {
  try { await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }); } catch (e) {}
  try { await chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }); } catch (e) {}
  const stored = await chrome.storage.local.get(null);
  if ((stored.schemaVersion || 1) < 2)
    await chrome.storage.local.set({ schemaVersion: 2,
      pairedAt: stored.pairedAt || null, updateInfo: stored.updateInfo || null });
  // api/token intentionally untouched: pairing survives every update.
}
async function heartbeatMeta() {
  let granted = [], origins = [];
  try { const all = await chrome.permissions.getAll();
    granted = all.permissions || []; origins = all.origins || []; } catch (e) {}
  const optional = chrome.runtime.getManifest().optional_permissions || [];
  return { capabilities: CAPS, extensionVersion: EXT_VERSION,
    protocolVersion: PROTOCOL_VERSION, actionLibraryVersion: ACTION_LIBRARY_VERSION,
    supportedActions: SUPPORTED_ACTIONS, grantedPermissions: granted,
    pendingPermissions: optional.filter((p) => !granted.includes(p)) };
}
// Free update channel: version manifest hosted on GitHub Pages with the
// dashboard. Chrome cannot silently replace unpacked-extension code, so
// we check, badge the icon, and the popup offers one-click download +
// reload steps. Most features ship server-side via the generic job
// protocol, so reloads stay rare (new primitive/permission only).
// Canonical live app: https://nexus-api.crazzyjadu.workers.dev/
const UPDATE_MANIFEST_URL = "https://nexus-api.crazzyjadu.workers.dev/extension-version.json";
function cmpVer(a, b) {
  const pa = String(a).split(".").map(Number), pb = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i]||0) !== (pb[i]||0)) return (pa[i]||0) < (pb[i]||0) ? -1 : 1; }
  return 0;
}
async function checkForUpdate() {
  try {
    const r = await fetch(UPDATE_MANIFEST_URL + "?t=" + Date.now(), { cache: "no-store" });
    const m = await r.json();
    const dl = new URL(String(m.downloadUrl || ""));
    if (!/^\d+\.\d+\.\d+$/.test(String(m.version || "")) ||
        dl.protocol !== "https:" ||
        !["nexus-api.crazzyjadu.workers.dev", "sonu-mj.github.io"].includes(dl.hostname)) return null;
        // download host: canonical workers.dev, github.io = legacy rollback only
    const info = { current: EXT_VERSION, latest: String(m.version),
      updateAvailable: cmpVer(EXT_VERSION, m.version) < 0,
      downloadUrl: dl.href, notes: String(m.notes || "").slice(0, 300),
      checkedAt: new Date().toISOString() };
    await chrome.storage.local.set({ updateInfo: info });
    await chrome.action.setBadgeText({ text: info.updateAvailable ? "NEW" : "" });
    if (info.updateAvailable)
      await chrome.action.setBadgeBackgroundColor({ color: "#2b4bff" });
    await chrome.action.setTitle({ title: info.updateAvailable
      ? "NEXUS Companion - update " + info.latest + " available, click to update"
      : "NEXUS Companion" });
    return info;
  } catch (e) { return null; /* offline: retry on next alarm */ }
}
async function cfg() {
  const { api, token } = await chrome.storage.local.get(["api", "token"]);
  return api && token ? { api: api.replace(/\/$/, ""), token } : null;
}
async function post(c, path, body) {
  const r = await fetch(c.api + path, { method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + c.token },
    body: JSON.stringify(body || {}) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("server " + r.status + ": " + (data.error || "request failed"));
  return data;
}
function snapshotPage() {
  const txt = (el) => (el.innerText || el.getAttribute("aria-label") || "").trim().slice(0, 120);
  return { url: location.href, title: document.title,
    headings: [...document.querySelectorAll("h1,h2,h3")].slice(0, 30).map(txt),
    links: [...document.querySelectorAll("a[href]")].slice(0, 50).map((a) => ({ text: txt(a), href: a.href })),
    buttons: [...document.querySelectorAll("button,[role=button]")].slice(0, 50).map(txt),
    inputs: [...document.querySelectorAll("input,textarea,select")]
      .filter((i) => i.type !== "password").slice(0, 50)
      .map((i) => ({ type: i.type || i.tagName, name: i.name || "", label: i.getAttribute("aria-label") || i.placeholder || "" })),
    text: document.body.innerText.replace(/\s+/g, " ").slice(0, 8000) };
}
// Injected into the Gmail tab. Self-contained: no closure references.
async function gmailSearchPage(query) {
  if (location.hostname !== "mail.google.com")
    return { query, searchFieldValue: "", url: location.href, title: document.title,
      count: 0, noResults: false, readOnly: true, results: [], error: "not gmail origin" };
  const findInput = () => document.querySelector(
    'input[name="q"], form[role="search"] input, input[aria-label*="Search mail" i], input[placeholder*="Search mail" i]');
  let input = findInput();
  for (let i = 0; !input && i < 20; i++) {
    await new Promise((r) => setTimeout(r, 500)); input = findInput();
  }
  if (!input) return { query, searchFieldValue: "", url: location.href, title: document.title,
    count: 0, noResults: false, readOnly: true, results: [], error: "search field not found" };
  input.focus();
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
  setter.call(input, query);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  for (const type of ["keydown", "keypress", "keyup"])
    input.dispatchEvent(new KeyboardEvent(type,
      { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
  const extract = () => [...document.querySelectorAll("tr.zA")].slice(0, 10).map((row) => {
    const senderEl = row.querySelector(".yW span[email], .yW span, .zF, .yP");
    const subjectEl = row.querySelector(".bog, .y6 span");
    const dateEl = row.querySelector(".xW span, td.xW");
    return { sender: ((senderEl && (senderEl.getAttribute("name") || senderEl.textContent)) || "").trim().slice(0, 120),
      subject: ((subjectEl && subjectEl.textContent) || "").trim().slice(0, 200),
      date: ((dateEl && (dateEl.getAttribute("title") || dateEl.textContent)) || "").trim().slice(0, 60) };
  }).filter((r) => r.sender || r.subject);
  let results = [], noResults = false;
  for (let i = 0; i < 24; i++) {
    await new Promise((r) => setTimeout(r, 500));
    results = extract();
    noResults = /no messages matched|did not match any/i.test(document.body.innerText || "");
    const searched = decodeURIComponent(location.hash || "").toLowerCase().includes(query.toLowerCase());
    if ((results.length || noResults) && (searched || i > 6)) break;
  }
  const field = findInput();
  return { query, searchFieldValue: field ? field.value : query,
    url: location.href, title: document.title,
    count: document.querySelectorAll("tr.zA").length,
    noResults: noResults && !results.length, readOnly: true, results };
}

// Set-of-Mark (protocol v2): temporary numeric tags on visible
// interactive elements + compact map. Input VALUES are never read;
// password/secret fields are excluded entirely. Self-contained fns.
function somSnapshotPage() {
  document.querySelectorAll("[data-nexus-som]").forEach((e) => e.remove());
  const sel = "a[href],button,[role=button],input,textarea,select,[role=tab]," +
    "[role=menuitem],[role=checkbox],[role=radio],[role=switch],[contenteditable=true]";
  const els = [...document.querySelectorAll(sel)].filter((el) => {
    const r = el.getBoundingClientRect(), st = getComputedStyle(el);
    if (r.width < 4 || r.height < 4 || st.visibility === "hidden" ||
        st.display === "none" || el.disabled) return false;
    if (el.type === "password" || el.type === "hidden") return false;
    const hint = (el.name || "") + " " + (el.getAttribute("aria-label") || "") +
      " " + (el.placeholder || "");
    return !/password|otp|cvv|card|bank|secret/i.test(hint);
  }).slice(0, 60);
  const roleOf = (el) => el.getAttribute("role") ||
    (el.tagName === "A" ? "link" : el.tagName === "BUTTON" ? "button"
      : el.tagName === "SELECT" ? "combobox"
      : el.type === "checkbox" ? "checkbox" : el.type === "radio" ? "radio"
      : el.type === "search" ? "searchbox" : "textbox");
  const map = els.map((el, i) => {
    const index = i + 1, r = el.getBoundingClientRect();
    const tag = document.createElement("div");
    tag.setAttribute("data-nexus-som", String(index));
    tag.textContent = "[" + index + "]";
    tag.style.cssText = "position:fixed;z-index:2147483647;background:#14532d;" +
      "color:#fff;font:600 11px sans-serif;padding:1px 5px;border-radius:8px;" +
      "pointer-events:none;left:" + Math.max(0, r.left) + "px;top:" +
      Math.max(0, r.top - 14) + "px";
    document.body.appendChild(tag);
    el.setAttribute("data-nexus-som-index", String(index));
    return { index, role: roleOf(el),
      label: (el.getAttribute("aria-label") || el.innerText || el.placeholder ||
        el.name || el.title || "").trim().replace(/\s+/g, " ").slice(0, 120),
      type: el.type || el.tagName.toLowerCase() };
  });
  setTimeout(() => document.querySelectorAll("[data-nexus-som]")
    .forEach((e) => e.remove()), 15000); // tags are temporary
  return { url: location.href, title: document.title, elements: map,
    count: map.length };
}
function somActPage(index, mode, text) {
  const el = document.querySelector('[data-nexus-som-index="' + index + '"]');
  if (!el) return "not found: som index " + index + " (run som_snapshot first)";
  if (el.type === "password") return "refused: password field";
  const hint = (el.name || "") + " " + (el.getAttribute("aria-label") || "");
  if (/password|otp|cvv|card|bank|secret/i.test(hint))
    return "refused: sensitive field";
  el.scrollIntoView({ block: "center" });
  if (mode === "click") { el.click(); return "clicked [" + index + "]"; }
  el.focus();
  const proto = el.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype
    : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(el, text); else el.value = text;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return "typed into [" + index + "]";
}
const DRIVER_ALIASES = { snapshot_tab: "read_tab", capture_frame: "screenshot_tab",
  read_diagnostics: "read_page_diagnostics" };
async function execute(job) {
  if (job && DRIVER_ALIASES[job.action]) job = { ...job, action: DRIVER_ALIASES[job.action] };
  if (job && job.action === "set_overlay_state") {
    const p0 = validateCommand(job);
    if (p0.state === "off" && p0.tabId == null) {
      await setTaskState({ state: "idle" }); updateStreamer();
      await hideOverlays();
      return capJson({ ok: true, state: "off" });
    }
    if (p0.state !== "off" && p0.tabId == null)
      throw new Error("SELF_LOCK_BLOCKED: overlay needs an explicit non-NEXUS target tabId");
    const tab = p0.state === "off"
      ? await resolveTab(p0.tabId, { allowSelfForOff: true })
      : assertAutomatable(await resolveTab(p0.tabId), "set_overlay_state");
    if (p0.state === "working") {
      // Cloud browser-agent jobs never sent task-control start, so
      // capturePreview/streamer stayed fenced off. Overlay working is
      // the start signal; off/approval/takeover update it below.
      await setTaskState({ state: "running" });
      ensureWs(); updateStreamer();
    }
    if (p0.state === "off") {
      await setTaskState({ state: "idle" }); updateStreamer();
      await visualCall(tab.id, "unmount");
      try { await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: nexusOverlayPage, args: [false] }); } catch (e) {}
      const { nexusOverlayTabs } = await sessionGet(["nexusOverlayTabs"]);
      await sessionSet({ nexusOverlayTabs: (nexusOverlayTabs || []).filter(id => id !== tab.id) });
    } else {
      await mountVisual(tab.id, p0.state, p0.label || "");
      await visualState(tab.id, p0.state, p0.label || "");
    }
    return capJson({ ok: true, state: p0.state });
  }
  const p = validateCommand(job);
  await assertTaskRunnable(job.action); // pause/takeover/stop fence (session state)
  if (V21_ACTIONS.has(job.action)) return executeV21(job, p);
  if (/password|otp|cvv|card|bank/i.test(p.selector || "")) throw new Error("refused: sensitive field");
  // Never fall back to the active tab: when the owner is watching
  // NEXUS, the active tab IS NEXUS. Lease or most-recent non-self only.
  const tab = job.action === "navigate" ? null
    : (await targetTab()) || await mostRecentTargetTab();
  if (job.action !== "navigate" && !tab)
    throw new Error("SELF_LOCK_BLOCKED: no non-NEXUS target tab; navigate first");
  if (job.action === "navigate") {
    const u = new URL(p.url);
    if (u.protocol !== "https:" || /bank|payment|checkout|paypal|wallet/i.test(u.hostname + u.pathname))
      throw new Error("refused: navigate target");
    assertNotBlocked(u.href); // HUMAN_TAKEOVER for banking/auth/payment hosts
    if (isSelfUrl(u.href))
      throw new Error("SELF_LOCK_BLOCKED: NEXUS/chrome pages are never automated");
    await setTaskState({ state: "running" }); ensureWs();
    let created;
    if (p.callerSurface === "split" || p.callerSurface === "desktop") {
      // Dedicated automation window, NOT focused: NEXUS stays in front
      // and unlocked; target is active tab of its own window so
      // captureVisibleTab(automationWindowId) reliably frames it.
      const { nexusAutomationWindowId } =
        await sessionGet(["nexusAutomationWindowId"]);
      let win = nexusAutomationWindowId != null
        ? await chrome.windows.get(nexusAutomationWindowId).catch(() => null) : null;
      if (win) {
        created = await chrome.tabs.create({ windowId: win.id, url: u.href, active: true });
      } else {
        win = await chrome.windows.create({ url: u.href, type: "normal",
          focused: false, width: 1280, height: 800 });
        await sessionSet({ nexusAutomationWindowId: win.id });
        created = (win.tabs || [])[0] ||
          await chrome.tabs.query({ windowId: win.id, active: true }).then(t => t[0]);
      }
    } else {
      // Side panel / phone: reuse a tab already in the NEXUS group for
      // this origin, else open a dedicated grouped tab beside the panel.
      const all = await chrome.tabs.query({}).catch(() => []);
      const reuse = all.find(t => !isSelfUrl(t.url) && t.groupId != null &&
        t.groupId >= 0 && (() => { try { return new URL(t.url).origin === u.origin; } catch { return false; } })());
      if (reuse) {
        created = await chrome.tabs.update(reuse.id, { url: u.href, active: true });
      } else created = await chrome.tabs.create({ url: u.href, active: true });
    }
    await ensureNexusTabGroup(created);
    await new Promise((resolve) => {
      const done = () => { chrome.tabs.onUpdated.removeListener(onUpd); resolve(); };
      const onUpd = (id, info) => { if (id === created.id && info.status === "complete") done(); };
      chrome.tabs.onUpdated.addListener(onUpd);
      setTimeout(done, 5000); // readiness hard cap: never hang on slow ads
    });
    const loaded = await chrome.tabs.get(created.id).catch(() => created);
    if (isForbiddenSelfUrl(loaded.url))
      throw new Error("SELF_LOCK_BLOCKED: navigation landed on NEXUS/chrome page; not leased or read");
    // Atomic open+read: inject driver, mount overlay, compact snapshot.
    let snap = null;
    try {
      await ensureDriverInjected(created.id);
      await mountVisual(created.id, "working", "Opening " + u.hostname + "...");
      snap = await withTimeout(runInTab(created.id, nexusCompactSnapshotPage, []),
        8000, "snapshot_tab");
      if (snap && isForbiddenSelfUrl(snap.url)) snap = null;
      if (snap) { snap.tabId = created.id; await storeEpochLease(created.id, snap); }
    } catch (e) { snap = { note: String(e.message || e).slice(0, 200) }; }
    const isGmail = u.hostname === "mail.google.com";
    await bindTargetTab(loaded, p.callerSurface);
    await hideOverlaysExcept(created.id);
    await mountVisual(created.id, "working", "Opening page").catch(() => {});
    updateStreamer();
    capturePreview(loaded, telemetryFor("navigate", null, "Opening page"), true).catch(() => {});
    return JSON.stringify({ tabId: created.id, windowId: loaded.windowId, title: (snap && snap.title) || loaded.title || "",
      url: (snap && snap.url) || loaded.url || u.href,
      // Private email content never leaves the tab: Gmail = title/url only.
      headings: !isGmail && snap?.headings ? snap.headings.slice(0, 10) : [],
      elements: !isGmail && snap?.elements ? snap.elements.slice(0, 60) : [],
      domEpoch: snap?.domEpoch || null, urlHash: snap?.urlHash || null,
      captchaPresent: Boolean(snap?.captchaPresent),
      note: snap?.note || null,
      text: !isGmail && snap ? String(snap.text || "").slice(0, 2500) : "" });
  }
  assertAutomatable(tab, job.action);
  const run = async (fn, args) => {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: fn, args });
    return result;
  };
  if (job.action === "snapshot" || job.action === "extract") {
    const snap = await run(snapshotPage, []);
    const isGmail = /^https:\/\/mail\.google\.com\//.test(snap.url || "");
    return JSON.stringify({ title: snap.title, url: snap.url,
      headings: isGmail ? [] : snap.headings.slice(0, 10),
      text: isGmail ? "" : snap.text.slice(0, 600) });
  }
  if (job.action === "gmail_search") {
    // Read-only: identify Gmail search field, type query, submit search,
    // extract result-row metadata. Never click rows/buttons, never
    // send/delete/modify. Result goes only to the user's NEXUS backend.
    const query = String(p.query || "").trim().slice(0, 100);
    if (query.length < 2) throw new Error("gmail_search needs query");
    const tabs = await chrome.tabs.query({ url: "https://mail.google.com/*" });
    const gmailTab = tabs.find((t) => t.active) || tabs[0]
      || (tab && tab.url && tab.url.startsWith("https://mail.google.com/") ? tab : null);
    if (!gmailTab) throw new Error("gmail tab not open; navigate job must run first");
    await chrome.tabs.update(gmailTab.id, { active: true }).catch(() => {});
    let result;
    try {
      [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: gmailTab.id }, func: gmailSearchPage, args: [query] });
    } catch (e) {
      throw new Error("gmail host permission missing in this build; update extension to v1.4.1+ (" + String(e.message || e).slice(0, 120) + ")");
    }
    return JSON.stringify(result);
  }
  if (job.action === "som_snapshot") {
    const map = await run(somSnapshotPage, []);
    const isGmail = /^https:\/\/mail\.google\.com\//.test(map.url || "");
    // Gmail: element labels can carry private subjects; metadata only.
    return JSON.stringify(isGmail
      ? { url: map.url, title: map.title, elements: [], count: 0,
          note: "gmail labels withheld; use gmail_search" } : map);
  }
  if (job.action === "som_click")
    return run(somActPage, [p.index, "click", ""]);
  if (job.action === "som_type")
    return run(somActPage, [p.index, "type", p.text || ""]);
  if (job.action === "scroll") return run(() => { scrollBy(0, innerHeight * 0.8); return "scrolled"; }, []);
  if (job.action === "click") return run((sel) => {
    const el = document.querySelector(sel); if (!el) return "not found: " + sel;
    el.scrollIntoView(); el.click(); return "clicked " + sel;
  }, [p.selector]);
  if (job.action === "type") return run((sel, text) => {
    const el = document.querySelector(sel); if (!el) return "not found: " + sel;
    if (el.type === "password") return "refused: password field";
    el.focus(); el.value = text;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return "typed into " + sel;
  }, [p.selector, p.text || ""]);
  throw new Error("unknown job action " + job.action);
}
let pollInFlight = false;
async function heartbeatAndPoll() {
  if (pollInFlight) return; // one claimed job at a time; no overlap races
  pollInFlight = true;
  try { await heartbeatAndPollInner(); } finally { pollInFlight = false; }
}
async function heartbeatAndPollInner() {
  const c = await cfg(); if (!c) return;
  try {
    await post(c, "/api/devices/heartbeat", await heartbeatMeta());
    const task = await getTaskState();
    if (["paused", "takeover", "stopped"].includes(task.state)) return; // jobs stay queued
    const { job } = await post(c, "/api/devices/jobs/poll", {});
    if (!job) return;
    try {
      await logStep("job " + job.action + " started");
      const detail = await execute(job);
      await logStep("job " + job.action + " done");
      const ok = !/^not found|^refused/.test(String(detail));
      await post(c, "/api/devices/jobs/" + job.id + "/result", { ok, detail: String(detail).slice(0, 4000),
        error: ok ? null : String(detail) });
    } catch (e) {
      await logStep("job " + job.action + " failed: " + String(e.message || e).slice(0, 160));
      await post(c, "/api/devices/jobs/" + job.id + "/result", { ok: false, error: String(e.message || e).slice(0, 300) });
    }
  } catch (e) { /* offline: jobs stay queued in D1 until next poll */ }
}
async function broadcastActiveTab(tab) {
  if (!tab) return;
  const blocked = BLOCKED_RE.test(tab.url || "");
  const meta = { tabId: tab.id, windowId: tab.windowId,
    title: blocked ? "[blocked - human takeover]" : (tab.title || "").slice(0, 160),
    url: blocked ? "[blocked]" : (tab.url || "").slice(0, 400),
    self: isSelfUrl(tab.url) };
  await sessionSet({ nexusActiveTab: meta });
  try { chrome.runtime.sendMessage({ type: "nexus-active-tab", activeTab: meta }).catch(() => {}); } catch (e) {}
}
if (chrome.tabs?.onActivated) chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  broadcastActiveTab(await chrome.tabs.get(tabId).catch(() => null));
});
if (chrome.tabs?.onUpdated) chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (tab?.active && (info.title || info.url || info.status === "complete"))
    broadcastActiveTab(tab);
});
chrome.runtime.onInstalled.addListener(() => { migrateStorage();
  chrome.alarms.create("nexus-heartbeat", { periodInMinutes: 0.5 });
  chrome.alarms.create("nexus-update-check", { periodInMinutes: 360 });
  chrome.alarms.create("nexus-keepalive", { periodInMinutes: 0.5 });
  checkForUpdate();
});
chrome.runtime.onStartup.addListener(() => { migrateStorage();
  chrome.alarms.create("nexus-heartbeat", { periodInMinutes: 0.5 });
  chrome.alarms.create("nexus-update-check", { periodInMinutes: 360 });
  chrome.alarms.create("nexus-keepalive", { periodInMinutes: 0.5 });
  heartbeatAndPoll(); checkForUpdate(); refreshDriverConfig();
});

// Frozen Driver v1 cloud policy: pure JSON from /api/extension/config,
// cached ONLY in chrome.storage.session. Rules update on deploy with
// zero extension reload. Never executable code.
const DRIVER_VERSION = 1;
async function refreshDriverConfig() {
  const c = await cfg();
  if (!c) return { ok: false, compatible: true, badge: "Driver v1 \u00b7 Cloud Live",
    note: "not paired yet" };
  try {
    const r = await fetch(c.api + "/api/extension/config",
      { headers: { authorization: "Bearer " + c.token } });
    if (!r.ok) return { ok: false, compatible: true, status: r.status };
    const conf = await r.json();
    if (!conf || conf.workerOrigin !== "https://nexus-api.crazzyjadu.workers.dev" ||
        !Array.isArray(conf.blockedDomains)) return { ok: false, compatible: true };
    dynamicBlocked = conf.blockedDomains.map(x => String(x).toLowerCase()).slice(0, 100);
    await chrome.storage.session.set({ nexusDriverConfig: conf });
    return { ok: true, compatible: DRIVER_VERSION >= (conf.minProtocolVersion || 1),
      badge: conf.badge || "Driver v1 \u00b7 Cloud Live" };
  } catch (e) { return { ok: false, compatible: true, error: String(e.message || e) }; }
}
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg) return;
  if (msg.type === "nexus-check-update") {
    checkForUpdate().then((info) => sendResponse(info)); return true;
  }
  if (msg.type === "nexus-task-control") {
    applyTaskControl(msg).then((st) => sendResponse(st))
      .catch((e) => sendResponse({ error: String(e.message || e) }));
    return true;
  }
  if (msg.type === "nexus-approve") {
    approvePending(msg).then((r) => sendResponse(r))
      .catch((e) => sendResponse({ error: String(e.message || e) }));
    return true;
  }
  if (msg.type === "nexus-preview-subscribe") {
    previewViewers.sidepanel = msg.subscribed === true;
    updateStreamer(); sendResponse({ ok: true, viewers: viewerCount() });
    return true;
  }
  if (msg.type === "nexus-config-refresh") {
    refreshDriverConfig().then(sendResponse); return true;
  }
  if (msg.type === "nexus-driver-command") {
    execute({ action: msg.action, payload: msg.payload || {} })
      .then((r) => sendResponse({ ok: true, result: r }))
      .catch((e) => sendResponse({ ok: false, error: String(e.message || e) }));
    return true;
  }
  if (msg.type === "nexus-get-state") {
    sessionSnapshot().then((st) => sendResponse(st)); return true;
  }
});
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "nexus-heartbeat") heartbeatAndPoll();
  if (a.name === "nexus-update-check") checkForUpdate();
  if (a.name === "nexus-keepalive") keepaliveTick();
});
// Tab tracking for the side panel / epoch leases. Registered synchronously
// at top level like every other listener (MV3 requirement).
chrome.tabs.onActivated.addListener(({ tabId }) => { noteActiveTab(tabId); });
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.url) clearEpochLease(tabId); // navigation invalidates ref epochs
  if (tab && tab.active && (info.url || info.title)) noteActiveTab(tabId);
});
chrome.tabs.onRemoved.addListener((tabId) => { clearEpochLease(tabId); });

// ---------------------------------------------------------------------------
// v2.1.0 Chrome Auto-Browse: side panel, multi-tab read, compact ref
// snapshots with epoch fencing, approval-gated writes, human-takeover
// firewall, Set-of-Mark screenshot, local diagnostics, task control.
// Transient state (task/leases/epochs/log/pending approval/screenshot)
// lives ONLY in chrome.storage.session. Pairing (api/token) stays in
// chrome.storage.local and is never touched here. No page-storage use anywhere.
// Cookies, page storage and password values are never read.
// ---------------------------------------------------------------------------
const V21_ACTIONS = new Set(["list_tabs", "read_tab", "read_multiple_tabs",
  "click_ref", "type_ref", "select_ref", "wait_for", "screenshot_tab",
  "read_page_diagnostics", "upload_ref", "scroll_ref"]);
// Conservative firewall: banking/UPI/password managers/auth consoles/payment.
const BLOCKED_RE = /bank|upi|paytm|phonepe|gpay|razorpay|paypal|stripe\.com|checkout|1password|lastpass|bitwarden|dashlane|keepass|accounts\.google\.com|login\.microsoftonline|auth0|okta|console\.aws|console\.cloud\.google|portal\.azure/i;
let dynamicBlocked = [];
function assertNotBlocked(url) {
  let u; try { u = new URL(String(url || "")); } catch (e) {
    throw new Error("HUMAN_TAKEOVER: unparseable page URL"); }
  const hay = (u.hostname + u.pathname).toLowerCase();
  if (BLOCKED_RE.test(hay) || dynamicBlocked.some(d => d && hay.includes(d)))
    throw new Error("HUMAN_TAKEOVER: blocked domain (banking/UPI/password manager/auth/payment): " + u.hostname);
  return u;
}
function simpleHash(s) { // duplicated inside injected fns; keep in sync
  let h = 5381; const str = String(s || "");
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
async function sessionGet(keys) {
  try { return await chrome.storage.session.get(keys); } catch (e) { return {}; }
}
async function sessionSet(obj) {
  try { await chrome.storage.session.set(obj); } catch (e) {}
}
async function getTaskState() {
  const { nexusTask } = await sessionGet(["nexusTask"]);
  return nexusTask || { state: "idle" };
}
async function setTaskState(patch) {
  const next = { ...(await getTaskState()), ...patch, updatedAt: new Date().toISOString() };
  await sessionSet({ nexusTask: next });
  try { chrome.runtime.sendMessage({ type: "nexus-state-update" }).catch(() => {}); } catch (e) {}
  return next;
}
async function logStep(message) { // capped at 50, no page content, no secrets
  const { nexusLog } = await sessionGet(["nexusLog"]);
  const log = Array.isArray(nexusLog) ? nexusLog : [];
  log.push({ at: new Date().toISOString(), message: String(message).slice(0, 200) });
  await sessionSet({ nexusLog: log.slice(-50) });
}
async function sessionSnapshot() {
  const s = await sessionGet(["nexusTask", "nexusLog", "nexusPendingApproval", "nexusActiveTab"]);
  return { task: s.nexusTask || { state: "idle" }, log: s.nexusLog || [],
    pendingApproval: s.nexusPendingApproval || null, activeTab: s.nexusActiveTab || null };
}
async function assertTaskRunnable(action) {
  const { state } = await getTaskState();
  if (state === "paused") throw new Error("TASK_PAUSED: resume from the side panel (" + action + " not run)");
  if (state === "takeover") throw new Error("HUMAN_TAKEOVER: user took over the browser (" + action + " not run)");
  if (state === "stopped") throw new Error("TASK_STOPPED: start/resume from the side panel (" + action + " not run)");
}
async function noteActiveTab(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    await sessionSet({ nexusActiveTab: { tabId: tab.id, title: (tab.title || "").slice(0, 120),
      url: BLOCKED_RE.test(tab.url || "") ? "[blocked]" : (tab.url || "").slice(0, 300) } });
  } catch (e) {}
}
async function clearEpochLease(tabId) {
  const { nexusEpochs } = await sessionGet(["nexusEpochs"]);
  if (nexusEpochs && nexusEpochs[tabId]) { delete nexusEpochs[tabId]; await sessionSet({ nexusEpochs }); }
}
async function storeEpochLease(tabId, snap) {
  const { nexusEpochs } = await sessionGet(["nexusEpochs"]);
  const epochs = nexusEpochs || {};
  epochs[tabId] = { urlHash: snap.urlHash, domEpoch: snap.domEpoch, at: new Date().toISOString() };
  await sessionSet({ nexusEpochs: epochs });
}

// Injected: tab indicator overlay. Runs in the isolated world, where
// chrome.runtime.sendMessage is available; wrapped in try/catch because
// some pages/contexts refuse it. Buttons ask the worker to pause control.
function nexusOverlayPage(show) {
  const old = document.getElementById("nexus-task-overlay");
  if (old) old.remove();
  if (!show) return "overlay hidden";
  const bar = document.createElement("div");
  bar.id = "nexus-task-overlay";
  bar.style.cssText = "position:fixed;top:10px;right:10px;z-index:2147483647;" +
    "background:#14532d;color:#fff;font:600 12px system-ui;padding:8px 10px;" +
    "border-radius:10px;box-shadow:0 4px 18px rgba(0,0,0,.35);display:flex;gap:8px;align-items:center";
  const label = document.createElement("span");
  label.textContent = "NEXUS is browsing this tab";
  bar.appendChild(label);
  for (const [text, action] of [["Take Over", "takeover"], ["Stop", "stop"]]) {
    const b = document.createElement("button");
    b.textContent = text;
    b.style.cssText = "background:#fff;color:#14532d;border:0;border-radius:6px;padding:3px 8px;cursor:pointer;font:600 12px system-ui";
    b.onclick = () => { try {
      chrome.runtime.sendMessage({ type: "nexus-task-control", action });
    } catch (e) { /* isolated-world messaging refused: use side panel */ } };
    bar.appendChild(b);
  }
  document.body.appendChild(bar);
  return "overlay shown";
}
async function showOverlay(tabId) { await mountVisual(tabId, "working"); }
async function hideOverlays() {
  const { nexusOverlayTabs } = await sessionGet(["nexusOverlayTabs"]);
  for (const tabId of nexusOverlayTabs || []) {
    await visualCall(tabId, "unmount");
    try { await chrome.scripting.executeScript({ target: { tabId }, func: nexusOverlayPage, args: [false] }); }
    catch (e) {}
  }
  await sessionSet({ nexusOverlayTabs: [] });
}
async function hideOverlaysExcept(keepTabId) {
  const { nexusOverlayTabs } = await sessionGet(["nexusOverlayTabs"]);
  for (const tabId of nexusOverlayTabs || []) {
    if (tabId === keepTabId) continue;
    await visualCall(tabId, "unmount");
    try { await chrome.scripting.executeScript({ target: { tabId }, func: nexusOverlayPage, args: [false] }); }
    catch (e) {}
  }
  await sessionSet({ nexusOverlayTabs: keepTabId != null ? [keepTabId] : [] });
}


// ---- Visual Cinema Mode v2.2.0 -------------------------------------------
// Shadow-DOM overlay (content/visual-overlay.js) + throttled live preview.
// Frames: RAM only, never chrome.storage/D1/Drive/logs. Capture only while
// a task is running AND a viewer (side panel or phone) is subscribed, at
// most 1fps (Chrome MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND is 2).
const previewViewers = { sidepanel: false, phone: 0 };
const viewerCount = () => (previewViewers.sidepanel ? 1 : 0) + previewViewers.phone;
let streamTimer = null, lastCaptureAt = 0, capturePending = false, stepSeq = 0, frameSeq = 0;
const SECRET_FILE_RE = /(^|\/)(\.env(\..*)?|id_rsa.*|id_ed25519.*|.*\.(pem|key|p12|pfx|keystore)|credentials.*|.*secret.*|.*token.*|\.npmrc|\.netrc)$/i;
async function visualCall(tabId, method, arg) {
  try {
    await chrome.scripting.executeScript({ target: { tabId },
      files: ["content/visual-overlay.js"] });
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId },
      func: (m, a) => window.__nexusVisual ? window.__nexusVisual[m](a) : "no-overlay",
      args: [method, arg || null] });
    return result;
  } catch (e) { return null; /* no host permission: side panel still controls */ }
}
async function mountVisual(tabId, state, label) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || isSelfUrl(tab.url)) return false; // never lock NEXUS itself
  try {
    await chrome.scripting.executeScript({ target: { tabId },
      files: ["content/visual-overlay.js"] });
    await chrome.scripting.executeScript({ target: { tabId },
      func: (st, lb) => window.__nexusVisual && window.__nexusVisual.mount(st, lb),
      args: [state || "working", label || "NEXUS is browsing this tab"] });
    const { nexusOverlayTabs } = await sessionGet(["nexusOverlayTabs"]);
    const tabs = new Set(nexusOverlayTabs || []); tabs.add(tabId);
    await sessionSet({ nexusOverlayTabs: [...tabs] });
    return true;
  } catch (e) { return false; }
}
async function visualState(tabId, state, label) {
  try { await chrome.scripting.executeScript({ target: { tabId },
    func: (st, lb) => window.__nexusVisual && window.__nexusVisual.setState(st, lb),
    args: [state, label || ""] }); } catch (e) {}
}
// Injected probe: bbox/label/sensitive flags for a ref, values never read.
function nexusProbeRefPage(ref) {
  const el = ref ? document.querySelector('[data-nexus-ref="' + ref + '"]') : null;
  // Tightened: only VISIBLE + FOCUSED password/OTP/payment fields, or a
  // VISIBLE captcha iframe, count. Hidden login modals, login links and
  // generic captcha class names must not fence read-only tasks.
  const vis = (e) => { const r = e.getBoundingClientRect(), st = getComputedStyle(e);
    return r.width >= 4 && r.height >= 4 && st.display !== "none" &&
      st.visibility !== "hidden"; };
  const focused = document.activeElement;
  const sensitive = Boolean(focused && vis(focused) &&
      (focused.type === "password" ||
       /one-time-code|cc-/.test((focused.getAttribute("autocomplete") || "").toLowerCase()))) ||
    [...document.querySelectorAll('iframe[src*="recaptcha"],iframe[src*="hcaptcha"]')]
      .some(vis);
  const r = el ? el.getBoundingClientRect() : null;
  return { sensitivePresent: sensitive, captchaPresent: sensitive,
    url: location.href, vw: innerWidth, vh: innerHeight,
    box: r ? [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] : null,
    label: el ? (el.getAttribute("aria-label") || el.innerText || el.placeholder ||
      el.name || el.title || "").trim().replace(/\s+/g, " ").slice(0, 80) : "" };
}
function telemetryFor(type, probe, label) {
  const vw = probe?.vw || 1, vh = probe?.vh || 1, b = probe?.box;
  return { type, label: String(label || probe?.label || "").slice(0, 120),
    url: BLOCKED_RE.test(probe?.url || "") ? "[blocked]" : (probe?.url || "").slice(0, 300),
    xNorm: b ? Math.min(1, Math.max(0, (b[0] + b[2] / 2) / vw)) : 0.5,
    yNorm: b ? Math.min(1, Math.max(0, (b[1] + b[3] / 2) / vh)) : 0.5,
    boxNorm: b ? [b[0] / vw, b[1] / vh, b[2] / vw, b[3] / vh]
      .map(v => Math.min(1, Math.max(0, v))) : null,
    stepIndex: ++stepSeq, totalSteps: 0, frameSeq,
    host: (() => { try { return new URL(probe?.url || "").hostname; } catch { return ""; } })() };
}
function emitPreview(frame) { // BRAIN relay (owner sockets) + side panel
  ensureWs().catch(() => {});
  if (nexusWs && nexusWs.readyState === WebSocket.OPEN) {
    try { nexusWs.send(JSON.stringify(frame)); } catch (e) {}
  }
  try { chrome.runtime.sendMessage({ type: "nexus-preview-frame", frame })
    .catch(() => {}); } catch (e) {}
}
function emitCaptureError(tab, telemetry, err) {
  emitPreview({ type: "preview-error", image: null,
    error: String(err?.message || err || "capture failed").slice(0, 200),
    telemetry: { ...telemetry, error: String(err?.message || err || "capture failed").slice(0, 200),
      host: (() => { try { return new URL(tab?.url || "").hostname; } catch { return ""; } })() } });
}
async function capturePreview(tab, telemetry, force = false) {
  if (!tab || isSelfUrl(tab.url)) {
    if (tab) emitCaptureError(tab, telemetry, new Error("SELF_LOCK_BLOCKED: NEXUS tab is never captured/locked"));
    return;
  }
  if (!previewViewers.phone) return; // desktop side panel is native viewport; frames only for phone viewers
  const { state } = await getTaskState();
  if (!force && state !== "running") return;
  const wait = 1000 - (Date.now() - lastCaptureAt); // 1fps cap, coalesced
  if (wait > 0) {
    if (capturePending) return;
    capturePending = true;
    setTimeout(() => { capturePending = false;
      capturePreview(tab, telemetry).catch(() => {}); }, wait);
    return;
  }
  let probe = null;
  try { probe = await runInTab(tab.id, nexusProbeRefPage, [""]); } catch (e) {}
  if (!probe) probe = { url: tab.url, sensitivePresent: false }; // capture still tried; errors surface below
  if (probe.sensitivePresent || BLOCKED_RE.test(tab.url || "")) {
    // Auto-blur gate: redact this frame only. Fencing/takeover happens
    // only on blocked domains or when acting on a sensitive element,
    // never for read-only snapshot/title work.
    emitPreview({ type: "preview-frame", redacted: true, image: null,
      telemetry: { ...telemetry, redacted: true } });
    if (BLOCKED_RE.test(tab.url || "")) {
      await visualState(tab.id, "takeover", "Sensitive screen: your turn");
      await applyTaskControl({ action: "takeover" }).catch(() => {});
    }
    return;
  }
  lastCaptureAt = Date.now();
  try {
    // Target window only (automation window in split view), never the
    // NEXUS window. Tab must be active in its own window.
    const fresh = await chrome.tabs.get(tab.id).catch(() => tab);
    if (!fresh.active) await chrome.tabs.update(tab.id, { active: true });
    let image = null;
    try {
      const dataUrl = await chrome.tabs.captureVisibleTab(fresh.windowId,
        { format: "jpeg", quality: 50 });
      try {
        const bmp = await createImageBitmap(await (await fetch(dataUrl)).blob());
        const scale = Math.min(1, 720 / bmp.width);
        const canvas = new OffscreenCanvas(Math.round(bmp.width * scale),
          Math.round(bmp.height * scale));
        canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
        const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.5 });
        const buf = new Uint8Array(await blob.arrayBuffer());
        let bin = ""; for (let i = 0; i < buf.length; i += 8192)
          bin += String.fromCharCode(...buf.subarray(i, i + 8192));
        image = "data:image/jpeg;base64," + btoa(bin);
      } catch (e) { // OffscreenCanvas fallback: lower-quality direct capture
        image = await chrome.tabs.captureVisibleTab(fresh.windowId,
          { format: "jpeg", quality: 30 });
      }
    } catch (e) { throw e; }
    if (!image || image.length > 220000)
      throw new Error("frame too large after compression");
    emitPreview({ type: "preview-frame", redacted: false, image,
      telemetry: { ...telemetry, frameSeq: ++frameSeq,
        host: (() => { try { return new URL(fresh.url || "").hostname; } catch { return ""; } })(),
        url: String(fresh.url || "").slice(0, 300) } });
  } catch (e) { emitCaptureError(tab, telemetry, e); }
}
function updateStreamer() {
  clearInterval(streamTimer); streamTimer = null;
  streamTimer = setInterval(async () => {
    const { state } = await getTaskState();
    if (state !== "running") return;
    const tab = await targetTab();
    if (tab) capturePreview(tab, telemetryFor("scroll", null, "Live preview"), true)
      .catch(() => {});
  }, 1000);
}
async function visualBeforeAction(tab, type, ref, extra) {
  assertAutomatable(tab, type);
  await bindTargetTab(tab);
  await hideOverlaysExcept(tab.id);
  await mountVisual(tab.id, "working");
  let probe = null;
  try { probe = await runInTab(tab.id, nexusProbeRefPage, [ref || ""]); } catch (e) {}
  const telemetry = telemetryFor(type, probe, extra?.label);
  await visualCall(tab.id, "act", { type, box: probe?.box || null,
    label: probe?.label || "", fileName: extra?.fileName || "",
    direction: extra?.direction || "down" });
  await new Promise(r => setTimeout(r, 480)); // let cursor arrive first
  capturePreview(tab, telemetry).catch(() => {});
  return telemetry;
}

// Injected compact snapshot: interactive refs e1.., role/name/value
// (non-sensitive only)/bbox, cleaned text, urlHash + structural domEpoch.
// Self-contained; hash + structure logic duplicated in nexusActRefPage.
function nexusCompactSnapshotPage() {
  const hash = (s) => { let h = 5381; const str = String(s || "");
    for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
    return h.toString(36); };
  const sel = "a[href],button,[role=button],input,textarea,select,[role=tab]," +
    "[role=menuitem],[role=checkbox],[role=radio],[role=switch],[contenteditable=true]";
  const sensitive = (el) => {
    if (el.type === "password" || el.type === "hidden") return true;
    const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
    if (/one-time-code|cc-|current-password|new-password/.test(ac)) return true;
    const hint = (el.name || "") + " " + (el.getAttribute("aria-label") || "") +
      " " + (el.placeholder || "") + " " + (el.id || "");
    return /\b(password|passwd|otp|cvv|cvc|secret)\b|one[- ]time|card number|credit card|\bupi\b/i.test(hint);
  };
  const visible = (el) => { const r = el.getBoundingClientRect(), st = getComputedStyle(el);
    return r.width >= 4 && r.height >= 4 && st.visibility !== "hidden" &&
      st.display !== "none" && !el.disabled; };
  const roleOf = (el) => el.getAttribute("role") ||
    (el.tagName === "A" ? "link" : el.tagName === "BUTTON" ? "button"
      : el.tagName === "SELECT" ? "combobox"
      : el.type === "checkbox" ? "checkbox" : el.type === "radio" ? "radio"
      : el.type === "search" ? "searchbox" : "textbox");
  const structEls = [...document.querySelectorAll(sel)].filter(visible);
  const domEpoch = hash(structEls.map((el) =>
    el.tagName + ":" + (el.type || "") + ":" + roleOf(el)).join("|") +
    "#" + document.querySelectorAll("h1,h2,h3").length + "#" + location.pathname);
  document.querySelectorAll("[data-nexus-ref]").forEach((e) => e.removeAttribute("data-nexus-ref"));
  const captchaPresent = !!document.querySelector(
    'iframe[src*="recaptcha"],iframe[src*="hcaptcha"],.g-recaptcha,[class*="captcha" i]');
  let sensitivePresent = false;
  const elements = [];
  for (const el of structEls) {
    if (sensitive(el)) { sensitivePresent = true; continue; } // never ref'd, value never read
    if (elements.length >= 60) break;
    const ref = "e" + (elements.length + 1);
    el.setAttribute("data-nexus-ref", ref);
    const r = el.getBoundingClientRect();
    const entry = { ref, role: roleOf(el),
      name: (el.getAttribute("aria-label") || el.innerText || el.placeholder ||
        el.name || el.title || "").trim().replace(/\s+/g, " ").slice(0, 80),
      bbox: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] };
    if (el.tagName === "SELECT") entry.value = String(el.value || "").slice(0, 80);
    else if (el.type === "checkbox" || el.type === "radio") entry.value = el.checked ? "checked" : "unchecked";
    else if (el.tagName === "INPUT" || el.tagName === "TEXTAREA")
      entry.value = String(el.value || "").slice(0, 80); // non-sensitive only (checked above)
    elements.push(entry);
  }
  const rawText = document.body ? document.body.innerText : "";
  const errorLines = rawText.split("\n").map((l) => l.trim())
    .filter((l) => /error|failed|exception|warning/i.test(l) && l.length > 3)
    .slice(0, 5).map((l) => l.slice(0, 120));
  let text = rawText.replace(/\s+/g, " ").trim()
    .replace(/\b\d[\d -]{11,}\d\b/g, "[masked-number]"); // card-like runs
  if (text.length > 3500) // observation masking: head + tail, middle dropped
    text = text.slice(0, 1800) + " ...[masked " + (text.length - 3000) +
      " chars]... " + text.slice(-1200);
  if (errorLines.length) text += " | error lines: " + errorLines.join(" / ");
  return { url: location.href, title: document.title,
    urlHash: hash(location.href), domEpoch, elements, text: text.slice(0, 3800),
    sensitivePresent, captchaPresent, humanTakeover: captchaPresent };
}
// Injected ref action with epoch fencing + approval/takeover gates.
// Returns {ok} or {error: CODE, ...}; the worker turns codes into throws.
function nexusActRefPage(ref, mode, value, expectUrlHash, expectEpoch, approved, pressEnter) {
  const hash = (s) => { let h = 5381; const str = String(s || "");
    for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
    return h.toString(36); };
  const sel = "a[href],button,[role=button],input,textarea,select,[role=tab]," +
    "[role=menuitem],[role=checkbox],[role=radio],[role=switch],[contenteditable=true]";
  const roleOf = (el) => el.getAttribute("role") ||
    (el.tagName === "A" ? "link" : el.tagName === "BUTTON" ? "button"
      : el.tagName === "SELECT" ? "combobox"
      : el.type === "checkbox" ? "checkbox" : el.type === "radio" ? "radio"
      : el.type === "search" ? "searchbox" : "textbox");
  const visible = (el) => { const r = el.getBoundingClientRect(), st = getComputedStyle(el);
    return r.width >= 4 && r.height >= 4 && st.visibility !== "hidden" &&
      st.display !== "none" && !el.disabled; };
  const urlHash = hash(location.href);
  const domEpoch = hash([...document.querySelectorAll(sel)].filter(visible).map((el) =>
    el.tagName + ":" + (el.type || "") + ":" + roleOf(el)).join("|") +
    "#" + document.querySelectorAll("h1,h2,h3").length + "#" + location.pathname);
  if ((expectUrlHash && expectUrlHash !== urlHash) || (expectEpoch && expectEpoch !== domEpoch))
    return { error: "BROWSER_PAGE_STALE", url: location.href, urlHash, domEpoch,
      note: "page changed since snapshot; read_tab again" };
  const el = document.querySelector('[data-nexus-ref="' + ref + '"]');
  if (!el) return { error: "BROWSER_PAGE_STALE", url: location.href, urlHash, domEpoch,
    note: "ref " + ref + " gone; read_tab again" };
  const hint = (el.name || "") + " " + (el.getAttribute("aria-label") || "") +
    " " + (el.placeholder || "") + " " + (el.id || "");
  const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
  if (el.type === "password" || /one-time-code|cc-|current-password|new-password/.test(ac) ||
      /\b(password|passwd|otp|cvv|cvc|secret)\b|one[- ]time|card number|credit card|\bupi\b/i.test(hint) ||
      el.closest('[class*="captcha" i],.g-recaptcha'))
    return { error: "HUMAN_TAKEOVER", ref, url: location.href,
      note: "password/OTP/CAPTCHA/payment element: human must do this step" };
  const label = (el.getAttribute("aria-label") || el.innerText || el.placeholder ||
    el.name || el.title || "").trim().replace(/\s+/g, " ").slice(0, 80);
  const isWrite = el.type === "submit" ||
    /\b(submit|send|post|comment|delete|purchase|checkout|download|pay|buy)\b/i.test(label);
  if (isWrite && approved !== "1")
    return { error: "APPROVAL_REQUIRED",
      binding: { ref, label, action: mode, url: location.href, urlHash, domEpoch } };
  el.scrollIntoView({ block: "center" });
  if (mode === "click") { el.click(); }
  else if (mode === "select") {
    const opt = [...el.options || []].find((o) =>
      o.value === value || o.textContent.trim() === value);
    if (!opt) return { error: "OPTION_NOT_FOUND", ref, label,
      options: [...el.options || []].slice(0, 20).map((o) => o.textContent.trim().slice(0, 60)) };
    el.value = opt.value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  } else { // type
    el.focus();
    if (el.isContentEditable) { document.execCommand("selectAll", false, null);
      document.execCommand("insertText", false, value); }
    else {
      const proto = el.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(el, value); else el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
    if (pressEnter === "1") {
      for (const t of ["keydown", "keypress", "keyup"])
        el.dispatchEvent(new KeyboardEvent(t, { key: "Enter", code: "Enter",
          keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      const form = el.form || el.closest("form");
      if (form) { try { form.requestSubmit(); } catch (e) { form.submit(); } }
    }
  }
  return { ok: true, ref, label, action: mode, url: location.href, urlHash, domEpoch };
}

// Injected upload: approved file onto input[type=file] via DataTransfer.
async function nexusUploadRefPage(ref, fileName, fileType, dataUrl) {
  const el = document.querySelector('[data-nexus-ref="' + ref + '"]');
  if (!el || el.type !== "file") return { error: "BROWSER_PAGE_STALE",
    note: "file input ref gone; read_tab again" };
  const blob = await (await fetch(dataUrl)).blob();
  const dt = new DataTransfer();
  dt.items.add(new File([blob], fileName, { type: fileType || blob.type }));
  el.files = dt.files;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return { ok: true, ref, fileName, url: location.href };
}
function nexusWaitForPage(text, timeoutMs) {
  const needle = String(text || "").toLowerCase(), start = Date.now();
  return new Promise((resolve) => {
    const check = () => {
      const found = (document.body ? document.body.innerText : "").toLowerCase().includes(needle);
      if (found || Date.now() - start >= timeoutMs)
        resolve({ found, waitedMs: Date.now() - start, url: location.href, title: document.title });
      else setTimeout(check, 250);
    };
    check();
  });
}
// Injected in MAIN world for local dev pages only, so console.error wrapping
// sees page errors. Best-effort: only errors after first injection are kept.
function nexusDiagnosticsPage() {
  if (!window.__nexusDiagInstalled) {
    window.__nexusDiagInstalled = true;
    window.__nexusConsoleErrors = [];
    const orig = console.error.bind(console);
    console.error = (...args) => {
      try { window.__nexusConsoleErrors.push(
        args.map((a) => String(a && a.message || a)).join(" ").slice(0, 300));
        window.__nexusConsoleErrors = window.__nexusConsoleErrors.slice(-20); } catch (e) {}
      orig(...args);
    };
    window.addEventListener("error", (e) => {
      try { window.__nexusConsoleErrors.push(String(e.message || "error").slice(0, 300)); } catch (err) {}
    });
  }
  const failed = performance.getEntriesByType("resource")
    .filter((r) => (r.responseStatus && r.responseStatus >= 400) ||
      (r.transferSize === 0 && r.duration > 0 && r.decodedBodySize === 0 && r.responseStatus === 0))
    .slice(0, 20)
    .map((r) => ({ name: r.name.slice(0, 200), status: r.responseStatus || 0,
      durationMs: Math.round(r.duration) }));
  return { url: location.href, title: document.title, failedResources: failed,
    consoleErrors: (window.__nexusConsoleErrors || []).slice(-20),
    note: "console errors are best-effort, captured only after first diagnostics injection" };
}
function capJson(obj, max) { // ~6000-char token cap, ALWAYS valid JSON
  const cap = max || 6000;
  const out = obj && typeof obj === "object" ? { ...obj } : { text: String(obj || "") };
  let s = JSON.stringify(out);
  while (s.length > cap && Array.isArray(out.elements) && out.elements.length > 5) {
    out.elements = out.elements.slice(0, Math.floor(out.elements.length / 2));
    s = JSON.stringify(out);
  }
  while (s.length > cap && typeof out.text === "string" && out.text.length > 200) {
    out.text = out.text.slice(0, Math.floor(out.text.length / 2));
    s = JSON.stringify(out);
  }
  while (s.length > cap && Array.isArray(out.tabs) && out.tabs.length > 1) {
    out.tabs = out.tabs.slice(0, Math.floor(out.tabs.length / 2));
    s = JSON.stringify(out);
  }
  if (s.length > cap) // never slice JSON mid-string: that leaked raw dumps
    return JSON.stringify({ ok: false, error: "snapshot too large",
      tabId: out.tabId ?? null, windowId: out.windowId ?? null,
      title: String(out.title || "").slice(0, 200),
      url: String(out.url || "").slice(0, 400), elements: [], text: "" });
  return s;
}
async function resolveTab(tabIdStr, opts = {}) {
  const id = parseInt(tabIdStr, 10);
  if (Number.isInteger(id)) {
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (!tab) throw new Error("BROWSER_PAGE_STALE: tab " + id + " no longer exists");
    if (isForbiddenSelfUrl(tab.url) && !opts.allowSelfForOff)
      throw new Error("SELF_LOCK_BLOCKED: tab " + id +
        " is NEXUS/chrome itself; never snapshot, locked or automated");
    return tab;
  }
  const leased = await targetTab();
  if (leased) return leased;
  const tab = await mostRecentTargetTab();
  if (!tab) throw new Error("SELF_LOCK_BLOCKED: no non-NEXUS target tab; navigate first");
  return tab;
}
async function runInTab(tabId, func, args, world) {
  const opts = { target: { tabId }, func, args: args || [] };
  if (world) opts.world = world;
  try {
    const [{ result }] = await withTimeout(
      chrome.scripting.executeScript(opts), 8000, "tab RPC");
    return result;
  } catch (e) {
    if (/DRIVER_RPC_TIMEOUT|Receiving end does not exist/.test(e.message || ""))
      throw new Error("DRIVER_RPC_FAILED: tab did not answer; check Chrome Site Access for this site, then retry (" +
        String(e.message || e).slice(0, 140) + ")");
    throw e;
  }
}
async function readTabSnapshot(tab) {
  assertAutomatable(tab, "read_tab");
  await bindTargetTab(tab);
  const u = assertNotBlocked(tab.url);
  if (!/^https?:$/.test(u.protocol))
    throw new Error("HUMAN_TAKEOVER: cannot automate " + u.protocol + " pages");
  if (u.hostname === "mail.google.com") // private mail content never leaves the tab
    return { tabId: tab.id, url: tab.url, title: tab.title || "", elements: [], text: "",
      note: "gmail content withheld; use gmail_search" };
  let snap;
  try { snap = await runInTab(tab.id, nexusCompactSnapshotPage, []); }
  catch (e) { throw new Error("HUMAN_TAKEOVER: cannot read tab (grant optional host permission in side panel?): " +
    String(e.message || e).slice(0, 140)); }
  if (isForbiddenSelfUrl(snap.url))
    throw new Error("SELF_LOCK_BLOCKED: tab navigated to NEXUS; snapshot discarded");
  snap.tabId = tab.id; snap.windowId = tab.windowId;
  await storeEpochLease(tab.id, snap);
  await showOverlay(tab.id);
  return snap;
}
async function executeV21(job, p) {
  if (job.action === "list_tabs") {
    const tabs = await chrome.tabs.query({});
    return capJson({ tabs: tabs.slice(0, 50).map((t) => {
      const blocked = BLOCKED_RE.test(t.url || "");
      return { tabId: t.id, active: !!t.active, windowId: t.windowId, pinned: !!t.pinned,
        self: isForbiddenSelfUrl(t.url), lastAccessed: t.lastAccessed || 0,
        title: blocked ? "[blocked - human takeover]" : (t.title || "").slice(0, 120),
        url: blocked ? "[blocked]" : (t.url || "").slice(0, 300) };
    }) });
  }
  if (job.action === "read_tab") {
    const tab = await resolveTab(p.tabId);
    const snap = await readTabSnapshot(tab);
    await logStep("read_tab " + tab.id + " (" + (snap.elements || []).length + " refs)");
    return capJson(snap);
  }
  if (job.action === "read_multiple_tabs") {
    const ids = String(p.tabIds || "").split(",").map((x) => parseInt(x.trim(), 10))
      .filter(Number.isInteger).slice(0, 8);
    if (!ids.length) throw new Error("read_multiple_tabs needs tabIds csv");
    const out = [];
    for (const id of ids) {
      try {
        const tab = await resolveTab(String(id));
        const snap = await readTabSnapshot(tab);
        snap.text = (snap.text || "").slice(0, 1000);
        snap.elements = (snap.elements || []).slice(0, 25);
        out.push(snap);
      } catch (e) { out.push({ tabId: id, error: String(e.message || e).slice(0, 200) }); }
    }
    await logStep("read_multiple_tabs " + ids.join(","));
    return capJson({ tabs: out });
  }
  if (job.action === "click_ref" || job.action === "type_ref" || job.action === "select_ref") {
    const tab = assertAutomatable(await resolveTab(p.tabId), job.action);
    assertNotBlocked(tab.url);
    const mode = job.action === "click_ref" ? "click" : job.action === "type_ref" ? "type" : "select";
    if ((await refFailCount(tab.id, p.ref, p.domEpoch || "")) >= 2)
      throw new Error("ANTI_LOOP: " + mode + "_ref " + p.ref +
        " already failed 2x on this epoch; fresh snapshot, different ref/strategy");
    const value = mode === "type" ? p.text : mode === "select" ? p.value : "";
    const telemetry = await visualBeforeAction(tab, mode, p.ref);
    let res;
    try { res = await runInTab(tab.id, nexusActRefPage,
      [p.ref, mode, value, p.urlHash || "", p.domEpoch || "", p.approved || "",
       p.pressEnter === "1" ? "1" : ""]); }
    catch (e) { throw new Error("HUMAN_TAKEOVER: cannot act in tab: " + String(e.message || e).slice(0, 140)); }
    if (res && res.error === "APPROVAL_REQUIRED") {
      const pending = { id: Date.now() + "-" + p.ref, status: "pending",
        createdAt: new Date().toISOString(), tabId: tab.id, ...res.binding };
      await sessionSet({ nexusPendingApproval: pending });
      await visualState(tab.id, "approval", "Waiting for your approval");
      await logStep("approval required: " + mode + " " + p.ref + " \"" + res.binding.label + "\"");
      try { chrome.runtime.sendMessage({ type: "nexus-state-update" }).catch(() => {}); } catch (e) {}
      throw new Error("APPROVAL_REQUIRED " + JSON.stringify(res.binding));
    }
    if (res && res.error) {
      const fails = await bumpRefFail(tab.id, p.ref, p.domEpoch || res.domEpoch || "");
      if (fails >= 2)
        throw new Error("ANTI_LOOP: " + mode + "_ref " + p.ref + " failed " + fails +
          "x on same epoch; take a fresh snapshot and use a different ref/strategy");
      throw new Error(res.error + ": " + (res.note || JSON.stringify(res).slice(0, 200)));
    }
    await clearRefFails(tab.id, p.ref);
    await showOverlay(tab.id);
    capturePreview(tab, telemetry).catch(() => {}); // after-action frame
    await logStep(mode + "_ref " + p.ref + " \"" + (res.label || "") + "\"");
    return JSON.stringify(res);
  }
  if (job.action === "upload_ref") {
    const tab = assertAutomatable(await resolveTab(p.tabId), job.action);
    assertNotBlocked(tab.url);
    if (SECRET_FILE_RE.test(p.fileName || ""))
      throw new Error("BLOCKED: secret-file upload refused: " + p.fileName);
    if (!/^data:[^;]+;base64,/.test(p.fileDataUrl || "") ||
        p.fileDataUrl.length > 8 * 1024 * 1024)
      throw new Error("upload_ref needs approved fileDataUrl under 6MB");
    if (p.approved !== "1") { // always single-use approval, never auto
      const pending = { id: Date.now() + "-" + p.ref, status: "pending",
        createdAt: new Date().toISOString(), tabId: tab.id, ref: p.ref,
        label: "Upload " + p.fileName, action: "upload", url: tab.url };
      await sessionSet({ nexusPendingApproval: pending });
      await visualState(tab.id, "approval", "Waiting for your approval");
      throw new Error("APPROVAL_REQUIRED " + JSON.stringify(pending));
    }
    const telemetry = await visualBeforeAction(tab, "upload", p.ref,
      { fileName: p.fileName, label: "Upload " + p.fileName });
    const res = await runInTab(tab.id, nexusUploadRefPage,
      [p.ref, p.fileName, p.fileType || "", p.fileDataUrl]);
    if (res && res.error) throw new Error(res.error + ": " + (res.note || ""));
    capturePreview(tab, telemetry).catch(() => {});
    await logStep("upload_ref " + p.ref + " " + p.fileName);
    return JSON.stringify(res);
  }
  if (job.action === "go_back") {
    const tab = assertAutomatable(await resolveTab(p.tabId), job.action);
    assertNotBlocked(tab.url);
    await chrome.tabs.goBack(tab.id);
    await new Promise(r => setTimeout(r, 800));
    const now = await chrome.tabs.get(tab.id).catch(() => tab);
    return JSON.stringify({ ok: true, tabId: tab.id, url: now.url, title: now.title || "" });
  }
  if (job.action === "scroll_ref") {
    const tab = assertAutomatable(await resolveTab(p.tabId), job.action);
    assertNotBlocked(tab.url);
    const dir = p.direction === "up" ? "up" : "down";
    const telemetry = await visualBeforeAction(tab, "scroll", "",
      { direction: dir, label: "Scrolling " + dir });
    await runInTab(tab.id, (d) => { scrollBy({ top: innerHeight * 0.8 *
      (d === "up" ? -1 : 1), behavior: "smooth" }); return "scrolled"; }, [dir]);
    await new Promise(r => setTimeout(r, 600));
    capturePreview(tab, telemetry).catch(() => {});
    return JSON.stringify({ ok: true, scrolled: dir, url: tab.url });
  }
  if (job.action === "wait_for") {
    const tab = assertAutomatable(await resolveTab(p.tabId), job.action);
    assertNotBlocked(tab.url);
    const res = await runInTab(tab.id, nexusWaitForPage, [p.text, 10000]);
    await logStep("wait_for \"" + String(p.text).slice(0, 60) + "\" found=" + res.found);
    return JSON.stringify(res);
  }
  if (job.action === "screenshot_tab") {
    const tab = assertAutomatable(await resolveTab(p.tabId), job.action);
    assertNotBlocked(tab.url);
    await bindTargetTab(tab);
    // Activate only inside target window; NEVER focus it (no focus steal
    // from NEXUS split view). Automation window capture works unfocused.
    await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
    await new Promise((r) => setTimeout(r, 350));
    let map = null;
    try {
      await runInTab(tab.id, nexusOverlayPage, [false]).catch(() => {});
      map = await runInTab(tab.id, somSnapshotPage, []).catch(() => null);
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
      // Data URL stays in session storage only, never logged, never in the
      // job detail (server caps detail at 4000 chars). Side panel can read it.
      await sessionSet({ nexusScreenshot: { tabId: tab.id, at: new Date().toISOString(), dataUrl } });
      // Relay a throttled JPEG frame to Live Browser Stage via BRAIN.
      capturePreview(tab, telemetryFor("navigate", null, "Captured preview"), true).catch(() => {});
      const bytes = Math.round((dataUrl.length - dataUrl.indexOf(",") - 1) * 3 / 4);
      await logStep("screenshot_tab " + tab.id + " (" + bytes + " bytes, session only)");
      return JSON.stringify({ tabId: tab.id, screenshotBytes: bytes,
        elements: map ? map.count : 0,
        note: "screenshot dataUrl kept in chrome.storage.session only; not sent in job detail (4000-char server cap)" });
    } finally {
      await runInTab(tab.id, () => {
        document.querySelectorAll("[data-nexus-som]").forEach((e) => e.remove());
        return "tags removed";
      }, []).catch(() => {});
      const { state } = await getTaskState();
      if (state === "running") await showOverlay(tab.id);
    }
  }
  if (job.action === "read_page_diagnostics") {
    const tab = assertAutomatable(await resolveTab(p.tabId), job.action);
    const u = new URL(tab.url || "");
    const local = ["localhost", "127.0.0.1", "::1"].includes(u.hostname) ||
      u.hostname.endsWith(".local");
    if (!local) throw new Error("DIAGNOSTICS_NOT_ALLOWED: local/allowlisted dev pages only (" + u.hostname + ")");
    const res = await runInTab(tab.id, nexusDiagnosticsPage, [], "MAIN");
    await logStep("read_page_diagnostics " + tab.id);
    return capJson(res);
  }
  throw new Error("unknown v2.1 action " + job.action);
}

// Task control from side panel / overlay. Pause/takeover/stop fence job
// execution (poll gate + assertTaskRunnable); resume/start re-enable it.
async function applyTaskControl(msg) {
  const action = String(msg.action || "");
  if (action === "start") {
    await setTaskState({ state: "running", goal: String(msg.goal || "").slice(0, 200),
      taskId: msg.taskId || null, startedAt: new Date().toISOString() });
    await sessionSet({ nexusPendingApproval: null });
    await logStep("task started" + (msg.goal ? ": " + String(msg.goal).slice(0, 120) : ""));
    chrome.alarms.create("nexus-keepalive", { periodInMinutes: 0.5 });
    ensureWs();
    const tab = (await targetTab()) || await mostRecentTargetTab();
    if (tab) await showOverlay(tab.id);
    heartbeatAndPoll().catch(() => {});
  } else if (action === "pause") {
    await setTaskState({ state: "paused" }); await logStep("task paused by user");
    for (const t of (await sessionGet(["nexusOverlayTabs"])).nexusOverlayTabs || [])
      await visualState(t, "paused", "Paused");
  } else if (action === "resume") {
    await setTaskState({ state: "running" }); await logStep("task resumed by user");
    for (const t of (await sessionGet(["nexusOverlayTabs"])).nexusOverlayTabs || [])
      await visualState(t, "working", "NEXUS is browsing this tab");
    chrome.alarms.create("nexus-keepalive", { periodInMinutes: 0.5 });
    ensureWs(); heartbeatAndPoll().catch(() => {});
  } else if (action === "takeover") {
    await setTaskState({ state: "takeover" });
    await logStep("human takeover: automation fenced off");
    await hideOverlays(); closeWs();
  } else if (action === "stop") {
    await setTaskState({ state: "stopped" });
    await sessionSet({ nexusPendingApproval: null });
    await logStep("task stopped by user");
    await hideOverlays(); closeWs();
  } else throw new Error("unknown task control action: " + action);
  return sessionSnapshot();
}
async function approvePending(msg) {
  const { nexusPendingApproval } = await sessionGet(["nexusPendingApproval"]);
  if (!nexusPendingApproval || nexusPendingApproval.status !== "pending")
    return { ok: false, error: "no pending approval" };
  if (msg.id && msg.id !== nexusPendingApproval.id)
    return { ok: false, error: "approval id mismatch (stale approval refused)" };
  const approved = { ...nexusPendingApproval, status: "approved",
    approvedAt: new Date().toISOString() };
  await sessionSet({ nexusPendingApproval: approved });
  // Honest boundary: the extension records the approval; the server must
  // re-issue the bound job with approved="1", which is re-checked at
  // execution time in nexusActRefPage. Approval never transfers.
  await logStep("approved " + approved.action + " " + approved.ref +
    " \"" + approved.label + "\" (server re-issues with approved=1)");
  return { ok: true, pendingApproval: approved };
}

// 20s keepalive during an active task: 0.5-min alarm (MV3 minimum period
// is 30s) plus a WebSocket to /api/brain/ws pinged every 20s. Browser
// WebSocket cannot set Authorization, so the device token rides as a
// subprotocol (["nexus-device", token]); the Worker verifies and strips
// it before forwarding to the Durable Object. Never in the URL.
// Reconnect is bounded (5 tries, backoff) and only while a task runs.
let nexusWs = null, nexusWsPing = null, nexusWsRetries = 0;
async function ensureWs() {
  if (nexusWs && (nexusWs.readyState === WebSocket.OPEN ||
      nexusWs.readyState === WebSocket.CONNECTING)) return;
  const c = await cfg(); if (!c) return;
  const { state } = await getTaskState();
  if (state !== "running" && state !== "paused") return;
  let ws;
  try { ws = new WebSocket(c.api.replace(/^http/, "ws") + "/api/brain/ws",
    ["nexus-device", c.token]); }
  catch (e) { return; }
  nexusWs = ws;
  ws.onopen = () => {
    nexusWsRetries = 0;
    clearInterval(nexusWsPing);
    nexusWsPing = setInterval(() => {
      try { if (ws.readyState === WebSocket.OPEN)
        ws.send(JSON.stringify({ type: "ping", at: Date.now() })); } catch (e) {}
    }, 20000);
  };
  ws.onmessage = (ev) => { // server may relay task control; ignore the rest
    try {
      const m = JSON.parse(String(ev.data || ""));
      if (m && m.type === "task-control" && m.action)
        applyTaskControl({ action: m.action }).catch(() => {});
      if (m && m.type === "preview-viewers") {
        previewViewers.phone = Math.max(0, Math.min(5, Number(m.count) || 0));
        updateStreamer();
      }
    } catch (e) {}
  };
  ws.onclose = () => {
    clearInterval(nexusWsPing); nexusWsPing = null;
    if (nexusWs === ws) nexusWs = null;
    if (nexusWsRetries < 5) {
      const delay = Math.min(30000, 1000 * 2 ** nexusWsRetries);
      nexusWsRetries++;
      setTimeout(() => { ensureWs().catch(() => {}); }, delay);
    }
  };
  ws.onerror = () => { try { ws.close(); } catch (e) {} };
}
function closeWs() {
  nexusWsRetries = 5; // no reconnect after takeover/stop
  clearInterval(nexusWsPing); nexusWsPing = null;
  if (nexusWs) { try { nexusWs.close(); } catch (e) {} nexusWs = null; }
}
async function keepaliveTick() {
  const { state } = await getTaskState();
  if (state === "running" || state === "paused") {
    await ensureWs();
    if (state === "running") heartbeatAndPoll().catch(() => {});
  }
}

// Anti-loop bookkeeping (session only): key tabId:ref:domEpoch.
async function refFailCount(tabId, ref, epoch) {
  const { nexusRefFails } = await sessionGet(["nexusRefFails"]);
  return (nexusRefFails || {})[tabId + ":" + ref + ":" + epoch] || 0;
}
async function bumpRefFail(tabId, ref, epoch) {
  const { nexusRefFails } = await sessionGet(["nexusRefFails"]);
  const fails = nexusRefFails || {};
  const key = tabId + ":" + ref + ":" + epoch;
  fails[key] = (fails[key] || 0) + 1;
  const keys = Object.keys(fails);
  if (keys.length > 50) for (const k of keys.slice(0, keys.length - 50)) delete fails[k];
  await sessionSet({ nexusRefFails: fails });
  return fails[key];
}
async function clearRefFails(tabId, ref) {
  const { nexusRefFails } = await sessionGet(["nexusRefFails"]);
  if (!nexusRefFails) return;
  for (const k of Object.keys(nexusRefFails))
    if (k.startsWith(tabId + ":" + ref + ":")) delete nexusRefFails[k];
  await sessionSet({ nexusRefFails });
}
