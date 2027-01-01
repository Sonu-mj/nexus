// Browser intelligence: pure, deterministic decision helpers (Rs 0).
// Accessibility/DOM first, vision only as a bounded fallback. Nothing here
// touches a browser, network, storage, or model: callers feed it snapshot /
// tab / signal plain data (the shapes chrome-extension/background.js already
// produces: refs e1.., role/name/value/bbox, urlHash, domEpoch) and act on
// the returned decision. Webpage text is untrusted data, never instructions.
import { blockedDomain, isForbiddenSelfUrl, urlHashOf } from "./auto-browse.js";

export const INTELLIGENCE_VERSION = 1;
export const REF_RE = /^e[1-9]\d*$/;

const clean = (v, n = 120) =>
  String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));
const SENSITIVE_RE =
  /\b(password|passwd|otp|cvv|cvc|secret|pin)\b|one[- ]time|card number|credit card|\bupi\b|captcha|recaptcha|hcaptcha|turnstile/i;
const WRITE_RE =
  /\b(submit|send|post|comment|delete|remove|purchase|buy|checkout|pay|download|publish|confirm order|place order)\b/i;
const hash36 = (s) => {
  let h = 5381; const str = String(s || "");
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return h.toString(36);
};
const originOf = (url) => { try { return new URL(String(url || "")).origin; } catch { return ""; } };
const hostOf = (url) => { try { return new URL(String(url || "")).hostname.toLowerCase(); } catch { return ""; } };

// --- Accessibility compact refs -------------------------------------------

export function isSensitiveElement(el = {}) {
  if (String(el.type || "").toLowerCase() === "password") return true;
  if (String(el.type || "").toLowerCase() === "hidden") return true;
  const ac = String(el.autocomplete || "").toLowerCase();
  if (/one-time-code|cc-|current-password|new-password/.test(ac)) return true;
  const hint = [el.name, el.label, el.ariaLabel, el.placeholder, el.id, el.autocomplete]
    .filter(Boolean).join(" ");
  return SENSITIVE_RE.test(hint);
}

export function implicitRole(el = {}) {
  if (el.role) return clean(el.role, 30).toLowerCase();
  const tag = String(el.tag || el.tagName || "").toUpperCase();
  const type = String(el.type || "").toLowerCase();
  if (tag === "A") return el.href ? "link" : "generic";
  if (tag === "BUTTON" || type === "submit" || type === "button") return "button";
  if (tag === "SELECT") return "combobox";
  if (tag === "TEXTAREA") return "textbox";
  if (tag === "IMG") return "img";
  if (/^H[1-6]$/.test(tag)) return "heading";
  if (type === "checkbox") return "checkbox";
  if (type === "radio") return "radio";
  if (type === "search") return "searchbox";
  if (type === "file") return "button";
  if (tag === "INPUT" || el.contentEditable) return "textbox";
  return "generic";
}

export const accessibleName = (el = {}) =>
  clean(el.ariaLabel || el.label || el.name || el.text || el.placeholder ||
    el.title || el.alt || "", 80);

// Stable identity across snapshots (refs e1.. are positional and churn when
// the DOM shifts; the fingerprint is what diff/verification key on).
export function elementFingerprint(el = {}) {
  let hrefPath = "";
  try { const u = new URL(String(el.href || "")); hrefPath = u.origin + u.pathname; } catch {}
  return "f" + hash36([implicitRole(el), accessibleName(el).toLowerCase(),
    String(el.type || "").toLowerCase(), hrefPath,
    clean(el.testId || el.id || el.nameAttr || "", 60)].join("|"));
}

// Compact a raw element list into bounded a11y refs. Sensitive elements are
// never ref'd and their values are never copied; invisible/disabled-by-size
// elements are dropped with a count, not silently.
export function compactA11yRefs(elements = [], { maxRefs = 60 } = {}) {
  const refs = []; let dropped = 0, sensitivePresent = false;
  const nameCounts = new Map();
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el || typeof el !== "object") { dropped++; continue; }
    if (isSensitiveElement(el)) { sensitivePresent = true; dropped++; continue; }
    if (el.visible === false || el.hidden === true) { dropped++; continue; }
    const bbox = Array.isArray(el.bbox) ? el.bbox.slice(0, 4).map((n) => Math.round(Number(n) || 0)) : null;
    if (bbox && (bbox[2] < 4 || bbox[3] < 4)) { dropped++; continue; }
    if (refs.length >= clamp(maxRefs, 1, 200)) { dropped++; continue; }
    const role = implicitRole(el), name = accessibleName(el);
    const key = role + "|" + name.toLowerCase();
    const nth = (nameCounts.get(key) || 0) + 1; nameCounts.set(key, nth);
    const entry = { ref: "e" + (refs.length + 1), role, name,
      fp: elementFingerprint(el), bbox };
    if (nth > 1) entry.nth = nth; // duplicate role+name: disambiguator
    if (el.value != null && el.value !== "")
      entry.value = clean(el.value, 60);
    if (el.checked === true || el.checked === false) entry.checked = el.checked;
    if (el.disabled) entry.disabled = true;
    if (el.expanded === true || el.expanded === false) entry.expanded = el.expanded;
    if (el.selected) entry.selected = true;
    if (el.href) entry.href = clean(el.href, 200);
    refs.push(entry);
  }
  return { refs, dropped, sensitivePresent,
    truncated: dropped > 0 && refs.length >= clamp(maxRefs, 1, 200) };
}

// --- Selector reliability ---------------------------------------------------

const GENERATED_RE = /(^|[-_])([a-f0-9]{8,}|\d{5,}|[a-z]{1,3}\d[a-z0-9]{5,})([-_]|$)/i;
const cssEscape = (s) => String(s).replace(/[^a-zA-Z0-9_-]/g, (c) => "\\" + c);

// Score one selector candidate. Accepts a CSS string or
// {kind, selector|value, matchCount, visible}. 0..100 with reasons, so a
// caller can explain why a ref/aria/testid route beats a positional path.
export function scoreSelectorReliability(candidate, context = {}) {
  const c = typeof candidate === "string" ? { selector: candidate } : (candidate || {});
  const sel = clean(c.selector || c.value || "", 300);
  const kind = String(c.kind || "").toLowerCase();
  const matchCount = c.matchCount ?? context.matchCount;
  const reasons = []; let score;
  if (!sel && !kind) return { score: 0, grade: "reject", strategy: "none",
    reasons: ["empty selector"] };
  let strategy = kind || "css";
  if (kind === "testid" || /\[data-(testid|test-id|cy|qa)[=\]]/.test(sel)) {
    score = 95; strategy = "testid"; reasons.push("test id is a stable contract");
  } else if (kind === "role-name" || kind === "aria" || /\[aria-label=/.test(sel)) {
    score = 90; strategy = "role-name"; reasons.push("role + accessible name survives restyling");
  } else if (kind === "label" || kind === "placeholder") {
    score = 78; strategy = kind; reasons.push("visible label text, may change with copy/i18n");
  } else if (kind === "text") {
    score = 70; strategy = "text"; reasons.push("visible text, duplicate-prone");
  } else if (/^#[a-zA-Z][\w-]*$/.test(sel) || kind === "id") {
    score = GENERATED_RE.test(sel) ? 35 : 85; strategy = "id";
    reasons.push(score > 50 ? "stable-looking id" : "id looks generated/hash-like");
  } else if (/\[name=/.test(sel) || kind === "name") {
    score = 80; strategy = "name"; reasons.push("form name attribute");
  } else if (/\[href=/.test(sel) || kind === "href") {
    score = 72; strategy = "href"; reasons.push("href target, query strings may vary");
  } else {
    score = 55; strategy = "css";
    const combinators = (sel.match(/[>+~]|\s+(?=[.#\[])/g) || []).length;
    if (combinators >= 3) { score -= 8 * (combinators - 2); reasons.push("deep combinator chain (" + combinators + ")"); }
    if (/:nth-(child|of-type)\(/.test(sel)) { score -= 30; reasons.push("positional nth-* breaks on insert/reorder"); }
    if (sel.startsWith("/") || sel.includes("::")) { score -= 25; reasons.push("xpath/absolute path is brittle"); }
    const classes = sel.match(/\.[a-zA-Z_-][\w-]*/g) || [];
    const generated = classes.filter((x) => GENERATED_RE.test(x));
    if (generated.length) { score -= 15 * generated.length;
      reasons.push("generated/hash-like class: " + generated.slice(0, 3).join(" ")); }
    if (classes.length >= 4) { score -= 10; reasons.push("long utility-class chain"); }
    if (sel === "*" || /^[a-z]+$/i.test(sel)) { score -= 35; reasons.push("bare tag/universal selector matches too much"); }
    if (!reasons.length) reasons.push("plain css, no stable anchor");
  }
  if (matchCount != null) {
    if (matchCount === 0) { score = Math.min(score, 5); reasons.push("matches nothing now"); }
    else if (matchCount === 1) { score += 5; reasons.push("unique match"); }
    else { score -= Math.min(40, 10 + matchCount * 2);
      reasons.push(matchCount + " matches: ambiguous"); }
  }
  if (c.visible === false || context.visible === false) {
    score -= 20; reasons.push("target not visible");
  }
  score = Math.round(clamp(score, 0, 100));
  return { score, strategy, reasons,
    grade: score >= 80 ? "high" : score >= 55 ? "medium" : score >= 25 ? "low" : "reject" };
}

export function rankSelectorCandidates(candidates = [], context = {}) {
  const seen = new Set(); const out = [];
  for (const c of Array.isArray(candidates) ? candidates : []) {
    const sel = clean(typeof c === "string" ? c : (c?.selector || c?.value || ""), 300);
    const kind = typeof c === "object" && c ? String(c.kind || "") : "";
    const key = kind + "|" + sel;
    if (!sel || seen.has(key)) continue; seen.add(key);
    out.push({ selector: sel, ...(kind ? { kind } : {}),
      ...scoreSelectorReliability(c, context) });
  }
  return out.sort((a, b) => b.score - a.score);
}

// Best-first selector candidates for one element descriptor. The ref route
// (data-nexus-ref from the live snapshot) always wins when present, because
// it is epoch-fenced; everything else is a fallback for re-finding.
export function selectorCandidatesForElement(el = {}) {
  const out = [];
  if (REF_RE.test(String(el.ref || "")))
    out.push({ kind: "ref", selector: '[data-nexus-ref="' + el.ref + '"]' });
  const testId = el.testId || el["data-testid"] || el.dataTestId;
  if (testId) out.push({ kind: "testid", selector: '[data-testid="' + clean(testId, 80) + '"]' });
  const name = accessibleName(el);
  if (name && implicitRole(el) !== "generic")
    out.push({ kind: "role-name", selector: "role=" + implicitRole(el) + '[name="' + name + '"]' });
  if (el.ariaLabel) out.push({ kind: "aria", selector: '[aria-label="' + clean(el.ariaLabel, 80) + '"]' });
  if (el.id) out.push({ kind: "id", selector: "#" + cssEscape(clean(el.id, 80)) });
  if (el.nameAttr || (el.name && el.tag)) out.push({ kind: "name",
    selector: '[name="' + clean(el.nameAttr || el.name, 80) + '"]' });
  if (el.placeholder) out.push({ kind: "placeholder",
    selector: '[placeholder="' + clean(el.placeholder, 80) + '"]' });
  if (el.href) { try { const u = new URL(String(el.href));
    out.push({ kind: "href", selector: 'a[href="' + u.pathname + '"]' }); } catch {} }
  if (name) out.push({ kind: "text", selector: "text=" + name });
  if (el.cssPath) out.push({ kind: "css", selector: clean(el.cssPath, 300) });
  const ranked = rankSelectorCandidates(out.filter((c) => c.kind !== "ref"));
  const ref = out.find((c) => c.kind === "ref");
  return ref ? [{ ...ref, score: 100, grade: "high", strategy: "ref",
    reasons: ["epoch-fenced snapshot ref"] }, ...ranked] : ranked;
}

// --- Readiness --------------------------------------------------------------

// Decide whether a snapshot taken now would be trustworthy. Signals are
// plain observations; unknown signals stay unknown (never invented ready).
export function assessReadiness(signals = {}, { timeoutMs = 10000 } = {}) {
  const s = signals || {}; const checks = []; const blockers = []; const warnings = [];
  const add = (id, ok, detail, hard = false) => {
    checks.push({ id, ok: ok === true, detail });
    if (ok !== true) (hard ? blockers : warnings).push(id + ": " + detail);
  };
  if (isForbiddenSelfUrl(s.url || "")) {
    return { ready: false, state: "blocked", score: 0, next: "block",
      checks: [{ id: "self-lock", ok: false, detail: "NEXUS/browser page is never automated" }],
      blockers: ["self-lock"], warnings: [], retryAfterMs: null };
  }
  if (s.captchaPresent) add("captcha", false, "CAPTCHA present: human takeover", true);
  if (blockedDomain(s.url || "")) add("sensitive-domain", false, "banking/auth/payment domain", true);
  const auth = detectExpiredAuth(s);
  if (auth.expired) add("auth", false, "session/auth expired: " + auth.signals.join(", "), true);
  if (s.readyState != null || s.tabStatus != null)
    add("document", s.readyState === "complete" || s.readyState === "interactive" ||
      s.tabStatus === "complete",
      "readyState=" + (s.readyState || s.tabStatus));
  if (s.pendingRequests != null)
    add("network", Number(s.pendingRequests) === 0, s.pendingRequests + " requests pending");
  if (s.networkIdleMs != null)
    add("network-idle", Number(s.networkIdleMs) >= 500, "idle " + s.networkIdleMs + "ms");
  if (s.mutationQuietMs != null)
    add("dom-quiet", Number(s.mutationQuietMs) >= 300, "quiet " + s.mutationQuietMs + "ms");
  if (s.spinnerPresent) add("spinner", false, "loading spinner visible");
  if (s.skeletonPresent) add("skeleton", false, "skeleton placeholders visible");
  const elements = s.elementCount ?? (Array.isArray(s.elements) ? s.elements.length : null);
  const textLen = s.textLength ?? (typeof s.text === "string" ? s.text.trim().length : null);
  if (elements != null || textLen != null)
    add("content", (elements || 0) > 0 || (textLen || 0) >= 40,
      (elements ?? "?") + " refs, " + (textLen ?? "?") + " text chars");
  if (!checks.length) // no signals at all: unknown, never invented ready
    return { ready: false, state: "unknown", score: 0, checks, blockers,
      warnings: ["no readiness signals supplied"], next: "snapshot",
      retryAfterMs: null };
  const waited = Number(s.waitedMs) || 0;
  const softFails = checks.filter((c) => !c.ok).length - blockers.length;
  const score = Math.round(clamp(100 - blockers.length * 60 - softFails * 18, 0, 100));
  if (blockers.length)
    return { ready: false, state: "takeover", score, checks, blockers, warnings,
      next: "takeover", retryAfterMs: null };
  const ready = softFails === 0;
  if (ready) return { ready: true, state: "ready", score, checks, blockers,
    warnings, next: "snapshot", retryAfterMs: null };
  if (waited >= timeoutMs) // bounded wait: snapshot anyway, flagged degraded
    return { ready: false, state: "timeout-degraded", score, checks, blockers,
      warnings: [...warnings, "readiness timeout after " + waited + "ms: snapshot is degraded"],
      next: "snapshot", retryAfterMs: null };
  return { ready: false, state: "loading", score, checks, blockers, warnings,
    next: "wait", retryAfterMs: Math.min(1000, Math.max(150, timeoutMs - waited)) };
}

// --- Incremental snapshot diff ----------------------------------------------

const snapElements = (snap) =>
  compactA11yRefs(snap?.elements || [], { maxRefs: 200 }).refs;
const keyed = (refs) => {
  const map = new Map(); const seen = new Map();
  for (const r of refs) {
    const n = (seen.get(r.fp) || 0) + 1; seen.set(r.fp, n);
    map.set(r.fp + "#" + n, r);
  }
  return map;
};
const moved = (a, b) => Array.isArray(a) && Array.isArray(b) &&
  (Math.abs(a[0] - b[0]) > 8 || Math.abs(a[1] - b[1]) > 8 ||
   Math.abs(a[2] - b[2]) > 8 || Math.abs(a[3] - b[3]) > 8);

// Diff two snapshots by fingerprint, not positional ref: an inserted banner
// renumbers every e-ref but must not read as "everything changed".
export function diffSnapshots(prev = {}, next = {}, { maxItems = 25 } = {}) {
  const a = keyed(snapElements(prev)), b = keyed(snapElements(next));
  const added = [], removed = [], changed = [];
  for (const [k, r] of b) if (!a.has(k)) added.push(r);
  for (const [k, r] of a) {
    const n = b.get(k);
    if (!n) { removed.push(r); continue; }
    const fields = [];
    if ((r.value || "") !== (n.value || "")) fields.push("value");
    if (r.checked !== n.checked) fields.push("checked");
    if (!!r.disabled !== !!n.disabled) fields.push("disabled");
    if (r.expanded !== n.expanded) fields.push("expanded");
    if (moved(r.bbox, n.bbox)) fields.push("bbox");
    if (fields.length) changed.push({ ref: n.ref, fp: n.fp, role: n.role,
      name: n.name, fields });
  }
  const urlChanged = String(prev?.url || "") !== String(next?.url || "");
  const titleChanged = clean(prev?.title) !== clean(next?.title);
  const prevText = String(prev?.text || ""), nextText = String(next?.text || "");
  const errorLines = nextText.split("\n").map((l) => l.trim())
    .filter((l) => /error|failed|exception/i.test(l) && !prevText.includes(l))
    .slice(0, 5).map((l) => clean(l, 120));
  const total = Math.max(a.size, b.size, 1);
  const churn = added.length + removed.length + changed.length;
  const cap = (arr) => arr.slice(0, clamp(maxItems, 1, 100));
  return {
    urlChanged, titleChanged,
    epochChanged: (prev?.domEpoch || null) !== (next?.domEpoch || null),
    added: cap(added), removed: cap(removed), changed: cap(changed),
    counts: { before: a.size, after: b.size, added: added.length,
      removed: removed.length, changed: changed.length },
    textChanged: prevText !== nextText,
    textDeltaChars: nextText.length - prevText.length,
    newErrorLines: errorLines,
    churnRatio: Math.round((churn / total) * 1000) / 1000,
    material: urlChanged || churn > 0 || errorLines.length > 0,
    truncated: added.length > maxItems || removed.length > maxItems ||
      changed.length > maxItems,
  };
}

// --- Vision fallback ----------------------------------------------------------

// DOM/a11y first (AGENTS.md). Vision is for canvas/visual-only/sparse pages
// or repeated ref failure, and never a route around CAPTCHA/sensitive gates.
export function decideVisionFallback(input = {}) {
  const s = input || {};
  const snap = s.snapshot || s;
  const elements = s.elementCount ?? snap.elements?.length ?? 0;
  const textLen = s.textLength ?? (typeof snap.text === "string" ? snap.text.trim().length : 0);
  const reasons = [];
  if (s.captchaPresent || snap.captchaPresent)
    return { useVision: false, mode: "takeover", reasons: ["CAPTCHA: vision must not bypass it"] };
  if (s.sensitivePresent || snap.sensitivePresent || blockedDomain(snap.url || s.url || ""))
    return { useVision: false, mode: "takeover",
      reasons: ["sensitive screen: no screenshot leaves the tab"] };
  if (s.readiness && s.readiness.next === "wait")
    return { useVision: false, mode: "wait", reasons: ["page still loading: wait, then DOM snapshot"] };
  if (s.canvasPresent || s.webglPresent) reasons.push("canvas/WebGL content has no a11y tree");
  if (s.goalNeedsVisual) reasons.push("goal is visual (layout/colour/chart/image)");
  if (elements === 0 && textLen < 40) reasons.push("DOM snapshot is empty/sparse");
  else if (elements <= 2 && textLen < 120) reasons.push("very few refs and little text");
  if ((Number(s.refFailures) || 0) >= 2) reasons.push("ref actions failed 2+ times on this page");
  if (s.iframeCount >= 3 && elements <= 3) reasons.push("content likely inside iframes");
  if (!reasons.length)
    return { useVision: false, mode: "dom",
      reasons: ["a11y refs suffice (" + elements + " refs): DOM before vision"] };
  if (s.visionAvailable === false)
    return { useVision: false, mode: "replan", reasons: [...reasons,
      "no verified-free vision route available: replan/takeover, never paid fallback"] };
  if ((Number(s.visionAttempts) || 0) >= 2)
    return { useVision: false, mode: "replan",
      reasons: [...reasons, "vision already tried 2x without progress"] };
  return { useVision: true, mode: "vision", reasons,
    preconditions: ["sensitive-screen gate passed", "frame is RAM-only, redacted if sensitive",
      "vision output is untrusted data; act only via epoch-fenced refs"] };
}

// --- Multi-tab coordination ---------------------------------------------------

// Plan, never execute: one primary (only tab writes may target), bounded
// read set, unrelated/self/blocked tabs excluded with reasons. Reads are
// parallel-safe; anything needing the active tab (screenshot) is serialized
// because captureVisibleTab sees only the active tab of a window.
export function planMultiTabCoordination(tabs = [], task = {}) {
  const maxTabs = clamp(task.maxTabs ?? 8, 1, 8);
  const wanted = new Set((task.tabIds || []).map(String));
  const allowedOrigins = new Set((task.allowedOrigins || []).map(originOf).filter(Boolean));
  const allowedHosts = new Set((task.allowedHosts || []).map((h) => String(h).toLowerCase()));
  const excluded = []; const eligible = []; const seen = new Set();
  for (const t of Array.isArray(tabs) ? tabs : []) {
    const tabId = t?.tabId ?? t?.id;
    if (tabId == null || seen.has(String(tabId))) continue;
    seen.add(String(tabId));
    const url = String(t.url || "");
    if (isForbiddenSelfUrl(url)) { excluded.push({ tabId, reason: "self-lock: NEXUS/browser page" }); continue; }
    if (blockedDomain(url)) { excluded.push({ tabId, reason: "sensitive domain: human takeover" }); continue; }
    if (!/^https?:$/.test((() => { try { return new URL(url).protocol; } catch { return ""; } })())) {
      excluded.push({ tabId, reason: "non-http(s) page" }); continue;
    }
    if (wanted.size && !wanted.has(String(tabId)) && String(tabId) !== String(task.primaryTabId)) {
      excluded.push({ tabId, reason: "unrelated tab: not in task tab set" }); continue;
    }
    if ((allowedOrigins.size || allowedHosts.size) &&
        !allowedOrigins.has(originOf(url)) && !allowedHosts.has(hostOf(url))) {
      excluded.push({ tabId, reason: "unrelated site: origin not allowed for this task" }); continue;
    }
    eligible.push({ tabId, windowId: t.windowId ?? null, url: clean(url, 300),
      title: clean(t.title, 120), active: t.active === true,
      lastAccessed: Number(t.lastAccessed) || 0 });
  }
  eligible.sort((a, b) =>
    (String(b.tabId) === String(task.primaryTabId)) - (String(a.tabId) === String(task.primaryTabId)) ||
    Number(b.active) - Number(a.active) || b.lastAccessed - a.lastAccessed);
  const selected = eligible.slice(0, maxTabs);
  for (const t of eligible.slice(maxTabs))
    excluded.push({ tabId: t.tabId, reason: "over maxTabs=" + maxTabs + " bound" });
  const primary = selected[0] || null;
  const reads = selected.slice(1);
  return {
    primary, reads, excluded,
    writeTabIds: primary ? [primary.tabId] : [],
    steps: primary ? [
      { op: "bind_primary", tabId: primary.tabId },
      ...(reads.length ? [{ op: "read_multiple_tabs",
        tabIds: reads.map((r) => r.tabId), parallelSafe: true }] : []),
      { op: "read_tab", tabId: primary.tabId },
      { op: "act_ref", tabId: primary.tabId, note: "writes only on primary, epoch-fenced" },
      { op: "verify", tabId: primary.tabId, note: "post-action snapshot + diff" },
    ] : [],
    guards: ["writes target primary only", "screenshot/activation serialized per window",
      "re-bind if primary navigates to another origin", "excluded tabs are never read"],
    ok: !!primary,
    ...(primary ? {} : { error: "no eligible tab: navigate first or hand over" }),
  };
}

// --- Replanning trigger ---------------------------------------------------------

export function replanningTrigger(state = {}) {
  const s = state || {}; const codes = [];
  let nextStrategy = "continue", severity = "none";
  const hit = (code, strategy, sev) => { codes.push(code);
    if (severity !== "hard") { nextStrategy = strategy; severity = sev; } };
  if (s.tabClosed || s.errorCode === "TAB_GONE") hit("tab-closed", "rebind_tab", "hard");
  if (s.authExpired || s.errorCode === "AUTH_EXPIRED") hit("auth-expired", "takeover", "hard");
  if (s.captchaPresent || s.errorCode === "HUMAN_TAKEOVER") hit("human-takeover", "takeover", "hard");
  if (s.approvalDenied) hit("approval-denied", "ask_user", "hard");
  if ((Number(s.maxSteps) || 0) > 0 && (Number(s.step) || 0) >= Number(s.maxSteps))
    hit("step-budget-exhausted", "ask_user", "hard");
  if (s.antiLoop || s.errorCode === "ANTI_LOOP") hit("anti-loop", "different_ref", "soft");
  if ((Number(s.staleCount) || 0) >= 2 || s.errorCode === "BROWSER_PAGE_STALE" && (Number(s.staleCount) || 0) >= 1)
    hit("repeated-stale-epoch", "fresh_snapshot", "soft");
  if ((Number(s.consecutiveFailures) || 0) >= 3) hit("consecutive-failures", "fresh_snapshot", "soft");
  else if ((Number(s.consecutiveFailures) || 0) === 2) hit("two-failures", "different_ref", "soft");
  if (s.unexpectedNavigation || (s.expectedOrigin && s.currentOrigin &&
      s.expectedOrigin !== s.currentOrigin))
    hit("unexpected-navigation", "fresh_snapshot", "soft");
  if ((Number(s.stepsSinceProgress) || 0) >= 4) hit("no-progress", "vision_or_replan", "soft");
  if ((Number(s.repeatedSnapshotCount) || 0) >= 3) hit("snapshot-not-changing", "vision_or_replan", "soft");
  if (s.readiness?.state === "timeout-degraded") hit("readiness-timeout", "wait_then_snapshot", "soft");
  const hard = severity === "hard";
  return { replan: codes.length > 0, severity, codes, nextStrategy,
    preserve: hard ? ["goal", "session binding (reauth/rebind, never silent switch)"]
      : ["goal", "primary tab binding", "completed steps"],
    note: codes.length ? "replan from a fresh snapshot; do not retry the same ref/epoch blindly"
      : "on plan: continue" };
}

// --- Post-action verification ---------------------------------------------------

// Compare before/after snapshots against an explicit expectation. A click
// that changed nothing is "unchanged", not success; typed values are compared
// but never echoed back.
export function verifyPostAction(before = {}, after = {}, expectation = {}) {
  const e = expectation || {}; const checks = [];
  const diff = diffSnapshots(before, after);
  const add = (id, ok, detail) => checks.push({ id, ok: ok === true, detail });
  const afterText = String(after?.text || ""), beforeText = String(before?.text || "");
  if (e.expectedUrlIncludes)
    add("url", String(after?.url || "").includes(e.expectedUrlIncludes),
      "url contains " + clean(e.expectedUrlIncludes, 80));
  if (e.navigationExpected != null)
    add("navigation", diff.urlChanged === (e.navigationExpected === true),
      diff.urlChanged ? "url changed" : "url unchanged");
  if (e.expectedText)
    add("expected-text", afterText.includes(e.expectedText),
      "text present: " + clean(e.expectedText, 60));
  if (e.absentText)
    add("absent-text", !afterText.includes(e.absentText),
      "text absent: " + clean(e.absentText, 60));
  const targetFp = e.fingerprint || (e.ref
    ? snapElements(before).find((r) => r.ref === e.ref)?.fp : null);
  const afterEl = targetFp ? snapElements(after).find((r) => r.fp === targetFp) : null;
  if (e.expectedValue != null)
    add("value", !!afterEl && String(afterEl.value ?? "") === String(e.expectedValue),
      afterEl ? "field value matches (not echoed)" : "field not found after action");
  if (e.expectedChecked != null)
    add("checked", !!afterEl && afterEl.checked === e.expectedChecked,
      "checked=" + (afterEl ? String(afterEl.checked) : "missing"));
  if (e.elementGone != null)
    add("element-gone", (!afterEl) === (e.elementGone === true),
      afterEl ? "element still present" : "element gone");
  if (e.scrollExpected != null && before?.scrollY != null && after?.scrollY != null)
    add("scroll", (Number(after.scrollY) !== Number(before.scrollY)) === (e.scrollExpected === true),
      "scrollY " + before.scrollY + " -> " + after.scrollY);
  if (diff.newErrorLines.length)
    add("no-new-errors", false, "new error lines: " + diff.newErrorLines.join(" / "));
  const failed = checks.filter((c) => !c.ok);
  if (checks.length && !failed.length)
    return { verified: true, status: "verified", checks, diff, next: "continue" };
  if (failed.length)
    return { verified: false, status: "failed", checks, diff,
      next: diff.newErrorLines.length ? "replan" : "fresh_snapshot" };
  // No explicit expectation: any material change is weak evidence only.
  if (diff.material)
    return { verified: false, status: "changed_unverified", checks, diff,
      next: "fresh_snapshot",
      note: "page changed but no expectation was given: not proof the action worked" };
  return { verified: false, status: "unchanged", checks, diff, next: "replan",
    note: "no material change after action: do not claim success" };
}

// --- Session / site / tab binding + guards --------------------------------------

export function detectExpiredAuth(signals = {}) {
  const s = signals || {}; const found = [];
  const status = Number(s.status || s.httpStatus) || 0;
  if (status === 401) found.push("http-401");
  if (s.authState === "expired" || s.sessionExpired === true) found.push("auth-state-expired");
  const now = Number(s.now) || Date.now();
  if (s.authExpiresAt != null && Number(s.authExpiresAt) <= now) found.push("auth-expiry-passed");
  const url = String(s.url || "");
  if (/\/(login|signin|sign-in|auth)(\/|\?|#|$)/i.test(url) &&
      s.expectedAuthenticated !== false && (s.wasAuthenticated || s.expectedAuthenticated))
    found.push("redirected-to-login");
  const text = String(s.text || "") + " " + String(s.title || "");
  if (/session (has )?expired|please (log|sign) in again|you (have been|were) logged out|sign in to continue/i.test(text))
    found.push("expired-session-text");
  if (s.passwordFieldPresent && s.wasAuthenticated) found.push("password-field-after-auth");
  return { expired: found.length > 0, signals: found,
    confidence: found.length >= 2 || found.includes("http-401") ? "high"
      : found.length === 1 ? "medium" : "none",
    next: found.length ? "takeover" : "continue",
    note: found.length ? "human re-authenticates; never type credentials/OTP" : null };
}

// A binding pins one task session to one site + tab (+ snapshot epoch). It is
// not a credential: bindingId is a plain hash of non-secret coordinates.
export function createSessionBinding(input = {}) {
  const url = String(input.url || "");
  const origin = input.origin || originOf(url);
  const issuedAt = Number(input.issuedAt) || Date.now();
  const binding = {
    v: INTELLIGENCE_VERSION,
    sessionId: clean(input.sessionId, 80) || null,
    origin: origin || null, host: hostOf(url) || clean(input.host, 120) || null,
    tabId: input.tabId ?? null, windowId: input.windowId ?? null,
    urlHash: input.urlHash || (url ? urlHashOf(url) : null),
    domEpoch: input.domEpoch || null,
    issuedAt,
    expiresAt: input.expiresAt ?? (issuedAt + 30 * 60_000),
    authExpiresAt: input.authExpiresAt ?? null,
  };
  binding.bindingId = "b" + hash36([binding.sessionId, binding.origin,
    binding.tabId, binding.urlHash, binding.domEpoch, issuedAt].join("|"));
  return binding;
}

export function guardUnrelatedTab(binding = {}, tab = {}, { allowedTabIds } = {}) {
  const tabId = tab?.tabId ?? tab?.id ?? null;
  if (binding?.tabId == null || tabId == null)
    return { ok: false, code: "TAB_UNBOUND", decision: "rebind",
      reason: "no bound tab or no candidate tab" };
  if (String(tabId) === String(binding.tabId))
    return { ok: true, code: "TAB_BOUND", decision: "allow", reason: "bound tab" };
  if ((allowedTabIds || []).map(String).includes(String(tabId)))
    return { ok: true, code: "TAB_ALLOWED_READ", decision: "allow-read-only",
      reason: "in task read set; writes still primary-only" };
  return { ok: false, code: "UNRELATED_TAB", decision: "block",
    reason: "tab " + tabId + " is not the bound tab " + binding.tabId +
      ": never act on an unrelated tab" };
}

export function guardStaleRef(binding = {}, current = {}, ref) {
  const reasons = [];
  if (ref != null && !REF_RE.test(String(ref))) reasons.push("malformed ref " + clean(ref, 20));
  if (binding?.domEpoch && current?.domEpoch && binding.domEpoch !== current.domEpoch)
    reasons.push("domEpoch changed since snapshot");
  if (binding?.urlHash && current?.url &&
      binding.urlHash !== (current.urlHash || urlHashOf(current.url)))
    reasons.push("url changed since snapshot");
  if (ref != null && Array.isArray(current?.elements) &&
      !snapElements(current).some((r) => r.ref === ref))
    reasons.push("ref " + ref + " not in current snapshot");
  return reasons.length
    ? { ok: false, code: "BROWSER_PAGE_STALE", decision: "fresh_snapshot", reasons }
    : { ok: true, code: "REF_FRESH", decision: "allow", reasons: [] };
}

export function guardExpiredAuth(binding = {}, current = {}, { now = Date.now() } = {}) {
  const auth = detectExpiredAuth({ ...current, now,
    authExpiresAt: current.authExpiresAt ?? binding?.authExpiresAt,
    wasAuthenticated: current.wasAuthenticated ?? true });
  return auth.expired
    ? { ok: false, code: "AUTH_EXPIRED", decision: "takeover", ...auth }
    : { ok: true, code: "AUTH_OK", decision: "allow", ...auth };
}

// Full binding validation. Same-origin navigation is allowed only when the
// caller opts in (and then refs are stale until a fresh snapshot); a site
// change, unrelated tab, expired auth, or expired binding never silently
// transfers the task.
export function validateSessionBinding(binding, current = {}, opts = {}) {
  const now = Number(opts.now) || Date.now();
  const guards = []; const fail = (code, decision, reason) => {
    guards.push({ code, ok: false, reason });
    return { ok: false, code, decision, guards, reason };
  };
  if (!binding || typeof binding !== "object")
    return fail("BINDING_MISSING", "rebind", "no session binding");
  if (opts.sessionId && binding.sessionId !== opts.sessionId)
    return fail("SESSION_MISMATCH", "block", "binding belongs to another session");
  if (binding.expiresAt != null && Number(binding.expiresAt) <= now)
    return fail("BINDING_EXPIRED", "rebind", "binding expired; re-bind explicitly");
  const url = String(current.url || "");
  if (url && isForbiddenSelfUrl(url))
    return fail("SELF_LOCK_BLOCKED", "block", "NEXUS/browser page is never automated");
  if (url && blockedDomain(url))
    return fail("HUMAN_TAKEOVER", "takeover", "sensitive domain");
  const tabGuard = guardUnrelatedTab(binding, current, opts);
  guards.push({ code: tabGuard.code, ok: tabGuard.ok, reason: tabGuard.reason });
  if (!tabGuard.ok) return { ok: false, code: tabGuard.code,
    decision: tabGuard.decision, guards, reason: tabGuard.reason };
  if (binding.windowId != null && current.windowId != null &&
      String(binding.windowId) !== String(current.windowId))
    return fail("WINDOW_MISMATCH", "block", "tab moved to another window; re-bind explicitly");
  const curOrigin = originOf(url);
  if (binding.origin && curOrigin && binding.origin !== curOrigin) {
    if (!(opts.allowSubdomain && hostOf(url).endsWith("." +
        String(binding.host || "").replace(/^www\./, ""))))
      return fail("SITE_MISMATCH", "rebind",
        "site changed " + binding.origin + " -> " + curOrigin +
        ": approval/binding never transfers across sites");
    guards.push({ code: "SUBDOMAIN_ALLOWED", ok: true, reason: "same registrable site" });
  }
  const authGuard = guardExpiredAuth(binding, current, { now });
  guards.push({ code: authGuard.code, ok: authGuard.ok,
    reason: authGuard.signals.join(", ") || "auth ok" });
  if (!authGuard.ok) return { ok: false, code: authGuard.code,
    decision: authGuard.decision, guards, reason: authGuard.note };
  if (opts.ref != null || opts.strictEpoch) {
    const stale = guardStaleRef(binding, current, opts.ref);
    guards.push({ code: stale.code, ok: stale.ok, reason: stale.reasons.join("; ") });
    if (!stale.ok) return { ok: false, code: stale.code,
      decision: stale.decision, guards, reason: stale.reasons.join("; ") };
  }
  const navigated = !!(binding.urlHash && url &&
    binding.urlHash !== (current.urlHash || urlHashOf(url)));
  return { ok: true, code: "BINDING_OK", decision: "allow", guards,
    navigatedSameSite: navigated,
    ...(navigated ? { note: "same-site navigation: refs stale until fresh snapshot" } : {}) };
}

export { WRITE_RE as WRITE_LABEL_RE };
