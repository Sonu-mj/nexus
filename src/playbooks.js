// Phase 4: declarative site playbooks + Set-of-Mark element maps.
// Playbooks are validated JSON only: no eval, no remote JS, unknown
// fields/actions rejected. Replay is deterministic (zero LLM tokens);
// every consequential step needs a fresh action-bound approval on
// every reuse. SoM maps never carry input values or password fields.
import { ACTION_LIBRARY, validateCommand } from "./extension-protocol.js";

export const PLAYBOOK_MAX_STEPS = 20;
const PLAYBOOK_FIELDS = ["name", "description", "origin", "steps"];
const STEP_FIELDS = ["action", "payload", "note"];
export function validatePlaybook(pb = {}) {
  if (!pb || typeof pb !== "object" || Array.isArray(pb))
    return { error: "playbook must be a JSON object" };
  for (const k of Object.keys(pb))
    if (!PLAYBOOK_FIELDS.includes(k))
      return { error: "playbook field not allowed: " + k };
  const name = String(pb.name || "").trim().slice(0, 100);
  if (!name) return { error: "playbook name required" };
  let origin = null;
  if (pb.origin) {
    try { const u = new URL(String(pb.origin));
      if (u.protocol !== "https:") return { error: "playbook origin must be https" };
      origin = u.origin;
    } catch { return { error: "playbook origin must be a valid https origin" }; }
  }
  if (!Array.isArray(pb.steps) || !pb.steps.length ||
      pb.steps.length > PLAYBOOK_MAX_STEPS)
    return { error: "playbook steps must be 1.." + PLAYBOOK_MAX_STEPS };
  const steps = [];
  for (let i = 0; i < pb.steps.length; i++) {
    const s = pb.steps[i];
    if (!s || typeof s !== "object" || Array.isArray(s))
      return { error: "step " + (i + 1) + " must be an object" };
    for (const k of Object.keys(s))
      if (!STEP_FIELDS.includes(k))
        return { error: "step " + (i + 1) + " field not allowed: " + k +
          " (declarative only, no code)" };
    const v = validateCommand({ action: s.action, payload: s.payload || {} });
    if (v.error) return { error: "step " + (i + 1) + ": " + v.error };
    if (v.action === "navigate" && origin) {
      try { if (new URL(v.payload.url).origin !== origin)
        return { error: "step " + (i + 1) + " navigate leaves playbook origin" };
      } catch { return { error: "step " + (i + 1) + " navigate url invalid" }; }
    }
    steps.push({ action: v.action, payload: v.payload,
      consequential: v.consequential, approvalRequired: v.approvalRequired,
      note: String(s.note || "").slice(0, 200) });
  }
  return { ok: true, playbook: { name, origin,
    description: String(pb.description || "").slice(0, 300), steps,
    consequentialSteps: steps.filter((s) => s.approvalRequired).length } };
}
// Expansion for one replay. Caller must supply approved approvalIds
// bound to each consequential step's detail hash; missing ones are
// reported so the route layer can create approvals and queue nothing.
export function planPlaybookRun(playbook, approvalIds = {}) {
  const jobs = [], needsApproval = [];
  playbook.steps.forEach((s, i) => {
    const approvalId = approvalIds[i] || approvalIds[String(i)] || null;
    if (s.approvalRequired && !approvalId)
      needsApproval.push({ step: i, action: s.action, payload: s.payload,
        note: s.note });
    jobs.push({ step: i, action: s.action, payload: s.payload,
      consequential: s.consequential, approvalRequired: s.approvalRequired,
      approvalId });
  });
  return { jobs, needsApproval, ready: needsApproval.length === 0,
    llmTokens: 0, note: "deterministic replay, zero LLM tokens" };
}

// ---- Set-of-Mark ----
export const SOM_MAX_ELEMENTS = 60;
const SOM_ROLES = ["button", "link", "textbox", "checkbox", "radio",
  "combobox", "menuitem", "tab", "switch", "searchbox"];
// Sanitize an element map coming back from the extension: indexes are
// 1-based, labels bounded, no values, password/secret fields dropped.
export function sanitizeSomMap(raw = {}) {
  const els = (Array.isArray(raw.elements) ? raw.elements : [])
    .filter((e) => e && Number.isInteger(e.index) && e.index >= 1 &&
      e.index <= SOM_MAX_ELEMENTS)
    .filter((e) => !/password|otp|cvv|card|bank|secret/i.test(
      String(e.type || "") + " " + String(e.label || "") + " " + String(e.name || "")))
    .slice(0, SOM_MAX_ELEMENTS)
    .map((e) => ({ index: e.index,
      role: SOM_ROLES.includes(e.role) ? e.role : "button",
      label: String(e.label || "").replace(/\s+/g, " ").slice(0, 120),
      type: String(e.type || "").slice(0, 30),
      // Deliberately no value field: input contents never leave the tab.
    }));
  return { url: String(raw.url || "").slice(0, 500),
    title: String(raw.title || "").slice(0, 200), elements: els,
    count: els.length,
    note: "click/type by index via som_click/som_type; tags are temporary" };
}
export function somActionSpec(action) {
  return ACTION_LIBRARY[action] || null;
}
