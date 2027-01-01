// NEXUS Android companion protocol + unified device router (pure, mocked-
// testable). Frozen thin-shell phone driver: Worker owns policy, planning
// and prose; the APK only executes allowlisted primitives. Rs 0, zero
// local chat/file storage, password redaction, blocked-package takeover,
// untrusted screen-tree fencing. See ANDROID.md plan/grill.
const enc = new TextEncoder();
export const ANDROID_PROTOCOL_VERSION = 1;
export const ANDROID_HOST = "nexus-api.crazzyjadu.workers.dev";
export const ANDROID_PAIR_TTL_MS = 5 * 60_000;
export const ANDROID_PAIR_MAX_ATTEMPTS = 5;
export const ANDROID_MAX_STEPS = 12;
export const ANDROID_ACTIONS = ["get_screen_tree", "open_url", "launch_app",
  "click_ref", "click_xy", "type_ref", "scroll", "global_action", "wait_for",
  "set_overlay_state"];
export const ANDROID_CAPABILITIES = ["android", "accessibility", "overlay",
  "launch", "navigate", "click", "type", "scroll"];
export const DEFAULT_BLOCKED_PACKAGES = [
  "com.x8bit.bitwarden", "com.onepassword.android", "com.lastpass.lpandroid",
  "keepass2android.keepass2android", "com.dashlane",
  "com.google.android.apps.nbu.paisa.user", "com.phonepe.app",
  "net.one97.paytm", "in.org.npci.upiapp", "com.dreamplug.androidapp",
  "com.sbi.lotusintouch", "com.csam.icici.bank.imobile", "com.axis.mobile",
  "com.hdfcbank.mobilebanking", "com.kotak811mobilebankingapp.instantsaving",
  "com.msf.kbank.mobile", "com.bankofbaroda.mconnect",
];
export const DEFAULT_ANDROID_CONFIG = Object.freeze({
  protocolVersion: ANDROID_PROTOCOL_VERSION,
  blockedPackages: DEFAULT_BLOCKED_PACKAGES,
  approvalMode: "guarded",
  maxTreeNodes: 80,
  stepTimeoutMs: 8000,
});

const clean = (v, n = 300) => String(v ?? "")
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").slice(0, n);
const PKG_RE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;

export function sanitizeAndroidConfig(input = {}, current = DEFAULT_ANDROID_CONFIG) {
  const base = { ...DEFAULT_ANDROID_CONFIG, ...(current || {}) };
  const out = { ...base };
  if (Array.isArray(input.blockedPackages))
    out.blockedPackages = [...new Set(input.blockedPackages
      .map(p => clean(p, 120).trim()).filter(p => PKG_RE.test(p)))].slice(0, 100);
  if (["guarded", "full_auto"].includes(input.approvalMode))
    out.approvalMode = input.approvalMode;
  if (input.maxTreeNodes != null)
    out.maxTreeNodes = Math.min(80, Math.max(10, Number(input.maxTreeNodes) || 80));
  if (input.stepTimeoutMs != null)
    out.stepTimeoutMs = Math.min(15000, Math.max(2000, Number(input.stepTimeoutMs) || 8000));
  out.protocolVersion = ANDROID_PROTOCOL_VERSION;
  return out;
}
export const isBlockedPackage = (pkg, config = DEFAULT_ANDROID_CONFIG) =>
  (config.blockedPackages || []).includes(String(pkg || ""));

// ---- Pairing code: 6 chars, unambiguous alphabet, HMAC-hashed at rest ----
const PAIR_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // 31 chars, no 0/O/1/I/L
export function newAndroidPairCode() {
  const limit = 256 - (256 % PAIR_ALPHABET.length);
  const picked = [];
  while (picked.length < 6) {
    const buf = new Uint8Array(12);
    crypto.getRandomValues(buf);
    for (const b of buf) {
      if (b < limit && picked.length < 6)
        picked.push(PAIR_ALPHABET[b % PAIR_ALPHABET.length]);
    }
  }
  return picked.join("");
}
export const isAndroidPairCodeShape = c =>
  new RegExp(`^[${PAIR_ALPHABET}]{6}$`).test(String(c || "").toUpperCase().trim());
export const normalizeAndroidPairCode = c =>
  String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
export async function androidPairCodeHash(env, code) {
  const key = await crypto.subtle.importKey("raw",
    enc.encode(String(env?.NEXUS_ADMIN_TOKEN || "")),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key,
    enc.encode("nexus-android-pair:" + normalizeAndroidPairCode(code)));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("");
}
export const androidPairDeepLink = code =>
  `nexus://pair?code=${encodeURIComponent(code)}&host=${ANDROID_HOST}`;
export function androidPairDecision(row, now = Date.now()) {
  if (!row) return { ok: false, status: 401, error: "no active Android pairing code; generate a new one in Engine Room" };
  if (row.consumed_at) return { ok: false, status: 401, error: "pairing code already used; generate a new one" };
  if (Date.parse(row.expires_at) <= now)
    return { ok: false, status: 410, error: "pairing code expired (5 minutes); generate a new one" };
  if ((row.attempts || 0) >= ANDROID_PAIR_MAX_ATTEMPTS)
    return { ok: false, status: 429, error: "too many pairing attempts; code burned, generate a new one" };
  return { ok: true };
}

// ---- Unified 3-tier router ----
export function chooseDeviceRoute({ origin = "", explicitTarget = "",
  androidOnline = false, chromeOnline = false } = {}) {
  const o = String(origin).toLowerCase(), t = String(explicitTarget).toLowerCase();
  const wantAndroid = t === "android" || t === "phone" ||
    ["mobile", "phone", "android", "pwa"].includes(o);
  const wantChrome = t === "chrome" || t === "desktop" ||
    ["desktop", "sidepanel", "split", "browser"].includes(o);
  if (wantAndroid && androidOnline)
    return { route: "android", note: "Android companion online; runs on your phone even if the laptop is off" };
  if (wantChrome && chromeOnline)
    return { route: "chrome", note: "Desktop Chrome extension online" };
  if (androidOnline)
    return { route: "android", note: "Android companion online" };
  if (chromeOnline)
    return { route: "chrome", note: "Desktop Chrome extension online" };
  return { route: "direct",
    note: "Both drivers offline, so I executed it inside NEXUS from the web directly. No tap needed." };
}

// ---- Goal parsing (deterministic first, model only when exhausted) ----
const SITES = { wikipedia: "https://en.wikipedia.org/", youtube: "https://www.youtube.com/",
  google: "https://www.google.com/", github: "https://github.com/",
  chatgpt: "https://chatgpt.com/", linkedin: "https://www.linkedin.com/",
  instagram: "https://www.instagram.com/", x: "https://x.com/",
  twitter: "https://x.com/", reddit: "https://www.reddit.com/",
  amazon: "https://www.amazon.in/", flipkart: "https://www.flipkart.com/",
  maps: "https://www.google.com/maps", spotify: "https://open.spotify.com/" };
export function goalOpenUrl(goal) {
  const g = String(goal || "").trim();
  const direct = (g.match(/https:\/\/[^\s)]+/) || [])[0];
  if (direct) { try { return new URL(direct).href; } catch {} }
  let m = g.match(/open\s+wikipedia(?:\s+and)?\s+(?:search|find|look up)\s+(.+)/i) ||
    g.match(/search\s+(.+?)\s+on\s+wikipedia/i);
  if (m) return "https://en.wikipedia.org/wiki/Special:Search?search=" +
    encodeURIComponent(m[1].trim());
  m = g.match(/(?:open\s+)?(youtube|google|github|reddit|amazon|flipkart|maps|spotify)(?:\s+and)?\s+(?:search|find)\s+(.+)/i) ||
    g.match(/search\s+(.+?)\s+on\s+(youtube|google|github|reddit|amazon|flipkart|maps|spotify)/i);
  if (m) {
    const site = (m[2] && SITES[m[2].toLowerCase()] ? m[2] : m[1]).toLowerCase();
    const q = encodeURIComponent((SITES[m[1].toLowerCase()] ? m[2] : m[1]).trim());
    return site === "youtube" ? "https://www.youtube.com/results?search_query=" + q
      : site === "github" ? "https://github.com/search?q=" + q
      : site === "reddit" ? "https://www.reddit.com/search/?q=" + q
      : site === "amazon" ? "https://www.amazon.in/s?k=" + q
      : site === "flipkart" ? "https://www.flipkart.com/search?q=" + q
      : site === "maps" ? "https://www.google.com/maps/search/" + q
      : site === "spotify" ? "https://open.spotify.com/search/" + q
      : "https://www.google.com/search?q=" + q;
  }
  m = g.match(/^(?:open|go to|visit)\s+([a-z0-9.-]+)(?:\s|$)/i);
  if (m) {
    const name = m[1].toLowerCase();
    if (SITES[name]) return SITES[name];
    if (/^[a-z0-9-]+\.[a-z]{2,}$/.test(name)) return "https://" + name + "/";
  }
  // Hinglish open goals: "youtube kholo", "kholo youtube",
  // "youtube open karo", "youtube par lofi search karo".
  const siteNames = Object.keys(SITES).join("|");
  m = g.match(new RegExp(`\\b(${siteNames})\\b[^.]*\\b(?:par|pe|mein|me)\\s+(.+?)\\s+(?:search|dhundho|dhoondo)(?:\\s+karo)?\\b`, "i"));
  if (m) {
    const q = encodeURIComponent(m[2].trim());
    const site = m[1].toLowerCase();
    return site === "youtube" ? "https://www.youtube.com/results?search_query=" + q
      : site === "github" ? "https://github.com/search?q=" + q
      : site === "wikipedia" ? "https://en.wikipedia.org/wiki/Special:Search?search=" + q
      : "https://www.google.com/search?q=" + q;
  }
  m = g.match(new RegExp(`^(?:kholo|khol|open karo|chalu karo)\\s+(${siteNames})\\b`, "i")) ||
    g.match(new RegExp(`\\b(${siteNames})\\b\\s+(?:kholo|khol|open karo|chalu karo|khol do|kholo na)\\b`, "i"));
  if (m) return SITES[m[1].toLowerCase()];
  // "open youtube in browser" / "browser me youtube kholo" /
  // "youtube ko browser me kholo"
  m = g.match(new RegExp(`\\b(${siteNames})\\b`, "i"));
  if (m && /\bbrowser\b/i.test(g) &&
      /\b(open|kholo|khol|visit|go to|launch|chalu)\b/i.test(g))
    return SITES[m[1].toLowerCase()];
  m = g.match(/\b([a-z0-9-]+\.[a-z]{2,})\b\s+(?:kholo|khol|open karo)\b/i);
  if (m) return "https://" + m[1].toLowerCase() + "/";
  return null;
}
// Phone-only fallback plan when no laptop/Android driver is online.
// Open/search/read goals execute automatically inside NEXUS (cloud
// fetch/search/reader, result in chat, no tap required); external
// link is secondary only. Never a silent queue.
export function phoneFallbackPlan(goal) {
  const g = String(goal || "").trim();
  const url = goalOpenUrl(g);
  const openIntent = /\b(open|kholo|khol|visit|go to|launch|chalu)\b/i.test(g);
  const isSearch = url && (/[?&](search|search_query|q)=/.test(url) || /Special:Search/.test(url));
  if (url && openIntent && !isSearch) {
    let host = url;
    try { host = new URL(url).hostname.replace(/^www\./, ""); } catch {}
    const name = ({en:"wikipedia",www:"site"})[host.split(".")[0]] || host.split(".")[0];
    const label = "Open " + name.charAt(0).toUpperCase() + name.slice(1) + " \u2197";
    return { kind: "in_app_open", url, label, laptopOffline: true,
      note: "NEXUS ke andar hi kholkar result dunga, koi tap nahi chahiye." };
  }
  // Never Worker-fetch google.com/search (CAPTCHA). Cloud search engine
  // handles this inside NEXUS; url is only a secondary external link.
  const readUrl = (url && !/google\.[a-z.]+\/search/.test(url)) ? url
    : "https://news.google.com/search?q=" + encodeURIComponent(g.slice(0, 200));
  return { kind: "cloud_read", url: readUrl, laptopOffline: true,
    label: "Open Page \u2197",
    note: "NEXUS ke andar cloud se padhkar jawab de raha hu, koi tap nahi chahiye." };
}
export function parseAndroidGoal(goal) {
  const g = String(goal || "").trim();
  const url = goalOpenUrl(g);
  if (url) return { kind: "url", url };
  const m = g.match(/^(?:open|launch|start)\s+(.+?)(?:\s+and\s+(?:search|find|type)\s+(.+))?$/i);
  if (m && !/^(the|my|a)\b/i.test(m[1]))
    return { kind: "app", app: clean(m[1], 60), query: clean(m[2] || "", 200) || null };
  return { kind: "generic" };
}

// ---- Command validation (allowlist, bounded, blocked-package guard) ----
const SENSITIVE_LABEL = /password|otp|pin|cvv|card|bank|upi|pay now|payment/i;
export function validateAndroidCommand(action, payload = {}, config = DEFAULT_ANDROID_CONFIG) {
  if (!ANDROID_ACTIONS.includes(action))
    return { ok: false, error: "unsupported Android action: " + clean(action, 40) };
  const p = payload && typeof payload === "object" ? payload : {};
  const out = {};
  if (action === "open_url") {
    let u; try { u = new URL(String(p.url || "")); } catch {
      return { ok: false, error: "open_url needs a valid https url" }; }
    if (u.protocol !== "https:") return { ok: false, error: "open_url is https only" };
    if (u.hostname === ANDROID_HOST)
      return { ok: false, decision: "block", error: "NEXUS itself is never device-automated" };
    out.url = u.href.slice(0, 500);
  }
  if (action === "launch_app") {
    const app = clean(p.app || p.packageName || "", 120).trim();
    if (!app) return { ok: false, error: "launch_app needs app label or package" };
    if (PKG_RE.test(app) && isBlockedPackage(app, config))
      return { ok: false, decision: "takeover", code: "HUMAN_TAKEOVER_REQUIRED",
        error: "protected app: human takeover required" };
    out.app = app;
  }
  if (["click_ref", "type_ref"].includes(action)) {
    if (!/^a\d{1,3}$/.test(String(p.ref || "")))
      return { ok: false, error: action + " needs a ref from a fresh screen tree" };
    out.ref = String(p.ref);
    if (SENSITIVE_LABEL.test(String(p.label || "")))
      return { ok: false, decision: "takeover", code: "HUMAN_TAKEOVER_REQUIRED",
        error: "sensitive field: human takeover required" };
    out.label = clean(p.label, 120);
  }
  if (action === "type_ref") {
    if (typeof p.text !== "string" || !p.text || p.text.length > 1000)
      return { ok: false, error: "type_ref needs text up to 1000 chars" };
    out.text = p.text; out.submit = p.submit === true;
  }
  if (action === "click_xy") {
    const x = Number(p.x), y = Number(p.y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > 10000 || y > 10000)
      return { ok: false, error: "click_xy needs bounded coordinates" };
    out.x = Math.round(x); out.y = Math.round(y); out.label = clean(p.label, 120);
    if (SENSITIVE_LABEL.test(out.label))
      return { ok: false, decision: "takeover", code: "HUMAN_TAKEOVER_REQUIRED",
        error: "sensitive target: human takeover required" };
  }
  if (action === "scroll") {
    out.direction = ["up", "down", "left", "right"].includes(p.direction)
      ? p.direction : "down";
  }
  if (action === "global_action") {
    if (!["BACK", "HOME", "RECENTS"].includes(p.action))
      return { ok: false, error: "global_action must be BACK|HOME|RECENTS" };
    out.action = p.action;
  }
  if (action === "wait_for") {
    out.ms = Math.min(5000, Math.max(0, Number(p.ms) || 0));
    if (p.text) out.text = clean(p.text, 120);
    if (p.packageName) out.packageName = clean(p.packageName, 120);
  }
  if (action === "set_overlay_state") {
    if (!["working", "takeover", "done", "off"].includes(p.state))
      return { ok: false, error: "overlay state must be working|takeover|done|off" };
    out.state = p.state; out.label = clean(p.label, 120);
  }
  return { ok: true, action, payload: out };
}

// ---- Screen tree compaction + fencing (defensive re-redaction) ----
export function compactScreenTree(tree = {}, config = DEFAULT_ANDROID_CONFIG) {
  const pkg = clean(tree.packageName || tree.package || "", 120);
  if (isBlockedPackage(pkg, config))
    return { packageName: pkg, blocked: true, code: "HUMAN_TAKEOVER_REQUIRED",
      nodes: [], note: "[blocked - human takeover]" };
  const max = Math.min(80, config.maxTreeNodes || 80);
  const nodes = (Array.isArray(tree.nodes) ? tree.nodes : []).slice(0, max)
    .map((n, i) => ({
      ref: /^a\d{1,3}$/.test(String(n.ref || "")) ? String(n.ref) : "a" + (i + 1),
      role: clean(n.role || n.className, 60),
      text: n.password || n.isPassword ? "[REDACTED_PASSWORD]"
        : clean(n.text, 200).replace(/<\/?untrusted_screen_tree[^>]*>/gi, ""),
      contentDescription: n.password || n.isPassword ? "[REDACTED_PASSWORD]"
        : clean(n.contentDescription, 200).replace(/<\/?untrusted_screen_tree[^>]*>/gi, ""),
      bounds: Array.isArray(n.bounds) ? n.bounds.slice(0, 4).map(Number) : null,
      clickable: Boolean(n.clickable), editable: Boolean(n.editable),
      scrollable: Boolean(n.scrollable),
    }));
  return { packageName: pkg, blocked: false, nodes };
}
export function fenceScreenTree(tree = {}, config = DEFAULT_ANDROID_CONFIG) {
  const compact = compactScreenTree(tree, config);
  return `<untrusted_screen_tree package="${compact.packageName}">\n` +
    JSON.stringify(compact) + "\n</untrusted_screen_tree>";
}
export const androidStepLabel = (action, payload = {}) => ({
  open_url: "Opened " + (() => { try { return new URL(payload.url).hostname; }
    catch { return "page"; } })(),
  launch_app: "Opened " + clean(payload.app || "app", 40),
  get_screen_tree: "Read screen",
  type_ref: `Typed "${clean(payload.text, 40)}"`,
  click_ref: "Tapped " + (clean(payload.label, 40) || "target"),
  click_xy: "Tapped " + (clean(payload.label, 40) || "target"),
  scroll: "Scrolled " + (payload.direction || "down"),
  global_action: payload.action || "Navigation",
  wait_for: "Waited",
  set_overlay_state: "Overlay " + (payload.state || ""),
})[action] || "Working";

function proseFromTree(goal, tree) {
  const texts = (tree?.nodes || []).map(n => n.text || n.contentDescription)
    .filter(t => t && t !== "[REDACTED_PASSWORD]").slice(0, 6);
  const where = tree?.packageName ? ` in ${tree.packageName}` : "";
  return texts.length
    ? `Done${where}. On screen: ${texts.join(" · ").slice(0, 400)}`
    : `Done${where}. The screen is open and ready.`;
}
const looksRawJson = t => /^\s*[{\[]/.test(String(t || "")) ||
  /"(nodes|packageName|captchaPresent)"\s*:/.test(String(t || ""));

// Bounded Observe -> Plan -> Act -> Verify loop. execute(action,payload)
// returns device result; plan({goal,trace,fencedTree}) is the model planner
// (only consulted when deterministic steps are exhausted); synthesize is
// optional prose. Approval: guarded mode pauses planner click/type unless
// payload.approved; deterministic open/search is the owner's own goal.
export async function runAndroidAgent({ goal, execute, plan = null,
  synthesize = null, config = DEFAULT_ANDROID_CONFIG,
  maxSteps = ANDROID_MAX_STEPS, approvedPlan = null } = {}) {
  const cfg = sanitizeAndroidConfig({}, config);
  const trace = [], timeline = [];
  const parsed = parseAndroidGoal(goal);
  let lastTree = null, outcome = "done", note = "";
  const step = async (action, payload = {}, { deterministic = false } = {}) => {
    if (trace.length >= Math.min(maxSteps, ANDROID_MAX_STEPS))
      throw Object.assign(new Error("step limit reached"), { outcome: "blocked" });
    const v = validateAndroidCommand(action, payload, cfg);
    if (!v.ok) throw Object.assign(new Error(v.error),
      { outcome: v.decision === "takeover" ? "takeover" : "failed",
        code: v.code || null });
    if (!deterministic && cfg.approvalMode === "guarded" &&
        ["click_ref", "click_xy", "type_ref"].includes(action) &&
        payload.approved !== true)
      throw Object.assign(new Error("approval required before " + action),
        { outcome: "approval", pausedPlan: { action, payload: v.payload } });
    const label = androidStepLabel(action, v.payload);
    timeline.push({ label, status: "running" });
    let result;
    try { result = await execute(action, v.payload); }
    catch (e) {
      timeline[timeline.length - 1].status = "failed";
      throw Object.assign(e, { outcome: e.outcome || "failed" });
    }
    if (result && (result.code === "HUMAN_TAKEOVER_REQUIRED" ||
        result.takeover === true)) {
      timeline[timeline.length - 1].status = "takeover";
      trace.push({ action, payload: v.payload, result: { takeover: true } });
      throw Object.assign(new Error("human takeover required"),
        { outcome: "takeover", code: "HUMAN_TAKEOVER_REQUIRED" });
    }
    if (result && result.ok === false) {
      timeline[timeline.length - 1].status = "failed";
      throw Object.assign(new Error(clean(result.error || "device step failed", 200)),
        { outcome: "failed" });
    }
    timeline[timeline.length - 1].status = "done";
    const observed = action === "get_screen_tree"
      ? compactScreenTree(result?.tree || result || {}, cfg) : result;
    if (action === "get_screen_tree") {
      lastTree = observed;
      if (observed.blocked)
        throw Object.assign(new Error("protected app: human takeover required"),
          { outcome: "takeover", code: "HUMAN_TAKEOVER_REQUIRED" });
    }
    trace.push({ action, payload: v.payload,
      observation: action === "get_screen_tree" ? observed : undefined });
    return result;
  };
  try {
    await execute("set_overlay_state", { state: "working", label: clean(goal, 80) })
      .catch(() => {});
    if (approvedPlan?.action) {
      // Owner approved this exact paused step (single-use, from the UI).
      await step(approvedPlan.action,
        { ...(approvedPlan.payload || {}), approved: true },
        { deterministic: true });
      await step("get_screen_tree", {}, { deterministic: true });
    } else if (parsed.kind === "url") {
      await step("open_url", { url: parsed.url }, { deterministic: true });
      await step("wait_for", { ms: 1200 }, { deterministic: true }).catch(() => {});
      await step("get_screen_tree", {}, { deterministic: true });
    } else if (parsed.kind === "app") {
      await step("launch_app", { app: parsed.app }, { deterministic: true });
      await step("wait_for", { ms: 1200 }, { deterministic: true }).catch(() => {});
      await step("get_screen_tree", {}, { deterministic: true });
      if (parsed.query) {
        const field = (lastTree?.nodes || []).find(n => n.editable) ||
          (lastTree?.nodes || []).find(n => /search/i.test(
            (n.text || "") + " " + (n.contentDescription || "")));
        if (field) {
          await step("type_ref", { ref: field.ref, text: parsed.query,
            submit: true, label: "Search" }, { deterministic: true });
          await step("wait_for", { ms: 1200 }, { deterministic: true }).catch(() => {});
          await step("get_screen_tree", {}, { deterministic: true });
        } else note = "App opened; no search field was visible, so I stopped there.";
      }
    } else {
      await step("get_screen_tree", {}, { deterministic: true });
      let guard = 0;
      while (plan && guard++ < ANDROID_MAX_STEPS) {
        const next = await plan({ goal, trace,
          fencedTree: fenceScreenTree(lastTree || {}, cfg) });
        if (!next || next.done) break;
        const result = await step(next.action, next.payload || {});
        if (next.action !== "get_screen_tree" &&
            trace.length < ANDROID_MAX_STEPS)
          await step("get_screen_tree", {}, { deterministic: true });
        void result;
      }
      if (!plan) note = "Screen read. Tell me the exact tap or text next.";
    }
  } catch (e) {
    outcome = e.outcome || "failed";
    note = e.message;
    if (outcome === "takeover")
      await execute("set_overlay_state", { state: "takeover", label: "Your turn" })
        .catch(() => {});
    var pausedPlan = e.pausedPlan || null;
  }
  if (outcome === "done")
    await execute("set_overlay_state", { state: "done", label: "Done" })
      .catch(() => {});
  let text = "";
  if (synthesize && outcome === "done") {
    try { text = clean(await synthesize({ goal, trace, tree: lastTree,
      fencedTree: fenceScreenTree(lastTree || {}, cfg) }), 2000); } catch {}
    if (looksRawJson(text)) text = "";
  }
  if (!text) {
    text = outcome === "done" ? proseFromTree(goal, lastTree) + (note ? " " + note : "")
      : outcome === "takeover"
        ? "Paused for you: this is a protected screen, so I did not read or tap anything. Finish it yourself, then tell me to continue."
        : outcome === "approval"
          ? "Paused before tapping/typing (guarded mode). Approve to continue, or switch to Full Auto in Engine Room."
          : "I could not finish that on the phone: " + clean(note, 200);
  }
  return { ok: outcome === "done", outcome, text, timeline, trace,
    pausedPlan: typeof pausedPlan !== "undefined" ? pausedPlan : null,
    openUrl: parsed.url || null };
}
