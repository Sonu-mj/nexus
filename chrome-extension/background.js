// Laptop execution worker: heartbeat + poll queued jobs every 30s while
// Chrome is open, execute in the active tab, report result. No paid hosting:
// when the laptop is offline jobs stay queued in D1 and resume on next poll.
// Token lives only in chrome.storage.local; server stores only its hash.
// Consequential jobs (click/type/navigate) were approved by the user at
// creation in the dashboard; password/banking are refused here and server-side.
const CAPS = ["dom", "accessibility", "screenshot", "click", "type", "scroll", "navigate", "extract"];
const EXT_VERSION = chrome.runtime.getManifest().version;
// Stable execution layer: predefined locally packaged actions only.
// Planning/workflows/models/site parameters live in the cloud backend;
// commands are strictly validated JSON. No remote JS, eval or scripts.
const PROTOCOL_VERSION = 2, ACTION_LIBRARY_VERSION = "2.0.0";
const ACTION_FIELDS = { snapshot: [], extract: [], scroll: [],
  click: ["selector"], type: ["selector", "text"],
  navigate: ["url"], gmail_search: ["query"],
  som_snapshot: [], som_click: ["index"], som_type: ["index", "text"] };
const SUPPORTED_ACTIONS = Object.keys(ACTION_FIELDS);
function validateCommand(job) {
  const fields = ACTION_FIELDS[job && job.action];
  if (!fields) throw new Error("unsupported action rejected: " + (job && job.action));
  const payload = (job.payload && typeof job.payload === "object") ? job.payload : {};
  for (const k of Object.keys(payload))
    if (payload[k] != null && !fields.includes(k))
      throw new Error("field not allowed for " + job.action + ": " + k);
  for (const f of fields) {
    if (f === "index") {
      if (!Number.isInteger(payload[f]) || payload[f] < 1 || payload[f] > 60)
        throw new Error(job.action + " needs integer index 1..60");
    } else if (typeof payload[f] !== "string" || !payload[f])
      throw new Error(job.action + " needs string " + f);
  }
  return payload;
}
// Pairing persistence: credentials in chrome.storage.local, trusted
// contexts only, migrations never overwrite api/token.
async function migrateStorage() {
  try { await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }); } catch (e) {}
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
const UPDATE_MANIFEST_URL = "https://sonu-mj.github.io/nexus/extension-version.json";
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
        dl.protocol !== "https:" || dl.hostname !== "sonu-mj.github.io") return null;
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
async function execute(job) {
  const p = validateCommand(job);
  if (/password|otp|cvv|card|bank/i.test(p.selector || "")) throw new Error("refused: sensitive field");
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) throw new Error("no active tab");
  if (job.action === "navigate") {
    const u = new URL(p.url);
    if (u.protocol !== "https:" || /bank|payment|checkout|paypal|wallet/i.test(u.hostname + u.pathname))
      throw new Error("refused: navigate target");
    // New tab: never replace the dashboard tab the user is looking at.
    const created = await chrome.tabs.create({ url: u.href, active: true });
    await new Promise((resolve) => {
      const done = () => { chrome.tabs.onUpdated.removeListener(onUpd); resolve(); };
      const onUpd = (id, info) => { if (id === created.id && info.status === "complete") done(); };
      chrome.tabs.onUpdated.addListener(onUpd);
      setTimeout(done, 20000); // report whatever title exists by then
    });
    const loaded = await chrome.tabs.get(created.id).catch(() => created);
    let snap = null;
    try {
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: created.id }, func: snapshotPage, args: [] });
      snap = result;
    } catch (e) { /* no host permission for this origin: title/url still reported */ }
    const isGmail = u.hostname === "mail.google.com";
    return JSON.stringify({ title: (snap && snap.title) || loaded.title || "",
      url: (snap && snap.url) || loaded.url || u.href,
      // Private email content never leaves the tab: Gmail = title/url only.
      headings: !isGmail && snap ? snap.headings.slice(0, 10) : [],
      text: !isGmail && snap ? snap.text.slice(0, 600) : "" });
  }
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
      || (tab.url && tab.url.startsWith("https://mail.google.com/") ? tab : null);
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
    const { job } = await post(c, "/api/devices/jobs/poll", {});
    if (!job) return;
    try {
      const detail = await execute(job);
      const ok = !/^not found|^refused/.test(String(detail));
      await post(c, "/api/devices/jobs/" + job.id + "/result", { ok, detail: String(detail).slice(0, 4000),
        error: ok ? null : String(detail) });
    } catch (e) {
      await post(c, "/api/devices/jobs/" + job.id + "/result", { ok: false, error: String(e.message || e).slice(0, 300) });
    }
  } catch (e) { /* offline: jobs stay queued in D1 until next poll */ }
}
chrome.runtime.onInstalled.addListener(() => { migrateStorage();
  chrome.alarms.create("nexus-heartbeat", { periodInMinutes: 0.5 });
  chrome.alarms.create("nexus-update-check", { periodInMinutes: 360 });
  checkForUpdate();
});
chrome.runtime.onStartup.addListener(() => { migrateStorage();
  chrome.alarms.create("nexus-heartbeat", { periodInMinutes: 0.5 });
  chrome.alarms.create("nexus-update-check", { periodInMinutes: 360 });
  heartbeatAndPoll(); checkForUpdate();
});
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === "nexus-check-update") {
    checkForUpdate().then((info) => sendResponse(info)); return true;
  }
});
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "nexus-heartbeat") heartbeatAndPoll();
  if (a.name === "nexus-update-check") checkForUpdate();
});
