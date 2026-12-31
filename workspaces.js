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
        <div class="orb" id="homeOrb" data-state="idle" aria-hidden="true"><span></span></div>
        <div class="waveform" id="homeWave" hidden aria-hidden="true">${"<i></i>".repeat(9)}</div>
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
    ctx.live.health().then(h => {
      const note = el.querySelector("#homeNote");
      if (note && h && h.ok) note.textContent = ctx.hasSession()
        ? "Live backend connected. Rs 0 guard on."
        : "Backend available. Log in from My space for live data.";
    }).catch(() => {});
    el.querySelector("#homeHistory").onclick = () => ctx.openHistory();
    const file = el.querySelector("#homeFile");
    el.querySelector("#homeAttach").onclick = () => file.click();
    file.onchange = () => { el.querySelector("#homeAttachName").textContent = file.files[0] ? file.files[0].name : ""; };
    el.querySelector("#homeMic").onclick = () => ctx.openVoice();
    el.querySelector("#homeComposer").onsubmit = e => {
      e.preventDefault();
      const text = el.querySelector("#homeInput").value.trim();
      if (!text) return;
      const orb = el.querySelector("#homeOrb");
      if (orb) orb.dataset.state = "working";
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
  description: "Everything NEXUS is doing, in plain language",
  render(el, ctx) {
    // Human-readable sample tasks. Genuine progress is described as the
    // current step, never an invented percentage. Advanced workflow,
    // scheduling and diagnostic detail stays in Engine Room.
    const tasks = [
      { id: "t1", group: "approval", title: "Send your internship application email",
        desc: "Draft is ready with your resume attached. Nothing is sent until you approve it.",
        when: "Waiting since today, 8:40 PM", target: "chat", openLabel: "Review draft",
        actions: ["approve", "reject"],
        approval: { heading: "Ready to send?", icon: "➤",
          intro: "Your internship outreach email is ready.",
          targetLabel: "Recipient", target: "careers@example.com",
          title: "Data Science Internship - Introduction",
          preview: "Hi, I'm Jadhav Srinivas Maruti, a data science student interested in...",
          full: "Hi, I'm Jadhav Srinivas Maruti, a data science student interested in your internship. My resume is attached. (Sample full message - prototype only.)",
          consequence: "Approving sends this exact email once, to this recipient only. It cannot be unsent.",
          confirm: "Approve & send" } },
      { id: "t2", group: "approval", title: "Deploy the expense tracker update",
        desc: "Tests pass. Deployment always waits for your approval first.",
        when: "Waiting since today, 7:15 PM", target: "dev", openLabel: "Review project",
        actions: ["approve", "reject"],
        approval: { heading: "Ready to deploy?", icon: "⬆",
          intro: "The expense tracker update passed its tests.",
          targetLabel: "Target", target: "Expense tracker (sample project)",
          title: "Deploy update",
          preview: "Preview, files and tests were reviewed in the workspace.",
          full: "Deployment replaces the live sample preview. Rollback stays available. (Prototype only.)",
          consequence: "Approving deploys this exact version once. Rollback is available afterwards.",
          confirm: "Approve & deploy" } },
      { id: "t3", group: "running", title: "Searching your inbox for NEXUS",
        desc: "Read-only in your paired Chrome. Step 4 of 5: collecting sender, subject and date.",
        when: "Started 2 minutes ago", target: "browser", openLabel: "Open browser task",
        actions: ["pause", "stop"] },
      { id: "t4", group: "running", title: "Researching free browser capacity",
        desc: "Gathering evidence from official limits pages. Findings stay linked to sources.",
        when: "Started 9 minutes ago", target: "research", openLabel: "Open research",
        actions: ["pause", "stop"] },
      { id: "t5", group: "waiting", title: "Summarise yesterday's saved pages",
        desc: "Queued. It starts after the inbox search finishes, so your laptop is not overloaded.",
        when: "Queued today", target: "research", openLabel: "Open conversation",
        actions: ["stop"] },
      { id: "t6", group: "waiting", title: "Open the college portal and check notices",
        desc: "Blocked for now: your laptop Chrome is offline. This resumes by itself when it reconnects.",
        when: "Waiting for your laptop", target: "browser", openLabel: "Open browser task",
        actions: ["resume", "stop"] },
      { id: "t7", group: "waiting", title: "Provider onboarding",
        desc: "Paused by you. Enough models are connected; the rest can be added later.",
        when: "Paused today", target: "memory", openLabel: "Open My space",
        actions: ["resume"] },
      { id: "t8", group: "scheduled", title: "Daily improvement report",
        desc: "Every day at 9:00 AM. Yesterday: no recurring failures, nothing needs you.",
        when: "Next run tomorrow, 9:00 AM", target: "chat", openLabel: "See last report",
        actions: ["pauseSchedule"] },
      { id: "t9", group: "scheduled", title: "Encrypted backup of NEXUS memory",
        desc: "Daily, with an isolated restore test. Last backup completed and verified.",
        when: "Next run tomorrow", target: "memory", openLabel: "Open My space",
        actions: ["pauseSchedule"] },
      { id: "t10", group: "completed", title: "Drive backup and restore test",
        desc: "Backup uploaded, downloaded back, and decrypted in isolation. Content matched.",
        when: "Completed today, 8:52 PM", target: "memory", openLabel: "Review result",
        actions: [] },
      { id: "t11", group: "completed", title: "Gmail search for NEXUS",
        desc: "51 result rows observed, top 5 shown. Nothing was opened, sent or changed.",
        when: "Completed today, 8:05 PM", target: "browser", openLabel: "Review result",
        actions: [] },
      { id: "t12", group: "completed", title: "Waterfall provider check",
        desc: "Free model replied correctly with no fallback. Cost stayed Rs 0.",
        when: "Completed today, 9:11 PM", target: "chat", openLabel: "Review result",
        actions: [] },
      { id: "t13", group: "failed", title: "DreamPrompting model check",
        desc: "The provider kept refusing requests, so NEXUS disabled it and used other models instead. No task was lost.",
        when: "Failed today, then recovered by fallback", target: "chat", openLabel: "Review what happened",
        actions: ["retry", "dismiss"] }
    ];
    const GROUPS = [
      ["approval", "Needs your approval", "Actionable first. Nothing here moves without you."],
      ["running", "Running now", "Live work, described by its current step."],
      ["waiting", "Queued and blocked", "With the reason, in plain words."],
      ["scheduled", "Scheduled", "Recurring help. Configuration lives in Engine Room."],
      ["completed", "Completed", "Finished results you can reopen."],
      ["failed", "Failed, with recovery", "What happened and what NEXUS did next."]
    ];
    const PILL = { approval: ["Needs you", "is-blocked"], running: ["Working", "is-working"],
      waiting: ["Waiting", "is-pending"], scheduled: ["Scheduled", "is-pending"],
      completed: ["Verified", "is-done"], failed: ["Recovered", "is-blocked"] };
    const ACTION_LABEL = { approve: "Approve", reject: "Reject", pause: "Pause", stop: "Stop",
      resume: "Resume", retry: "Try again", dismiss: "Dismiss", pauseSchedule: "Pause schedule" };
    let filter = "all", query = "";
    const note = { text: "" };

    el.innerHTML = `<div class="workspace activity">
      ${head("Activity", "Everything NEXUS is doing", "Approvals first, then live work, waiting tasks, schedules and results. No job IDs or raw logs here.", "", "is-blocked")}
      <div class="activity-search">
        <span aria-hidden="true">⌕</span>
        <label class="sr" for="activitySearch">Search task history</label>
        <input id="activitySearch" type="search" placeholder="Search tasks, results and history...">
      </div>
      <div class="tabs" role="tablist" aria-label="Activity filter">
        ${[["all", "All"], ["approval", "Needs you"], ["running", "Running"],
           ["waiting", "Waiting"], ["scheduled", "Scheduled"], ["finished", "Finished"]]
          .map(([id, label]) => `<button role="tab" aria-selected="${id === "all"}" data-filter="${id}">${label}</button>`).join("")}
      </div>
      <p class="fine" id="activityNote" aria-live="polite"></p>
      <div id="activityGroups"></div>
      <p class="fine">Prototype sample tasks only - production history is not read here.
        Advanced workflow management, scheduling configuration, provider history and
        diagnostics stay in <button class="text-link" data-open="memory">Engine Room</button>.</p>
      <nav class="home-nav activity-nav" aria-label="Companion">
        <button data-open="chat"><span aria-hidden="true">○</span>Talk</button>
        <button data-open="activity" aria-current="page"><span aria-hidden="true">≡</span>Activity</button>
        <button data-open="memory"><span aria-hidden="true">◎</span>My space</button>
      </nav>
      ${controls(ctx)}
      <div class="sheet-scrim" id="approvalScrim" hidden></div>
      <section class="approval-sheet" id="approvalSheet" role="dialog" aria-modal="true"
        aria-labelledby="approvalHeading" hidden></section>
    </div>`;

    const groupsEl = el.querySelector("#activityGroups");
    const matches = t => (!query || `${t.title} ${t.desc}`.toLowerCase().includes(query)) &&
      (filter === "all" || t.group === filter ||
       (filter === "finished" && (t.group === "completed" || t.group === "failed")));
    const card = t => {
      const [pillLabel, pillClass] = PILL[t.group];
      return `<article class="task-card is-${t.group}">
        <div class="task-main">
          <div class="row between"><strong>${t.title}</strong>
            <span class="state-pill ${pillClass}"><span class="state-dot" aria-hidden="true"></span>${t.pill || pillLabel}</span></div>
          <p>${t.desc}</p>
          <small>${t.when} - sample</small>
        </div>
        <div class="task-actions">
          <button class="quiet-btn" data-open-task="${t.target}">${t.openLabel}</button>
          ${t.actions.map(a => `<button class="${a === "approve" ? "primary-btn" : "quiet-btn"}"
            data-action="${a}" data-task="${t.id}">${ACTION_LABEL[a]}</button>`).join("")}
        </div>
      </article>`;
    };
    const renderGroups = () => {
      const needsYou = tasks.filter(t => t.group === "approval").length;
      const pill = el.querySelector(".head-side .state-pill");
      pill.innerHTML = `<span class="state-dot" aria-hidden="true"></span>${needsYou ? `${needsYou} need${needsYou === 1 ? "s" : ""} you` : "Nothing needs you"}`;
      pill.className = `state-pill ${needsYou ? "is-blocked" : "is-done"}`;
      el.querySelector("#activityNote").textContent = note.text;
      const visible = GROUPS.map(([id, title, sub]) => [id, title, sub, tasks.filter(t => t.group === id && matches(t))])
        .filter(([, , , items]) => items.length);
      groupsEl.innerHTML = visible.length ? visible.map(([id, title, sub, items]) => `
        <section aria-label="${title}">
          <h2 class="section-title">${title} <span class="group-count">${items.length}</span></h2>
          <p class="fine group-sub">${sub}</p>
          <div class="list">${items.map(card).join("")}</div>
        </section>`).join("") +
        (query ? `<p class="fine">Search covers the full task history shown above. Clear the search to see everything.</p>` : "")
        : `<div class="result-card"><strong>Nothing matches</strong>
           <p>No task in your history matches that search. Try a shorter word.</p></div>`;
      groupsEl.querySelectorAll("[data-open-task]").forEach(b => b.onclick = () => ctx.open(b.dataset.openTask));
      groupsEl.querySelectorAll("[data-action]").forEach(b => b.onclick = () => act(b.dataset.task, b.dataset.action));
    };
    // Prototype actions change only this page and say so. Production wires
    // these to the existing approval, pause/resume and retry endpoints.
    const act = (id, action) => {
      const t = tasks.find(x => x.id === id);
      if (!t) return;
      if (t.liveId && ctx.hasSession() && action !== "approve") {
        const call = t.liveApproval
          ? ctx.live.decide(t.liveId, action === "reject" ? "rejected" : "approved")
          : ctx.live.taskAction(t.liveId,
              { pause: "pause", resume: "resume", stop: "cancel", retry: "run" }[action] || "pause");
        call.then(() => { note.text = `Done: ${t.title}.`; ctx.open("activity"); })
          .catch(e => { note.text = `Failed: ${e.message}`; renderGroups(); });
        return;
      }
      const done = text => { note.text = `${text} (Prototype action only - nothing was sent or changed.)`; renderGroups(); };
      if (action === "approve" && t.approval) return openApproval(t);
      if (action === "approve") { t.group = "running"; t.pill = "Working"; t.actions = ["pause", "stop"];
        t.desc = "Approved by you. NEXUS is carrying it out now."; t.when = "Approved just now"; return done(`Approved: ${t.title}.`); }
      if (action === "reject") { t.group = "completed"; t.pill = "Rejected by you"; t.actions = [];
        t.desc = "You rejected this. Nothing was sent or changed."; t.when = "Rejected just now"; return done(`Rejected: ${t.title}.`); }
      if (action === "pause") { t.group = "waiting"; t.pill = "Paused"; t.actions = ["resume", "stop"];
        t.desc = "Paused by you. Progress is checkpointed and can resume."; return done(`Paused: ${t.title}.`); }
      if (action === "pauseSchedule") { t.pill = "Schedule paused"; t.actions = ["resume"];
        return done(`Schedule paused: ${t.title}.`); }
      if (action === "resume") { t.group = t.group === "scheduled" ? "scheduled" : "running";
        t.pill = t.group === "scheduled" ? "Scheduled" : "Working";
        t.actions = t.group === "scheduled" ? ["pauseSchedule"] : ["pause", "stop"];
        return done(`Resumed: ${t.title}.`); }
      if (action === "stop") { t.group = "completed"; t.pill = "Stopped by you"; t.actions = [];
        t.desc = "Stopped by you. Checkpoint kept, nothing half-sent."; return done(`Stopped: ${t.title}.`); }
      if (action === "retry") { t.group = "running"; t.pill = "Working"; t.actions = ["pause", "stop"];
        t.desc = "Trying again. If it fails the same way, NEXUS falls back and tells you.";
        return done(`Retrying: ${t.title}.`); }
      if (action === "dismiss") { tasks.splice(tasks.indexOf(t), 1); return done(`Dismissed: ${t.title}.`); }
    };
    // Approval sheet: exact action, target and consequence before anything
    // consequential. Production binds approval to these exact details,
    // one-time; editing anything requires a fresh approval.
    const sheet = el.querySelector("#approvalSheet");
    const sheetScrim = el.querySelector("#approvalScrim");
    const closeSheet = () => { sheet.hidden = true; sheetScrim.hidden = true; };
    const openApproval = t => {
      const a = t.approval;
      sheet.innerHTML = `
        <div class="sheet-head">
          <span class="sheet-icon" aria-hidden="true">${a.icon}</span>
          <button class="icon-btn" id="sheetClose" aria-label="Close approval">✕</button>
        </div>
        <h2 id="approvalHeading">${a.heading}</h2>
        <p class="lede">${a.intro}</p>
        <div class="sheet-detail">
          <small>${a.targetLabel}</small>
          <strong>${a.target}</strong>
          <hr>
          <strong>${a.title}</strong>
          <p>${a.preview}</p>
          <button class="text-link" id="sheetReview" aria-expanded="false">Review full message ↗</button>
          <p id="sheetFull" hidden>${a.full}</p>
        </div>
        <p class="fine">${a.consequence} Approval is bound to these exact details and used once.</p>
        <div class="sheet-actions">
          <button class="quiet-btn sheet-edit" id="sheetEdit">Edit first</button>
          <button class="primary-btn sheet-confirm" id="sheetConfirm">${a.confirm}</button>
        </div>
        <p class="fine">Prototype sheet - confirming changes only this page.</p>`;
      sheet.hidden = false; sheetScrim.hidden = false;
      sheet.querySelector("#sheetConfirm").focus();
      sheet.querySelector("#sheetClose").onclick = closeSheet;
      sheetScrim.onclick = closeSheet;
      sheet.querySelector("#sheetEdit").onclick = () => { closeSheet(); ctx.open(t.target); };
      sheet.querySelector("#sheetReview").onclick = e => {
        const full = sheet.querySelector("#sheetFull");
        full.hidden = !full.hidden;
        e.target.setAttribute("aria-expanded", String(!full.hidden));
      };
      sheet.querySelector("#sheetConfirm").onclick = () => {
        closeSheet();
        t.group = "running"; t.pill = "Working"; t.actions = ["pause", "stop"];
        t.desc = "Approved by you, exactly as shown. NEXUS is carrying it out now.";
        t.when = "Approved just now";
        if (t.liveApproval && ctx.hasSession()) {
          ctx.live.decide(t.liveId, "approved")
            .then(() => { note.text = `Approved: ${t.title}.`; renderGroups(); })
            .catch(e => { note.text = `Approval failed: ${e.message}`; renderGroups(); });
        } else {
          note.text = `Approved: ${t.title}. (Prototype action only - nothing was sent or changed.)`;
          renderGroups();
        }
      };
    };
    el.querySelectorAll("[data-filter]").forEach(b => b.onclick = () => {
      filter = b.dataset.filter;
      // Approval sheet: exact action, target and consequence before anything
    // consequential. Production binds approval to these exact details,
    // one-time; editing anything requires a fresh approval.
    const sheet = el.querySelector("#approvalSheet");
    const sheetScrim = el.querySelector("#approvalScrim");
    const closeSheet = () => { sheet.hidden = true; sheetScrim.hidden = true; };
    const openApproval = t => {
      const a = t.approval;
      sheet.innerHTML = `
        <div class="sheet-head">
          <span class="sheet-icon" aria-hidden="true">${a.icon}</span>
          <button class="icon-btn" id="sheetClose" aria-label="Close approval">✕</button>
        </div>
        <h2 id="approvalHeading">${a.heading}</h2>
        <p class="lede">${a.intro}</p>
        <div class="sheet-detail">
          <small>${a.targetLabel}</small>
          <strong>${a.target}</strong>
          <hr>
          <strong>${a.title}</strong>
          <p>${a.preview}</p>
          <button class="text-link" id="sheetReview" aria-expanded="false">Review full message ↗</button>
          <p id="sheetFull" hidden>${a.full}</p>
        </div>
        <p class="fine">${a.consequence} Approval is bound to these exact details and used once.</p>
        <div class="sheet-actions">
          <button class="quiet-btn sheet-edit" id="sheetEdit">Edit first</button>
          <button class="primary-btn sheet-confirm" id="sheetConfirm">${a.confirm}</button>
        </div>
        <p class="fine">Prototype sheet - confirming changes only this page.</p>`;
      sheet.hidden = false; sheetScrim.hidden = false;
      sheet.querySelector("#sheetConfirm").focus();
      sheet.querySelector("#sheetClose").onclick = closeSheet;
      sheetScrim.onclick = closeSheet;
      sheet.querySelector("#sheetEdit").onclick = () => { closeSheet(); ctx.open(t.target); };
      sheet.querySelector("#sheetReview").onclick = e => {
        const full = sheet.querySelector("#sheetFull");
        full.hidden = !full.hidden;
        e.target.setAttribute("aria-expanded", String(!full.hidden));
      };
      sheet.querySelector("#sheetConfirm").onclick = () => {
        closeSheet();
        t.group = "running"; t.pill = "Working"; t.actions = ["pause", "stop"];
        t.desc = "Approved by you, exactly as shown. NEXUS is carrying it out now.";
        t.when = "Approved just now";
        if (t.liveApproval && ctx.hasSession()) {
          ctx.live.decide(t.liveId, "approved")
            .then(() => { note.text = `Approved: ${t.title}.`; renderGroups(); })
            .catch(e => { note.text = `Approval failed: ${e.message}`; renderGroups(); });
        } else {
          note.text = `Approved: ${t.title}. (Prototype action only - nothing was sent or changed.)`;
          renderGroups();
        }
      };
    };
    el.querySelectorAll("[data-filter]").forEach(x =>
        x.setAttribute("aria-selected", String(x.dataset.filter === filter)));
      renderGroups();
    });
    el.querySelector("#activitySearch").oninput = e => { query = e.target.value.trim().toLowerCase(); renderGroups(); };
    renderGroups();
    // Live mode: real tasks, approvals and schedules replace sample rows.
    if (ctx.hasSession()) {
      Promise.allSettled([ctx.live.tasks(), ctx.live.approvals(), ctx.live.schedules()])
        .then(([t, a, sc]) => {
          const liveTasks = [];
          const groupOf = st => ({ waiting_approval: "approval", running: "running",
            queued: "waiting", paused: "waiting", checkpoint: "waiting",
            completed: "completed", cancelled: "completed", failed: "failed" }[st] || "waiting");
          if (t.status === "fulfilled" && Array.isArray(t.value))
            for (const x of t.value.slice(0, 30)) liveTasks.push({
              id: x.id, liveId: x.id, group: groupOf(x.status),
              title: String(x.goal || "Task").slice(0, 90),
              desc: x.result ? String(x.result).slice(0, 160) : `Status: ${x.status}.`,
              when: x.createdAt || "", target: "chat", openLabel: "Open conversation",
              actions: x.status === "running" ? ["pause", "stop"]
                : ["paused", "checkpoint", "queued"].includes(x.status) ? ["resume", "stop"] : [] });
          if (a.status === "fulfilled" && Array.isArray(a.value))
            for (const x of a.value.filter(v => v.status === "pending")) liveTasks.unshift({
              id: x.id, liveId: x.id, liveApproval: true, group: "approval",
              title: `Approve: ${x.action}`, desc: String(x.detail || "").slice(0, 180),
              when: x.at || "", target: "chat", openLabel: "Review",
              actions: ["approve", "reject"],
              approval: { heading: "Ready?", icon: "➤", intro: "Exact action awaiting your decision.",
                targetLabel: "Action", target: x.action, title: x.action,
                preview: String(x.detail || "").slice(0, 180),
                full: String(x.detail || ""),
                consequence: "Approving authorises this exact action once.",
                confirm: "Approve" } });
          if (sc.status === "fulfilled" && sc.value.schedules)
            for (const x of sc.value.schedules) liveTasks.push({
              id: x.id, group: "scheduled", title: x.name || x.goal || "Scheduled task",
              desc: x.enabled === false ? "Paused schedule." : "Active schedule.",
              when: x.nextRunAt ? `Next: ${x.nextRunAt}` : "", target: "activity",
              openLabel: "Open activity", actions: [] });
          if (liveTasks.length) {
            tasks.splice(0, tasks.length, ...liveTasks);
            note.text = "Live data from your NEXUS backend.";
            renderGroups();
          }
        }).catch(() => {});
    }
    ctx.bindControls(el);
  }
});

registerWorkspace({
  id: "memory", label: "My space", defaultMode: "split",
  description: "Projects, files, memory, preferences, devices, privacy, security",
  render(el, ctx) {
    // Minimal rows. Advanced management stays in Engine Room.
    let memories = [
      { text: "Short replies first, detail when asked", source: "You said so", confidence: "Explicit", on: true },
      { text: "Rs 0 only, never a paid fallback", source: "You said so", confidence: "Explicit", on: true },
      { text: "Ask before sending or submitting anything", source: "Your approvals", confidence: "Explicit", on: true },
      { text: "Continue with Google for provider sign-in", source: "Your corrections", confidence: "Learned", on: true }
    ];
    const note = { text: "" };
    const rows = [
      ["projects", "Projects", "RetailIQ, MARGIN, NEXUS"],
      ["files", "Files", "Drive backup verified, restore tested"],
      ["memory", "Memory", "What NEXUS remembers, inspectable and correctable"],
      ["preferences", "Preferences", "How NEXUS replies and asks"],
      ["devices", "Devices", "Chrome laptop paired"],
      ["privacy", "Privacy", "Private by default, secrets never stored in memory"],
      ["security", "Security", "Revocable session, approval first"]
    ];
    el.innerHTML = `<div class="workspace">
      ${head("My space", "Yours, plainly", "Projects, files, memory and settings in simple rows. Advanced controls live in Engine Room.", "Private", "is-done")}
      <p class="fine" id="spaceNote" aria-live="polite"></p>
      <div class="list" id="spaceRows"></div>
      <button class="engine-entry" data-open="engine">
        <span><strong>Engine Room</strong><small>Providers, workflows, tools and infrastructure. Protected separately.</small></span>
        <span aria-hidden="true">🔒</span>
      </button>
      <nav class="home-nav activity-nav" aria-label="Companion">
        <button data-open="chat"><span aria-hidden="true">○</span>Talk</button>
        <button data-open="activity"><span aria-hidden="true">≡</span>Activity</button>
        <button data-open="memory" aria-current="page"><span aria-hidden="true">◎</span>My space</button>
      </nav>
      ${controls(ctx)}
    </div>`;
    const list = el.querySelector("#spaceRows");
    let openRow = "memory";
    const plain = items => `<div class="list">${items.map(([a, b]) =>
      `<div class="list-item row between"><strong>${a}</strong><span class="status">${b}</span></div>`).join("")}</div>`;
    const pane = id => {
      if (id === "projects") return plain([["RetailIQ", "Live"], ["MARGIN", "Live"], ["NEXUS", "Daily operation"]]);
      if (id === "files") return plain([["Encrypted backup", "Restore tested"], ["Drive storage", "Within 30% target"],
        ["Personal files", "Never opened without you"]]);
      if (id === "devices") return plain([["Chrome laptop", "Paired, extension v1.4.1"],
        ["Android", "Interface only"], ["Offline tasks", "Queue and resume"]]);
      if (id === "privacy") return plain([["Memory", "Visible, editable, removable"],
        ["Secrets", "Never learned or shown"], ["Sensitive screens", "Paused for you"]]);
      if (id === "security") return plain([["Admin session", ctx.hasSession() ? "Live session active" : "Not logged in"],
        ["Approvals", "One-time, scoped"], ["Engine Room", "Separately protected"]]) + `
        <form id="liveLogin" class="memory-edit">
          <label class="sr" for="adminToken">Admin token</label>
          <input id="adminToken" type="password" autocomplete="current-password"
            placeholder="Admin token (exchanged once, never stored)">
          <button class="primary-btn" type="submit">${ctx.hasSession() ? "Re-login" : "Log in live"}</button>
          ${ctx.hasSession() ? `<button class="quiet-btn" type="button" id="liveLogout">Log out</button>` : ""}
        </form>
        <p class="fine">Same revocable session as the production dashboard. Token stays out of storage.</p>`;
      if (id === "preferences") return `<div class="list">${[
        ["Short replies", "Brief status first"], ["Approval first", "Before sending or submitting"],
        ["Daily report", "9:00 AM"]].map(([t, d]) => `
        <label class="switch"><span><strong>${t}</strong><br><small>${d} - sample</small></span>
        <input type="checkbox" checked aria-label="${t}"></label>`).join("")}</div>`;
      // Memory: inspect source and confidence, correct, disable, remove.
      return `<div class="list">${memories.map((m, i) => `
        <div class="list-item memory-row ${m.on ? "" : "is-off"}">
          <div class="row between"><strong>${m.text}</strong>
            <span class="status">${m.on ? m.confidence : "Disabled"}</span></div>
          <small>Source: ${m.source} - sample</small>
          <div class="task-actions">
            <button class="quiet-btn" data-mem="correct" data-i="${i}">Correct</button>
            <button class="quiet-btn" data-mem="toggle" data-i="${i}">${m.on ? "Disable" : "Enable"}</button>
            <button class="quiet-btn" data-mem="remove" data-i="${i}">Remove</button>
          </div>
          <form class="memory-edit" data-edit="${i}" hidden>
            <label class="sr" for="memEdit${i}">Corrected memory</label>
            <input id="memEdit${i}" value="${m.text.replace(/"/g, "&quot;")}">
            <button class="primary-btn" type="submit">Save correction</button>
          </form>
        </div>`).join("") || `<p class="fine">Nothing remembered right now.</p>`}</div>
        <p class="fine">Corrections apply from the next conversation. Prototype changes stay on this page.</p>`;
    };
    const renderRows = () => {
      el.querySelector("#spaceNote").textContent = note.text;
      list.innerHTML = rows.map(([id, title, sub]) => `
        <div class="space-row">
          <button class="space-row-head" data-row="${id}" aria-expanded="${openRow === id}">
            <span><strong>${title}</strong><small>${sub} - sample</small></span>
            <span aria-hidden="true">${openRow === id ? "−" : "+"}</span>
          </button>
          ${openRow === id ? `<div class="space-pane">${pane(id)}</div>` : ""}
        </div>`).join("");
      list.querySelectorAll("[data-row]").forEach(b => b.onclick = () => {
        openRow = openRow === b.dataset.row ? "" : b.dataset.row; renderRows();
      });
      list.querySelectorAll("[data-mem]").forEach(b => b.onclick = () => {
        const i = Number(b.dataset.i), m = memories[i];
        if (b.dataset.mem === "correct") { list.querySelector(`[data-edit="${i}"]`).hidden = false; return; }
        if (b.dataset.mem === "toggle") { m.on = !m.on; note.text = `${m.on ? "Enabled" : "Disabled"}: ${m.text} (saved on this device only).`; }
        if (b.dataset.mem === "remove") { memories.splice(i, 1); note.text = `Removed: ${m.text} (saved on this device only).`; }
        renderRows();
      });
      list.querySelectorAll("[data-edit]").forEach(f => f.onsubmit = e => {
        e.preventDefault();
        const i = Number(f.dataset.edit), value = f.querySelector("input").value.trim();
        if (!value) return;
        memories[i] = { ...memories[i], text: value, source: "Corrected by you", confidence: "Explicit", on: true };
        note.text = `Corrected: ${value} (saved on this device only).`;
        renderRows();
      });
    };
    renderRows();
    // Delegated so the login form works whenever the Security row opens.
    el.addEventListener("submit", async e => {
      if (e.target.id !== "liveLogin") return;
      e.preventDefault();
      const input = el.querySelector("#adminToken");
      try {
        await ctx.login(input.value.trim());
        input.value = "";
        note.text = "Logged in. Live data is on.";
        loadLiveMemory();
      } catch (err) { note.text = `Login failed: ${err.message}`; }
      renderRows();
    });
    el.addEventListener("click", async e => {
      if (e.target.id !== "liveLogout") return;
      await ctx.logout();
      note.text = "Logged out. Session revoked.";
      renderRows();
    });
    const loadLiveMemory = () => {
      if (!ctx.hasSession()) return;
      ctx.live.memory("").then(rows => {
        const list = Array.isArray(rows) ? rows : rows.results || rows.memory || [];
        if (list.length) {
          memories = list.slice(0, 20).map(m => ({
            text: m.text || m.content || String(m), source: "Live backend",
            confidence: "Saved", on: true, liveId: m.id }));
          note.text = "Live memory from your NEXUS backend.";
          renderRows();
        }
      }).catch(() => {});
    };
    loadLiveMemory();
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
    let theme = sessionStorage.getItem("nexus-engine-unlocked-theme") || "light";
    let steppedUp = sessionStorage.getItem("nexus-engine-unlocked-stepup") === "yes";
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
          sessionStorage.setItem("nexus-engine-unlocked-stepup", "yes");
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
    // Live provider/model data replaces sample rows when available.
    ctx.live.models().then(m => {
      const providers = m.providers || m.providerStatus || [];
      if (Array.isArray(providers) && providers.length) {
        ENGINE_ROWS.providers = providers.map(x => [
          x.name || x.id || x.provider,
          x.health || x.connection || (x.keyConfigured ? "Connected" : "Not connected")]);
        ENGINE_ROWS.overview = [["Providers", `${providers.length} registered (live)`],
          ["Operating cost", "Rs 0"], ["Session", ctx.hasSession() ? "Live" : "Sample mode"]];
      }
    }).catch(() => {});
    const themeBtn = el.querySelector("#engineTheme");
    themeBtn.onclick = () => {
      theme = theme === "dark" ? "light" : "dark";
      root.dataset.theme = theme;
      sessionStorage.setItem("nexus-engine-unlocked-theme", theme);
      themeBtn.setAttribute("aria-pressed", String(theme === "dark"));
      themeBtn.textContent = `${theme === "dark" ? "Light" : "Dark"} Engine Room`;
    };
    el.querySelector("#lockEngine").onclick = () => {
      sessionStorage.removeItem("nexus-engine-unlocked-stepup");
      ctx.lockEngine();
    };
    ctx.bindControls(el);
  }
});
