import { registerWorkspace } from "./registry.js";
import { sumExpenses, formatRs, approvalCount, escapeHtml, quotaResetIn } from "./companion-core.js";
import { icon } from "./icons.js";
import { qrSvg } from "./qr.js";

// Task workspaces. Live data replaces sample rows when signed in;
// sample content stays clearly labelled and never fakes a result.
const tag = `<span class="tag">Prototype data</span>`;

// Contextual header: title, live task state, and only the controls that
// belong to this workspace. No permanent sidebar or global view nav.
const head = (eyebrow, title, sub, stateLabel, stateClass = "is-working", live = false) => `
  <div class="workspace-head">
    <div>
      <p class="eyebrow">${eyebrow}</p>
      <h1>${title}</h1>
      <p class="lede">${sub}</p>
    </div>
    <div class="head-side">
      <span class="state-pill ${stateClass}"><span class="state-dot" aria-hidden="true"></span>${stateLabel}</span>
      ${live ? "" : tag}
    </div>
  </div>`;

const controls = (ctx, extra = "") => `
  <div class="context-controls" aria-label="Workspace controls">
    <button class="quiet-btn" data-open="home">${icon("home",16)} Home</button>
    ${ctx.mode === "full"
      ? `<button class="quiet-btn" data-mode="split">Exit full-screen</button>`
      : `<button class="quiet-btn" data-mode="full">Expand</button>`}
    <button class="quiet-btn" data-toggle-conversation>Conversation</button>
    ${extra}
  </div>`;

const steps = items => `<ol class="steps">${items.map(([label, state, note]) => `
  <li class="step is-${state}">
    <span class="step-mark" aria-hidden="true">${state === "done" ? icon("check",14) : state === "blocked" ? icon("alert",14) : ""}</span>
    <span class="step-body"><strong>${label}</strong>${note ? `<small>${note}</small>` : ""}</span>
    <span class="step-state">${{ done: "Verified", active: "Working", pending: "Waiting", blocked: "Needs you" }[state]}</span>
  </li>`).join("")}</ol>`;


// Android Companion card (Engine Room + My Space > Devices). RAM-only
// pairing code, zero localStorage; server enforces auth on every call.
const androidCardHtml = (state, hasSession) => {
  const st = state.status;
  const cfg = st?.config || {};
  const devices = (st?.devices || []).filter(d => !d.revokedAt);
  const online = Boolean(st?.online);
  return `<div class="list-item android-card">
    <div class="row between"><strong>Android Companion</strong>
      <span class="status">${!hasSession ? "Sign in first"
        : !st ? "Loading live status"
        : online ? "Android · Driver v1 · Online" : "Android · Driver v1 · Offline"}</span></div>
    <small>Phone control for Chrome and apps, even when the laptop is off.
    Protected apps (banking, UPI, password managers) always pause for you.</small>
    ${state.pair ? `<p class="fine"><strong>Pairing code: ${escapeHtml(state.pair.code)}</strong>
      - single-use, expires in 5 minutes.</p>
      <div class="task-actions"><a class="primary-btn"
        href="${escapeHtml(state.pair.deepLink)}">Open pairing link on phone</a></div>
      <small>Or type the code in the NEXUS Companion app.</small>`
    : `<div class="task-actions"><button class="primary-btn" data-android-pair
        ${!hasSession || state.busy ? "disabled" : ""}>
        ${state.busy ? "Generating..." : "Pair Android Phone"}</button></div>`}
    ${devices.length ? `<div class="list">${devices.map(d => `
      <div class="list-item row between"><span><strong>${escapeHtml(d.name)}</strong>
      <small>${d.online ? "Online" : "Offline"}${d.lastSeenAt ? " - last seen " + escapeHtml(d.lastSeenAt) : ""}</small></span>
      <button class="quiet-btn" data-android-revoke="${escapeHtml(d.id)}">Revoke</button></div>`).join("")}</div>`
    : `<small>No Android phone paired yet.</small>`}
    <label class="fine">Execution mode
      <select data-android-mode ${!hasSession || !st ? "disabled" : ""}>
        <option value="guarded" ${cfg.approvalMode !== "full_auto" ? "selected" : ""}>Guarded - approve taps/types</option>
        <option value="full_auto" ${cfg.approvalMode === "full_auto" ? "selected" : ""}>Full Auto</option>
      </select></label>
    <label class="fine">Protected apps (one package per line, never read or tapped)
      <textarea data-android-blocked rows="4" ${!hasSession || !st ? "disabled" : ""}
        >${escapeHtml((cfg.blockedPackages || []).join("\n"))}</textarea></label>
    <div class="task-actions"><button class="quiet-btn" data-android-save
      ${!hasSession || !st || state.busy ? "disabled" : ""}>Save Android policy</button></div>
    ${state.error ? `<p class="fine">${escapeHtml(state.error)}</p>` : ""}
  </div>`;
};
const bindAndroidCard = (root, live, state, rerender) => {
  const load = async () => {
    try { state.status = await live.androidStatus(); state.error = ""; }
    catch (e) { state.error = "Android status failed: " + e.message; }
    rerender();
  };
  root.querySelector("[data-android-pair]")?.addEventListener("click", async () => {
    state.busy = true; state.error = ""; rerender();
    try {
      state.pair = await live.androidPairStart();
      setTimeout(() => { state.pair = null; rerender(); }, 5 * 60_000);
    } catch (e) { state.error = "Pairing failed: " + e.message; }
    state.busy = false; rerender();
  });
  root.querySelectorAll("[data-android-revoke]").forEach(b =>
    b.addEventListener("click", async () => {
      state.busy = true; rerender();
      try { await live.androidRevoke(b.dataset.androidRevoke); await load(); }
      catch (e) { state.error = "Revoke failed: " + e.message; }
      state.busy = false; rerender();
    }));
  root.querySelector("[data-android-save]")?.addEventListener("click", async () => {
    const mode = root.querySelector("[data-android-mode]")?.value;
    const blocked = (root.querySelector("[data-android-blocked]")?.value || "")
      .split(/\s+/).map(x => x.trim()).filter(Boolean);
    state.busy = true; state.error = ""; rerender();
    try {
      const r = await live.androidConfigSave(
        { approvalMode: mode, blockedPackages: blocked });
      if (state.status) state.status.config = r.config;
    } catch (e) { state.error = "Policy save failed: " + e.message; }
    state.busy = false; rerender();
  });
  return load;
};

// home/chat shell workspaces are registered by app.js so this module
// (the heavy workspace renderers) can lazy-load after first paint.
registerWorkspace({
  id: "files", label: "Files / Library", defaultMode: "split",
  description: "Stored files and backups",
  render(el, ctx) {
    el.innerHTML = `<div class="workspace">
      ${head("Library", "Files", "Stored NEXUS files, backups and project documents. Personal files are never opened without you.", ctx.hasSession() ? "Live" : "Sign in for live files", ctx.hasSession() ? "is-done" : "is-pending", ctx.hasSession())}
      <p class="fine" id="filesNote" aria-live="polite"></p>
      <div class="list" id="filesList">
        ${[["Encrypted backup", "Restore tested - sample"], ["Drive storage", "Within 30% target - sample"],
           ["Project documents", "Indexed in NEXUS - sample"]]
          .map(([a, b]) => `<div class="list-item row between"><strong>${a}</strong><span class="status">${b}</span></div>`).join("")}
      </div>
      ${controls(ctx)}
    </div>`;
    ctx.bindControls(el);
    if (ctx.hasSession()) {
      Promise.allSettled([ctx.live.files(), ctx.live.filesStatus()]).then(([recent, status]) => {
        const note = el.querySelector("#filesNote"), list = el.querySelector("#filesList");
        if (!note || !list) return;
        const rows = recent.status === "fulfilled"
          ? (recent.value.files || recent.value.entries || recent.value.recent || []) : [];
        if (Array.isArray(rows) && rows.length) {
          list.innerHTML = rows.slice(0, 30).map(f =>
            `<div class="list-item row between"><strong>${escapeHtml(f.name || f.logicalPath || "File")}</strong>
             <span class="status">${escapeHtml(f.driveSaved ? "Saved to Drive (encrypted)"
               : f.driveStatus ? "Indexed, Drive pending" : (f.status || f.category || "stored"))}</span>
             ${f.id ? `<button type="button" class="quiet-btn" data-reattach="${escapeHtml(f.id)}">Attach</button>` : ""}
             </div>`).join("");
          list.querySelectorAll("[data-reattach]").forEach(b =>
            b.onclick = async () => {
              b.disabled = true;
              try {
                const detail = await ctx.live.file(b.dataset.reattach);
                ctx.attachStoredFile(detail.file, detail.extractedText);
              } catch (err) { note.textContent = "Could not load that file: " + err.message; }
              b.disabled = false;
            });
          note.textContent = "Your uploaded files. Attach one to ask about it in chat.";
        } else if (status.status === "fulfilled") {
          list.innerHTML = "";
          note.textContent = "No uploaded files yet. Use + in the composer to attach a file, doc or ZIP.";
        }
      }).catch(() => {});
    }
  }
});

registerWorkspace({
  id: "browser", label: "Browser", defaultMode: "split",
  description: "Active browser execution",
  render(el, ctx) {
    el.innerHTML = `<div class="workspace">
      ${head("Browser task", "Live Browser Stage",
        "Watch NEXUS browse your paired Chrome live. Frames stream RAM-only and are never stored.",
        ctx.hasSession() ? "Checking" : "Sign in", "is-pending", false)}
      <p class="fine" id="driverBadge">Checking driver...</p>
      <p class="fine" id="deviceState" aria-live="polite">Device check ho raha hai...</p>
      <div class="live-stage" id="liveStage">
        <div class="live-browser-bar"><span class="live-dot" id="stageDot"></span>
          <span class="live-browser-url" id="stageUrl">NEXUS browser</span>
          <small id="stageMode">Cloud preview</small></div>
        <div class="live-cloud-preview" id="cloudPreview" hidden></div>
        <div class="live-stage-view">
          <img id="stageImg" alt="Live laptop tab preview" hidden>
          <div class="live-stage-redacted" id="stageRedacted" hidden>
            Sensitive screen hidden. Take over on your laptop.</div>
          <div class="live-stage-hl" id="stageHl" hidden></div>
          <div class="live-stage-cursor" id="stageCursor" hidden>&#10148;</div>
          <div class="live-stage-pill" id="stagePill">Waiting for a browser task...</div>
        </div>
        <div class="browser-step-pills" id="stagePills" aria-label="Browser steps"></div>
        <p class="fine live-stage-status" id="stageStatus" aria-live="polite">Waiting for first frame</p>
        <div class="live-stage-controls">
          <button class="quiet-btn" data-stage-ctl="pause">Pause</button>
          <button class="quiet-btn" data-stage-ctl="takeover">Take Over</button>
          <button class="quiet-btn" id="stageApprove">Approve Write</button>
          <button class="quiet-btn" data-stage-ctl="stop">Stop</button>
        </div>
        <details><summary>Step timeline</summary>
          <ol class="live-stage-steps" id="stageSteps"></ol></details>
        <p class="fine" id="stageNote" aria-live="polite"></p>
      </div>
      ${controls(ctx)}
    </div>`;
    ctx.bindControls(el);
    const img = el.querySelector("#stageImg"), pill = el.querySelector("#stagePill"),
      cursor = el.querySelector("#stageCursor"), hl = el.querySelector("#stageHl"),
      redacted = el.querySelector("#stageRedacted"),
      stepsEl = el.querySelector("#stageSteps"), note = el.querySelector("#stageNote"),
      statusEl = el.querySelector("#stageStatus");
    let frameCount = 0;
    const onFrame = e => { // RAM only: frame image never persisted
      const f = e.detail || {}, t = f.telemetry || {};
      if (f.type === "preview-error" || t.error) {
        statusEl.textContent = "Capture blocked: " +
          (t.error || f.error || "unknown capture error");
        pill.textContent = "Capture blocked";
        return;
      }
      redacted.hidden = f.redacted !== true;
      let image = f.image || "";
      if (image && !image.startsWith("data:")) image = "data:image/jpeg;base64," + image;
      if (image && !f.redacted) { img.src = image; img.hidden = false;
        frameCount = Math.max(frameCount + 1, Number(t.frameSeq) || 0);
        const host = t.host || (() => { try { return new URL(t.url).hostname; }
          catch { return ""; } })();
        statusEl.textContent = "Live · Frame #" + frameCount +
          (host ? " · " + host : "");
      } else if (f.redacted)
        statusEl.textContent = "Live · [blocked - human takeover]";
      const verb = { click: "Tapping", type: "Typing", scroll: "Scrolling",
        upload: "Uploading", navigate: "Opening", select: "Selecting" }[t.type] || "Working";
      pill.textContent = f.redacted ? "Sensitive screen: your turn"
        : verb + (t.label ? " " + t.label : "") + "...";
      cursor.hidden = false;
      cursor.style.left = ((t.xNorm ?? 0.5) * 100) + "%";
      cursor.style.top = ((t.yNorm ?? 0.5) * 100) + "%";
      if (Array.isArray(t.boxNorm)) { hl.hidden = false;
        hl.style.left = (t.boxNorm[0] * 100) + "%";
        hl.style.top = (t.boxNorm[1] * 100) + "%";
        hl.style.width = (t.boxNorm[2] * 100) + "%";
        hl.style.height = (t.boxNorm[3] * 100) + "%";
      } else hl.hidden = true;
      const li = document.createElement("li");
      li.textContent = pill.textContent;
      stepsEl.appendChild(li);
      while (stepsEl.children.length > 30) stepsEl.firstChild.remove();
    };
    addEventListener("nexus-preview-frame", onFrame);
    // Cloud execution frames: fetched preview/snapshot inside NEXUS,
    // honest "Cloud preview" label; real driver frames above override.
    addEventListener("nexus-cloud-preview", e => {
      const d = e.detail || {};
      const urlEl = el.querySelector("#stageUrl");
      const modeEl = el.querySelector("#stageMode");
      const box = el.querySelector("#cloudPreview");
      if (!box) return;
      if (urlEl) urlEl.textContent = d.url || "NEXUS browser";
      if (modeEl) modeEl.textContent = d.mode === "driver" ? "Live driver" : "Cloud preview";
      const esc = x => String(x || "").replace(/[&<>"']/g,
        c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      box.hidden = false;
      box.innerHTML = d.preview
        ? `<strong>${esc(d.preview.title)}</strong>` +
          (d.preview.summary ? `<p>${esc(d.preview.summary)}</p>` : "") +
          (d.preview.headings?.length ? `<ul>${d.preview.headings.map(h => `<li>${esc(h)}</li>`).join("")}</ul>` : "")
        : d.sources?.length
          ? d.sources.slice(0, 5).map(src => `<div class="live-browser-result"><strong>${esc(src.title || src.domain)}</strong><small>${esc(src.publisher || src.domain)}</small></div>`).join("")
          : `<p>${esc(d.statusText || "Page load ho raha hai...")}</p>`;
      statusEl.textContent = d.mode === "driver" ? "Live driver" : "Cloud preview - NEXUS ke andar chal raha hai";
      pill.textContent = d.statusText || "Working...";
    });
    const pillsEl = el.querySelector("#stagePills");
    addEventListener("nexus-browser-stage", e => {
      const d = e.detail || {};
      pill.textContent = d.label + (d.status === "active" ? "..." : "");
      const chip = document.createElement("span");
      chip.className = "browser-step-pill is-" + (d.status || "active");
      chip.textContent = d.label;
      pillsEl.appendChild(chip);
      while (pillsEl.children.length > 12) pillsEl.firstChild.remove();
      const li = document.createElement("li");
      li.textContent = d.label + " - " + (d.status || "active");
      stepsEl.appendChild(li);
      while (stepsEl.children.length > 30) stepsEl.firstChild.remove();
    });
    el.querySelectorAll("[data-stage-ctl]").forEach(b => b.onclick = async () => {
      if (b.dataset.stageCtl === "stop")
        dispatchEvent(new CustomEvent("nexus-browser-stop"));
      try { await ctx.live.browserControl(b.dataset.stageCtl);
        note.textContent = "Sent: " + b.textContent; }
      catch (err) { note.textContent = "Control failed: " + err.message; }
    });
    el.querySelector("#stageApprove").onclick = async () => {
      try { await ctx.live.browserApprove({});
        note.textContent = "Approval recorded for the exact pending write."; }
      catch (err) { note.textContent = "Approve failed: " + err.message; }
    };
    if (ctx.hasSession()) {
      ctx.live.browserStatus?.().then(r => {
        const el2 = el.querySelector("#deviceState");
        if (!el2) return;
        const badge = el.querySelector("#driverBadge");
        if (badge) badge.textContent = (r.laptopOnline || r.androidOnline)
          ? "Driver v1 \u00b7 Cloud Live" : "Offline (Cloud Fast Mode)";
        if (!r.laptopOnline && !r.androidOnline)
          statusEl.textContent = "Offline (Cloud Fast Mode) - no driver connected";
        el2.textContent = r.laptopOnline
          ? "Laptop Chrome online hai. Browser task laptop par chalega."
          : r.androidOnline
            ? "Laptop offline hai. Task phone companion par chalega."
            : "Laptop offline hai. Browser task NEXUS ke andar cloud preview me chalega, result yahi milega. Queue me nahi atkega.";
      }).catch(() => {});
      ctx.live.browserPreviewSubscribe()
        .then(r => { note.textContent = r.note || ""; })
        .catch(err => { note.textContent = "Preview subscribe failed: " + err.message; });
    }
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
      preview: (() => { const expenses = [["Groceries", 1240], ["Travel", 860], ["Books", 540]];
        return `<div class="app-preview">
          <div class="preview-head"><strong>Expenses</strong><span>${formatRs(sumExpenses(expenses))} this month</span></div>
          ${expenses.map(([name, amount]) => `<div class="mail-row"><strong>${name}</strong><span></span><small>${formatRs(amount)}</small></div>`).join("")}`; })() + `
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
      <div class="list">${[
          ["Official provider limits", "Queued",
            "Sample source card. In live research this expands to the fetched page, its URL and the exact lines behind each finding."],
          ["NEXUS architecture notes", "Read",
            "Sample source card. Live mode links the project note that records the paired-laptop decision and its evidence."]]
        .map(([s, state, detail]) => `<details class="list-item source-card">
          <summary><span>${s} <small>(sample)</small></span><span class="status">${state}</span></summary>
          <p class="fine">${detail}</p></details>`).join("")}</div>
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
    const sampleTasks = [
      { id: "t1", group: "approval", title: "Send your internship application email",
        desc: "Draft is ready with your resume attached. Nothing is sent until you approve it.",
        when: "Waiting since today, 8:40 PM", target: "chat", openLabel: "Review draft",
        actions: ["approve", "reject"],
        approval: { heading: "Ready to send?", 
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
        approval: { heading: "Ready to deploy?", 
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
    // Authenticated: real D1 rows only. Sample tasks exist solely for
    // the signed-out preview and are never shown once signed in, not
    // even while the live fetch is in flight or returns empty.
    const tasks = ctx.hasSession() ? [] : sampleTasks;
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
    const note = { text: ctx.hasSession() ? "Loading live activity..." : "" };

    el.innerHTML = `<div class="workspace activity">
      ${head("Activity", "Everything NEXUS is doing", "Approvals first, then live work, waiting tasks, schedules and results. No job IDs or raw logs here.", "", "is-blocked", ctx.hasSession())}
      <div class="activity-search">
        <span aria-hidden="true">${icon("search",16)}</span>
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
      ${ctx.hasSession()
        ? `<p class="fine">Live tasks, approvals and schedules from your NEXUS backend.
           Advanced workflow management and diagnostics stay in
           <button class="text-link" data-open="memory">Engine Room</button>.</p>`
        : `<p class="fine">Prototype sample tasks only - sign in for your live history.
           Advanced workflow management, scheduling configuration, provider history and
           diagnostics stay in <button class="text-link" data-open="memory">Engine Room</button>.</p>`}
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
          <small>${t.when}${t.liveId || ctx.hasSession() ? "" : " - sample"}</small>
        </div>
        <div class="task-actions">
          <button class="quiet-btn" data-open-task="${t.target}">${t.openLabel}</button>
          ${t.actions.map(a => `<button class="${a === "approve" ? "primary-btn" : "quiet-btn"}"
            data-action="${a}" data-task="${t.id}">${ACTION_LABEL[a]}</button>`).join("")}
        </div>
      </article>`;
    };
    const renderGroups = () => {
      const needsYou = approvalCount(tasks);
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
        : `<div class="result-card"><strong>${ctx.hasSession() && !query && filter === "all" ? "Nothing here yet" : "Nothing matches"}</strong>
           <p>${ctx.hasSession() && !query && filter === "all"
             ? "No live tasks, approvals or schedules yet. Work you start will appear here."
             : "No task in your history matches that search. Try a shorter word."}</p></div>`;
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
          <span class="sheet-icon" aria-hidden="true">${icon("send",18)}</span>
          <button class="icon-btn" id="sheetClose" aria-label="Close approval">${icon("x",18)}</button>
        </div>
        <h2 id="approvalHeading">${a.heading}</h2>
        <p class="lede">${a.intro}</p>
        <div class="sheet-detail">
          <small>${a.targetLabel}</small>
          <strong>${a.target}</strong>
          <hr>
          <strong>${a.title}</strong>
          <p>${a.preview}</p>
          <button class="text-link" id="sheetReview" aria-expanded="false">Review full message</button>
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
      sheet.querySelector("#sheetEdit").onclick = () => {
        // Inline draft editor: edit here, approval re-binds to the
        // edited text. Never redirect to an empty chat.
        const detail = sheet.querySelector(".sheet-detail");
        detail.innerHTML = `<label class="sr" for="sheetEditText">Edit draft</label>
          <textarea id="sheetEditText" rows="6">${a.full.replace(/</g, "&lt;")}</textarea>
          <div class="task-actions">
            <button class="primary-btn" id="sheetEditSave">Save draft</button>
            <button class="quiet-btn" id="sheetEditCancel">Cancel</button>
          </div>
          <p class="fine">Saving updates the exact text approval will bind to. Nothing is sent yet.</p>`;
        const area = detail.querySelector("#sheetEditText");
        area.focus();
        detail.querySelector("#sheetEditCancel").onclick = () => openApproval(t);
        detail.querySelector("#sheetEditSave").onclick = () => {
          const value = area.value.trim();
          if (!value) { area.focus(); return; }
          a.full = value;
          a.preview = value.slice(0, 90) + (value.length > 90 ? "..." : "");
          note.text = "Draft updated. Review it, then approve the exact edited text.";
          openApproval(t);
        };
      };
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
              desc: (["checkpoint", "queued"].includes(x.status)
                  && /extension|device|laptop|browser/i.test(JSON.stringify(x.result || "") + (x.goal || "")))
                ? "Queued for Laptop (offline) - will run when online. Cloud tools still run immediately."
                : x.result ? String(typeof x.result === "string" ? x.result : (x.result.text || x.result.error || x.status)).slice(0, 160)
                : `Status: ${x.status}.`,
              when: x.createdAt || "", target: "chat", openLabel: "Open conversation",
              actions: x.status === "running" ? ["pause", "stop"]
                : ["paused", "checkpoint", "queued"].includes(x.status) ? ["resume", "stop"] : [] });
          if (a.status === "fulfilled" && Array.isArray(a.value))
            for (const x of a.value.filter(v => v.status === "pending")) liveTasks.unshift({
              id: x.id, liveId: x.id, liveApproval: true, group: "approval",
              title: `Approve: ${x.action}`, desc: String(x.detail || "").slice(0, 180),
              when: x.at || "", target: "chat", openLabel: "Review",
              actions: ["approve", "reject"],
              approval: { heading: "Ready?",  intro: "Exact action awaiting your decision.",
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
          tasks.splice(0, tasks.length, ...liveTasks);
          note.text = liveTasks.length
            ? "Live data from your NEXUS backend."
            : "Live data from your NEXUS backend. Nothing needs you right now.";
          renderGroups();
        }).catch(() => {
          note.text = "Could not load live activity. Nothing sample is shown while signed in.";
          renderGroups();
        });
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
    let profile = null, proposals = [], entities = [], styleProfile = null;
    let golden = [], goldenDrive = "pending";
    let pushState = null, pairState = null, sessionRows = [];
    // Chrome-extension device token: RAM only, shown once, never stored.
    let extToken = "", extPairBusy = false, extPairError = "";
    const androidState = { status: null, pair: null, busy: false, error: "" };
    let androidLoaded = false;
    let chatStorage = null, flushResult = null;
    // Autopilot state is RAM-only, zero-local: null = not loaded yet.
    let autopilotJobs = null, autopilotRuns = null;
    let autopilotError = "", autopilotBusy = "";
    // Artifacts state is RAM-only, zero-local: null = not loaded yet.
    let artifacts = null, artifactsError = "", artifactsBusy = "";
    let flowsData = null, flowsBusy = "", flowsDraft = null, flowsRun = null;
    let artifactPreviewId = "";
    const artifactFormat = a => String(a?.format || "md").toLowerCase();
    const artifactIsText = a => ["html", "slides", "md", "markdown",
      "csv", "txt", "text"].includes(artifactFormat(a));
    const artifactWhen = v => {
      if (!v) return "";
      const d = new Date(v);
      if (Number.isNaN(d.getTime())) return String(v);
      try {
        return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata",
          day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
          .format(d) + " IST";
      } catch { return d.toISOString(); }
    };
    // Plain text of an artifact for re-export/print. HTML is parsed in an
    // inert DOMParser document (scripts never run) and reduced to text.
    const artifactText = a => {
      const content = typeof a?.content === "string" ? a.content : "";
      if (!content) return "";
      if (["html", "slides"].includes(artifactFormat(a))) {
        try {
          return new DOMParser().parseFromString(content, "text/html")
            .body?.textContent?.trim() || "";
        } catch { return ""; }
      }
      return artifactIsText(a) ? content : "";
    };
    const artifactPreviewDoc = a => {
      const content = String(a?.content || "");
      if (["html", "slides"].includes(artifactFormat(a))) return content;
      return `<!doctype html><meta charset="utf-8">` +
        `<meta name="viewport" content="width=device-width,initial-scale=1">` +
        `<style>body{font:15px/1.55 system-ui,sans-serif;margin:16px;` +
        `color:#111;background:#fff}pre{white-space:pre-wrap;` +
        `overflow-wrap:anywhere;font:inherit;margin:0}</style>` +
        `<pre>${escapeHtml(content)}</pre>`;
    };
    const downloadArtifact = (title, format, download) => {
      if (!download || typeof download.content !== "string"
        || !download.content) return false;
      const ext = { slides: "html", markdown: "md" }[format] || format;
      const mime = {
        docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        slides: "text/html;charset=utf-8", html: "text/html;charset=utf-8",
        md: "text/markdown;charset=utf-8", csv: "text/csv;charset=utf-8"
      }[format] || "application/octet-stream";
      let blob;
      if (download.encoding === "base64") {
        const bin = atob(download.content);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        blob = new Blob([bytes], { type: mime });
      } else blob = new Blob([download.content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${String(title || "artifact")
        .replace(/[^\w\- ]+/g, "").trim().slice(0, 80) || "artifact"}.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      return true;
    };
    const rows = [
      ["profile", "Core Profile", "Identity, priorities, style, non-negotiables"],
      ["proposals", "Memory Proposals", "Nightly suggestions, you approve first"],
      ["entities", "Entities", "Projects, people and goals NEXUS tracks"],
      ["projects", "Projects", "RetailIQ, MARGIN, NEXUS"],
      ["files", "Files", "Drive backup verified, restore tested"],
      ["artifacts", "Artifacts", "Reports and exports - preview, re-export, Drive"],
      ["studio", "Studio", "PDF, Word, PPT, image edit and generate"],
      ["memory", "Memory", "What NEXUS remembers, inspectable and correctable"],
      ["style", "Memory / Style", "Learned passively from how you write, tweak or reset"],
      ["teach", "Memory / Teach", "Golden examples you taught, inspect edit delete"],
      ["forge", "Forge Workspace", "Build app, sandboxed preview, approval first"],
      ["skills", "Skills", "Installed, Catalog, Discover Git skills"],
      ["preferences", "Preferences", "How NEXUS replies and asks"],
      ["devices", "Devices", "Chrome laptop paired"],
      ["autopilot", "Autopilot", "Briefings and watchers, quiet 23:00-07:00 IST"],
      ["flows", "Flows", "Chained automations, approval before every write"],
      ["storage", "Storage", "Zero-local chat, encrypted Drive sync"],
      ["privacy", "Privacy", "Private by default, secrets never stored in memory"],
      ["security", "Security", "Revocable session, approval first"]
    ];
    el.innerHTML = `<div class="workspace">
      ${head("My space", "Yours, plainly", "Projects, files, memory and settings in simple rows. Advanced controls live in Engine Room.", "Private", "is-done", ctx.hasSession())}
      <p class="fine" id="spaceNote" aria-live="polite"></p>
      <div class="list" id="spaceRows"></div>
      <button class="engine-entry" data-open="engine">
        <span><strong>Engine Room</strong><small>Providers, workflows, tools and infrastructure. Protected separately.</small></span>
        <span aria-hidden="true">${icon("lock")}</span>
      </button>
      ${controls(ctx)}
    </div>`;
    const list = el.querySelector("#spaceRows");
    let openRow = "memory";
    const plain = items => `<div class="list">${items.map(([a, b]) =>
      `<div class="list-item row between"><strong>${a}</strong><span class="status">${b}</span></div>`).join("")}</div>`;
    const pane = id => {
      if (id === "profile") {
        if (!ctx.hasSession()) return `<p class="fine">Sign in to view and edit your live core profile. Nothing sample is saved.</p>`;
        const f = profile || {};
        const field = (name, label) => `<label class="fine">${label}
          <input name="${name}" value="${escapeHtml(f[name] || "")}" maxlength="300"></label>`;
        return `<form id="profileForm" class="memory-edit">
          ${field("identity", "Identity")}${field("priorities", "Active priorities")}
          ${field("styleRules", "Tone and style rules")}${field("heuristics", "Decision heuristics")}
          ${field("nonNegotiables", "Non-negotiables")}
          <button class="primary-btn" type="submit">Save core profile</button></form>
          <p class="fine">Compact profile injected into non-trivial chats. Your latest instruction always overrides it.</p>`;
      }
      if (id === "proposals") {
        if (!ctx.hasSession()) return `<p class="fine">Sign in to review live memory proposals.</p>`;
        return `<div class="list">${proposals.filter(x => x.status === "pending").map(x => `
          <div class="list-item"><strong>${escapeHtml(x.text)}</strong>
          <small>Proposed, not saved yet - ${escapeHtml(x.source || "nightly compaction")}</small>
          <div class="task-actions">
            <button class="quiet-btn" data-proposal="accepted" data-id="${escapeHtml(x.id)}">Accept</button>
            <button class="quiet-btn" data-proposal="rejected" data-id="${escapeHtml(x.id)}">Reject</button>
          </div></div>`).join("") || `<p class="fine">No pending proposals. Nothing is auto-saved.</p>`}</div>`;
      }
      if (id === "entities") {
        if (!ctx.hasSession()) return `<p class="fine">Sign in to inspect live entities.</p>`;
        return `<div class="list">${entities.map(e => `
          <div class="list-item"><strong>${escapeHtml(e.name)}</strong>
          <small>${escapeHtml(e.type)} - ${escapeHtml(e.status)} - ${escapeHtml(e.state || "No state yet")}</small>
          ${e.constraints ? `<small>Constraints: ${escapeHtml(e.constraints)}</small>` : ""}</div>`).join("")
          || `<p class="fine">No entities yet.</p>`}</div>
          <form id="entityForm" class="memory-edit">
            <label class="fine">Type <input name="type" value="project" maxlength="20"></label>
            <label class="fine">Name <input name="name" maxlength="80" required></label>
            <label class="fine">Current state <input name="state" maxlength="240"></label>
            <label class="fine">Constraints <input name="constraints" maxlength="240"></label>
            <button class="primary-btn" type="submit">Add entity</button></form>`;
      }
      if (id === "studio") return `<p class="fine">Documents and images stay in volatile RAM until download or explicit Drive save.</p>
        <div class="task-actions">${[["pdf","PDF"],["word","Word"],["ppt","PPT"],["image-edit","Image Edit"],["generate","Generate Image"]].map(([t,l]) =>
          `<button class="quiet-btn" data-open-studio="${t}">${l}</button>`).join("")}</div>`;
      if (id === "flows") {
        if (!ctx.hasSession()) return `<p class="fine">Sign in to build and run live Flows. Nothing sample is run.</p>`;
        if (flowsData === null && !flowsBusy) queueMicrotask(() => loadFlows());
        const stepCard = s => `<div class="list-item flow-step">
          <strong>${escapeHtml(s.title)}</strong>
          <small>${escapeHtml(s.adapter)} - ${escapeHtml(s.status.replace(/_/g, " "))}${s.elapsedMs != null ? ` - ${s.elapsedMs}ms` : ""}${s.tokens ? ` - ${s.tokens} tok` : ""}</small>
          ${s.error ? `<small>${escapeHtml(s.error)}</small>` : ""}
          ${s.output != null ? `<details><summary>Output</summary><pre class="flow-out">${escapeHtml(typeof s.output === "string" ? s.output : JSON.stringify(s.output, null, 1)).slice(0, 2000)}</pre></details>` : ""}
          ${s.status === "failed" ? `<div class="task-actions"><button class="quiet-btn" data-flow-retry="${escapeHtml(s.stepId)}">Retry step</button></div>` : ""}
        </div>`;
        const run = flowsRun;
        return `<p class="fine">Chained automations across research, Studio, Workspace, Drive and notify. Every external write pauses for your single-use approval. Quiet hours 23:00-07:00 IST for scheduled flows.</p>
        <form id="flowCompileForm" class="memory-edit">
          <label class="fine">Create Flow with AI (English / Hinglish)
          <input name="text" maxlength="500" required placeholder="Every morning check emails and calendar, brief banao, notify me"></label>
          <button class="primary-btn" type="submit" ${flowsBusy ? "disabled" : ""}>Compile flow</button>
        </form>
        ${flowsDraft ? `<div class="list-item"><strong>${escapeHtml(flowsDraft.flow.name)}</strong>
          <small>${flowsDraft.flow.steps.length} steps - est ${flowsDraft.cost.tokensEst} tokens, ${flowsDraft.cost.neuronsEst} neurons (${escapeHtml(flowsDraft.source)})</small>
          <small>${flowsDraft.flow.steps.map(s => escapeHtml(s.title)).join(" -> ")}</small>
          <div class="task-actions"><button class="primary-btn" data-flow-save>Save flow</button>
          <button class="quiet-btn" data-flow-discard>Discard</button></div></div>` : ""}
        <p class="fine"><strong>Starter templates</strong></p>
        <div class="list">${(flowsData?.templates || []).map(t => `<div class="list-item">
          <strong>${escapeHtml(t.name)}</strong><small>${escapeHtml(t.description)}</small>
          <div class="task-actions"><button class="quiet-btn" data-flow-run="${escapeHtml(t.id)}" ${flowsBusy ? "disabled" : ""}>Run</button></div></div>`).join("")}</div>
        <p class="fine"><strong>Your flows</strong></p>
        <div class="list">${(flowsData?.flows || []).map(f => `<div class="list-item">
          <strong>${escapeHtml(f.name)}</strong>
          <small>${f.steps.length} steps${f.schedule?.enabled ? ` - every ${f.schedule.intervalMinutes} min` : ""} - Drive: ${escapeHtml(f.driveStatus || "pending")}</small>
          <div class="task-actions">
            <button class="quiet-btn" data-flow-run="${escapeHtml(f.id)}" ${flowsBusy ? "disabled" : ""}>Run</button>
            <button class="quiet-btn" data-flow-schedule="${escapeHtml(f.id)}">${f.schedule?.enabled ? "Pause schedule" : "Schedule daily"}</button>
            <button class="quiet-btn" data-flow-delete="${escapeHtml(f.id)}">Delete</button>
          </div></div>`).join("") || `<p class="fine">No saved flows yet. Compile one above or run a template.</p>`}</div>
        ${run ? `<p class="fine"><strong>Run: ${escapeHtml(run.name)} - ${escapeHtml(run.status.replace(/_/g, " "))}</strong>
          <small>${run.tokensUsed} tokens - ${run.neuronsUsed} neurons</small></p>
          ${run.note ? `<p class="fine">${escapeHtml(run.note)}</p>` : ""}
          ${run.error ? `<p class="fine">${escapeHtml(run.error)}</p>` : ""}
          <div class="list flow-steps">${run.steps.map(stepCard).join("")}</div>
          <div class="task-actions">
            ${run.status === "waiting_approval" ? `<button class="primary-btn" data-flow-approve>Approve &amp; continue</button>` : ""}
            ${["running", "queued", "waiting_device"].includes(run.status) ? `<button class="quiet-btn" data-flow-tick>Continue (tick)</button>` : ""}
            ${!["completed", "failed", "cancelled"].includes(run.status) ? `<button class="quiet-btn" data-flow-cancel>Cancel run</button>` : ""}
          </div>` : ""}`;
      }
      if (id === "projects") return plain([["RetailIQ", "Live"], ["MARGIN", "Live"], ["NEXUS", "Daily operation"]]);
      if (id === "files") return plain([["Encrypted backup", "Restore tested"], ["Drive storage", "Within 30% target"],
        ["Personal files", "Never opened without you"]]);
      if (id === "artifacts") {
        if (!ctx.hasSession())
          return `<p class="fine">Sign in to see your artifacts. Nothing sample is shown or saved.</p>`;
        if (artifacts === null && !artifactsBusy)
          queueMicrotask(() => loadArtifacts());
        const busy = artifactsBusy !== "";
        const card = a => {
          const format = artifactFormat(a);
          const drive = a.driveStatus || a.drive_status || "pending";
          const when = artifactWhen(a.createdAt || a.created_at);
          const previewing = artifactPreviewId === String(a.id);
          const btn = (action, label) => `<button class="quiet-btn"
            data-artifact-action="${action}" data-id="${escapeHtml(a.id)}"
            ${busy ? "disabled" : ""}>${label}</button>`;
          return `<div class="list-item artifact-card">
            <div class="row between artifact-head">
              <strong>${escapeHtml(a.title || "Untitled artifact")}</strong>
              <span class="status">${escapeHtml(format.toUpperCase())}</span>
            </div>
            <small>${escapeHtml([when, `Drive: ${drive}`]
              .filter(Boolean).join(" - "))}</small>
            <div class="task-actions">
              ${artifactIsText(a) ? btn("preview", previewing ? "Hide preview" : "Preview") : ""}
              ${btn("docx", "DOCX")}${btn("xlsx", "XLSX")}${btn("slides", "Slides")}
              ${btn("pdf", "PDF (print)")}${btn("drive", "Save to Drive")}
              ${btn("delete", "Delete")}
            </div>
            ${previewing ? (typeof a.content === "string" && a.content
              ? `<iframe class="artifact-preview" sandbox="allow-scripts"
                  referrerpolicy="no-referrer"
                  title="Preview of ${escapeHtml(a.title || "artifact")}"
                  srcdoc="${escapeHtml(artifactPreviewDoc(a))}"></iframe>
                 <p class="fine">Sandboxed preview: scripts only, no same-origin,
                  top-navigation, popups or forms.</p>`
              : `<p class="fine">Preview text is not available for this artifact yet.
                  Re-export it below to download a fresh copy.</p>`) : ""}
          </div>`;
        };
        return `<div class="artifacts-panel">
          <p class="fine">Generated reports and exports. Re-export makes a new
            artifact in that format and downloads it; Drive shows saved only
            after Drive confirms.</p>
          <div class="task-actions">
            <button class="quiet-btn" data-artifact-action="refresh"
              ${busy ? "disabled" : ""}>Refresh</button>
          </div>
          ${artifactsError ? `<p class="fine">${escapeHtml(artifactsError)}</p>` : ""}
          ${artifacts === null
            ? `<p class="fine">Loading artifacts...</p>`
            : artifacts.length
              ? `<div class="list">${artifacts.map(card).join("")}</div>`
              : `<p class="fine">No artifacts yet. Ask NEXUS for a report, sheet or slides and it will appear here.</p>`}
        </div>`;
      }
      if (id === "devices") {
        const supported = ctx.pushSupported ? ctx.pushSupported() : false;
        const on = Boolean(pushState?.thisDevice);
        if (ctx.hasSession() && !androidLoaded) {
          androidLoaded = true;
          queueMicrotask(() => bindAndroidCard(list, ctx.live, androidState,
            renderRows)());
        }
        return androidCardHtml(androidState, ctx.hasSession()) + `<div class="list-item">
            <strong>Update Chrome extension (one click)</strong>
            <small>No more wrong-folder extracts or re-pairing. The updater
            always installs into the fixed folder
            <code>%USERPROFILE%\\nexus-companion</code>, so the extension ID
            and pairing stay the same every time.</small>
            <div class="task-actions">
              <a class="primary-btn" href="https://nexus-api.crazzyjadu.workers.dev/chrome-extension/update-nexus-companion.bat" download>Download one-click updater</a>
              <a class="quiet-btn" href="https://nexus-api.crazzyjadu.workers.dev/chrome-extension/update-nexus-companion.ps1" download>PowerShell script</a>
            </div>
            <small>1. Run the updater (double-click the .bat).
            2. Open chrome://extensions and click the reload icon on
            NEXUS Companion. 3. Done.
            First time only: Load unpacked once from
            %USERPROFILE%\\nexus-companion, pair once below, and never
            Remove it again.</small>
          </div>
          <div class="list-item">
            <strong>Pair Chrome extension</strong>
            <small>Fresh extension install lost its pairing? Mint a new device
            token here. It is shown once only - the server keeps just a hash,
            and this page never saves it.</small>
            ${extToken ? `<label class="fine">Device token (copy now, shown once)
              <input id="extTokenField" readonly value="${escapeHtml(extToken)}"
                autocomplete="off" spellcheck="false"></label>
              <div class="task-actions">
                <button class="primary-btn" id="extTokenCopy">Copy token</button>
                <button class="quiet-btn" id="extTokenHide">Hide token</button>
              </div>
              <small>Next: click the NEXUS Companion icon in Chrome, paste this
              into the token box, then press Save pairing + heartbeat.</small>`
            : `<div class="task-actions">
                <button class="primary-btn" id="extPairMint"
                  ${!ctx.hasSession() || extPairBusy ? "disabled" : ""}>
                  ${extPairBusy ? "Minting..." : "Pair Chrome extension"}</button>
              </div>
              ${!ctx.hasSession() ? `<small>Sign in first, then mint the token.</small>` : ""}`}
            ${extPairError ? `<p class="fine">${escapeHtml(extPairError)}</p>` : ""}
          </div>` + plain([["Chrome laptop", "Extension v2.1"],
          ["Phone / tablet", "Install via Add to Home Screen"],
          ["Offline laptop work", "Queued for Laptop (offline) - will run when online"],
          ["Cloud tools", "Run immediately from any device"]]) + `
          <div class="list-item switch-row">
            <span><strong>Notifications on this device</strong>
            <small>${!ctx.hasSession() ? "Sign in first."
              : !supported ? "Unsupported here. iOS needs 16.4+ and Add to Home Screen install."
              : pushState && !pushState.configured ? "Server push not configured yet (VAPID keys pending)."
              : on ? "On - approvals, reminders and task results."
              : "Off - approvals, reminders and task results."}</small></span>
            <button class="primary-btn" id="pushToggle" ${!ctx.hasSession() || !supported ? "disabled" : ""}>
              ${on ? "Turn off" : "Turn on"}</button>
          </div>
          ${on ? `<button class="quiet-btn" id="pushTest">Send test notification</button>` : ""}
          ${pushState?.subscriptions?.length ? `<p class="fine">Subscribed devices: ${
            pushState.subscriptions.map(x => escapeHtml(x.label || "device")).join(", ")}</p>` : ""}`;
      }
      if (id === "autopilot") {
        // Read + draft + notify only. Unchanged watchers skip the model
        // entirely (0 tokens, no alert); only real changes alert you.
        const quiet = `<p class="fine">Quiet hours <strong>23:00-07:00 IST</strong>:
          non-urgent runs wait until morning. Autopilot only reads, drafts and
          notifies - anything that sends or changes things still needs your approval.</p>`;
        if (!ctx.hasSession())
          return quiet + `<p class="fine">Sign in to set up briefings and watchers.
            Nothing sample is shown or saved.</p>`;
        const supported = ctx.pushSupported ? ctx.pushSupported() : false;
        const pushOn = Boolean(pushState?.thisDevice);
        const whenIST = v => {
          if (!v) return "";
          const d = new Date(v);
          if (Number.isNaN(d.getTime())) return String(v);
          try {
            return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata",
              day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
              .format(d) + " IST";
          } catch { return d.toISOString(); }
        };
        const every = mins => {
          const m = Number(mins);
          if (!m) return "";
          if (m === 1440) return "Daily";
          if (m % 1440 === 0) return `Every ${m / 1440} days`;
          if (m % 60 === 0) return `Every ${m / 60}h`;
          return `Every ${m} min`;
        };
        const busy = autopilotBusy !== "";
        const jobCard = j => {
          const enabled = j.enabled !== false && j.status !== "paused";
          const next = j.nextRunAt || j.next_run_at;
          const last = j.lastRunAt || j.last_run_at;
          return `<div class="list-item autopilot-card">
            <div class="row between autopilot-head">
              <strong>${escapeHtml(j.title || "Autopilot job")}</strong>
              <span class="status">${enabled ? "Active" : "Paused"}</span>
            </div>
            <small>${escapeHtml([j.kind, every(j.intervalMinutes || j.interval_minutes),
              next ? `next ${whenIST(next)}` : "", last ? `last ${whenIST(last)}` : ""]
              .filter(Boolean).join(" - "))}</small>
            ${j.url ? `<small class="autopilot-url">${escapeHtml(j.url)}</small>` : ""}
            ${j.goal ? `<small>${escapeHtml(j.goal)}</small>` : ""}
            <div class="task-actions">
              <button class="quiet-btn" data-autopilot-action="${enabled ? "pause" : "resume"}"
                data-id="${escapeHtml(j.id)}" ${busy ? "disabled" : ""}>${enabled ? "Pause" : "Resume"}</button>
              <button class="quiet-btn" data-autopilot-action="run"
                data-id="${escapeHtml(j.id)}" ${busy ? "disabled" : ""}>Run now</button>
              <button class="quiet-btn" data-autopilot-action="delete"
                data-id="${escapeHtml(j.id)}" ${busy ? "disabled" : ""}>Delete</button>
            </div>
          </div>`;
        };
        const runCard = r => {
          const tokens = r.tokensUsed ?? r.tokens_used ?? r.tokens;
          const alerted = r.alerted === true || r.notified === true || r.pushed === true
            || /alert|notif|changed/i.test(String(r.status || r.outcome || ""));
          const unchanged = !alerted && (r.changed === false
            || /unchanged|no.?change|skipped/i.test(
              String(r.status || r.outcome || r.note || "")));
          const label = unchanged ? "Unchanged - 0 tokens, no alert"
            : alerted ? `Alerted${tokens != null ? ` - ${tokens} tokens` : ""}`
            : `${r.status || r.outcome || "Ran"}${tokens != null ? ` - ${tokens} tokens` : ""}`;
          const detail = r.summary || r.message || r.note || r.detail || "";
          const at = r.finishedAt || r.startedAt || r.createdAt || r.at;
          return `<div class="list-item autopilot-card">
            <div class="row between autopilot-head">
              <strong>${escapeHtml(r.jobTitle || r.title || "Autopilot run")}</strong>
              <span class="status">${escapeHtml(label)}</span>
            </div>
            ${at ? `<small>${escapeHtml(whenIST(at))}</small>` : ""}
            ${detail ? `<small>${escapeHtml(String(detail).slice(0, 240))}</small>` : ""}
          </div>`;
        };
        const intervalOptions = sel => [[60, "Every hour"], [360, "Every 6 hours"],
          [720, "Every 12 hours"], [1440, "Daily"]]
          .map(([v, l]) => `<option value="${v}"${v === sel ? " selected" : ""}>${l}</option>`).join("");
        return `<div class="autopilot-panel">
          ${quiet}
          <div class="list-item switch-row autopilot-push">
            <span><strong>Push on this device</strong>
            <small>${!supported
              ? "Unsupported here. iOS needs 16.4+ and Add to Home Screen install."
              : pushState && !pushState.configured
                ? "Server push not configured yet (VAPID keys pending)."
                : pushOn ? "On - autopilot alerts can reach this device."
                : "Off - enable it so alerts can reach this device."}</small></span>
          </div>
          <div class="task-actions">
            <button class="primary-btn" id="autopilotEnablePush"
              ${!supported || busy ? "disabled" : ""}>Enable Push</button>
            <button class="quiet-btn" id="autopilotTestPush"
              ${busy ? "disabled" : ""}>Test push</button>
            <button class="quiet-btn" id="autopilotRefresh"
              ${busy ? "disabled" : ""}>Refresh</button>
          </div>
          ${autopilotError ? `<p class="fine">${escapeHtml(autopilotError)}</p>` : ""}
          <h3 class="section-title">Add a job</h3>
          <div class="list">
            <div class="list-item autopilot-card">
              <strong>Daily 8 AM briefing</strong>
              <small>One short morning brief at 8:00 AM IST. Quiet hours end at 07:00 IST, so it never wakes you early.</small>
              <div class="task-actions">
                <button class="primary-btn" id="autopilotPresetBriefing"
                  ${busy ? "disabled" : ""}>Add daily briefing</button>
              </div>
            </div>
            <form id="autopilotWatchForm" class="list-item autopilot-card autopilot-form">
              <strong>Watch URL</strong>
              <small>Checks the page on a schedule. Unchanged pages cost 0 tokens and send no alert.</small>
              <label class="fine">Page URL (https)
                <input name="url" type="url" required maxlength="500"
                  placeholder="https://example.com/notice"></label>
              <label class="fine">Alert me when
                <input name="goal" maxlength="300"
                  placeholder="e.g. a new notice or result appears"></label>
              <label class="fine">Check
                <select name="intervalMinutes">${intervalOptions(360)}</select></label>
              <button class="primary-btn" type="submit" ${busy ? "disabled" : ""}>Watch this URL</button>
            </form>
            <form id="autopilotCustomForm" class="list-item autopilot-card autopilot-form">
              <strong>Custom</strong>
              <small>Describe a read-only check or draft. Sending anything still needs your approval.</small>
              <label class="fine">Title
                <input name="title" required maxlength="120"
                  placeholder="e.g. Internship reply watch"></label>
              <label class="fine">What should NEXUS check or draft?
                <input name="goal" maxlength="500"
                  placeholder="e.g. summarise new data internship posts"></label>
              <label class="fine">Run
                <select name="intervalMinutes">${intervalOptions(1440)}</select></label>
              <button class="primary-btn" type="submit" ${busy ? "disabled" : ""}>Add custom job</button>
            </form>
          </div>
          <h3 class="section-title">Your jobs</h3>
          ${autopilotJobs === null
            ? `<p class="fine">Loading autopilot jobs...</p>`
            : autopilotJobs.length
              ? `<div class="list">${autopilotJobs.map(jobCard).join("")}</div>`
              : `<p class="fine">No autopilot jobs yet. Add a briefing or watcher above.</p>`}
          <h3 class="section-title">Run history</h3>
          ${autopilotRuns === null
            ? `<p class="fine">Loading run history...</p>`
            : autopilotRuns.length
              ? `<div class="list">${autopilotRuns.slice(0, 20).map(runCard).join("")}</div>`
              : `<p class="fine">No runs yet. Unchanged checks will show here as 0 tokens with no alert.</p>`}
        </div>`;
      }
      if (id === "storage") {
        if (!ctx.hasSession())
          return `<p class="fine">Sign in to see chat storage sync state. Chat is never stored on this device.</p>`;
        const c = chatStorage?.counts || {};
        const rowsHtml = chatStorage ? plain([
          ["Synced to Drive", String(c.synced ?? 0)],
          ["Queued / syncing", String((c.queued ?? 0) + (c.syncing ?? 0))],
          ["Not synced", String((c.not_synced ?? 0) + (c.blocked ?? 0))],
          ["Hot cache pruned", String(c.hotPruned ?? 0)],
          ["Hot cache TTL", `${chatStorage.ttlHours ?? 24}h inactive, verified-synced only`],
          ["Backup key", chatStorage.backupKeyConfigured ? "Configured" : "Missing - sync blocked, never plaintext"],
          ["Drive", chatStorage.driveConfigured ? "Configured" : "Not configured - work stays queued"]])
          : `<p class="fine">Loading storage status from the backend...</p>`;
        return rowsHtml + `
          <div class="list-item">
            <strong>Flush hot cache to Drive</strong>
            <small>Processes queued encrypted chat sync now, then evicts
            verified-synced message bodies from D1. Unsynced bodies are never evicted.</small>
            ${flushResult ? `<small>${escapeHtml(flushResult)}</small>` : ""}
            <button class="primary-btn" id="chatFlush">Flush Hot Cache to Drive Now</button>
          </div>`;
      }
      if (id === "privacy") return plain([["Memory", "Visible, editable, removable"],
        ["Secrets", "Never learned or shown"], ["Sensitive screens", "Paused for you"]]);
      if (id === "security") return plain([["Admin session", ctx.hasSession() ? "Live session active" : "Not logged in"],
        ["Approvals", "One-time, scoped"], ["Engine Room", "Separately protected"]])
        + (ctx.hasSession() ? `
        <div class="list-item">
          <strong>Pair another device</strong>
          <small>Scan the QR or type the 6-digit code on the other device. Single-use, expires in 60 seconds.</small>
          ${pairState ? `<div class="pair-qr">${qrSvg(pairState.qrPayload)}
            <div class="pair-code">${escapeHtml(pairState.code)}</div>
            <small>Expires ${escapeHtml(pairState.expiresAt)}</small></div>` : ""}
          <button class="primary-btn" id="pairMint">${pairState ? "Generate new code" : "Show pairing code"}</button>
        </div>
        ${sessionRows.length ? `<div class="list">${sessionRows.map(x => `
          <div class="list-item row between">
            <span><strong>${escapeHtml(x.label || "session")}</strong>
            <small>${x.current ? "This device - " : ""}${x.active ? "active" : "revoked/expired"} - expires ${escapeHtml(String(x.expiresAt || "").slice(0, 10))}</small></span>
            ${x.active && !x.current ? `<button class="quiet-btn" data-revoke-session="${escapeHtml(x.id)}">Revoke</button>` : ""}
          </div>`).join("")}</div>` : ""}` : `
        <form id="pairRedeemForm" class="memory-edit">
          <label class="fine">Pairing code from a signed-in device
          <input id="pairCodeInput" inputmode="numeric" autocomplete="one-time-code"
            maxlength="6" pattern="[0-9]{6}" placeholder="6-digit code"
            value="${escapeHtml(ctx.getPairCode ? ctx.getPairCode() : "")}"></label>
          <label class="fine">Device label
          <input id="pairLabelInput" maxlength="60" placeholder="e.g. My phone"></label>
          <button class="primary-btn" type="submit">Pair this device</button>
        </form>
        <p class="fine">Or log in with the admin token below (fallback).</p>`) + `
        <form id="liveLogin" class="memory-edit">
          <label class="sr" for="adminToken">Admin token</label>
          <input id="adminToken" type="password" autocomplete="current-password"
            placeholder="Admin token (exchanged once, never stored)">
          <button class="primary-btn" type="submit">${ctx.hasSession() ? "Re-login" : "Log in live"}</button>
          ${ctx.hasSession() ? `<button class="quiet-btn" type="button" id="liveLogout">Log out</button>` : ""}
        </form>
        <p class="fine">Same revocable session as the production dashboard. Token stays out of storage.</p>`;
      if (id === "style") {
        if (!ctx.hasSession()) return `<p class="fine">Sign in to inspect your learned style profile. Nothing sample is saved.</p>`;
        const st = styleProfile;
        if (!st) return `<p class="fine">Loading learned style from the backend...</p>`;
        const pct = v => Math.round((v || 0) * 100) + "%";
        return plain([
          ["Messages observed", String(st.userMessages ?? 0)],
          ["Average length", `${st.avgWords ?? 0} words`],
          ["Short messages", pct(st.shortRatio)],
          ["Casual tone", pct(st.casualRatio)],
          ["Hinglish mix", pct(st.hinglishRatio)],
          ["Brevity preference", pct(st.ownerTweaks?.brevityPreference ?? st.brevityPreference)],
          ["Filler aversion", pct(st.ownerTweaks?.fillerAversion ?? st.fillerAversion)],
          ["Regenerates / edits / copies",
            `${st.signals?.regenerate ?? 0} / ${st.signals?.edit ?? 0} / ${st.signals?.copy ?? 0}`],
          ["Reflection", st.reflectionSource || "deterministic"],
          ["Drive sync", st.driveStatus || "pending"]]) +
          (st.block ? `<p class="fine">${escapeHtml(st.block)}</p>` : "") +
          `<form id="styleForm" class="memory-edit">
            <label class="fine">Brevity (0-1)
              <input name="brevityPreference" type="number" min="0" max="1" step="0.05"
                value="${st.ownerTweaks?.brevityPreference ?? st.brevityPreference ?? 0.5}"></label>
            <label class="fine">Filler aversion (0-1)
              <input name="fillerAversion" type="number" min="0" max="1" step="0.05"
                value="${st.ownerTweaks?.fillerAversion ?? st.fillerAversion ?? 0.5}"></label>
            <button class="primary-btn" type="submit">Save style tweaks</button>
            <button class="quiet-btn" type="button" id="styleReset">Reset learned style</button>
          </form>
          <p class="fine">Learned passively, no extra model quota per message. Explicit Core Profile rules and corrections always override inferred style. Drive shows synced only after Drive confirms.</p>`;
      }
      if (id === "teach") {
        if (!ctx.hasSession()) return `<p class="fine">Sign in to inspect golden examples. Nothing sample is saved.</p>`;
        return `<div class="list">${golden.map(g => `
          <div class="list-item"><strong>${escapeHtml(g.prompt)}</strong>
          <small>Ideal: ${escapeHtml(g.idealReply || "-")}</small>
          ${g.failureLesson ? `<small>Lesson: ${escapeHtml(g.failureLesson)}</small>` : ""}
          <small>${escapeHtml(g.source || "manual")} - used ${g.useCount || 0}x - Drive ${escapeHtml(g.driveStatus || goldenDrive)}</small>
          <div class="task-actions">
            <button class="quiet-btn" data-golden-del="${escapeHtml(g.id)}">Delete</button>
          </div></div>`).join("")
          || `<p class="fine">No golden examples yet. Use Teach or Fix on any reply.</p>`}</div>
          <form id="goldenForm" class="memory-edit">
            <label class="fine">Prompt <input name="prompt" maxlength="500" required></label>
            <label class="fine">Ideal reply <input name="idealReply" maxlength="1000" required></label>
            <label class="fine">Lesson <input name="failureLesson" maxlength="300"></label>
            <button class="primary-btn" type="submit">Add golden example</button>
          </form>
          <p class="fine">Golden examples guide replies below explicit Tier-1 rules. Drive shows synced only after Drive confirms.</p>`;
      }
      if (id === "forge") {
        return `<div class="forge-workspace">
          <form id="forgeForm" class="memory-edit">
            <label class="fine">Build app
              <input name="prompt" maxlength="500" required
                placeholder="e.g. habit tracker"></label>
            <button class="primary-btn" type="submit">Forge build</button>
          </form>
          <div class="action-row" role="tablist">
            <button class="quiet-btn" data-forge-tab="preview">Preview</button>
            <button class="quiet-btn" data-forge-tab="files">Files</button>
            <button class="quiet-btn" data-forge-tab="diff">Diff</button>
            <button class="quiet-btn" data-forge-tab="tests">Tests</button>
          </div>
          <div id="forgeOut"><p class="fine">Preview runs in a sandboxed iframe (allow-scripts only). Nothing merges without your approval.</p></div>
        </div>`;
      }
      if (id === "skills") {
        return `<div class="skills-workspace">
          <div class="action-row" role="tablist">
            <button class="quiet-btn" data-skill-tab="installed">Installed</button>
            <button class="quiet-btn" data-skill-tab="catalog">Catalog</button>
            <button class="quiet-btn" data-skill-tab="discover">Discover</button>
          </div>
          <form id="skillForm" class="memory-edit">
            <label class="fine">GitHub skill URL or owner/repo
              <input name="url" maxlength="300" required
                placeholder="obra/superpowers"></label>
            <div class="action-row">
              <button class="quiet-btn" type="submit" name="act" value="inspect">Inspect</button>
              <button class="primary-btn" type="submit" name="act" value="install">Install</button>
              <button class="quiet-btn" type="submit" name="act" value="browse">Browse Repo</button>
            </div>
          </form>
          <div id="skillOut"><p class="fine">Install Core Pack (7 Skills) from Catalog tab. Skills are SHA-pinned and audited; safety rules override skill text.</p></div>
        </div>`;
      }
      if (id === "preferences") return plain(ctx.hasSession()
        ? [["Learned preferences", "See Memory + Engine Room learning"],
           ["Approval first", "Before sending or submitting"],
           ["Daily report", "9:00 AM IST cron"]]
        : [["Short replies", "Sample - sign in for live preferences"],
           ["Approval first", "Sample"], ["Daily report", "Sample"]]);
      // Memory: inspect source and confidence, correct, disable, remove.
      return `<div class="list">${memories.map((m, i) => `
        <div class="list-item memory-row ${m.on ? "" : "is-off"}">
          <div class="row between"><strong>${escapeHtml(m.text)}</strong>
            <span class="status">${m.on ? m.confidence : "Disabled"}</span></div>
          <small>Source: ${escapeHtml(m.source)}${m.liveId ? " - live D1" : " - sample"}</small>
          <div class="task-actions">
            <button class="quiet-btn" data-mem="correct" data-i="${i}">Correct</button>
            <button class="quiet-btn" data-mem="toggle" data-i="${i}">${m.on ? "Disable" : "Enable"}</button>
            <button class="quiet-btn" data-mem="remove" data-i="${i}">Remove</button>
          </div>
          <form class="memory-edit" data-edit="${i}" hidden>
            <label class="sr" for="memEdit${i}">Corrected memory</label>
            <input id="memEdit${i}" value="${escapeHtml(m.text)}">
            <button class="primary-btn" type="submit">Save correction</button>
          </form>
        </div>`).join("") || `<p class="fine">Nothing remembered right now.</p>`}</div>
        <p class="fine">${ctx.hasSession() ? "Corrections, disable and remove save to your NEXUS backend (D1) and apply from the next conversation." : "Sign in to load and edit live memory. Sample rows above are not saved anywhere."}</p>`;
    };
    // Flows: live defs/runs only, RAM state, zero-local. Tick loop while
    // the pane is open; the */15 cron resumes background runs.
    const loadFlows = async () => {
      if (!ctx.hasSession() || flowsBusy) return;
      flowsBusy = "load";
      try {
        flowsData = await ctx.live.flows();
        const runs = await ctx.live.flowRuns().catch(() => ({ runs: [] }));
        if (!flowsRun && runs.runs?.[0]) flowsRun = runs.runs[0];
      } catch (err) { note.text = `Flows failed to load: ${err.message}`; }
      flowsBusy = ""; renderRows();
    };
    const flowTickLoop = async (run) => {
      flowsRun = run; renderRows();
      let ticks = 0;
      while (["running", "queued"].includes(flowsRun.status) && ticks++ < 12) {
        const out = await ctx.live.flowTick(flowsRun.id);
        flowsRun = out.run; renderRows();
      }
      if (flowsRun.status === "waiting_device")
        note.text = "Queued for Laptop (offline) - will run when online. Cron resumes it.";
      else if (flowsRun.status === "waiting_approval")
        note.text = "Approval needed before the next external write.";
      renderRows();
    };
    const bindFlows = () => {
      const form = list.querySelector("#flowCompileForm");
      if (form) form.onsubmit = async e => {
        e.preventDefault();
        const text = form.querySelector("input").value.trim();
        if (!text) return;
        flowsBusy = "compile"; renderRows();
        try { flowsDraft = await ctx.live.flowCompile(text);
          note.text = "Compiled. Review the steps and cost, then save.";
        } catch (err) { note.text = `Compile failed: ${err.message}`; }
        flowsBusy = ""; renderRows();
      };
      list.querySelector("[data-flow-save]")?.addEventListener("click", async () => {
        try { await ctx.live.flowCreate(flowsDraft.flow); flowsDraft = null;
          flowsData = null; note.text = "Flow saved to D1.";
        } catch (err) { note.text = `Save failed: ${err.message}`; }
        renderRows();
      });
      list.querySelector("[data-flow-discard]")?.addEventListener("click", () => {
        flowsDraft = null; renderRows(); });
      list.querySelectorAll("[data-flow-run]").forEach(b => b.onclick = async () => {
        flowsBusy = "run"; renderRows();
        try { const out = await ctx.live.flowRun(b.dataset.flowRun);
          flowsData = null; flowsBusy = "";
          await flowTickLoop(out.run);
        } catch (err) { note.text = `Run failed: ${err.message}`; flowsBusy = ""; renderRows(); }
      });
      list.querySelectorAll("[data-flow-schedule]").forEach(b => b.onclick = async () => {
        const f = (flowsData?.flows || []).find(x => x.id === b.dataset.flowSchedule);
        if (!f) return;
        try { await ctx.live.flowPatch(f.id, { ...f,
            schedule: f.schedule?.enabled ? { ...f.schedule, enabled: false }
              : { enabled: true, intervalMinutes: 1440, urgent: false } });
          flowsData = null; note.text = "Schedule updated (quiet 23:00-07:00 IST).";
        } catch (err) { note.text = `Schedule failed: ${err.message}`; }
        renderRows();
      });
      list.querySelectorAll("[data-flow-delete]").forEach(b => b.onclick = async () => {
        try { await ctx.live.flowDelete(b.dataset.flowDelete); flowsData = null;
          note.text = "Flow deleted.";
        } catch (err) { note.text = `Delete failed: ${err.message}`; }
        renderRows();
      });
      list.querySelector("[data-flow-approve]")?.addEventListener("click", async () => {
        try { const out = await ctx.live.flowApprove(flowsRun.id);
          await flowTickLoop(out.run);
        } catch (err) { note.text = `Approve failed: ${err.message}`; renderRows(); }
      });
      list.querySelector("[data-flow-tick]")?.addEventListener("click", async () => {
        try { const out = await ctx.live.flowTick(flowsRun.id);
          await flowTickLoop(out.run);
        } catch (err) { note.text = `Tick failed: ${err.message}`; renderRows(); }
      });
      list.querySelector("[data-flow-cancel]")?.addEventListener("click", async () => {
        try { const out = await ctx.live.flowCancel(flowsRun.id);
          flowsRun = out.run; note.text = "Run cancelled.";
        } catch (err) { note.text = `Cancel failed: ${err.message}`; }
        renderRows();
      });
      list.querySelectorAll("[data-flow-retry]").forEach(b => b.onclick = async () => {
        try { const out = await ctx.live.flowRetry(flowsRun.id, b.dataset.flowRetry);
          await flowTickLoop(out.run);
        } catch (err) { note.text = `Retry failed: ${err.message}`; renderRows(); }
      });
    };
    const renderRows = () => {
      el.querySelector("#spaceNote").textContent = note.text;
      list.innerHTML = rows.map(([id, title, sub]) => `
        <div class="space-row">
          <button class="space-row-head" data-row="${id}" aria-expanded="${openRow === id}">
            <span><strong>${title}</strong><small>${sub}${ctx.hasSession() ? "" : " - sample"}</small></span>
            <span aria-hidden="true">${icon(openRow === id ? "chevronDown" : "chevronRight", 18)}</span>
          </button>
          ${openRow === id ? `<div class="space-pane">${pane(id)}</div>` : ""}
        </div>`).join("");
      list.querySelectorAll("[data-open-studio]").forEach(b => b.onclick = async () => {
        const studio = await import("./studio/studio-ui.js");
        studio.openStudio(b.dataset.openStudio);
      });
      bindFlows();
      bindAndroidCard(list, ctx.live, androidState, renderRows);
      list.querySelectorAll("[data-row]").forEach(b => b.onclick = () => {
        openRow = openRow === b.dataset.row ? "" : b.dataset.row; renderRows();
      });
      list.querySelectorAll("[data-mem]").forEach(b => b.onclick = async () => {
        const i = Number(b.dataset.i), m = memories[i];
        if (b.dataset.mem === "correct") { list.querySelector(`[data-edit="${i}"]`).hidden = false; return; }
        if (!m.liveId) { note.text = "Sign in first: sample memory is not saved anywhere."; renderRows(); return; }
        try {
          if (b.dataset.mem === "toggle") {
            const r = await ctx.live.updateMemory(m.liveId, { enabled: !m.on });
            m.on = r.saved.enabled !== false;
            note.text = `${m.on ? "Enabled" : "Disabled"} in D1: ${m.text}`;
          }
          if (b.dataset.mem === "remove") {
            await ctx.live.deleteMemory(m.liveId);
            memories.splice(i, 1);
            note.text = `Removed from D1: ${m.text}`;
          }
        } catch (err) { note.text = `Save failed, nothing changed: ${err.message}`; }
        renderRows();
      });
      list.querySelectorAll("[data-edit]").forEach(f => f.onsubmit = async e => {
        e.preventDefault();
        const i = Number(f.dataset.edit), value = f.querySelector("input").value.trim();
        if (!value) return;
        const m = memories[i];
        if (!m.liveId) { note.text = "Sign in first: sample memory is not saved anywhere."; renderRows(); return; }
        try {
          const r = await ctx.live.updateMemory(m.liveId, { text: value, enabled: true });
          memories[i] = { ...m, text: r.saved.text, source: "Corrected by you", confidence: "Explicit", on: true };
          note.text = `Corrected in D1: ${r.saved.text}`;
        } catch (err) { note.text = `Save failed, nothing changed: ${err.message}`; }
        renderRows();
      });
    };
    renderRows();
    // Autopilot: live jobs/runs only, RAM state, zero-local.
    const asRows = (data, key) => Array.isArray(data) ? data
      : Array.isArray(data?.[key]) ? data[key] : [];
    const loadAutopilot = async () => {
      if (!ctx.hasSession()) return;
      const [jobs, runs] = await Promise.allSettled([
        ctx.live.autopilotJobs(), ctx.live.autopilotRuns()]);
      if (jobs.status === "fulfilled") autopilotJobs = asRows(jobs.value, "jobs");
      if (runs.status === "fulfilled") autopilotRuns = asRows(runs.value, "runs");
      autopilotError = jobs.status === "rejected" || runs.status === "rejected"
        ? "Autopilot could not load fully: " +
          (jobs.reason?.message || runs.reason?.message || "backend unavailable")
        : "";
      renderRows();
    };
    const autopilotCreate = async (payload, label) => {
      autopilotBusy = "create"; renderRows();
      try {
        await ctx.live.autopilotCreateJob(payload);
        note.text = `Autopilot job added: ${label}. Quiet hours 23:00-07:00 IST.`;
        autopilotBusy = "";
        await loadAutopilot();
      } catch (err) {
        autopilotBusy = "";
        note.text = `Could not add autopilot job: ${err.message}`;
        renderRows();
      }
    };
    // Artifacts: live list only, RAM state, zero-local.
    const loadArtifacts = async () => {
      if (!ctx.hasSession() || artifactsBusy === "load") return;
      artifactsBusy = "load"; renderRows();
      try {
        const r = await ctx.live.artifacts();
        const rows = asRows(r, "artifacts");
        // Keep any preview text already fetched this session.
        const known = new Map((artifacts || [])
          .filter(a => typeof a.content === "string")
          .map(a => [String(a.id), a.content]));
        artifacts = rows.map(a => known.has(String(a.id))
          && typeof a.content !== "string"
          ? { ...a, content: known.get(String(a.id)) } : a);
        artifactsError = "";
      } catch (err) {
        if (artifacts === null) artifacts = [];
        artifactsError = `Artifacts could not load: ${err.message}`;
      }
      artifactsBusy = ""; renderRows();
    };
    el.addEventListener("click", async e => {
      const btn = e.target.closest?.("[data-artifact-action]");
      if (!btn || btn.disabled) return;
      const action = btn.dataset.artifactAction, id = btn.dataset.id;
      if (action === "refresh") { await loadArtifacts(); return; }
      const item = (artifacts || []).find(a => String(a.id) === String(id));
      if (!item) return;
      const title = item.title || "Untitled artifact";
      if (action === "preview") {
        if (artifactPreviewId === String(id)) {
          artifactPreviewId = ""; renderRows(); return;
        }
        artifactPreviewId = String(id);
        if (typeof item.content !== "string" || !item.content) {
          // List rows carry no body; try the detail route, fail honestly.
          artifactsBusy = "preview"; renderRows();
          try {
            const r = await ctx.live.artifact(id);
            const detail = r.artifact || r;
            if (typeof detail?.content === "string" && detail.content)
              item.content = detail.content;
          } catch { /* preview pane explains text is unavailable */ }
          artifactsBusy = "";
        }
        renderRows(); return;
      }
      if (action === "delete" && typeof confirm === "function"
        && !confirm(`Delete artifact "${title}"? This cannot be undone.`))
        return;
      artifactsBusy = action; renderRows();
      try {
        if (["docx", "xlsx", "slides"].includes(action)) {
          const text = artifactText(item);
          const input = action === "xlsx"
            ? { title, sheets: [{ name: "Sheet1", rows: text
                ? text.split("\n").filter(Boolean)
                    .map(line => line.split(/\t|,/))
                : [[title]] }] }
            : { title, sections: [{ heading: title, body: text || title }] };
          const r = await ctx.live.generateArtifact({ format: action,
            artifactId: id, sourceArtifactId: id, title, content: text, input });
          const made = r.artifact || {};
          artifacts = [{ ...made, id: made.id || `local-${Date.now()}`,
            title: made.title || title, format: made.format || action,
            driveStatus: made.driveStatus || made.drive_status || "pending",
            createdAt: made.createdAt || made.created_at || new Date().toISOString(),
            ...(r.download?.encoding === "text"
              ? { content: r.download.content } : {}) },
            ...(artifacts || [])];
          note.text = downloadArtifact(title, action, r.download)
            ? `Re-exported as ${action.toUpperCase()} and downloaded: ${title}`
            : `Re-exported as ${action.toUpperCase()}: ${title}. ` +
              "No download was returned, so nothing was saved to this device.";
        } else if (action === "pdf") {
          // Print a text-only copy: artifact HTML never runs same-origin.
          let text = artifactText(item);
          if (!text && typeof item.content !== "string") {
            const r = await ctx.live.artifact(id).catch(() => null);
            const detail = r?.artifact || r;
            if (typeof detail?.content === "string") {
              item.content = detail.content;
              text = artifactText(item);
            }
          }
          const doc = `<!doctype html><meta charset="utf-8">` +
            `<title>${escapeHtml(title)}</title>` +
            `<style>body{font:15px/1.6 system-ui,sans-serif;margin:32px;color:#111}` +
            `pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}</style>` +
            `<h1>${escapeHtml(title)}</h1><pre>${escapeHtml(text || title)}</pre>`;
          const url = URL.createObjectURL(
            new Blob([doc], { type: "text/html;charset=utf-8" }));
          // No noopener here: it makes window.open return null, and the
          // print doc is our own escaped text with no scripts.
          const win = window.open(url, "_blank");
          if (win) {
            try { win.opener = null; } catch { /* print still works */ }
            win.addEventListener("load", () => win.print());
            setTimeout(() => URL.revokeObjectURL(url), 60000);
            note.text = `Print view opened for ${title} - choose Save as PDF there.`;
          } else {
            URL.revokeObjectURL(url);
            note.text = "Print view was blocked by the browser. Allow popups for NEXUS, then tap PDF (print) again.";
          }
        } else if (action === "drive") {
          const r = await ctx.live.saveArtifactDrive(id);
          item.driveStatus = r.driveStatus || (r.ok === false ? "failed" : "queued");
          delete item.drive_status;
          note.text = r.ok === false || r.error
            ? `Drive save failed for ${title}: ${r.error || "not queued"}`
            : `Drive save queued for ${title}. It counts as saved only after Drive confirms.`;
        } else if (action === "delete") {
          await ctx.live.deleteArtifact(id);
          artifacts = (artifacts || []).filter(a => String(a.id) !== String(id));
          if (artifactPreviewId === String(id)) artifactPreviewId = "";
          note.text = `Deleted artifact: ${title}`;
        }
      } catch (err) {
        note.text = `Artifact ${action} failed, nothing changed: ${err.message}`;
      }
      artifactsBusy = ""; renderRows();
    });
    el.addEventListener("click", async e => {
      if (e.target.id === "autopilotEnablePush") {
        autopilotBusy = "push"; renderRows();
        try {
          await ctx.enablePush();
          note.text = "Push on for this device. Autopilot alerts can reach you.";
          await loadPushState();
        } catch (err) { note.text = `Enable Push failed: ${err.message}`; }
        autopilotBusy = ""; renderRows(); return;
      }
      if (e.target.id === "autopilotTestPush") {
        autopilotBusy = "test"; renderRows();
        try {
          const r = await ctx.live.pushTest();
          note.text = r.sent ? "Test push sent to your device."
            : "No device accepted the test push yet. Enable Push first.";
        } catch (err) { note.text = `Test push failed: ${err.message}`; }
        autopilotBusy = ""; renderRows(); return;
      }
      if (e.target.id === "autopilotRefresh") { await loadAutopilot(); return; }
      if (e.target.id === "autopilotPresetBriefing") {
        await autopilotCreate({ kind: "briefing", title: "Daily 8 AM briefing",
          goal: "Short morning briefing: today's priorities, anything waiting " +
            "for approval, and only real changes since yesterday.",
          intervalMinutes: 1440, scheduleTimeIST: "08:00",
          timezone: "Asia/Kolkata", enabled: true }, "Daily 8 AM briefing");
        return;
      }
      const actBtn = e.target.closest?.("[data-autopilot-action]");
      if (!actBtn) return;
      const { autopilotAction: action, id } = actBtn.dataset;
      const job = (autopilotJobs || []).find(j => String(j.id) === String(id));
      if (action === "delete" && typeof confirm === "function"
        && !confirm(`Delete autopilot job "${job?.title || id}"? Run history stays.`))
        return;
      autopilotBusy = action; renderRows();
      try {
        if (action === "pause" || action === "resume") {
          await ctx.live.autopilotUpdateJob(id, { enabled: action === "resume" });
          note.text = `${action === "resume" ? "Resumed" : "Paused"}: ${job?.title || "job"}.`;
        } else if (action === "run") {
          const r = await ctx.live.autopilotRunJob(id);
          const run = r.run || r;
          note.text = run.changed === false
            ? `Ran now: unchanged, 0 tokens, no alert sent.`
            : run.alerted || run.notified
              ? "Ran now: change found, alert sent."
              : "Ran now. See run history below.";
        } else if (action === "delete") {
          await ctx.live.autopilotDeleteJob(id);
          note.text = `Deleted autopilot job: ${job?.title || id}.`;
        }
        autopilotBusy = "";
        await loadAutopilot();
      } catch (err) {
        autopilotBusy = "";
        note.text = `Autopilot ${action} failed: ${err.message}`;
        renderRows();
      }
    });
    el.addEventListener("submit", async e => {
      if (e.target.id === "autopilotWatchForm") {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(e.target).entries());
        let host = "page";
        try { host = new URL(data.url).hostname; } catch { /* server validates */ }
        await autopilotCreate({ kind: "watcher", title: `Watch ${host}`,
          url: String(data.url || "").trim(),
          goal: String(data.goal || "").trim(),
          intervalMinutes: Number(data.intervalMinutes) || 360, enabled: true },
          `Watch ${host}`);
        return;
      }
      if (e.target.id === "autopilotCustomForm") {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(e.target).entries());
        await autopilotCreate({ kind: "custom",
          title: String(data.title || "").trim(),
          goal: String(data.goal || "").trim(),
          intervalMinutes: Number(data.intervalMinutes) || 1440, enabled: true },
          String(data.title || "Custom job").trim());
      }
    });
    el.addEventListener("click", async e => {
      const del = e.target.closest?.("[data-golden-del]");
      if (!del) return;
      try { await ctx.live.deleteGolden(del.dataset.goldenDel);
        golden = golden.filter(g => g.id !== del.dataset.goldenDel);
        note.text = "Golden example deleted.";
      } catch (err) { note.text = `Delete failed: ${err.message}`; }
      renderRows();
    });
    // Delegated so the login form works whenever the Security row opens.
    el.addEventListener("submit", async e => {
      if (e.target.id === "goldenForm") {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(e.target).entries());
        try {
          const r = await ctx.live.saveGolden({ ...data, source: "manual" });
          golden = [r.saved, ...golden];
          note.text = "Golden example saved. Drive sync queued.";
        } catch (err) { note.text = `Save failed: ${err.message}`; }
        renderRows(); return;
      }
      if (e.target.id === "forgeForm") {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(e.target).entries());
        const out = el.querySelector("#forgeOut");
        if (out) out.innerHTML = `<p class="fine">Forging...</p>`;
        try {
          const r = await ctx.live.forgeGenerate(data.prompt);
          if (out) out.innerHTML =
            `<iframe title="Forge preview" sandbox="allow-scripts"
              style="width:100%;height:320px;border:0" srcdoc="${escapeHtml(r.previewHtml)}"></iframe>
             <p class="fine">Files: ${r.files.map(f => escapeHtml(f.name)).join(", ")}</p>
             <p class="fine">Tests: ${r.hook.ok ? "stop-hook passed" : escapeHtml(r.hook.failures.join("; "))}</p>
             <p class="fine">Approval: ${escapeHtml(r.approval.note)} Actions: ${r.approval.actions.join(" / ")}</p>`;
        } catch (err) {
          if (out) out.innerHTML = `<p class="fine">Forge failed: ${escapeHtml(err.message)}</p>`;
        }
        return;
      }
      if (e.target.id === "skillForm") {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(e.target).entries());
        const act = e.submitter?.value || "inspect";
        const out = el.querySelector("#skillOut");
        if (out) out.innerHTML = `<p class="fine">Working...</p>`;
        try {
          if (act === "browse") {
            const r = await ctx.live.skillBrowse(data.url);
            if (out) out.innerHTML = `<p class="fine">${escapeHtml(r.repo)} @ ${escapeHtml(r.commitSha.slice(0, 12))} - ${r.skills.length} skills</p>` +
              r.skills.map(x => `<label class="fine"><input type="checkbox" data-skill-url="${escapeHtml(x.url)}"> ${escapeHtml(x.path)}</label>`).join("<br>") +
              `<div class="action-row"><button class="primary-btn" id="skillInstallSelected">Install selected</button></div>`;
          } else if (act === "install") {
            const r = await ctx.live.skillInstall([data.url]);
            if (out) out.innerHTML = `<p class="fine">${escapeHtml(JSON.stringify(r.results.map(x => x.ok ? "installed " + (x.skill?.slug || "") : x.error)))}</p>`;
          } else {
            const r = await ctx.live.skillInspect(data.url);
            const p = r.preview;
            if (out) out.innerHTML = `<div class="list-item"><strong>${escapeHtml(p.name)}</strong>
              <small>${escapeHtml(p.description)}</small>
              <small>SHA ${escapeHtml(p.commitSha.slice(0, 12))} - audit ${escapeHtml(p.audit.status)}</small></div>`;
          }
        } catch (err) {
          if (out) out.innerHTML = `<p class="fine">Failed: ${escapeHtml(err.message)}</p>`;
        }
        return;
      }
      if (e.target.id === "styleForm") {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(e.target).entries());
        try {
          styleProfile = (await ctx.live.saveStyleProfile({
            brevityPreference: Number(data.brevityPreference),
            fillerAversion: Number(data.fillerAversion) })).style;
          note.text = "Style tweaks saved to D1.";
        } catch (err) { note.text = `Save failed, nothing changed: ${err.message}`; }
        renderRows(); return;
      }
      if (e.target.id === "profileForm" || e.target.id === "entityForm") {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(e.target).entries());
        try {
          if (e.target.id === "profileForm") {
            profile = (await ctx.live.saveProfile(data)).profile;
            note.text = "Core profile saved to D1.";
          } else {
            const r = await ctx.live.saveEntity(data);
            entities = [r.entity, ...entities];
            note.text = `Entity saved: ${r.entity.name}`;
          }
        } catch (err) { note.text = `Save failed, nothing changed: ${err.message}`; }
        renderRows(); return;
      }
      if (e.target.id === "pairRedeemForm") {
        e.preventDefault();
        const code = el.querySelector("#pairCodeInput").value.trim();
        const label = el.querySelector("#pairLabelInput").value.trim();
        try {
          await ctx.pairRedeem(code, label || undefined);
          ctx.clearPairCode?.();
          ctx.onSessionChanged?.(true);
          note.text = "Paired. This device has its own revocable session.";
          loadLiveMemory(); loadPushState();
        } catch (err) { note.text = `Pairing failed: ${err.message}`; }
        renderRows(); return;
      }
      if (e.target.id !== "liveLogin") return;
      e.preventDefault();
      const input = el.querySelector("#adminToken");
      try {
        await ctx.login(input.value.trim());
        input.value = "";
        ctx.onSessionChanged?.(true);
        note.text = "Logged in. Live data is on.";
        loadLiveMemory();
      } catch (err) { note.text = `Login failed: ${err.message}`; }
      renderRows();
    });
    el.addEventListener("click", async e => {
      if (e.target.id === "styleReset") {
        try {
          styleProfile = (await ctx.live.saveStyleProfile({ reset: true })).style;
          note.text = "Learned style reset. It will re-learn from new messages.";
        } catch (err) { note.text = `Reset failed: ${err.message}`; }
        renderRows(); return;
      }
      if (e.target.id === "extPairMint") {
        if (!ctx.hasSession()) {
          extPairError = "Sign in first, then mint the token.";
          renderRows(); return;
        }
        extPairBusy = true; extPairError = ""; renderRows();
        try {
          const r = await ctx.live.pairChromeExtension();
          if (!r?.deviceToken) throw new Error("server returned no token");
          extToken = String(r.deviceToken); // RAM only, never persisted
          note.text = "Device token ready below - copy it now, it is shown once.";
        } catch (err) {
          extToken = "";
          extPairError = err.status === 401
            ? "Session expired (401). Sign in again, then mint the token."
            : `Could not mint token: ${err.message}`;
        }
        extPairBusy = false; renderRows(); return;
      }
      if (e.target.id === "extTokenCopy") {
        const field = el.querySelector("#extTokenField");
        try {
          await navigator.clipboard.writeText(extToken);
          note.text = "Token copied. Paste it in the extension popup token box.";
        } catch {
          field?.select();
          note.text = "Copy blocked by the browser - token selected, press Ctrl+C.";
        }
        renderRows(); return;
      }
      if (e.target.id === "extTokenHide") {
        extToken = ""; note.text = "Token hidden. Mint a new one if you still need it.";
        renderRows(); return;
      }
      if (e.target.id === "pushToggle") {
        try {
          if (pushState?.thisDevice) { await ctx.disablePush(); note.text = "Notifications off on this device."; }
          else { await ctx.enablePush(); note.text = "Notifications on for this device."; }
          await loadPushState();
        } catch (err) { note.text = `Notifications: ${err.message}`; }
        renderRows(); return;
      }
      if (e.target.id === "pushTest") {
        try { const r = await ctx.live.pushTest();
          note.text = r.sent ? "Test notification sent." : "No device accepted the test yet.";
        } catch (err) { note.text = `Test failed: ${err.message}`; }
        renderRows(); return;
      }
      if (e.target.id === "pairMint") {
        try { pairState = await ctx.live.pairCode();
          note.text = "Pairing code ready - it expires in 60 seconds.";
          setTimeout(() => { pairState = null; renderRows(); }, 61_000);
        } catch (err) { note.text = `Pairing failed: ${err.message}`; }
        renderRows(); return;
      }
      const revokeId = e.target.dataset?.revokeSession;
      if (revokeId) {
        try { await ctx.live.revokeSession(revokeId);
          sessionRows = sessionRows.map(x => x.id === revokeId ? { ...x, active: false } : x);
          note.text = "Session revoked.";
        } catch (err) { note.text = `Revoke failed: ${err.message}`; }
        renderRows(); return;
      }
      const pb = e.target.closest?.("[data-proposal]");
      if (pb) {
        try {
          await ctx.live.decideProposal(pb.dataset.id, pb.dataset.proposal);
          proposals = proposals.map(x => x.id === pb.dataset.id
            ? { ...x, status: pb.dataset.proposal } : x);
          note.text = pb.dataset.proposal === "accepted"
            ? "Proposal accepted and saved to memory." : "Proposal rejected. Nothing saved.";
        } catch (err) { note.text = `Decision failed: ${err.message}`; }
        renderRows(); return;
      }
      if (e.target.id === "chatFlush") {
        e.target.disabled = true;
        try {
          const r = await ctx.live.chatStorageFlush();
          flushResult = `Processed ${r.processed ?? 0}, synced ${r.synced ?? 0}, ` +
            `evicted ${r.evicted ?? 0}, still queued ${r.stillQueued ?? 0}` +
            (r.deferred ? ` - deferred: ${r.reason || "Drive unavailable"}` : "") + ".";
          chatStorage = await ctx.live.chatStorageStatus().catch(() => chatStorage);
          ctx.onSessionChanged?.(true);
        } catch (err) { flushResult = `Flush failed: ${err.message}`; }
        renderRows(); return;
      }
      if (e.target.id !== "liveLogout") return;
      await ctx.logout();
      ctx.onSessionChanged?.(false);
      note.text = "Logged out. Session revoked. Chat cleared from this device.";
      renderRows();
    });
    const loadPushState = async () => {
      if (!ctx.hasSession()) return;
      try {
        const [status, endpoint, sess] = await Promise.all([
          ctx.live.pushStatus(), ctx.currentPushEndpoint().catch(() => null),
          ctx.live.sessions().catch(() => null)]);
        const mine = endpoint
          ? await ctx.live.pushThisDevice(endpoint).catch(() => null) : null;
        pushState = { ...status, thisDevice: Boolean(mine?.thisDevice) };
        if (sess?.sessions) sessionRows = sess.sessions;
      } catch { /* honest unknown: toggle shows server state on retry */ }
      renderRows();
    };
    const loadLiveMemory = () => {
      if (!ctx.hasSession()) return;
      loadPushState();
      loadAutopilot();
      ctx.live.chatStorageStatus().then(st => { chatStorage = st; renderRows(); })
        .catch(() => {});
      Promise.allSettled([ctx.live.profile(), ctx.live.proposals(), ctx.live.entities(),
        ctx.live.styleProfile(), ctx.live.golden()])
        .then(([pr, pp, en, st, gd]) => {
          if (st.status === "fulfilled") styleProfile = st.value.style;
          if (pr.status === "fulfilled") profile = pr.value.profile;
          if (pp.status === "fulfilled") proposals = pp.value.proposals || [];
          if (en.status === "fulfilled") entities = en.value.entities || [];
          if (gd?.status === "fulfilled") { golden = gd.value.examples || [];
            goldenDrive = gd.value.driveStatus || "pending"; }
          renderRows();
        });
      ctx.live.memory("").then(rows => {
        const list = Array.isArray(rows) ? rows : rows.results || rows.memory || [];
        memories = list.slice(0, 50).map(m => ({
          text: m.text || m.content || String(m), source: m.tags || "Live backend",
          confidence: "Saved", on: m.enabled !== false, liveId: m.id }));
        note.text = list.length ? "Live memory from your NEXUS backend (D1)."
          : "No live memory saved yet. Nothing is shown as sample while signed in.";
        renderRows();
      }).catch(err => { note.text = `Live memory failed to load: ${err.message}`; renderRows(); });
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
    ["routing", "Model routing", "Task-aware selection, fallback and evidence"],
    ["quotas", "Quotas", "Free limits, observed usage and reset countdowns"]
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
    ["usage", "Usage & Quotas", "Live token usage and free-quota telemetry"],
    ["optimization", "Optimization", "Latency waterfall and token efficiency"],
    ["learning", "Adaptive learning", "Preferences, corrections and approvals"]
  ]],
  ["Infrastructure", [
    ["infra", "Infrastructure", "Worker, D1, Drive backup and devices"],
    ["android", "Android Companion", "Phone driver, pairing, protected apps, execution mode"],
    ["security", "Security", "Sessions, permissions and step-up rules", true],
    ["audit", "Audit log", "Who did what, with evidence", true],
    ["emergency", "Emergency controls", "Stop execution without losing state", true]
  ]]
];
const ENGINE_ROWS = {
  overview: [["Companion", "Loading live telemetry"], ["Operating cost", "Rs 0"], ["Needs attention", "Unknown until loaded"]],
  future: [["Voice companion", "Future - not built"], ["Android companion app", "Built - pair in Android Companion"],
    ["More free providers", "Deferred by user"], ["Cloud browser capacity", "Optional, never a dependency"],
    ["Production companion UI", "After prototype approval"]],
  providers: [["Gemini", "Connected - free"], ["Groq", "Connected - free"],
    ["Waterfall", "Connected - free-smart"], ["DreamPrompting", "Disabled - repeated 429"]],
  history: [["Observed usage", "Loading live provider history"], ["Cooldowns", "Respected, never paid fallback"]],
  routing: [["Simple tasks", "Cheap-fast models"], ["Complex tasks", "Strongest verified model"],
    ["Fallback", "429 cooldown, context preserved"], ["Evidence", "5+ samples before adjustment"]],
  workflows: [["Gmail read-only search", "Verified"], ["Drive backup + restore", "Verified"],
    ["Provider onboarding", "Paused"], ["Verified task to skill", "Evidence required"]],
  tools: [["http_read", "Public HTTPS only"], ["Browser jobs", "Approval-gated"],
    ["Memory search", "Private, scoped"], ["Shell", "Never available"]],
  scheduling: [["Daily report", "9:00 AM IST"], ["Stale task recovery", "Checkpoint, no replay"],
    ["Offline device queue", "Resumes on reconnect"], ["Retry budgets", "Exhausted becomes blocked"]],
  dev: [["Tests / CI", "Unknown here - not queried from the Worker"], ["GitHub CI", "Syntax, secret scan, tests"],
    ["Deployment", "Controlled, approval first"], ["Rollback", "Revert or Cloudflare rollback"]],
  improvement: [["Daily journal", "Recording"], ["Recurring failures", "Evidence only"],
    ["Time saved", "Measured vs estimated, labelled"], ["Safe optimisation", "Low risk auto, rest approval"]],
  learning: [["Corrections", "Latest explicit wins"], ["Approvals", "One-time, scoped"],
    ["Rejections", "Remembered"], ["Secrets", "Never learned or stored"]],
  android: [["Android Companion", "Loading live status"]],
  infra: [["Cloudflare Worker", "Free plan, Rs 0"], ["D1 database", "Bound, persistent"],
    ["Drive backup", "Encrypted, restore tested"], ["Chrome extension", "v1.4.1 paired"]],
  security: [["Admin session", "Revocable, hash-only storage"], ["Step-up", "Required for security actions"],
    ["Device tokens", "Hashed, revocable"], ["Secrets", "Worker secrets only, never shown"]],
  audit: [["Audit log", "Loading live events"]],
  emergency: [["Emergency stop", "Pauses execution, keeps checkpoints"],
    ["Revoke sessions", "Step-up required"], ["Lock Engine Room", "Immediate"],
    ["Disable provider", "Routing only, secret kept"]]
};
const engineModule = id => ENGINE_GROUPS.flatMap(([, items]) => items).find(item => item[0] === id);

registerWorkspace({
  id: "engine", label: "Engine Room", defaultMode: "full",
  description: "Separately authenticated operations interface",
  render(el, ctx) {
    // Real auth: Engine Room requires the revocable admin session.
    // The server enforces it on every /api/* call; this gate only
    // avoids showing controls that would fail. No prototype unlock.
    if (ctx.sessionState?.() === "checking" || ctx.sessionState?.() === "unknown") {
      const unknown = ctx.sessionState() === "unknown";
      el.innerHTML = `<div class="workspace engine-gate">
        <div class="gate-card" role="status" aria-live="polite">
          <span class="gate-lock" aria-hidden="true">${icon("lock", 26)}</span>
          <p class="eyebrow">Protected</p>
          <h1>Engine Room</h1>
          <p class="lede">${unknown
            ? "Session could not be verified yet. NEXUS will not ask for your admin token until the live session check answers."
            : "Checking your live NEXUS session..."}</p>
          ${unknown ? `<button class="primary-btn" id="engineSessionRetry" type="button">Retry session check</button>` : ""}
        </div>
      </div>`;
      el.querySelector("#engineSessionRetry")?.addEventListener("click",
        () => ctx.probeSession?.());
      return;
    }
    if (!ctx.hasSession()) {
      el.innerHTML = `<div class="workspace engine-gate">
        <div class="gate-card">
          <span class="gate-lock" aria-hidden="true">${icon("lock", 26)}</span>
          <p class="eyebrow">Protected</p>
          <h1>Engine Room</h1>
          <p class="lede">Providers, routing, workflows and infrastructure live here, behind your NEXUS admin session.</p>
          <form id="engineLogin" class="memory-edit">
            <label class="sr" for="engineToken">Admin token</label>
            <input id="engineToken" type="password" autocomplete="current-password"
              placeholder="Admin token (exchanged once, never stored)">
            <button class="primary-btn" type="submit">Sign in</button>
          </form>
          <p class="fine" id="engineLoginNote" aria-live="polite">Same revocable session as the dashboard. Provider API keys stay in Worker secrets and are never shown here.</p>
          <div class="action-row">
            <button class="quiet-btn" data-open="memory">Back to My space</button>
          </div>
        </div>
      </div>`;
      el.querySelector("#engineLogin").onsubmit = async e => {
        e.preventDefault();
        const input = el.querySelector("#engineToken");
        try {
          await ctx.login(input.value.trim());
          input.value = "";
          ctx.onSessionChanged?.(true);
          ctx.open("engine");
        } catch (err) {
          el.querySelector("#engineLoginNote").textContent = `Sign in failed: ${err.message}`;
        }
      };
      ctx.bindControls(el);
      el.querySelector("#engineToken")?.focus();
      return;
    }
    let theme = "light"; // RAM only, zero-local
    let stopped = false;
    let routerData = null; // live /api/router/settings payload
    const androidState = { status: null, pair: null, busy: false, error: "" };
    let telemetry = null; // live /api/engine/telemetry payload
    el.innerHTML = `<div class="workspace engine" data-theme="${theme}">
      ${head("Engine Room", "Operations", "Live provider, routing and infrastructure controls. Rs 0 guard always on.", "Authenticated session", "is-done", ctx.hasSession())}
      <div class="engine-layout">
        <nav class="engine-nav" aria-label="Engine Room sections">
          ${ENGINE_GROUPS.map(([group, items]) => `
            <p class="engine-group">${group}</p>
            ${items.map(([id, label, , sensitive]) =>
              `<button data-section="${id}">${label}${sensitive ? ` ${icon("lock", 13)}` : ""}</button>`).join("")}`).join("")}
        </nav>
        <section class="engine-pane" id="enginePane" aria-live="polite"></section>
      </div>
      ${controls(ctx, `<button class="quiet-btn" id="engineTheme" aria-pressed="${theme === "dark"}">${theme === "dark" ? "Light" : "Dark"} Engine Room</button>
        <button class="quiet-btn" id="lockEngine">Sign out</button>
        <button class="quiet-btn" data-open="memory">My space</button>`)}
    </div>`;
    const root = el.querySelector(".engine");
    const pane = el.querySelector("#enginePane");
    const rowsHtml = rows => `<div class="list">${rows.map(([name, state]) => `
      <div class="list-item row between"><strong>${escapeHtml(name)}</strong><span class="status">${escapeHtml(state)}</span></div>`).join("")}</div>`;

    const quotaMeter = p => {
      const used = p.quotaLimit?.unit === "tokens" ? p.usage.tokensEst : p.usage.requests;
      if (!p.quotaLimit) return `<small class="fine">Quota: ${escapeHtml(p.quota)} Reset: ${escapeHtml(p.quotaReset)}. Remaining unknown - not invented.</small>`;
      const pct = Math.min(100, Math.round(used / p.quotaLimit.limit * 100));
      return `<div class="quota-meter" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"
          aria-label="${escapeHtml(p.id)} quota used">
          <span style="width:${pct}%"></span></div>
        <small class="fine">${used.toLocaleString("en-IN")} / ${p.quotaLimit.limit.toLocaleString("en-IN")} ${p.quotaLimit.unit} this ${p.quotaLimit.window} (observed usage, estimate) · resets ${escapeHtml(p.quotaReset)}${quotaResetIn(p.quotaReset) ? ` (in about ${quotaResetIn(p.quotaReset)})` : ""}</small>`;
    };
    const statusDot = p => p.disabled || p.ownerDisabled ? "is-off"
      : p.health === "cooldown" ? "is-cooldown" : p.keyConfigured ? "is-ok" : "is-off";
    const statusLabel = p => p.disabled ? "Disabled (provider)"
      : p.ownerDisabled ? "Disabled by you"
      : p.health === "cooldown" ? "Rate-limited / cooldown"
      : p.keyConfigured ? "Healthy" : "Not connected";

    const renderProviders = () => {
      if (!routerData) { pane.innerHTML = `<h2>Provider management</h2><p class="lede">Loading live providers...</p>`; return; }
      pane.innerHTML = `<h2>Provider management</h2>
        <p class="lede">Enable, disable and test verified-free providers. Keys live only in Worker secrets - never entered or shown in the browser.</p>
        <div class="list">${routerData.providers.map(p => `
          <article class="list-item provider-card" data-provider="${escapeHtml(p.id)}">
            <div class="row between">
              <strong><span class="status-dot ${statusDot(p)}" aria-hidden="true"></span>${escapeHtml(p.id)}</strong>
              <span class="status">${statusLabel(p)}</span>
            </div>
            <small>${p.modelCount} free models · ${p.usage.requests} requests · ${p.usage.rateLimited} rate-limited · ${p.usage.errors} errors (observed)</small>
            ${quotaMeter(p)}
            <div class="task-actions">
              <label class="switch-inline"><input type="checkbox" data-toggle-provider="${escapeHtml(p.id)}"
                ${p.ownerDisabled ? "" : "checked"} ${p.disabled ? "disabled" : ""}
                aria-label="Enable ${escapeHtml(p.id)}"> Enabled</label>
              <button class="quiet-btn" data-test-provider="${escapeHtml(p.id)}"
                ${p.disabled || !p.models.length ? "disabled" : ""}>Test connection</button>
              <span class="fine" data-test-result="${escapeHtml(p.id)}" aria-live="polite"></span>
            </div>
            <label class="fine">API key <input type="password" disabled value="••••••••"
              aria-label="${escapeHtml(p.id)} API key (stored in Worker secrets)"
              title="Keys are stored only as Worker secrets"> <span>Worker secret only</span></label>
          </article>`).join("")}</div>`;
      pane.querySelectorAll("[data-toggle-provider]").forEach(input => input.onchange = async () => {
        const id = input.dataset.toggleProvider;
        const disabled = new Set(routerData.settings.disabled);
        if (input.checked) disabled.delete(id); else disabled.add(id);
        try {
          const saved = await ctx.live.saveRouterSettings(
            { ...routerData.settings, disabled: [...disabled] });
          routerData.settings = saved.settings;
          const p = routerData.providers.find(x => x.id === id);
          if (p) p.ownerDisabled = !input.checked;
          ctx.toast(`${id} ${input.checked ? "enabled" : "disabled"} for routing.`);
          renderProviders();
        } catch (e) { input.checked = !input.checked; ctx.toast(`Save failed: ${e.message}`); }
      });
      pane.querySelectorAll("[data-test-provider]").forEach(btn => btn.onclick = async () => {
        const id = btn.dataset.testProvider;
        const p = routerData.providers.find(x => x.id === id);
        const out = pane.querySelector(`[data-test-result="${id}"]`);
        btn.disabled = true; out.textContent = "Testing one free model...";
        try {
          const r = await ctx.live.testProvider(id, p.models[0].model);
          out.textContent = r.ok ? `OK · ${r.latencyMs}ms · ${r.servedModel || r.model}`
            : `Failed: ${r.error || "unknown"}`;
        } catch (e) { out.textContent = `Failed: ${e.message}`; }
        btn.disabled = false;
      });
    };

    const renderRouting = () => {
      if (!routerData) { pane.innerHTML = `<h2>Model routing</h2><p class="lede">Loading routing settings...</p>`; return; }
      const enabled = routerData.providers.filter(p => !p.disabled && !p.ownerDisabled).map(p => p.id);
      const laneList = lane => {
        const order = [...(routerData.settings.order[lane] || []).filter(id => enabled.includes(id)),
          ...enabled.filter(id => !(routerData.settings.order[lane] || []).includes(id))];
        return `<h3 class="section-title">${lane === "simple" ? "Simple tasks" : lane === "complex" ? "Complex tasks" : "Fallback"} priority</h3>
          <ol class="fallback-chain" data-lane="${lane}">
            ${order.map(id => `<li draggable="true" data-provider="${escapeHtml(id)}">
              <span class="grip" aria-hidden="true">${icon("grip",16)}</span> ${escapeHtml(id)}</li>`).join("")}
          </ol>`;
      };
      pane.innerHTML = `<h2>Model routing</h2>
        <p class="lede">Drag to reorder provider priority per lane. Cooldown, key and zero-cost gates always win over this order. Auto routing still picks by task capability first.</p>
        ${laneList("simple")}${laneList("complex")}${laneList("fallback")}
        <p class="fine" id="routingNote" aria-live="polite"></p>`;
      pane.querySelectorAll(".fallback-chain").forEach(list => {
        let dragged = null;
        list.querySelectorAll("li").forEach(li => {
          li.addEventListener("dragstart", () => { dragged = li; li.classList.add("is-dragging"); });
          li.addEventListener("dragend", async () => {
            li.classList.remove("is-dragging");
            const lane = list.dataset.lane;
            const order = [...list.querySelectorAll("li")].map(x => x.dataset.provider);
            try {
              const saved = await ctx.live.saveRouterSettings({ ...routerData.settings,
                order: { ...routerData.settings.order, [lane]: order } });
              routerData.settings = saved.settings;
              pane.querySelector("#routingNote").textContent = `${lane} priority saved.`;
            } catch (e) {
              pane.querySelector("#routingNote").textContent = `Save failed: ${e.message}`;
            }
          });
          li.addEventListener("dragover", e => {
            e.preventDefault();
            if (!dragged || dragged === li) return;
            const rect = li.getBoundingClientRect();
            list.insertBefore(dragged, e.clientY < rect.top + rect.height / 2 ? li : li.nextSibling);
          });
        });
      });
    };

    const renderHistory = () => {
      if (!routerData) { pane.innerHTML = `<h2>Provider history</h2><p class="lede">Loading observed usage...</p>`; return; }
      const rows = routerData.providers.flatMap(p => p.models
        .filter(m => m.usage.requests > 0)
        .map(m => [p.id, m]));
      pane.innerHTML = `<h2>Provider history</h2>
        <p class="lede">Observed usage from the router (estimates labelled). Unknown quotas stay unknown.</p>
        ${rows.length ? `<div class="md-table"><table><thead><tr>
          <th>Provider</th><th>Model</th><th>Requests</th><th>OK</th><th>429</th><th>Avg latency</th><th>State</th></tr></thead>
          <tbody>${rows.map(([pid, m]) => `<tr><td>${escapeHtml(pid)}</td><td>${escapeHtml(m.model)}</td>
            <td>${m.usage.requests}</td><td>${m.usage.success}</td><td>${m.usage.rateLimited}</td>
            <td>${m.usage.avgLatencyMs != null ? m.usage.avgLatencyMs + "ms" : "-"}</td>
            <td>${m.cooldown ? "Cooldown until " + escapeHtml(m.cooldownUntil || "") : "Ready"}</td></tr>`).join("")}</tbody></table></div>`
        : `<p class="fine">No provider calls observed in this isolate yet.</p>`}`;
    };

    const renderQuotas = () => {
      if (!routerData) { pane.innerHTML = `<h2>Quotas</h2><p class="lede">Loading live quota data...</p>`; return; }
      pane.innerHTML = `<h2>Quotas</h2>
        <p class="lede">Verified free limits only. Remaining is observed usage against the documented limit (estimate); unknown quotas stay unknown. Nothing here can bill you.</p>
        <div class="list">${routerData.providers.map(p => {
          const countdown = quotaResetIn(p.quotaReset);
          return `<article class="list-item provider-card">
            <div class="row between"><strong><span class="status-dot ${statusDot(p)}" aria-hidden="true"></span>${escapeHtml(p.id)}</strong>
            <span class="status">${statusLabel(p)}</span></div>
            ${quotaMeter(p)}
            <small class="fine">Resets: ${escapeHtml(p.quotaReset)}${countdown ? ` - in about ${countdown}` : ""}</small>
          </article>`; }).join("")}</div>`;
    };
    let promptCandidates = null;
    const renderImprovement = () => {
      pane.innerHTML = `<h2>Continuous improvement</h2>
        <p class="lede">Prompt optimizer replays golden examples and stages only strictly higher-scoring candidates. Nothing auto-promotes; you approve.</p>
        ${rowsHtml(ENGINE_ROWS.improvement || [])}
        <div class="action-row">
          <button class="primary-btn" id="optimizePrompt">Run prompt optimizer</button>
          <span class="fine" id="optimizeNote" aria-live="polite"></span>
        </div>
        <div class="list">${(promptCandidates || []).map(c => `
          <div class="list-item"><strong>${escapeHtml(c.mutation || "candidate")}</strong>
          <small>Status ${escapeHtml(c.status)} - score ${c.candidateScore} vs baseline ${c.baselineScore} - eval ${c.evalCount} - judge ${escapeHtml(c.judge || "deterministic")}</small>
          <small>${escapeHtml((c.critiques || []).join(" "))}</small>
          ${(c.diff || []).length ? `<small class="fine">Diff vs baseline:<br>${c.diff.map(l => "+ " + escapeHtml(l)).join("<br>")}</small>` : ""}
          ${c.status === "staged" ? `<div class="task-actions">
            <button class="primary-btn" data-cand-approve="${escapeHtml(c.id)}">Approve / Promote</button>
            <button class="quiet-btn" data-cand-reject="${escapeHtml(c.id)}">Reject</button>
          </div>` : ""}
          </div>`).join("") || `<p class="fine">No prompt candidates yet.</p>`}</div>`;
      pane.querySelector("#optimizePrompt").onclick = async () => {
        const note = pane.querySelector("#optimizeNote");
        note.textContent = "Replaying golden examples...";
        try {
          const r = await ctx.live.optimizePrompt();
          promptCandidates = r.candidates;
          note.textContent = `Done. ${r.candidates.filter(c => c.status === "staged").length} staged, none auto-promoted.`;
          renderImprovement();
        } catch (e) { note.textContent = "Failed: " + e.message; }
      };
      pane.querySelectorAll("[data-cand-approve],[data-cand-reject]")
        .forEach(b => b.onclick = async () => {
          const id = b.dataset.candApprove || b.dataset.candReject;
          const action = b.dataset.candApprove ? "approve" : "reject";
          try {
            await ctx.live.decidePromptCandidate(id, action);
            promptCandidates = (await ctx.live.promptCandidates()).candidates;
            ctx.toast(action === "approve" ? "Prompt promoted." : "Candidate rejected.");
          } catch (e) { ctx.toast("Failed: " + e.message); }
          renderImprovement();
        });
      if (promptCandidates === null)
        ctx.live.promptCandidates()
          .then(r => { promptCandidates = r.candidates; renderImprovement(); })
          .catch(() => { promptCandidates = []; });
    };
    let usageRange = "today", usageData = null;
    const renderUsage = () => {
      const d = usageData;
      const cards = d ? [["Total Tokens", d.totalTokens],
        ["Requests", d.requests],
        ["Active Free Providers", d.activeProviders],
        ["Neurons / 10000", Math.round(d.neurons.used) + " (" +
          d.neurons.pct + "% est, resets 05:30 IST)"]]
        .map(([k, v]) => `<div class="list-item"><strong>${escapeHtml(String(v))}</strong><small>${k}</small></div>`).join("") : "";
      pane.innerHTML = `<h2>Usage & Quotas</h2>
        <p class="lede">Exact provider usage where reported, estimated labelled. ${d?.neurons?.warn ? "<strong>Warning: neurons above 80%.</strong>" : ""}</p>
        <div class="action-row">${["today", "7d", "30d"].map(r =>
          `<button class="${r === usageRange ? "primary-btn" : "quiet-btn"}" data-usage-range="${r}">${r === "today" ? "Today" : r.toUpperCase()}</button>`).join("")}</div>
        <div class="list">${cards || `<p class="fine">Loading usage...</p>`}</div>
        <div class="list">${(d?.snapshots || []).map(x => {
          const pct = x.limit_requests ? Math.round((1 -
            (x.remaining_requests || 0) / x.limit_requests) * 100) : null;
          return `<div class="list-item"><strong>${escapeHtml(x.provider)}/${escapeHtml(x.model)}</strong>
            <small>Header remaining ${x.remaining_requests ?? "-"} requests, ${x.remaining_tokens ?? "-"} tokens, reset ${escapeHtml(x.reset_at || "-")}</small>
            ${pct != null ? `<div class="quota-bar"><span style="width:${pct}%"></span></div>` : ""}</div>`;
        }).join("")}</div>
        <div class="list">${(d?.byModel || []).map(m =>
          `<div class="list-item"><strong>${escapeHtml(m.provider)}/${escapeHtml(m.model)}</strong>
           <small>${m.totalTokens} tokens - ${m.inputTokens} in - ${m.outputTokens} out - ${m.requests} req - ${m.exact ? "Exact" : "Estimated"}</small></div>`).join("")}</div>`;
      pane.querySelectorAll("[data-usage-range]").forEach(b =>
        b.onclick = () => { usageRange = b.dataset.usageRange;
          usageData = null; renderUsage(); loadUsage(); });
    };
    const loadUsage = () => ctx.live.usageSummary(usageRange)
      .then(r => { usageData = r; renderUsage(); })
      .catch(() => { usageData = { totalTokens: 0, requests: 0,
        activeProviders: 0, neurons: { used: 0, pct: 0 },
        snapshots: [], byModel: [] }; renderUsage(); });
    const renderOptimization = () => {
      pane.innerHTML = `<h2>Optimization</h2>
        <p class="lede">Latency waterfall, token efficiency, cache hit %. Benchmark is quota-safe deterministic.</p>
        <div class="action-row"><button class="primary-btn" id="runBenchmark">Run Benchmark</button></div>
        <div id="optOut"><p class="fine">Loading metrics...</p></div>`;
      const out = pane.querySelector("#optOut");
      ctx.live.optimizationMetrics().then(m => {
        out.innerHTML = `<div class="list">
          <div class="list-item"><strong>TTFT p50 ${m.ttftP50 ?? "-"}ms p95 ${m.ttftP95 ?? "-"}ms</strong><small>waterfall traces ${m.traces}</small></div>
          <div class="list-item"><strong>Fast-path ${m.fastPathPct}%</strong><small>avg tokens saved ${m.avgTokensSaved}</small></div>
          <div class="list-item"><strong>Cache hit ${m.cacheHitPct}%</strong><small>loop blocks ${m.loopBlocks}</small></div></div>`;
      }).catch(e => { out.innerHTML = `<p class="fine">Failed: ${escapeHtml(e.message)}</p>`; });
      pane.querySelector("#runBenchmark").onclick = async () => {
        out.innerHTML = `<p class="fine">Running benchmark...</p>`;
        try {
          const r = await ctx.live.optimizationBenchmark();
          out.innerHTML = `<p class="fine">Score ${escapeHtml(r.score)} - ${r.latencyMs}ms - ${escapeHtml(r.evidence)}</p>` +
            r.cases.map(c => `<div class="list-item"><strong>${escapeHtml(c.name)}</strong><small>${c.pass ? "pass" : "fail"}</small></div>`).join("");
        } catch (e) { out.innerHTML = `<p class="fine">Failed: ${escapeHtml(e.message)}</p>`; }
      };
    };
    const show = id => {
      if (!engineModule(id)) id = "overview";
      ctx.setEngineTab(id); // tab state survives conversation drawer
      el.querySelectorAll("[data-section]").forEach(b => {
        const active = b.dataset.section === id;
        b.classList.toggle("is-active", active);
        if (active) b.setAttribute("aria-current", "page");
        else b.removeAttribute("aria-current");
      });
      const [, label, sub, sensitive] = engineModule(id);
      if (id === "providers") return renderProviders();
      if (id === "routing") return renderRouting();
      if (id === "history") return renderHistory();
      if (id === "quotas") return renderQuotas();
      if (id === "improvement") return renderImprovement();
      if (id === "usage") { renderUsage(); loadUsage(); return; }
      if (id === "optimization") return renderOptimization();
      if (id === "android") {
        pane.innerHTML = `<h2>Android Companion</h2>
          <p class="lede">Phone control for Chrome and apps, even when the laptop is off. Rs 0, protected apps pause for you.</p>
          ${androidCardHtml(androidState, true)}`;
        const load = bindAndroidCard(pane, ctx.live, androidState,
          () => show("android"));
        if (!androidState.status && !androidState.busy) load();
        return;
      }
      const emergency = id === "emergency" ? `
        <div class="result-card emergency-card">
          <strong>${stopped ? "Execution stop requested" : "Execution running"}</strong>
          <p>${stopped ? "Stop sent to the backend. Checkpoints, memory and approvals stay intact." : "Stopping pauses new execution. Checkpoints, memory and approvals stay intact."}</p>
          <div class="action-row">
            <button class="${stopped ? "primary-btn" : "danger-btn"}" id="emergencyToggle">${stopped ? "Resume execution" : "Emergency stop"}</button>
          </div>
        </div>` : "";
      pane.innerHTML = `<h2>${label}</h2><p class="lede">${sub}</p>${emergency}
        ${rowsHtml(ENGINE_ROWS[id] || [])}
        <p class="fine">${sensitive ? "Authenticated session required by the server for these controls." : telemetry ? `Live telemetry (${escapeHtml(telemetry.evidence)}), generated ${escapeHtml(telemetry.generatedAt)}. Unknowns stay unknown.` : "Loading live telemetry... if it fails, rows stay labelled unknown, never invented."}</p>`;
      const toggle = pane.querySelector("#emergencyToggle");
      if (toggle) toggle.onclick = async () => {
        try {
          await ctx.api(stopped ? "/api/resume-all" : "/api/stop", { method: "POST", body: "{}" });
          stopped = !stopped; show(id);
        } catch (e) { ctx.toast(`Failed: ${e.message}`); }
      };
    };
    el.querySelectorAll("[data-section]").forEach(b => b.onclick = () => show(b.dataset.section));
    show(ctx.engineTab || "overview");
    // Live router data + overview counts from the same source as Activity.
    Promise.allSettled([ctx.live.routerSettings(), ctx.live.approvals(), ctx.live.reliability(), ctx.live.engineTelemetry()])
      .then(([r, a, rel, tel]) => {
        if (tel.status === "fulfilled") {
          telemetry = tel.value;
          const t = telemetry, by = o => Object.entries(o || {}).map(([k, v]) => `${k} ${v}`).join(", ") || "none recorded";
          ENGINE_ROWS.overview = [
            ["Providers enabled", `${t.overview.providersEnabled} of ${t.overview.providersTotal} (live)`],
            ["Operating cost", "Rs 0"],
            ["Needs attention", `${t.overview.approvalsPending} approval${t.overview.approvalsPending === 1 ? "" : "s"} waiting`],
            ["Tasks", by(t.overview.tasksByStatus)],
            ["Devices online", `${t.overview.devicesOnline} of ${t.overview.devicesTotal}`],
            ["Execution", t.overview.stopped ? "Stopped by owner" : "Running"]];
          ENGINE_ROWS.workflows = [["Saved workflows", String(t.workflows.total)],
            ["Tasks by status", by(t.tasks.byStatus)],
            ["Approvals pending", String(t.approvals.pending)]];
          ENGINE_ROWS.tools = [["Allowlisted tools", t.tools.names.join(", ")],
            ["Browser engine", t.tools.browserConfigured ? "Configured" : "Not configured (paired extension is the browser worker)"],
            ["Shell", "Never available"]];
          ENGINE_ROWS.scheduling = [["Schedules", `${t.schedules.enabled} enabled of ${t.schedules.total}`],
            ["Next run", t.schedules.nextRunAt || "Unknown - none scheduled"],
            ["Offline device queue", "Resumes on reconnect"]];
          ENGINE_ROWS.dev = [["Tests / CI", "Unknown here - not queried from the Worker"],
            ["Deployment", "Controlled, approval first"], ["Rollback", "Revert or Cloudflare rollback"],
            ["Benchmarks recorded", String(t.improvement.benchmarks)]];
          ENGINE_ROWS.improvement = [["Experience records", String(t.improvement.experience)],
            ["Benchmarks", String(t.improvement.benchmarks)], ["Proposals", String(t.improvement.proposals)],
            ["Safe optimisation", "Low risk auto, rest approval"]];
          ENGINE_ROWS.learning = [["Active learnings", `${t.learning.active} of ${t.learning.total}`],
            ["By system", by(t.learning.bySystem)],
            ["Confirmed / inferred", `${t.learning.confirmed} / ${t.learning.inferred}`],
            ["Memory entries", `${t.memory.total} (${t.memory.disabled} disabled)`],
            ["Secrets", "Never learned or stored"]];
          ENGINE_ROWS.infra = [["Persistence", t.persistence],
            ["Drive", t.storage.driveConfigured ? (t.storage.driveOauthBlocked ? "Configured, OAuth blocked" : "Configured") : "Not configured"],
            ["Backup records", t.storage.backupRecords == null ? "Unknown" : String(t.storage.backupRecords)],
            ["Last backup", t.storage.lastBackupAt || "Unknown - none recorded"],
            ["Drive queue", by(t.storage.driveQueue)],
            ["Files indexed", String(t.storage.filesIndexed)],
            ["Devices", t.devices.length ? t.devices.map(d => `${d.name} ${d.online ? "online" : "offline"}`).join(", ") : "None paired"]];
          ENGINE_ROWS.security = [["Admin configured", t.security.adminConfigured ? "Yes" : "No - fail closed"],
            ["Active sessions", String(t.security.activeSessions)],
            ["Approvals", "One-time, detail-bound, expiring"],
            ["Secrets", "Worker secrets only, never shown"]];
          ENGINE_ROWS.audit = t.audit.length
            ? t.audit.slice(0, 12).map(x => [x.event, `${x.at || ""} ${x.detail || ""}`.trim()])
            : [["Audit log", "Empty - no events recorded"]];
          ENGINE_ROWS.emergency = [["Execution", t.overview.stopped ? "Stopped" : "Running"],
            ["Emergency stop", "Pauses execution, keeps checkpoints"],
            ["Revoke sessions", "Step-up required"], ["Lock Engine Room", "Sign out"]];
        }
        if (r.status === "fulfilled") routerData = r.value;
        const pending = a.status === "fulfilled" && Array.isArray(a.value)
          ? a.value.filter(x => x.status === "pending").length : null;
        if (routerData) {
          ENGINE_ROWS.providers = routerData.providers.map(p => [p.id, statusLabel(p)]);
          ENGINE_ROWS.overview = [
            ["Providers", `${routerData.providers.filter(p => p.keyConfigured && !p.ownerDisabled).length} enabled (live)`],
            ["Operating cost", "Rs 0"],
            ["Needs attention", pending == null ? "Unknown" : `${pending} approval${pending === 1 ? "" : "s"} waiting`],
            ["Session", "Authenticated"]];
        }
        if (rel.status === "fulfilled" && rel.value?.health)
          ENGINE_ROWS.overview.push(["Reliability", "Live status loaded"]);
        show(ctx.engineTab || "overview");
      }).catch(() => {});
    const themeBtn = el.querySelector("#engineTheme");
    themeBtn.onclick = () => {
      theme = theme === "dark" ? "light" : "dark";
      root.dataset.theme = theme;
      // theme stays in RAM only
      themeBtn.setAttribute("aria-pressed", String(theme === "dark"));
      themeBtn.textContent = `${theme === "dark" ? "Light" : "Dark"} Engine Room`;
    };
    el.querySelector("#lockEngine").onclick = async () => {
      await ctx.logout();
      ctx.onSessionChanged?.(false);
      ctx.open("memory");
    };
    ctx.bindControls(el);
  }
});
