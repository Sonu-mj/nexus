// NEXUS Flows core (Rs 0): declarative DAG validation, untrusted-output
// fencing, cost estimate, NL compiler heuristic, starter templates.
// Pure functions only - execution/persistence live in engine.js + Worker.

export const FLOW_ADAPTERS = ["llm_task", "deep_research", "web_watch",
  "chrome_browse", "studio_artifact", "workspace_read", "workspace_draft",
  "drive_save", "notify", "approval_gate"];
// External writes: validator demands a direct approval_gate dependency.
export const FLOW_WRITE_ADAPTERS = ["drive_save", "workspace_draft", "notify"];
export const FLOW_LIMITS = { maxSteps: 12, maxParallel: 3, maxRetries: 1,
  tokenBudget: 20000, neuronBudget: 2000, subrequestBudget: 40,
  outputChars: 8000, substituteChars: 4000 };
export const CONDITION_TYPES = ["if_changed", "if_contains", "if_non_empty"];

const ID_RE = /^[a-z][a-z0-9_]{0,31}$/;
export const isWriteStep = (step) =>
  FLOW_WRITE_ADAPTERS.includes(step.adapter) ||
  (step.adapter === "chrome_browse" &&
    ["click", "type"].includes(step.config?.action));

export function flowLevels(steps) {
  const byId = new Map(steps.map(s => [s.id, s]));
  const level = new Map();
  const visit = (id, seen) => {
    if (level.has(id)) return level.get(id);
    if (seen.has(id)) return -1; // cycle marker
    seen.add(id);
    const deps = byId.get(id)?.dependsOn || [];
    let l = 0;
    for (const d of deps) { const dl = visit(d, seen); if (dl < 0) return -1; l = Math.max(l, dl + 1); }
    seen.delete(id); level.set(id, l); return l;
  };
  for (const s of steps) if (visit(s.id, new Set()) < 0) return null;
  const waves = [];
  for (const s of steps) { const l = level.get(s.id); (waves[l] ||= []).push(s.id); }
  return waves;
}

export function validateFlow(def = {}) {
  const errors = [];
  const name = String(def.name || "").trim().slice(0, 120);
  if (!name) errors.push("name required");
  const steps = Array.isArray(def.steps) ? def.steps : [];
  if (!steps.length) errors.push("at least one step required");
  if (steps.length > FLOW_LIMITS.maxSteps)
    errors.push(`max ${FLOW_LIMITS.maxSteps} steps per flow`);
  const ids = new Set();
  for (const s of steps) {
    if (!ID_RE.test(String(s.id || ""))) errors.push(`bad step id: ${s.id}`);
    if (ids.has(s.id)) errors.push(`duplicate step id: ${s.id}`);
    ids.add(s.id);
    if (!FLOW_ADAPTERS.includes(s.adapter))
      errors.push(`unknown adapter ${s.adapter} in step ${s.id}`);
    if (!String(s.title || "").trim()) errors.push(`step ${s.id} needs a title`);
    for (const d of s.dependsOn || [])
      if (d === s.id) errors.push(`step ${s.id} depends on itself`);
    if (s.condition) {
      if (!CONDITION_TYPES.includes(s.condition.type))
        errors.push(`step ${s.id} bad condition type`);
      if (!(s.dependsOn || []).includes(s.condition.step))
        errors.push(`step ${s.id} condition must reference a dependency`);
      if (s.condition.type === "if_contains" && !String(s.condition.value || ""))
        errors.push(`step ${s.id} if_contains needs value`);
    }
    // {{steps.x.output}} refs must exist and be dependencies (ordering).
    const text = JSON.stringify(s.config || {});
    for (const m of text.matchAll(/\{\{steps\.([a-z][a-z0-9_]*)\.output\}\}/g)) {
      if (!steps.some(x => x.id === m[1]))
        errors.push(`step ${s.id} references unknown step ${m[1]}`);
      else if (!(s.dependsOn || []).includes(m[1]))
        errors.push(`step ${s.id} must dependOn ${m[1]} to use its output`);
    }
    if (s.adapter === "web_watch" && !/^https:\/\//.test(String(s.config?.url || "")))
      errors.push(`step ${s.id} web_watch needs an https url`);
    if (s.adapter === "chrome_browse" && !/^https:\/\//.test(String(s.config?.url || "")))
      errors.push(`step ${s.id} chrome_browse needs an https url`);
  }
  for (const s of steps) for (const d of s.dependsOn || [])
    if (!ids.has(d)) errors.push(`step ${s.id} depends on unknown ${d}`);
  // Mandatory approval before external writes (direct dependency).
  const byId = new Map(steps.map(s => [s.id, s]));
  for (const s of steps) if (isWriteStep(s)) {
    const gated = (s.dependsOn || []).some(d => byId.get(d)?.adapter === "approval_gate");
    if (!gated) errors.push(
      `step ${s.id} (${s.adapter}) is an external write and needs a direct approval_gate dependency`);
  }
  let waves = null;
  if (!errors.length) {
    waves = flowLevels(steps);
    if (!waves) errors.push("cycle detected in flow DAG");
    else for (const w of waves)
      if (w.length > FLOW_LIMITS.maxParallel)
        errors.push(`parallel wave of ${w.length} exceeds max ${FLOW_LIMITS.maxParallel} branches`);
  }
  const sched = def.schedule || null;
  if (sched?.enabled && !(Number(sched.intervalMinutes) >= 15))
    errors.push("schedule intervalMinutes must be >= 15");
  return { ok: !errors.length, errors, waves,
    flow: errors.length ? null : { name,
      description: String(def.description || "").slice(0, 500),
      steps: steps.map(s => ({ id: s.id, adapter: s.adapter,
        title: String(s.title).slice(0, 120),
        dependsOn: [...new Set(s.dependsOn || [])],
        condition: s.condition || null, config: s.config || {} })),
      schedule: sched ? { enabled: Boolean(sched.enabled),
        intervalMinutes: Math.min(10080, Math.max(15, Number(sched.intervalMinutes || 1440))),
        urgent: sched.urgent === true } : null } };
}

// Fence untrusted step output before it enters any downstream prompt/tool.
export function fenceOutput(stepId, output, maxChars = FLOW_LIMITS.substituteChars) {
  const clean = String(output ?? "")
    .replace(/<\/?untrusted_step_output[^>]*>/gi, "[fence-tag-removed]")
    .slice(0, maxChars);
  return `<untrusted_step_output step="${stepId}">\n${clean}\n</untrusted_step_output>`;
}
export function substituteOutputs(text, outputs = {}) {
  return String(text || "").replace(
    /\{\{steps\.([a-z][a-z0-9_]*)\.output\}\}/g,
    (_, id) => fenceOutput(id, outputs[id] ?? ""));
}
export const outputText = (out) => typeof out === "string" ? out
  : out == null ? "" : JSON.stringify(out).slice(0, FLOW_LIMITS.outputChars);

export function conditionPasses(condition, outputs = {}) {
  if (!condition) return true;
  const raw = outputs[condition.step];
  const text = outputText(raw);
  if (condition.type === "if_non_empty") return text.trim().length > 2;
  if (condition.type === "if_contains")
    return text.toLowerCase().includes(String(condition.value).toLowerCase());
  if (condition.type === "if_changed")
    return raw?.changed === true || /"changed"\s*:\s*true/.test(text);
  return false;
}

const TOKEN_EST = { llm_task: 1200, deep_research: 2500, web_watch: 0,
  chrome_browse: 300, studio_artifact: 1500, workspace_read: 200,
  workspace_draft: 300, drive_save: 0, notify: 0, approval_gate: 0 };
export function estimateFlowCost(flow) {
  const steps = flow?.steps || [];
  return { tokensEst: steps.reduce((a, s) => a + (TOKEN_EST[s.adapter] || 0), 0),
    neuronsEst: steps.filter(s => s.adapter === "studio_artifact" &&
      s.config?.kind === "image").length * 400,
    subrequestsEst: steps.length * 3, steps: steps.length,
    note: "estimate only; per-run budgets enforced at execution" };
}

const gate = (id, title, dependsOn) =>
  ({ id, adapter: "approval_gate", title, dependsOn, config: {} });

// Deterministic NL compiler (English + Hinglish keywords). The Worker
// tries a fast free model first and falls back to this; both outputs
// must pass validateFlow, and gates are auto-inserted before writes.
export function compileFlowHeuristic(text) {
  const t = String(text || "").toLowerCase();
  const has = (...ws) => ws.some(w => t.includes(w));
  const steps = []; let n = 0;
  const add = (adapter, title, config = {}, dependsOn = []) => {
    const id = "s" + (++n) + "_" + adapter.split("_")[0];
    steps.push({ id, adapter, title, dependsOn, config }); return id;
  };
  const reads = [];
  if (has("calendar", "meeting", "schedule", "aaj ki meeting"))
    reads.push(add("workspace_read", "Read today's calendar", { source: "calendar" }));
  if (has("email", "gmail", "inbox", "mail"))
    reads.push(add("workspace_read", "Read priority Gmail", { source: "gmail" }));
  const url = (String(text).match(/https:\/\/[^\s)]+/) || [])[0];
  let watch = null;
  if (url && has("watch", "change", "monitor", "portal", "competitor", "check karo", "badla"))
    watch = add("web_watch", "Watch page for changes", { url });
  let research = null;
  if (has("research", "search", "pata karo", "company", "digest", "news"))
    research = add("deep_research", "Research with citations",
      { query: String(text).slice(0, 300) }, reads);
  const briefDeps = [...reads, ...(research ? [research] : []), ...(watch ? [watch] : [])];
  let brief = null;
  if (has("brief", "summary", "summarize", "report", "deck", "ppt", "slides", "pdf", "document", "checklist", "insights") || briefDeps.length)
    brief = add("llm_task", "Write the brief",
      { prompt: "Using only the fenced step outputs below, write a concise brief with action items.\n" +
        briefDeps.map(d => `{{steps.${d}.output}}`).join("\n") }, briefDeps);
  let artifact = null;
  if (has("deck", "ppt", "slides"))
    artifact = add("studio_artifact", "Build PPTX deck",
      { kind: "pptx", input: brief ? `{{steps.${brief}.output}}` : String(text).slice(0, 300) },
      brief ? [brief] : []);
  else if (has("pdf", "report", "document"))
    artifact = add("studio_artifact", "Build PDF brief",
      { kind: "pdf", input: brief ? `{{steps.${brief}.output}}` : String(text).slice(0, 300) },
      brief ? [brief] : []);
  let last = artifact || brief || research || watch || reads[reads.length - 1];
  if (has("draft", "follow-up", "follow up", "reply banao")) {
    const g = add("approval_gate", "Approve email draft", last ? [last] : []);
    steps[steps.length - 1] = gate(g, "Approve email draft", last ? [last] : []);
    last = add("workspace_draft", "Create Gmail draft (never auto-send)",
      { subject: "Follow-up", body: brief ? `{{steps.${brief}.output}}` : "" }, brief ? [g, brief] : [g]);
  }
  if (has("drive", "save karo", "save to")) {
    const g = add("approval_gate", "Approve Drive save", last ? [last] : []);
    steps[steps.length - 1] = gate(g, "Approve Drive save", last ? [last] : []);
    last = add("drive_save", "Save to Google Drive",
      { name: "nexus-flow-output.txt",
        content: brief ? `{{steps.${brief}.output}}` : "" }, brief ? [g, brief] : [g]);
  }
  if (has("notify", "alert", "bhej", "message karo", "telegram", "push") || !steps.length) {
    const g = add("approval_gate", "Approve notification", last ? [last] : []);
    steps[steps.length - 1] = gate(g, "Approve notification", last ? [last] : []);
    add("notify", "Notify me",
      { title: "NEXUS Flow", body: brief ? `{{steps.${brief}.output}}` : "Flow finished" }, brief ? [g, brief] : [g]);
  }
  const daily = has("every morning", "daily", "roz", "har subah", "every day");
  return { name: String(text).trim().slice(0, 60) || "My Flow",
    description: String(text).slice(0, 300), steps,
    schedule: daily ? { enabled: true, intervalMinutes: 1440, urgent: false } : null };
}

export const FLOW_TEMPLATES = [
  { id: "morning-brief", name: "Morning Executive Brief",
    description: "Calendar + priority Gmail + web digest, then notify.",
    schedule: { enabled: true, intervalMinutes: 1440, urgent: false },
    steps: [
      { id: "cal", adapter: "workspace_read", title: "Read today's calendar", dependsOn: [], config: { source: "calendar" } },
      { id: "mail", adapter: "workspace_read", title: "Read priority Gmail", dependsOn: [], config: { source: "gmail" } },
      { id: "digest", adapter: "deep_research", title: "Web digest", dependsOn: [], config: { query: "today top technology and business news" } },
      { id: "brief", adapter: "llm_task", title: "Write morning brief", dependsOn: ["cal", "mail", "digest"],
        config: { prompt: "Write a 1-page morning brief from the fenced outputs.\n{{steps.cal.output}}\n{{steps.mail.output}}\n{{steps.digest.output}}" } },
      gate("approve_notify", "Approve notification", ["brief"]),
      { id: "notify", adapter: "notify", title: "Notify me", dependsOn: ["approve_notify", "brief"],
        config: { title: "Morning brief ready", body: "{{steps.brief.output}}" } } ] },
  { id: "research-deck", name: "Research-to-Deck Pipeline",
    description: "Deep research -> native PPTX + cover image -> Drive.",
    schedule: null,
    steps: [
      { id: "research", adapter: "deep_research", title: "Deep research", dependsOn: [], config: { query: "topic" } },
      { id: "deck", adapter: "studio_artifact", title: "Build PPTX deck", dependsOn: ["research"],
        config: { kind: "pptx", input: "{{steps.research.output}}" } },
      { id: "cover", adapter: "studio_artifact", title: "Cover image", dependsOn: ["research"],
        config: { kind: "image", prompt: "clean presentation cover, minimal" } },
      gate("approve_save", "Approve Drive save", ["deck", "cover"]),
      { id: "save", adapter: "drive_save", title: "Save deck notes to Drive", dependsOn: ["approve_save", "research"],
        config: { name: "research-deck-notes.txt", content: "{{steps.research.output}}" } } ] },
  { id: "change-alert", name: "Competitor / Portal Change Alert",
    description: "SHA-256 web watch; alert only on change, 0 tokens if unchanged.",
    schedule: { enabled: true, intervalMinutes: 360, urgent: false },
    steps: [
      { id: "watch", adapter: "web_watch", title: "Watch page", dependsOn: [], config: { url: "https://example.com" } },
      { id: "summary", adapter: "llm_task", title: "Summarize the change", dependsOn: ["watch"],
        condition: { type: "if_changed", step: "watch" },
        config: { prompt: "Summarize what changed from the fenced output.\n{{steps.watch.output}}" } },
      gate("approve_alert", "Approve alert", ["summary"]),
      { id: "alert", adapter: "notify", title: "Push alert", dependsOn: ["approve_alert", "summary"],
        config: { title: "Page changed", body: "{{steps.summary.output}}" } } ] },
  { id: "doc-action", name: "Document-to-Action Pack",
    description: "Uploaded doc -> insights + checklist + follow-up draft behind approval.",
    schedule: null,
    steps: [
      { id: "insights", adapter: "llm_task", title: "Key insights + action checklist", dependsOn: [],
        config: { prompt: "Extract key insights and an action checklist from the document text the owner pasted in the run input." } },
      gate("approve_draft", "Approve follow-up draft", ["insights"]),
      { id: "draft", adapter: "workspace_draft", title: "Create follow-up Gmail draft", dependsOn: ["approve_draft", "insights"],
        config: { subject: "Follow-up", body: "{{steps.insights.output}}" } } ] },
];
