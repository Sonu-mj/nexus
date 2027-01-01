// NEXUS Visual Cinema overlay (Firefox compat). Injected via scripting
// files into the isolated world only on tabs leased by a running task.
// All visuals live in one Shadow DOM host: host-page CSS cannot reach in,
// page scripts cannot read the shadow tree. No storage, no page data read.
(() => {
  if (window.__nexusVisual) return;
  const HOST_ID = "nexus-visual-cinema";
  let host = null, root = null, els = {}, locked = false;
  const send = action => { try {
    (globalThis.browser || globalThis.chrome).runtime.sendMessage({ type: "nexus-task-control", action });
  } catch (e) { /* side panel remains the control surface */ } };
  const CSS = `
    :host{all:initial}
    .border{position:fixed;inset:0;pointer-events:none;z-index:2147483646;
      border:4px solid transparent;border-radius:8px;
      background:linear-gradient(#0000,#0000) padding-box,
        linear-gradient(120deg,#22d3ee,#3b82f6,#a855f7,#22d3ee) border-box;
      background-size:100% 100%,300% 300%;animation:grad 3s linear infinite;
      box-shadow:inset 0 0 28px rgba(34,211,238,.5)}
    @keyframes grad{to{background-position:0 0,300% 0}}
    .border.amber{background:linear-gradient(#0000,#0000) padding-box,
      linear-gradient(120deg,#f59e0b,#f97316,#f59e0b) border-box;
      box-shadow:inset 0 0 28px rgba(245,158,11,.55)}
    .border.done{background:linear-gradient(#0000,#0000) padding-box,
      linear-gradient(120deg,#10b981,#34d399,#10b981) border-box;
      box-shadow:inset 0 0 28px rgba(16,185,129,.55);animation:grad 1.2s linear infinite}
    .shield{position:fixed;inset:0;pointer-events:auto;z-index:2147483645;
      background:transparent;cursor:not-allowed}
    .hud{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);pointer-events:auto;
      z-index:2147483647;display:flex;gap:8px;align-items:center;
      background:rgba(8,15,35,.92);color:#e8ecff;font:600 13px system-ui;
      padding:8px 12px;border-radius:999px;border:1px solid rgba(34,211,238,.6);
      box-shadow:0 8px 30px rgba(0,0,0,.45);max-width:94vw}
    .hud .label{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:46vw}
    .hud button{pointer-events:auto;background:#1a2140;color:#fff;border:1px solid #334;
      border-radius:999px;padding:5px 12px;cursor:pointer;font:600 12px system-ui}
    .hud button.takeover{background:#b45309}
    .hud.pulse{animation:pulse .45s ease}
    @keyframes pulse{40%{transform:translateX(-50%) scale(1.07)}}
    .cursor{position:fixed;left:0;top:0;width:22px;height:22px;z-index:2147483647;
      pointer-events:none;transition:transform .45s cubic-bezier(.22,.9,.3,1);
      filter:drop-shadow(0 2px 6px rgba(34,211,238,.8))}
    .hl{position:fixed;z-index:2147483646;pointer-events:none;border:2px solid #22d3ee;
      border-radius:8px;box-shadow:0 0 0 3px rgba(34,211,238,.25);transition:all .3s}
    .ripple{position:fixed;width:14px;height:14px;border-radius:50%;z-index:2147483647;
      border:3px solid #22d3ee;pointer-events:none;animation:rip .6s ease-out forwards}
    @keyframes rip{to{transform:translate(-50%,-50%) scale(4);opacity:0}}
    .badge{position:fixed;z-index:2147483647;pointer-events:none;background:#0b1020;
      color:#7dd3fc;font:600 12px system-ui;padding:4px 10px;border-radius:999px;
      border:1px solid #22d3ee}
    .arrow{position:fixed;left:50%;top:50%;z-index:2147483647;pointer-events:none;
      font:700 44px system-ui;color:#22d3ee;animation:arr .7s ease forwards}
    @keyframes arr{from{transform:translate(-50%,-70%);opacity:0}
      40%{opacity:1}to{transform:translate(-50%,-20%);opacity:0}}`;
  const SELF = location.hostname === "nexus-api.crazzyjadu.workers.dev" ||
    (location.hostname === "sonu-mj.github.io" && location.pathname.startsWith("/nexus")) ||
    ["chrome:", "chrome-extension:", "moz-extension:", "edge:", "about:", "devtools:", "view-source:"].includes(location.protocol);
  function mount(state, label) {
    if (SELF) { unmount(); return "blocked-self"; }
    unmount();
    host = document.createElement("div"); host.id = HOST_ID;
    host.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none";
    root = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style"); style.textContent = CSS;
    root.appendChild(style);
    const mk = (cls, parent) => { const d = document.createElement("div");
      d.className = cls; (parent || root).appendChild(d); return d; };
    els.border = mk("border"); els.shield = mk("shield");
    els.hl = mk("hl"); els.hl.style.display = "none";
    els.cursor = mk("cursor");
    els.cursor.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22">' +
      '<path d="M4 2 L20 12 L12 13 L9 21 Z" fill="#22d3ee" stroke="#082f3a"/></svg>';
    els.cursor.style.transform = "translate(50vw,50vh)";
    els.hud = mk("hud");
    els.label = document.createElement("span"); els.label.className = "label";
    els.hud.appendChild(els.label);
    for (const [text, action, cls] of [["Pause", "pause", ""],
        ["Take Over", "takeover", "takeover"], ["Stop", "stop", ""]]) {
      const b = document.createElement("button"); b.textContent = text;
      if (cls) b.className = cls;
      b.onclick = e => { e.stopPropagation();
        if (action === "takeover") unlock(); send(action); };
      els.hud.appendChild(b);
    }
    // Shield blocks page clicks/typing/scroll; clicking it pulses the HUD.
    els.shield.addEventListener("click", e => { e.preventDefault();
      e.stopPropagation(); els.hud.classList.remove("pulse");
      void els.hud.offsetWidth; els.hud.classList.add("pulse"); }, true);
    for (const ev of ["mousedown", "mouseup", "wheel", "touchstart", "keydown"])
      els.shield.addEventListener(ev, e => { e.preventDefault();
        e.stopPropagation(); }, { capture: true, passive: false });
    document.addEventListener("keydown", onKey, true);
    (document.body || document.documentElement).appendChild(host);
    locked = true;
    setState(state || "working", label || "NEXUS is browsing this tab");
    return "mounted";
  }
  function onKey(e) {
    if (e.key === "Escape" && locked) { unlock(); send("takeover"); }
  }
  function unlock() { // never trap the user
    locked = false;
    if (els.shield) els.shield.style.display = "none";
    setState("takeover", "You have control");
  }
  function setState(state, label) {
    if (!root) return;
    els.border.className = "border" +
      (["approval","paused","takeover"].includes(state) ? " amber"
        : state === "done" ? " done" : "");
    if (label) els.label.textContent = label;
  }
  function act(a) { // {type, box:[x,y,w,h], label, fileName, direction}
    if (SELF) return "blocked-self";
    if (!root) mount("working");
    const label = a.type === "click" ? 'Tapping "' + (a.label || "") + '"...'
      : a.type === "type" ? 'Typing into "' + (a.label || "") + '"...'
      : a.type === "scroll" ? "Scrolling " + (a.direction || "down") + "..."
      : a.type === "upload" ? "Uploading " + (a.fileName || "file") + "..."
      : a.type === "navigate" ? "Opening page..." : "Working...";
    setState("working", label); // typed text itself is never shown
    if (Array.isArray(a.box)) {
      const [x, y, w, h] = a.box;
      els.hl.style.cssText = "display:block;left:" + x + "px;top:" + y +
        "px;width:" + w + "px;height:" + h + "px";
      els.cursor.style.transform =
        "translate(" + (x + w / 2) + "px," + (y + h / 2) + "px)";
      if (a.type === "click") setTimeout(() => {
        const r = document.createElement("div"); r.className = "ripple";
        r.style.left = (x + w / 2) + "px"; r.style.top = (y + h / 2) + "px";
        r.style.transform = "translate(-50%,-50%)";
        root.appendChild(r); setTimeout(() => r.remove(), 650);
      }, 460);
      if (a.type === "type" || a.type === "upload") {
        const b = document.createElement("div"); b.className = "badge";
        b.textContent = a.type === "type" ? "Typing..."
          : "Uploading " + (a.fileName || "file") + "...";
        b.style.left = x + "px"; b.style.top = Math.max(0, y - 30) + "px";
        root.appendChild(b); setTimeout(() => b.remove(), 1600);
      }
    }
    if (a.type === "scroll") {
      const ar = document.createElement("div"); ar.className = "arrow";
      ar.textContent = a.direction === "up" ? "\u2191" : "\u2193";
      root.appendChild(ar); setTimeout(() => ar.remove(), 750);
    }
    return label;
  }
  function unmount() {
    document.removeEventListener("keydown", onKey, true);
    if (host) host.remove();
    host = root = null; els = {}; locked = false;
    const old = document.getElementById(HOST_ID); if (old) old.remove();
    return "unmounted";
  }
  window.__NEXUS_DRIVER_READY__ = true;
  window.__nexusVisual = { mount, unmount, act, setState, unlock,
    mounted: () => !!host, locked: () => locked };
})();
