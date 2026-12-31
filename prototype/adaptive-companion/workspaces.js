import { registerWorkspace } from "./registry.js";

// All content below is clearly labelled prototype/sample data.
// Nothing here calls a backend or simulates a real result as working.
const tag = `<span class="tag">Prototype data</span>`;

// Contextual header: title, live task state, and only the controls that
// belong to this workspace. No permanent sidebar or global view nav.
const head = (eyebrow, title, sub, stateLabel, stateClass = "is-working") => `
  <div class="workspace-head">
    <div>
      <p class="eyebrow">${eyebrow}</p>
      <h1>${title}</h1>
      <p class="lede">${sub}</p>
    </div>
    <div class="head-side">
      <span class="state-pill ${stateClass}"><span class="state-dot" aria-hidden="true"></span>${stateLabel}</span>
      ${tag}
    </div>
  </div>`;

const controls = (ctx, extra = "") => `
  <div class="context-controls" aria-label="Workspace controls">
    <button class="quiet-btn" data-open="home">← Home</button>
    ${ctx.mode === "full"
      ? `<button class="quiet-btn" data-mode="split">Exit full-screen</button>`
      : `<button class="quiet-btn" data-mode="full">Expand</button>`}
    <button class="quiet-btn" data-toggle-conversation>Conversation</button>
    ${extra}
  </div>`;

const steps = items => `<ol class="steps">${items.map(([label, state, note]) => `
  <li class="step is-${state}">
    <span class="step-mark" aria-hidden="true">${state === "done" ? "✓" : state === "active" ? "●" : state === "blocked" ? "!" : "○"}</span>
    <span class="step-body"><strong>${label}</strong>${note ? `<small>${note}</small>` : ""}</span>
    <span class="step-state">${{ done: "Verified", active: "Working", pending: "Waiting", blocked: "Needs you" }[state]}</span>
  </li>`).join("")}</ol>`;

registerWorkspace({
  id: "home", label: "Home", defaultMode: "inline",
  description: "Companion home",
  render(el, ctx) {
    el.innerHTML = `<div class="home">
      <div class="home-top"><strong>NEXUS</strong>
        <span class="home-status"><span class="dot" aria-hidden="true"></span>Available
        <button class="icon-btn" id="homeHistory" aria-label="History and activity" title="History">↺</button></span></div>
      <div class="home-center">
        <div class="orb" aria-hidden="true"><span></span></div>
        <h1>I'm here. What's next?</h1>
        <form class="home-composer" id="homeComposer">
          <label class="sr" for="homeInput">Ask NEXUS</label>
          <textarea id="homeInput" rows="2" placeholder="Ask, create, learn, or get something done..."></textarea>
          <div class="home-composer-row">
            <span><button type="button" class="icon-btn" id="homeAttach" aria-label="Attach a file" title="Attach">📎</button>
            <small id="homeAttachName"></small></span>
            <span><button type="button" class="icon-btn" id="homeMic" aria-label="Voice input" title="Voice input">🎤</button>
            <button type="submit" class="icon-btn send" aria-label="Send">↑</button></span>
          </div>
          <input type="file" id="homeFile" class="sr" aria-label="Choose a file to attach">
        </form>
        <p class="fine" id="homeNote">Prototype home - sample status, no backend connected.</p>
      </div>
      <nav class="home-nav" aria-label="Home">
        <button data-open="chat"><span aria-hidden="true">○</span>Talk</button>
        <button data-open="activity"><span aria-hidden="true">≡</span>Activity</button>
        <button data-open="memory"><span aria-hidden="true">◎</span>My space</button>
      </nav></div>`;
    el.querySelectorAll("[data-open]").forEach(b => b.onclick = () => ctx.open(b.dataset.open));
    el.querySelector("#homeHistory").onclick = () => ctx.open("activity");
    const file = el.querySelector("#homeFile");
    el.querySelector("#homeAttach").onclick = () => file.click();
    file.onchange = () => { el.querySelector("#homeAttachName").textContent = file.files[0] ? file.files[0].name : ""; };
    const mic = el.querySelector("#homeMic");
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { mic.disabled = true; mic.title = "Voice input is not supported in this browser"; }
    else mic.onclick = () => { const r = new SR(); r.onresult = e => { el.querySelector("#homeInput").value = e.results[0][0].transcript; }; r.start(); };
    el.querySelector("#homeComposer").onsubmit = e => {
      e.preventDefault();
      const text = el.querySelector("#homeInput").value.trim();
      if (!text) return;
      ctx.send(text); ctx.open("chat");
    };
  }
});

registerWorkspace({
  id: "chat", label: "Conversation", defaultMode: "inline",
  description: "Normal communication and simple results",
  render(el, ctx) {
    el.innerHTML = `<div class="workspace">
      ${head("Talk", "Simple result", "Short answers stay inline. Heavier work opens beside this conversation.", "Answered", "is-done")}
      <div class="result-card">
        <strong>Sample answer</strong>
        <p>Your Drive backup completed and the restore test passed. Nothing needs your attention.</p>
        <div class="evidence"><span>Evidence</span><code>backup record + isolated restore - sample</code></div>
      </div>
      <div class="action-row">
        <button class="primary-btn" data-open="activity">See activity</button>
        <button class="quiet-btn" data-open="research">Research instead</button>
        <button class="quiet-btn" data-open="home">Home</button>
      </div></div>`;
    ctx.bindControls(el);
  }
});

registerWorkspace({
  id: "browser", label: "Browser", defaultMode: "split",
  description: "Active browser execution",
  render(el, ctx) {
    el.innerHTML = `<div class="workspace">
      ${head("Browser task", "Searching your inbox", "Paired Chrome, read-only. Nothing is sent, deleted or changed.", "Working")}
      <div class="browser-frame">
        <div class="browserbar"><span class="window-dots" aria-hidden="true">● ● ●</span>
          <code>mail.google.com/mail/u/0/#search/NEXUS</code><span class="state-pill is-done">Read-only</span></div>
        <div class="browser-view">
          <div class="browser-search"><span aria-hidden="true">⌕</span><code>NEXUS</code></div>
          ${[["Meldport", "Your shared monthly free tokens expire soon", "6:02 AM"],
             ["Bitwarden", "Welcome to Bitwarden", "12:09 AM"],
             ["Google", "Security alert", "Dec 30"]]
            .map(([from, subject, when]) => `<div class="mail-row"><strong>${from}</strong><span>${subject}</span><small>${when}</small></div>`).join("")}
          <p class="fine">Sample rows. No live browser is connected in this prototype.</p>
        </div>
      </div>
      <div class="progress" role="progressbar" aria-valuenow="80" aria-valuemin="0" aria-valuemax="100" aria-label="Task progress"><span style="width:80%"></span></div>
      ${steps([
        ["Open inbox", "done", "Title verified"],
        ["Find search field", "done", "Accessibility tree, no password read"],
        ["Search NEXUS", "done", "Query echoed in the field"],
        ["Extract sender, subject, date", "active", "51 rows observed - sample"],
        ["Verify read-only result", "pending", "No message opened or modified"]
      ])}
      ${controls(ctx, `<button class="quiet-btn" id="pauseTask" aria-pressed="false">Pause</button>`)}
    </div>`;
    ctx.bindControls(el);
    const pause = el.querySelector("#pauseTask");
    pause.onclick = () => {
      const paused = pause.getAttribute("aria-pressed") !== "true";
      pause.setAttribute("aria-pressed", String(paused));
      pause.textContent = paused ? "Resume" : "Pause";
      el.querySelector(".state-pill").lastChild.textContent = paused ? "Paused" : "Working";
    };
  }
});

registerWorkspace({
  id: "dev", label: "Development", defaultMode: "split",
  description: "Software development with preview and files",
  render(el, ctx) {
    el.innerHTML = `<div class="workspace">
      ${head("Software", "Expense tracker", "Sample project. Preview, files and tests stay beside the conversation.", "Tests passing", "is-done")}
      <div class="tabs" role="tablist" aria-label="Project views">
        <button role="tab" aria-selected="true" data-tab="preview">Preview</button>
        <button role="tab" aria-selected="false" data-tab="files">Files</button>
        <button role="tab" aria-selected="false" data-tab="code">Code</button>
        <button role="tab" aria-selected="false" data-tab="tests">Tests</button>
      </div>
      <div id="devPane"></div>
      ${controls(ctx, `<button class="primary-btn" disabled title="Deployment needs production approval">Deploy - approval first</button>`)}
    </div>`;
    const pane = el.querySelector("#devPane");
    const panes = {
      preview: `<div class="app-preview">
          <div class="preview-head"><strong>Expenses</strong><span>Rs 4,280 this month</span></div>
          ${[["Groceries", "Rs 1,240"], ["Travel", "Rs 860"], ["Books", "Rs 540"]]
            .map(([name, amount]) => `<div class="mail-row"><strong>${name}</strong><span></span><small>${amount}</small></div>`).join("")}
          <p class="fine">Sample preview only - nothing generated or deployed.</p></div>`,
      files: `<div class="list">${[["index.html", "Changed"], ["app.js", "Changed"], ["styles.css", "Unchanged"], ["tests/app.test.js", "New"]]
        .map(([f, s]) => `<div class="list-item row between"><code>${f}</code><span class="status">${s}</span></div>`).join("")}</div>`,
      code: `<pre>// Prototype sample code
function total(items) {
  return items.reduce((sum, item) =&gt; sum + item.amount, 0);
}</pre>`,
      tests: steps([
        ["Unit tests", "done", "12 passed - sample"],
        ["Security review", "done", "No secrets in project files"],
        ["Preview check", "active", "Desktop and mobile layouts"],
        ["Deployment", "blocked", "Waits for your approval"]
      ])
    };
    const show = name => {
      pane.innerHTML = panes[name];
      el.querySelectorAll("[data-tab]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
    };
    el.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => show(b.dataset.tab));
    show("preview");
    ctx.bindControls(el);
  }
});

registerWorkspace({
  id: "research", label: "Research", defaultMode: "split",
  description: "Research with sources and findings",
  render(el, ctx) {
    el.innerHTML = `<div class="workspace">
      ${head("Research", "Free browser capacity", "Question, evidence and findings stay traceable to their sources.", "Gathering evidence")}
      <div class="result-card"><strong>Question</strong>
        <p>Which legitimate free browser capacity can NEXUS rely on every day?</p></div>
      <h2 class="section-title">Findings</h2>
      <div class="list">
        <article class="finding"><span class="confidence">High confidence</span>
          <strong>Managed free quotas are small</strong>
          <p>Free browser plans are measured in minutes or a few hours a month, not 240 hours.</p>
          <small>Source placeholder - official pricing pages, not fetched</small></article>
        <article class="finding"><span class="confidence">Verified locally</span>
          <strong>The paired laptop is the practical worker</strong>
          <p>Cloud work queues while the laptop is offline and resumes when Chrome reconnects.</p>
          <small>Source placeholder - NEXUS project state</small></article>
      </div>
      <h2 class="section-title">Sources</h2>
      <div class="list">${[["Official provider limits", "Queued"], ["NEXUS architecture notes", "Read"]]
        .map(([s, state]) => `<div class="list-item row between"><span>${s} <small>(sample)</small></span><span class="status">${state}</span></div>`).join("")}</div>
      ${controls(ctx, `<button class="quiet-btn" data-open="activity">Save to activity</button>`)}
    </div>`;
    ctx.bindControls(el);
  }
});

registerWorkspace({
  id: "activity", label: "Activity", defaultMode: "split",
  description: "Activity and task history",
  render(el, ctx) {
    const rows = [
      ["Gmail search", "done", "Completed - verified", "Today", "running"],
      ["Drive backup", "done", "Completed - restore tested", "Today", "done"],
      ["Research report", "active", "Checkpoint - waiting for device", "Yesterday", "running"],
      ["Send application email", "blocked", "Needs your approval", "Today", "approval"],
      ["Provider onboarding", "pending", "Paused by you", "Today", "done"]
    ];
    el.innerHTML = `<div class="workspace">
      ${head("Activity", "What NEXUS has done", "Every task keeps its state, evidence and next step.", "1 needs you", "is-blocked")}
      <div class="tabs" role="tablist" aria-label="Activity filter">
        <button role="tab" aria-selected="true" data-filter="all">All</button>
        <button role="tab" aria-selected="false" data-filter="running">Running</button>
        <button role="tab" aria-selected="false" data-filter="approval">Needs approval</button>
        <button role="tab" aria-selected="false" data-filter="done">Finished</button>
      </div>
      <div class="list" id="activityList"></div>
      <p class="fine">Prototype rows only. Production task history is not read here.</p>
      ${controls(ctx)}
    </div>`;
    const list = el.querySelector("#activityList");
    const show = filter => {
      const visible = rows.filter(r => filter === "all" || r[4] === filter);
      list.innerHTML = visible.length ? visible.map(([title, state, label, when]) => `
        <div class="list-item row between">
          <span><strong>${title}</strong><br><small>${when} - sample</small></span>
          <span class="state-pill is-${state}"><span class="state-dot" aria-hidden="true"></span>${label}</span>
        </div>`).join("") : `<p class="fine">Nothing here right now.</p>`;
      el.querySelectorAll("[data-filter]").forEach(b =>
        b.setAttribute("aria-selected", String(b.dataset.filter === filter)));
    };
    el.querySelectorAll("[data-filter]").forEach(b => b.onclick = () => show(b.dataset.filter));
    show("all");
    ctx.bindControls(el);
  }
});

registerWorkspace({
  id: "memory", label: "My space", defaultMode: "split",
  description: "Memory, projects, files, preferences, devices and settings",
  render(el, ctx) {
    const prefs = [
      ["Short replies", "Brief status first, detail when asked"],
      ["Rs 0 only", "Never use a paid fallback"],
      ["Approval first", "Ask before sending or submitting"],
      ["Continue with Google", "Preferred provider sign-in"]
    ];
    el.innerHTML = `<div class="workspace">
      ${head("My space", "Memory and preferences", "What NEXUS remembers stays visible, editable and removable.", "Private", "is-done")}
      <div class="space-grid">
        ${[["Projects", "RetailIQ, MARGIN, NEXUS"], ["Files", "Drive backup verified"],
           ["Devices", "Chrome laptop paired"], ["Schedules", "Daily report, 9:00 AM"]]
          .map(([title, sub]) => `<button class="space-tile" data-open="activity"><strong>${title}</strong><small>${sub} - sample</small></button>`).join("")}
      </div>
      <h2 class="section-title">Preferences</h2>
      <div class="list">${prefs.map(([t, d]) => `
        <label class="switch"><span><strong>${t}</strong><br><small>${d} - sample</small></span>
        <input type="checkbox" checked aria-label="${t}"></label>`).join("")}</div>
      <button class="engine-entry" data-open="engine">
        <span><strong>Engine Room</strong><small>Providers, workflows, tools and infrastructure. Protected separately.</small></span>
        <span aria-hidden="true">🔒</span>
      </button>
      <p class="fine">Prototype toggles change nothing outside this page.</p>
      ${controls(ctx)}
    </div>`;
    ctx.bindControls(el);
  }
});

// Engine Room: separately protected operations interface. In production this
// sits behind the existing admin session, with step-up confirmation for
// security actions; the prototype gates below are visual only, check no
// password and connect to nothing.
//
// Modular engine registry: future operations modules register a group entry
// here without rebuilding the Engine Room shell.
const ENGINE_GROUPS = [
  ["Overview", [
    ["overview", "Overview", "Health, cost and what needs attention"],
    ["future", "Future additions", "Important capabilities planned, not built yet"]
  ]],
  ["Intelligence", [
    ["providers", "Provider management", "Connected free providers and routing health"],
    ["history", "Provider history", "Usage, cooldowns and measured latency"],
    ["routing", "Model routing", "Task-aware selection, fallback and evidence"]
  ]],
  ["Execution", [
    ["workflows", "Workflow studio", "Reusable verified task sequences"],
    ["tools", "Tools", "Allowlisted tools and permission scope"],
    ["scheduling", "Scheduling", "Recurring tasks, queues and recovery"]
  ]],
  ["Engineering", [
    ["dev", "Software engineering", "Projects, tests, CI and rollback"]
  ]],
  ["Evolution", [
    ["improvement", "Continuous improvement", "Daily journal and recurring failures"],
    ["learning", "Adaptive learning", "Preferences, corrections and approvals"]
  ]],
  ["Infrastructure", [
    ["infra", "Infrastructure", "Worker, D1, Drive backup and devices"],
    ["security", "Security", "Sessions, permissions and step-up rules", true],
    ["audit", "Audit log", "Who did what, with evidence", true],
    ["emergency", "Emergency controls", "Stop execution without losing state", true]
  ]]
];
const ENGINE_ROWS = {
  overview: [["Companion", "Available - sample"], ["Daily operation", "Day 1 of 7 evaluation"],
    ["Operating cost", "Rs 0"], ["Needs attention", "1 approval waiting"]],
  future: [["Voice companion", "Future - not built"], ["Android companion app", "Future - PWA is interface only"],
    ["More free providers", "Deferred by user"], ["Cloud browser capacity", "Optional, never a dependency"],
    ["Production companion UI", "After prototype approval"]],
  providers: [["Gemini", "Connected - free"], ["Groq", "Connected - free"],
    ["Waterfall", "Connected - free-smart"], ["DreamPrompting", "Disabled - repeated 429"]],
  history: [["Groq gpt-oss-120b", "618 ms sample"], ["Waterfall free-smart", "1,057 ms sample"],
    ["Aclide", "2,688 ms sample"], ["Cooldowns", "Respected, never paid fallback"]],
  routing: [["Simple tasks", "Cheap-fast models"], ["Complex tasks", "Strongest verified model"],
    ["Fallback", "429 cooldown, context preserved"], ["Evidence", "5+ samples before adjustment"]],
  workflows: [["Gmail read-only search", "Verified"], ["Drive backup + restore", "Verified"],
    ["Provider onboarding", "Paused"], ["Verified task to skill", "Evidence required"]],
  tools: [["http_read", "Public HTTPS only"], ["Browser jobs", "Approval-gated"],
    ["Memory search", "Private, scoped"], ["Shell", "Never available"]],
  scheduling: [["Daily report", "9:00 AM IST"], ["Stale task recovery", "Checkpoint, no replay"],
    ["Offline device queue", "Resumes on reconnect"], ["Retry budgets", "Exhausted becomes blocked"]],
  dev: [["Tests", "All passing - sample"], ["GitHub CI", "Syntax, secret scan, tests"],
    ["Deployment", "Controlled, approval first"], ["Rollback", "Revert or Cloudflare rollback"]],
  improvement: [["Daily journal", "Recording"], ["Recurring failures", "Evidence only"],
    ["Time saved", "Measured vs estimated, labelled"], ["Safe optimisation", "Low risk auto, rest approval"]],
  learning: [["Corrections", "Latest explicit wins"], ["Approvals", "One-time, scoped"],
    ["Rejections", "Remembered"], ["Secrets", "Never learned or stored"]],
  infra: [["Cloudflare Worker", "Free plan, Rs 0"], ["D1 database", "Bound, persistent"],
    ["Drive backup", "Encrypted, restore tested"], ["Chrome extension", "v1.4.1 paired"]],
  security: [["Admin session", "Revocable, hash-only storage"], ["Step-up", "Required for security actions"],
    ["Device tokens", "Hashed, revocable"], ["Secrets", "Worker secrets only, never shown"]],
  audit: [["Engine Room unlocked", "Prototype sample"], ["Backup completed", "Restore tested"],
    ["Provider disabled", "DreamPrompting 429 evidence"], ["Approval granted", "One-time, scoped"]],
  emergency: [["Emergency stop", "Pauses execution, keeps checkpoints"],
    ["Revoke sessions", "Step-up required"], ["Lock Engine Room", "Immediate"],
    ["Disable provider", "Routing only, secret kept"]]
};
const engineModule = id => ENGINE_GROUPS.flatMap(([, items]) => items).find(item => item[0] === id);

registerWorkspace({
  id: "engine", label: "Engine Room", defaultMode: "full",
  description: "Separately protected operations interface",
  render(el, ctx) {
    if (!ctx.engineUnlocked) {
      el.innerHTML = `<div class="workspace engine-gate">
        <div class="gate-card">
          <span class="gate-lock" aria-hidden="true">🔒</span>
          <p class="eyebrow">Protected</p>
          <h1>Engine Room</h1>
          <p class="lede">Overview, intelligence, execution, engineering, evolution and infrastructure live here, away from everyday conversation.</p>
          <p class="fine">Production uses your existing NEXUS admin session, with step-up confirmation for security actions. This prototype lock connects to nothing and checks no password.</p>
          <div class="action-row">
            <button class="primary-btn" id="unlockEngine">Unlock prototype</button>
            <button class="quiet-btn" data-open="memory">Back to My space</button>
          </div>
        </div>
      </div>`;
      el.querySelector("#unlockEngine").onclick = () => ctx.unlockEngine();
      ctx.bindControls(el);
      return;
    }
    let theme = sessionStorage.getItem("nexus-prototype-engine-theme") || "light";
    let steppedUp = sessionStorage.getItem("nexus-prototype-engine-stepup") === "yes";
    let stopped = false;
    el.innerHTML = `<div class="workspace engine" data-theme="${theme}">
      ${head("Engine Room", "Operations", "The machinery behind the companion. Sample data, Rs 0, nothing connected.", "Protected session", "is-done")}
      <div class="engine-layout">
        <nav class="engine-nav" aria-label="Engine Room sections">
          ${ENGINE_GROUPS.map(([group, items]) => `
            <p class="engine-group">${group}</p>
            ${items.map(([id, label, , sensitive]) =>
              `<button data-section="${id}" aria-current="${id === "overview" ? "page" : "false"}">${label}${sensitive ? " 🔒" : ""}</button>`).join("")}`).join("")}
        </nav>
        <section class="engine-pane" id="enginePane" aria-live="polite"></section>
      </div>
      ${controls(ctx, `<button class="quiet-btn" id="engineTheme" aria-pressed="${theme === "dark"}">${theme === "dark" ? "Light" : "Dark"} Engine Room</button>
        <button class="quiet-btn" id="lockEngine">Lock Engine Room</button>
        <button class="quiet-btn" data-open="memory">My space</button>`)}
    </div>`;
    const root = el.querySelector(".engine");
    const pane = el.querySelector("#enginePane");
    const show = id => {
      const [, label, sub, sensitive] = engineModule(id);
      el.querySelectorAll("[data-section]").forEach(b =>
        b.setAttribute("aria-current", String(b.dataset.section === id)));
      if (sensitive && !steppedUp) {
        pane.innerHTML = `<div class="gate-card stepup-card">
          <span class="gate-lock" aria-hidden="true">🔒</span>
          <p class="eyebrow">Step-up required</p>
          <h2>${label}</h2>
          <p class="lede">Security, audit and emergency controls need a fresh confirmation, even inside a protected session.</p>
          <p class="fine">Prototype confirmation only. Production re-checks your admin session and records the action in the audit log.</p>
          <div class="action-row"><button class="primary-btn" id="stepUp">Confirm step-up (prototype)</button></div>
        </div>`;
        pane.querySelector("#stepUp").onclick = () => {
          steppedUp = true;
          sessionStorage.setItem("nexus-prototype-engine-stepup", "yes");
          show(id);
        };
        return;
      }
      const emergency = id === "emergency" ? `
        <div class="result-card emergency-card">
          <strong>${stopped ? "Execution stopped (prototype)" : "Execution running (prototype)"}</strong>
          <p>${stopped ? "Tasks keep their checkpoints and can resume. Nothing was deleted." : "Stopping pauses new execution. Checkpoints, memory and approvals stay intact."}</p>
          <div class="action-row">
            <button class="${stopped ? "primary-btn" : "danger-btn"}" id="emergencyToggle">${stopped ? "Resume execution" : "Emergency stop"}</button>
          </div>
        </div>` : "";
      pane.innerHTML = `<h2>${label}</h2><p class="lede">${sub}</p>${emergency}
        <div class="list">${ENGINE_ROWS[id].map(([name, state]) => `
          <div class="list-item row between"><strong>${name}</strong><span class="status">${state}</span></div>`).join("")}</div>
        <p class="fine">Prototype sample only. No provider, account or infrastructure is touched.</p>`;
      const toggle = pane.querySelector("#emergencyToggle");
      if (toggle) toggle.onclick = () => { stopped = !stopped; show(id); };
    };
    el.querySelectorAll("[data-section]").forEach(b => b.onclick = () => show(b.dataset.section));
    show("overview");
    const themeBtn = el.querySelector("#engineTheme");
    themeBtn.onclick = () => {
      theme = theme === "dark" ? "light" : "dark";
      root.dataset.theme = theme;
      sessionStorage.setItem("nexus-prototype-engine-theme", theme);
      themeBtn.setAttribute("aria-pressed", String(theme === "dark"));
      themeBtn.textContent = `${theme === "dark" ? "Light" : "Dark"} Engine Room`;
    };
    el.querySelector("#lockEngine").onclick = () => {
      sessionStorage.removeItem("nexus-prototype-engine-stepup");
      ctx.lockEngine();
    };
    ctx.bindControls(el);
  }
});
