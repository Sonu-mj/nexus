// NEXUS Companion for Firefox (MV3 event page, Rs 0). Compatibility package:
// same primitive concept as chrome-extension/background.js (allowlisted JSON
// commands, compact a11y refs e1.., urlHash/domEpoch fencing, approval-gated
// writes, human-takeover firewall), adapted to Firefox: background.scripts
// event page instead of a service worker, browser.* promise APIs,
// sidebar_action instead of sidePanel, no tabGroups assumption.
// No remote code, no eval, no arbitrary scripts: every action below is
// packaged locally and validated field-by-field. Server replies are data.
// NOT physically tested in Firefox yet; see README.md before claiming parity.
const api = globalThis.browser || globalThis.chrome;
const CAPS = ["dom", "accessibility", "screenshot", "click", "type", "scroll",
  "navigate", "multi-tab", "ref-actions", "sidebar"];
const EXT_VERSION = api.runtime.getManifest().version;
const PROTOCOL_VERSION = 2, ACTION_LIBRARY_VERSION = "firefox-0.1.0";
const ACTION_FIELDS = {
  list_tabs: [], read_tab: ["tabId", "windowId"],
  snapshot_tab: ["tabId", "windowId"], read_multiple_tabs: ["tabIds"],
  click_ref: ["ref", "tabId", "windowId", "urlHash", "domEpoch", "approved"],
  type_ref: ["ref", "text", "tabId", "windowId", "urlHash", "domEpoch",
    "approved", "pressEnter"],
  select_ref: ["ref", "value", "tabId", "windowId", "urlHash", "domEpoch", "approved"],
  scroll_ref: ["direction", "tabId", "windowId"], scroll: ["direction"],
  wait_for: ["text", "tabId", "windowId"], go_back: ["tabId", "windowId"],
  navigate: ["url"], screenshot_tab: ["tabId", "windowId"],
  set_overlay_state: ["state", "label", "tabId", "windowId"] };
const OPTIONAL_FIELDS = new Set(["tabId", "windowId", "urlHash", "domEpoch",
  "approved", "direction", "label", "pressEnter"]);
const SUPPORTED_ACTIONS = Object.keys(ACTION_FIELDS);
const BLOCKED_RE = /bank|upi|paytm|phonepe|gpay|razorpay|paypal|stripe\.com|checkout|1password|lastpass|bitwarden|dashlane|keepass|accounts\.google\.com|login\.microsoftonline|auth0|okta|console\.aws|console\.cloud\.google|portal\.azure/i;

function validateCommand(job) {
  const fields = ACTION_FIELDS[job && job.action];
  if (!fields) throw new Error("UNSUPPORTED_DRIVER_COMMAND: " +
    String(job && job.action).slice(0, 60));
  const payload = { ...((job.payload && typeof job.payload === "object")
    ? job.payload : {}) };
  if (typeof payload.pressEnter === "boolean")
    payload.pressEnter = payload.pressEnter ? "1" : "";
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
    if (OPTIONAL_FIELDS.has(f)) {
      if (payload[f] != null && typeof payload[f] !== "string")
        throw new Error(job.action + " needs string " + f);
    } else if (typeof payload[f] !== "string" || !payload[f])
      throw new Error(job.action + " needs string " + f);
  }
  return payload;
}
// SELF-LOCK BAN: NEXUS own origin + browser-internal pages are never
// leased, locked, overlaid or automated (moz-extension:/about: included).
function isForbiddenSelfUrl(url) {
  try { const u = new URL(String(url || ""));
    return u.hostname === "nexus-api.crazzyjadu.workers.dev" ||
      (u.hostname === "sonu-mj.github.io" && u.pathname.startsWith("/nexus")) ||
      ["chrome:", "chrome-extension:", "moz-extension:", "edge:", "about:",
       "devtools:", "view-source:"].includes(u.protocol);
  } catch { return false; }
}
function assertAutomatable(tab, action) {
  if (!tab || isForbiddenSelfUrl(tab.url))
    throw new Error("SELF_LOCK_BLOCKED: NEXUS/browser pages are never leased, " +
      "locked or automated (" + (action || "action") + ")");
  return tab;
}
function assertNotBlocked(url) {
  let u; try { u = new URL(String(url || "")); } catch (e) {
    throw new Error("HUMAN_TAKEOVER: unparseable page URL"); }
  if (!/^https?:$/.test(u.protocol))
    throw new Error("HUMAN_TAKEOVER: cannot automate " + u.protocol + " pages");
  if (BLOCKED_RE.test(u.hostname + u.pathname))
    throw new Error("HUMAN_TAKEOVER: blocked domain (banking/UPI/password " +
      "manager/auth/payment): " + u.hostname);
  return u;
}
const withTimeout = (p, ms, label) => Promise.race([p,
  new Promise((_, rej) => setTimeout(() => rej(new Error(
    "DRIVER_RPC_TIMEOUT: " + label + " took over " + ms +
    "ms; check the site-access permission for this site, then retry")), ms))]);

async function resolveTab(tabIdStr) {
  const id = parseInt(tabIdStr, 10);
  if (Number.isInteger(id)) {
    const tab = await api.tabs.get(id).catch(() => null);
    if (!tab) throw new Error("BROWSER_PAGE_STALE: tab " + id + " no longer exists");
    return assertAutomatable(tab, "resolve");
  }
  const tabs = await api.tabs.query({ active: true, currentWindow: true })
    .catch(() => []);
  const tab = (tabs || []).find((t) => !isForbiddenSelfUrl(t.url) &&
    !BLOCKED_RE.test(t.url || ""));
  if (!tab) throw new Error("SELF_LOCK_BLOCKED: no non-NEXUS target tab; navigate first");
  return tab;
}
async function runInTab(tabId, func, args) {
  const [{ result }] = await withTimeout(
    api.scripting.executeScript({ target: { tabId }, func, args: args || [] }),
    8000, "tab RPC");
  return result;
}
// Injected compact snapshot: refs e1.., role/name/non-sensitive value/bbox,
// masked text, urlHash + structural domEpoch. Self-contained by necessity
// (scripting funcs are serialized); keep in sync with the Chrome driver.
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
  const visible = (el) => { const r = el.getBoundingClientRect(),
      st = getComputedStyle(el);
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
  document.querySelectorAll("[data-nexus-ref]")
    .forEach((e) => e.removeAttribute("data-nexus-ref"));
  const captchaPresent = !!document.querySelector(
    'iframe[src*="recaptcha"],iframe[src*="hcaptcha"],.g-recaptcha,[class*="captcha" i]');
  let sensitivePresent = false;
  const elements = [];
  for (const el of structEls) {
    if (sensitive(el)) { sensitivePresent = true; continue; }
    if (elements.length >= 60) break;
    const ref = "e" + (elements.length + 1);
    el.setAttribute("data-nexus-ref", ref);
    const r = el.getBoundingClientRect();
    const entry = { ref, role: roleOf(el),
      name: (el.getAttribute("aria-label") || el.innerText || el.placeholder ||
        el.name || el.title || "").trim().replace(/\s+/g, " ").slice(0, 80),
      bbox: [Math.round(r.x), Math.round(r.y), Math.round(r.width),
        Math.round(r.height)] };
    if (el.tagName === "SELECT") entry.value = String(el.value || "").slice(0, 80);
    else if (el.type === "checkbox" || el.type === "radio")
      entry.value = el.checked ? "checked" : "unchecked";
    else if (el.tagName === "INPUT" || el.tagName === "TEXTAREA")
      entry.value = String(el.value || "").slice(0, 80);
    elements.push(entry);
  }
  let text = (document.body ? document.body.innerText : "")
    .replace(/\s+/g, " ").trim()
    .replace(/\b\d[\d -]{11,}\d\b/g, "[masked-number]");
  if (text.length > 3500)
    text = text.slice(0, 1800) + " ...[masked " + (text.length - 3000) +
      " chars]... " + text.slice(-1200);
  return { url: location.href, title: document.title,
    urlHash: hash(location.href), domEpoch, elements, text: text.slice(0, 3800),
    sensitivePresent, captchaPresent, humanTakeover: captchaPresent };
}
// Injected ref action with epoch fencing + approval/takeover gates.
function nexusActRefPage(ref, mode, value, expectUrlHash, expectEpoch,
    approved, pressEnter) {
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
  const visible = (el) => { const r = el.getBoundingClientRect(),
      st = getComputedStyle(el);
    return r.width >= 4 && r.height >= 4 && st.visibility !== "hidden" &&
      st.display !== "none" && !el.disabled; };
  const urlHash = hash(location.href);
  const domEpoch = hash([...document.querySelectorAll(sel)].filter(visible)
    .map((el) => el.tagName + ":" + (el.type || "") + ":" + roleOf(el))
    .join("|") + "#" + document.querySelectorAll("h1,h2,h3").length +
    "#" + location.pathname);
  if ((expectUrlHash && expectUrlHash !== urlHash) ||
      (expectEpoch && expectEpoch !== domEpoch))
    return { error: "BROWSER_PAGE_STALE", url: location.href, urlHash, domEpoch,
      note: "page changed since snapshot; read_tab again" };
  const el = document.querySelector('[data-nexus-ref="' + ref + '"]');
  if (!el) return { error: "BROWSER_PAGE_STALE", url: location.href, urlHash,
    domEpoch, note: "ref " + ref + " gone; read_tab again" };
  const hint = (el.name || "") + " " + (el.getAttribute("aria-label") || "") +
    " " + (el.placeholder || "") + " " + (el.id || "");
  const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
  if (el.type === "password" ||
      /one-time-code|cc-|current-password|new-password/.test(ac) ||
      /\b(password|passwd|otp|cvv|cvc|secret)\b|one[- ]time|card number|credit card|\bupi\b/i.test(hint) ||
      el.closest('[class*="captcha" i],.g-recaptcha'))
    return { error: "HUMAN_TAKEOVER", ref, url: location.href,
      note: "password/OTP/CAPTCHA/payment element: human must do this step" };
  const label = (el.getAttribute("aria-label") || el.innerText ||
    el.placeholder || el.name || el.title || "")
    .trim().replace(/\s+/g, " ").slice(0, 80);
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
      options: [...el.options || []].slice(0, 20)
        .map((o) => o.textContent.trim().slice(0, 60)) };
    el.value = opt.value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  } else {
    el.focus();
    if (el.isContentEditable) {
      document.execCommand("selectAll", false, null);
      document.execCommand("insertText", false, value);
    } else {
      const proto = el.tagName === "TEXTAREA"
        ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(el, value); else el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
    if (pressEnter === "1") {
      for (const t of ["keydown", "keypress", "keyup"])
        el.dispatchEvent(new KeyboardEvent(t, { key: "Enter", code: "Enter",
          bubbles: true, cancelable: true }));
      const form = el.form || el.closest("form");
      if (form) { try { form.requestSubmit(); } catch (e) { form.submit(); } }
    }
  }
  return { ok: true, ref, label, action: mode, url: location.href,
    urlHash, domEpoch };
}
function nexusWaitForPage(text, timeoutMs) {
  const started = Date.now();
  return new Promise((resolve) => {
    const check = () => {
      const found = (document.body ? document.body.innerText : "")
        .toLowerCase().includes(String(text || "").toLowerCase());
      if (found || Date.now() - started >= timeoutMs)
        resolve({ found, waitedMs: Date.now() - started,
          url: location.href, title: document.title });
      else setTimeout(check, 250);
    };
    check();
  });
}
async function readTabSnapshot(tab) {
  assertAutomatable(tab, "read_tab");
  assertNotBlocked(tab.url);
  if (new URL(tab.url).hostname === "mail.google.com")
    return { tabId: tab.id, url: tab.url, title: tab.title || "",
      elements: [], text: "", note: "gmail content withheld" };
  let snap;
  try { snap = await runInTab(tab.id, nexusCompactSnapshotPage, []); }
  catch (e) { throw new Error("HUMAN_TAKEOVER: cannot read tab (grant site " +
    "access for this site in the add-on permissions?): " +
    String(e.message || e).slice(0, 140)); }
  if (isForbiddenSelfUrl(snap.url))
    throw new Error("SELF_LOCK_BLOCKED: tab navigated to NEXUS; snapshot discarded");
  snap.tabId = tab.id; snap.windowId = tab.windowId;
  return snap;
}
const capJson = (obj) => JSON.stringify(obj).slice(0, 12000);

async function execute(job) {
  const p = validateCommand(job);
  const action = job.action === "snapshot_tab" ? "read_tab" : job.action;
  if (action === "list_tabs") {
    const tabs = await api.tabs.query({});
    return capJson({ tabs: tabs.slice(0, 50).map((t) => {
      const blocked = BLOCKED_RE.test(t.url || "");
      return { tabId: t.id, active: !!t.active, windowId: t.windowId,
        pinned: !!t.pinned, self: isForbiddenSelfUrl(t.url),
        lastAccessed: t.lastAccessed || 0,
        title: blocked ? "[blocked - human takeover]" : (t.title || "").slice(0, 120),
        url: blocked ? "[blocked]" : (t.url || "").slice(0, 300) };
    }) });
  }
  if (action === "navigate") {
    const u = assertNotBlocked(p.url);
    if (isForbiddenSelfUrl(u.href))
      throw new Error("SELF_LOCK_BLOCKED: NEXUS/browser pages are never automated");
    const created = await api.tabs.create({ url: u.href, active: true });
    await new Promise((resolve) => {
      const done = () => { api.tabs.onUpdated.removeListener(onUpd); resolve(); };
      const onUpd = (id, info) => {
        if (id === created.id && info.status === "complete") done(); };
      api.tabs.onUpdated.addListener(onUpd);
      setTimeout(done, 5000); // readiness hard cap: never hang on slow pages
    });
    const loaded = await api.tabs.get(created.id).catch(() => created);
    const snap = await readTabSnapshot(loaded).catch(() => null);
    return capJson({ tabId: created.id, windowId: loaded.windowId,
      url: (snap && snap.url) || loaded.url || u.href,
      title: (snap && snap.title) || loaded.title || "",
      domEpoch: snap?.domEpoch || null, urlHash: snap?.urlHash || null,
      elements: snap?.elements || [], text: snap?.text || "" });
  }
  if (action === "read_tab")
    return capJson(await readTabSnapshot(await resolveTab(p.tabId)));
  if (action === "read_multiple_tabs") {
    const ids = String(p.tabIds || "").split(",")
      .map((x) => parseInt(x.trim(), 10)).filter(Number.isInteger).slice(0, 8);
    if (!ids.length) throw new Error("read_multiple_tabs needs tabIds csv");
    const out = [];
    for (const id of ids) {
      try {
        const snap = await readTabSnapshot(await resolveTab(String(id)));
        snap.text = (snap.text || "").slice(0, 1000);
        snap.elements = (snap.elements || []).slice(0, 25);
        out.push(snap);
      } catch (e) { out.push({ tabId: id, error: String(e.message || e).slice(0, 200) }); }
    }
    return capJson({ tabs: out });
  }
  if (["click_ref", "type_ref", "select_ref"].includes(action)) {
    const tab = assertAutomatable(await resolveTab(p.tabId), action);
    assertNotBlocked(tab.url);
    const mode = action === "click_ref" ? "click"
      : action === "type_ref" ? "type" : "select";
    const value = mode === "type" ? p.text : mode === "select" ? p.value : "";
    const res = await runInTab(tab.id, nexusActRefPage,
      [p.ref, mode, value, p.urlHash || "", p.domEpoch || "", p.approved || "",
       p.pressEnter === "1" ? "1" : ""]);
    if (res && res.error)
      throw new Error(res.error + ": " + (res.note || JSON.stringify(res).slice(0, 200)));
    return JSON.stringify(res);
  }
  if (action === "scroll" || action === "scroll_ref") {
    const tab = assertAutomatable(await resolveTab(p.tabId), action);
    assertNotBlocked(tab.url);
    const dir = p.direction === "up" ? "up" : "down";
    await runInTab(tab.id, (d) => {
      scrollBy({ top: innerHeight * 0.8 * (d === "up" ? -1 : 1),
        behavior: "smooth" }); return "scrolled"; }, [dir]);
    return JSON.stringify({ ok: true, scrolled: dir, url: tab.url });
  }
  if (action === "wait_for") {
    const tab = assertAutomatable(await resolveTab(p.tabId), action);
    assertNotBlocked(tab.url);
    return JSON.stringify(await runInTab(tab.id, nexusWaitForPage, [p.text, 10000]));
  }
  if (action === "go_back") {
    const tab = assertAutomatable(await resolveTab(p.tabId), action);
    assertNotBlocked(tab.url);
    await api.tabs.goBack(tab.id);
    await new Promise((r) => setTimeout(r, 800));
    const now = await api.tabs.get(tab.id).catch(() => tab);
    return JSON.stringify({ ok: true, tabId: tab.id, url: now.url,
      title: now.title || "" });
  }
  if (action === "screenshot_tab") {
    const tab = assertAutomatable(await resolveTab(p.tabId), action);
    assertNotBlocked(tab.url);
    await api.tabs.update(tab.id, { active: true }).catch(() => {});
    await new Promise((r) => setTimeout(r, 350));
    const dataUrl = await api.tabs.captureVisibleTab(tab.windowId,
      { format: "png" });
    const bytes = Math.round((dataUrl.length - dataUrl.indexOf(",") - 1) * 3 / 4);
    // Byte count only: pixels never enter the job detail (server cap).
    return JSON.stringify({ tabId: tab.id, screenshotBytes: bytes,
      note: "screenshot kept in extension context only; not sent in job detail" });
  }
  if (action === "set_overlay_state") {
    if (p.state === "off" && p.tabId == null)
      return JSON.stringify({ ok: true, overlay: "off" });
    if (p.tabId == null)
      throw new Error("SELF_LOCK_BLOCKED: overlay needs an explicit non-NEXUS target tabId");
    const tab = assertAutomatable(await resolveTab(p.tabId), action);
    assertNotBlocked(tab.url);
    await api.scripting.executeScript({ target: { tabId: tab.id },
      files: ["content/visual-overlay.js"] });
    const state = ["working", "approval", "paused", "takeover", "done", "off"]
      .includes(p.state) ? p.state : "working";
    const res = await runInTab(tab.id, (st, label) => {
      if (!window.__nexusVisual) return "overlay-unavailable";
      if (st === "off") return window.__nexusVisual.unmount();
      return window.__nexusVisual.mount(st, label);
    }, [state, String(p.label || "NEXUS is browsing this tab").slice(0, 120)]);
    return JSON.stringify({ ok: true, overlay: res, tabId: tab.id });
  }
  throw new Error("unknown action " + action);
}

// Pairing + poll: same Worker job protocol as Chrome. Token lives only in
// storage.local; the server stores only its hash. Offline = jobs stay queued.
async function cfg() {
  const { api: base, token } = await api.storage.local.get(["api", "token"]);
  return base && token ? { api: String(base).replace(/\/$/, ""), token } : null;
}
async function post(c, path, body) {
  const r = await fetch(c.api + path, { method: "POST",
    headers: { "content-type": "application/json",
      authorization: "Bearer " + c.token }, body: JSON.stringify(body || {}) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("HTTP " + r.status);
  return data;
}
let pollInFlight = false;
async function heartbeatAndPoll() {
  if (pollInFlight) return;
  pollInFlight = true;
  try {
    const c = await cfg(); if (!c) return;
    await post(c, "/api/devices/heartbeat", { capabilities: CAPS,
      extensionVersion: EXT_VERSION, protocolVersion: PROTOCOL_VERSION,
      actionLibraryVersion: ACTION_LIBRARY_VERSION,
      supportedActions: SUPPORTED_ACTIONS, browser: "firefox" });
    const { job } = await post(c, "/api/devices/jobs/poll", {});
    if (!job) return;
    try {
      const detail = await execute(job);
      const ok = !/^not found|^refused/.test(String(detail));
      await post(c, "/api/devices/jobs/" + job.id + "/result",
        { ok, detail: String(detail).slice(0, 4000), error: ok ? null : String(detail) });
    } catch (e) {
      await post(c, "/api/devices/jobs/" + job.id + "/result",
        { ok: false, error: String(e.message || e).slice(0, 300) });
    }
  } catch (e) { /* offline/unpaired: jobs stay queued server-side */ }
  finally { pollInFlight = false; }
}
function armAlarms() {
  api.alarms.create("nexus-heartbeat", { periodInMinutes: 0.5 });
}
api.runtime.onInstalled.addListener(() => { armAlarms(); heartbeatAndPoll(); });
api.runtime.onStartup.addListener(() => { armAlarms(); heartbeatAndPoll(); });
api.alarms.onAlarm.addListener((a) => {
  if (a.name === "nexus-heartbeat") heartbeatAndPoll();
});
api.runtime.onMessage.addListener((msg, sender) => {
  // Extension pages only: a webpage must never drive the driver.
  if (!msg || sender.id !== api.runtime.id) return undefined;
  if (msg.type === "nexus-get-state")
    return cfg().then((c) => ({ paired: !!c, version: EXT_VERSION,
      capabilities: CAPS, supportedActions: SUPPORTED_ACTIONS,
      browser: "firefox" }));
  if (msg.type === "nexus-heartbeat")
    return heartbeatAndPoll().then(() => ({ ok: true }));
  if (msg.type === "nexus-driver-command")
    return execute({ action: msg.action, payload: msg.payload || {} })
      .then((r) => ({ ok: true, result: r }))
      .catch((e) => ({ ok: false, error: String(e.message || e) }));
  return undefined;
});
