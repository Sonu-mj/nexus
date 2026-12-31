import { registerWorkspace } from "./registry.js";

// All content below is clearly labelled prototype/sample data.
// Nothing here calls a backend or simulates a real result as working.
const tag = `<span class="tag">Prototype data</span>`;
const head = (title, sub) => `<div class="card-head"><div><h1>${title}</h1><small>${sub}</small></div>${tag}</div>`;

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
  render(el) {
    el.innerHTML = `<div class="card">${head("Simple result", "Inline answers stay in the conversation")}
      <div class="list-item"><strong>Sample answer card</strong><p>Short results, confirmations and choices appear inline. Complex work expands into a split or full-screen workspace without losing this conversation.</p></div>
      <div class="row" style="margin-top:12px"><button>Sample action</button><button>Sample alternative</button></div></div>`;
  }
});

registerWorkspace({
  id: "browser", label: "Browser", defaultMode: "split",
  description: "Active browser execution",
  render(el, ctx) {
    el.innerHTML = `<div class="card">${head("Browser execution", "Paired Chrome - read-only sample task")}
      <div class="browserbar"><span aria-hidden="true">● ● ●</span><code>mail.google.com/mail/u/0/#search/NEXUS</code><span class="status">Sample</span></div>
      <div class="placeholder">Browser screenshot / accessibility view placeholder<br><small>No live browser is connected in this prototype.</small></div>
      <h3 style="margin-top:16px">Steps</h3>
      <div class="list">
        ${["Open inbox","Find search field","Search NEXUS","Extract sender, subject, date","Verify read-only result"].map((s,i)=>`<div class="list-item row between"><span>${i+1}. ${s}</span><span class="status">${i<4?"Sample done":"Sample pending"}</span></div>`).join("")}
      </div>
      <div class="row" style="margin-top:12px"><button id="expandBrowser">Expand full-screen</button><button>Pause (prototype)</button></div></div>`;
    el.querySelector("#expandBrowser").onclick = () => ctx.setMode("full");
  }
});

registerWorkspace({
  id: "dev", label: "Development", defaultMode: "split",
  description: "Software development with preview and files",
  render(el) {
    el.innerHTML = `<div class="card">${head("Expense tracker", "Sample project - not generated or deployed")}
      <div class="tabs" role="tablist">
        <button role="tab" aria-selected="true" data-tab="preview">Preview</button>
        <button role="tab" aria-selected="false" data-tab="files">Files</button>
        <button role="tab" aria-selected="false" data-tab="code">Code</button>
      </div>
      <div id="devPane"></div></div>`;
    const pane = el.querySelector("#devPane");
    const panes = {
      preview: `<div class="placeholder">App preview placeholder<br><small>Sample UI only</small></div>`,
      files: `<div class="list">${["index.html","app.js","styles.css","tests/app.test.js"].map(f=>`<div class="list-item row between"><code>${f}</code><span class="status">Sample file</span></div>`).join("")}</div>`,
      code: `<pre>// Prototype sample code\nfunction total(items) {\n  return items.reduce((sum, item) =&gt; sum + item.amount, 0);\n}</pre>`
    };
    const show = name => { pane.innerHTML = panes[name];
      el.querySelectorAll("[data-tab]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === name))); };
    el.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => show(b.dataset.tab));
    show("preview");
  }
});

registerWorkspace({
  id: "research", label: "Research", defaultMode: "split",
  description: "Research with sources and findings",
  render(el) {
    el.innerHTML = `<div class="card">${head("Research workspace", "Question, evidence and findings side by side")}
      <div class="list-item"><strong>Sample question</strong><p>Which legitimate free browser capacity can NEXUS rely on?</p></div>
      <h3 style="margin-top:16px">Findings (sample)</h3>
      <div class="list">
        <div class="list-item"><strong>Finding 1</strong><p>Managed free browser quotas are measured in minutes or a few hours, not 240 hours.</p><small>Source placeholder - official pricing page</small></div>
        <div class="list-item"><strong>Finding 2</strong><p>The paired laptop browser is the practical execution worker; cloud work queues while it is offline.</p><small>Source placeholder - NEXUS project state</small></div>
      </div>
      <h3 style="margin-top:16px">Sources</h3>
      <div class="list">${["Official provider limits (sample)","NEXUS architecture notes (sample)"].map(s=>`<div class="list-item row between"><span>${s}</span><span class="status">Not fetched</span></div>`).join("")}</div></div>`;
  }
});

registerWorkspace({
  id: "activity", label: "Activity", defaultMode: "split",
  description: "Activity and task history",
  render(el) {
    const rows = [["Gmail search","Completed - verified","Today"],["Drive backup","Completed - restore tested","Today"],["Provider onboarding","Paused by user","Today"],["Research report","Checkpoint - waiting device","Yesterday"]];
    el.innerHTML = `<div class="card">${head("Activity", "Every task keeps its evidence and state")}
      <div class="tabs"><button aria-selected="true">All</button><button aria-selected="false">Running</button><button aria-selected="false">Needs approval</button></div>
      <div class="list">${rows.map(([t,s,d])=>`<div class="list-item row between"><span><strong>${t}</strong><br><small>${d} - sample</small></span><span class="status">${s}</span></div>`).join("")}</div>
      <p class="fine">Prototype rows only. Production task history is not read here.</p></div>`;
    el.querySelectorAll(".tabs button").forEach(b => b.onclick = () =>
      el.querySelectorAll(".tabs button").forEach(x => x.setAttribute("aria-selected", String(x === b))));
  }
});

registerWorkspace({
  id: "memory", label: "Memory", defaultMode: "split",
  description: "Personal memory and preferences",
  render(el) {
    const prefs = [["Short replies","Prefer brief status first"],["Rs 0 only","Never use paid fallback"],["Approval first","Ask before sending or submitting"],["Continue with Google","Preferred provider sign-in"]];
    el.innerHTML = `<div class="card">${head("Memory and preferences", "Visible, editable and removable in production")}
      <div class="list">${prefs.map(([t,d])=>`<label class="switch"><span><strong>${t}</strong><br><small>${d} - sample</small></span><input type="checkbox" checked aria-label="${t}"></label>`).join("")}</div>
      <p class="fine">Prototype toggles change nothing outside this page.</p></div>`;
  }
});
