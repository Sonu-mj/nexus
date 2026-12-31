// Laptop execution worker: heartbeat + poll queued jobs every 30s while
// Chrome is open, execute in the active tab, report result. No paid hosting:
// when the laptop is offline jobs stay queued in D1 and resume on next poll.
// Token lives only in chrome.storage.local; server stores only its hash.
// Consequential jobs (click/type/navigate) were approved by the user at
// creation in the dashboard; password/banking are refused here and server-side.
const CAPS = ["dom", "accessibility", "screenshot", "click", "type", "scroll", "navigate", "extract"];
async function cfg() {
  const { api, token } = await chrome.storage.local.get(["api", "token"]);
  return api && token ? { api: api.replace(/\/$/, ""), token } : null;
}
async function post(c, path, body) {
  const r = await fetch(c.api + path, { method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + c.token },
    body: JSON.stringify(body || {}) });
  return r.json().catch(() => ({}));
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
async function execute(job) {
  const p = job.payload || {};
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
    return JSON.stringify({ title: (snap && snap.title) || loaded.title || "",
      url: (snap && snap.url) || loaded.url || u.href,
      headings: snap ? snap.headings.slice(0, 10) : [], text: snap ? snap.text.slice(0, 600) : "" });
  }
  const run = async (fn, args) => {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: fn, args });
    return result;
  };
  if (job.action === "snapshot" || job.action === "extract") {
    const snap = await run(snapshotPage, []);
    return JSON.stringify({ title: snap.title, url: snap.url, headings: snap.headings.slice(0, 10),
      text: snap.text.slice(0, 600) });
  }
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
async function heartbeatAndPoll() {
  const c = await cfg(); if (!c) return;
  try {
    await post(c, "/api/devices/heartbeat", { capabilities: CAPS });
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
chrome.runtime.onInstalled.addListener(() => chrome.alarms.create("nexus-heartbeat", { periodInMinutes: 0.5 }));
chrome.runtime.onStartup.addListener(() => { chrome.alarms.create("nexus-heartbeat", { periodInMinutes: 0.5 }); heartbeatAndPoll(); });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "nexus-heartbeat") heartbeatAndPoll(); });
