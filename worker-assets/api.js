// Live backend connector. Zero-local chat. Same-origin (Worker/Pages) sessions
// stay HttpOnly-cookie-only. The cross-origin GitHub Pages surface cannot
// rely on third-party cookies on phones/PWAs, so login/pair-redeem return
// the revocable session once and it is kept ONLY in this module's volatile
// RAM for Authorization headers. It is never written to web storage,
// IndexedDB, Cache Storage, or the service worker, and is cleared on
// logout, 401, pagehide, and beforeunload. The HttpOnly cookie is still
// set as a second path. Admin token exchanged once, never stored. Rs 0.
const DEFAULT_API = "https://nexus-api.crazzyjadu.workers.dev";
export const apiBase = () =>
  (location.hostname.endsWith(".pages.dev")
    || location.hostname.endsWith(".workers.dev") ? "" : DEFAULT_API);
// Deterministic auth state: never render "signed out" merely because the
// boot probe has not returned yet. checking -> authenticated |
// unauthenticated | unknown (network/5xx after one retry). A generation
// counter makes stale probe results unable to overwrite a newer
// login/logout/API outcome.
let authState = "checking";
let ramSessionToken = "";
let authGeneration = 0;
let probeInFlight = null;
const authListeners = new Set();
const crossOriginApi = () => Boolean(apiBase()) ||
  new URLSearchParams(location.search).get("mode") === "sidepanel"; // extension iframe: Lax cookie may not ride, RAM session only
export const sessionState = () => authState;
export const hasSession = () => authState === "authenticated";
export function onSessionState(listener) {
  authListeners.add(listener);
  return () => authListeners.delete(listener);
}
function setAuthState(next) {
  if (next === "unauthenticated") { ramSessionToken = ""; clearApiCaches(); }
  if (authState === next) return authState;
  authState = next;
  for (const listener of [...authListeners]) {
    try { listener(authState); } catch { /* UI listener must not break auth */ }
  }
  return authState;
}
export const clearRamSession = () => {
  authGeneration++;
  setAuthState("unauthenticated");
};
export const setSessionPresent = v => {
  authGeneration++;
  setAuthState(v ? "authenticated" : "unauthenticated");
};
const authHeaders = (extra = {}) => ({
  "x-nexus-request": "1",
  ...(ramSessionToken ? { authorization: "Bearer " + ramSessionToken } : {}),
  ...extra
});
const sessionModeHeaders = () => crossOriginApi()
  ? { "x-nexus-ram-session": "1" }
  : { "x-nexus-cookie-only": "1" };
function acceptSession(data) {
  const token = typeof data?.sessionToken === "string" ? data.sessionToken : "";
  ramSessionToken = crossOriginApi() && token.startsWith("nxs_") && token.length >= 40
    ? token : "";
  authGeneration++;
  setAuthState("authenticated");
  const { sessionToken: _discarded, ...safe } = data || {};
  return safe;
}
let pairCodeRam = "";
export const setPairCode = code => { pairCodeRam = String(code || ""); };
export const getPairCode = () => pairCodeRam;
export const clearPairCode = () => { pairCodeRam = ""; };
export function probeSession() {
  if (probeInFlight) return probeInFlight;
  const generation = authGeneration;
  if (authState !== "authenticated") setAuthState("checking");
  probeInFlight = (async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(apiBase() + "/api/auth/session",
          { credentials: "include", cache: "no-store", headers: authHeaders() });
        if (generation !== authGeneration) return hasSession();
        if (res.status === 401) { setAuthState("unauthenticated"); return false; }
        if (res.ok) { setAuthState("authenticated"); return true; }
      } catch { /* one bounded retry below; never guess signed-out */ }
      if (attempt === 0) await new Promise(r => setTimeout(r, 350));
      if (generation !== authGeneration) return hasSession();
    }
    if (generation === authGeneration)
      setAuthState(ramSessionToken ? "authenticated" : "unknown");
    return hasSession();
  })().finally(() => { probeInFlight = null; });
  return probeInFlight;
}
export function ensureSession() {
  if (authState === "authenticated") return true;
  return probeSession();
}
// Startup request hygiene: identical in-flight GETs share one request;
// public health/models responses cache in volatile RAM for 60s only.
// Private data is never cached beyond the in-flight promise, and all
// of it clears on auth transitions. Nothing touches web storage.
const inFlightGets = new Map();
const publicCache = new Map();
export function clearApiCaches() { inFlightGets.clear(); publicCache.clear(); }
// Generic in-flight dedupe: concurrent callers with the same key share
// one promise; the entry is dropped when it settles (success or
// failure), and only if it is still the registered entry, so a cache
// clear + fresh request during flight is never evicted by the old one.
// This retains nothing after settle: it is not a response cache.
export function dedupeInFlight(map, key, create) {
  if (map.has(key)) return map.get(key);
  const p = Promise.resolve().then(create)
    .finally(() => { if (map.get(key) === p) map.delete(key); });
  map.set(key, p);
  return p;
}
export function api(path, opt = {}) {
  const method = (opt.method || "GET").toUpperCase();
  // Caller-specific requests (custom headers / abort signal) are never
  // deduped or cached: sharing them could hand one caller another's
  // response or ignore its cancellation.
  if (method !== "GET" || opt.headers || opt.signal) return apiOnce(path, opt);
  // Only public, unauthenticated status payloads may be retained, and
  // only in volatile RAM for 60s. Every private/authenticated GET is
  // deduped in flight only and forgotten the moment it settles, so no
  // private response is ever cached - authenticated or not.
  const pub = path.startsWith("/health") || path.startsWith("/models");
  const hit = pub && publicCache.get(path);
  if (hit && Date.now() - hit.at < 60000) return Promise.resolve(hit.data);
  return dedupeInFlight(inFlightGets, path, () => apiOnce(path, opt)
    .then(data => {
      if (pub) publicCache.set(path, { at: Date.now(), data });
      return data;
    }));
}
async function apiOnce(path, opt = {}) {
  const res = await fetch(apiBase() + path, {
    ...opt, credentials: "include", cache: "no-store",
    headers: { "content-type": "application/json", ...authHeaders(),
      ...(opt.headers || {}) }
  });
  if (res.status === 401) clearRamSession();
  else if (res.ok && (path.startsWith("/api/") || path === "/chat"))
    setAuthState("authenticated");
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`),
    { status: res.status, data });
  return data;
}
export async function login(adminToken) {
  const res = await fetch(apiBase() + "/api/auth/login", {
    method: "POST", credentials: "include",
    headers: { "content-type": "application/json", ...sessionModeHeaders() },
    body: JSON.stringify({ adminToken, label: "companion" })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return acceptSession(data);
}
export async function logout() {
  try { await api("/api/auth/logout", { method: "POST", body: "{}" }); } catch {}
  clearRamSession(); clearPairCode();
}
// SSE chat: real provider deltas relayed by the Worker. Status events
// surface routing/failover (e.g. 429 -> switching provider) live.
export async function chatStream(prompt, opts = {}) {
  const res = await fetch(apiBase() + "/chat", {
    method: "POST", credentials: "include", cache: "no-store", signal: opts.signal,
    headers: { "content-type": "application/json", ...authHeaders(),
      accept: "text/event-stream" },
    body: JSON.stringify({ prompt, stream: true, model: opts.model || undefined,
      provider: opts.provider || undefined, conversationId: opts.conversationId || undefined,
      fileIds: opts.fileIds || undefined, attachments: opts.attachments || undefined,
      regenerate: opts.regenerate || undefined, skipCache: opts.skipCache || undefined,
      deep: opts.deep || undefined, mode: opts.mode || undefined,
      targetMessageId: opts.targetMessageId || undefined,
      previousReply: opts.previousReply || undefined,
      previousProvider: opts.previousProvider || undefined,
      previousModel: opts.previousModel || undefined,
      editSignal: opts.editSignal || undefined,
      voiceMode: opts.voiceMode || undefined,
      voiceLanguage: opts.voiceLanguage || undefined,
      browserContext: opts.browserContext || undefined,
      messages: opts.messages || undefined })
  });
  if (res.status === 401) clearRamSession();
  else if (res.ok) setAuthState("authenticated");
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw Object.assign(new Error(data.error || `HTTP ${res.status}`),
      { status: res.status, data });
  }
  const reader = res.body.getReader(), decoder = new TextDecoder();
  let buf = "", final = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let cut;
    while ((cut = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, cut); buf = buf.slice(cut + 2);
      let event = "message", data = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (!data) continue;
      const payload = JSON.parse(data);
      if (event === "delta" && payload.text) opts.onDelta?.(payload.text);
      else if (event === "status") opts.onStatus?.(payload.text || "");
      else if (event === "stage") opts.onStage?.(payload.label || "Thinking...");
      else if (event === "done") final = payload;
      else if (event === "error")
        throw Object.assign(new Error(payload.error || "stream failed"),
          { status: payload.status || 503, data: payload });
    }
  }
  if (!final) throw new Error("stream ended without a result");
  return final;
}

// Live Voice transcription: raw audio blob (RAM only on this device,
// never written to web storage) to the Worker endpoint. A failure or a
// `fallback` field means the caller must use browser SpeechRecognition
// and label it as such.
export async function transcribeVoice(blob, opts = {}) {
  const lang = encodeURIComponent(opts.language || "auto");
  const res = await fetch(apiBase() + "/api/voice/transcribe?language=" + lang, {
    method: "POST", credentials: "include", cache: "no-store",
    signal: opts.signal,
    headers: { "content-type": blob?.type || "audio/webm", ...authHeaders() },
    body: blob
  });
  if (res.status === 401) clearRamSession();
  else if (res.ok) setAuthState("authenticated");
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.fallback || data.ok === false)
    throw Object.assign(new Error(data.error || `HTTP ${res.status}`),
      { status: res.status, data, fallback: data.fallback || "browser-speech-recognition" });
  return data;
}

// Live task/approval/device events via NEXUS_BRAIN WebSocket (hibernating).
// Receive-only; any failure silently falls back to existing HTTP polling.
export function connectBrain(onEvent) {
  if (!hasSession() || typeof WebSocket === "undefined") return null;
  let ws = null, delay = 1000, closed = false;
  const open = () => {
    try {
      const base = apiBase() || location.origin;
      ws = new WebSocket(base.replace(/^http/, "ws") + "/api/brain/ws");
      ws.onopen = () => { delay = 1000;
        try { ws.send(JSON.stringify({ type: "preview-subscribe" })); } catch {} };
      ws.onmessage = e => { try { onEvent?.(JSON.parse(e.data)); } catch {} };
      ws.onerror = () => { try { ws.close(); } catch {} };
      ws.onclose = () => { // HTTP polling fallback covers the gap
        if (!closed && hasSession()) { setTimeout(open, delay); delay = Math.min(delay * 2, 30000); } };
    } catch { if (!closed) setTimeout(open, delay); }
  };
  open();
  return { close() { closed = true; try { ws?.close(); } catch {} } };
}
// ---- Anywhere: Web Push + pairing (Rs 0, standard Web Push only) ----
const b64uToBytes = t => {
  const pad = "=".repeat((4 - t.length % 4) % 4);
  const bin = atob((t + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
};
export const pushSupported = () => "serviceWorker" in navigator
  && "PushManager" in window && "Notification" in window;
export async function enablePush(label) {
  if (!pushSupported()) throw new Error(
    "Web Push unsupported here. iOS needs 16.4+ and Add to Home Screen install first.");
  const status = await live.pushStatus();
  if (!status.configured) throw new Error(status.reason || "Push not configured on the server yet.");
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("Notification permission was not granted.");
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true,
    applicationServerKey: b64uToBytes(status.publicKey) });
  const json = sub.toJSON();
  return live.pushSubscribe({ endpoint: json.endpoint, keys: json.keys,
    label: label || navigator.platform || "device" });
}
export async function disablePush() {
  if (!pushSupported()) return { removed: false };
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return { removed: false };
  await live.pushUnsubscribe({ endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe().catch(() => {});
  return { removed: true };
}
export async function currentPushEndpoint() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.ready.catch(() => null);
  const sub = await reg?.pushManager.getSubscription().catch(() => null);
  return sub?.endpoint || null;
}
export async function pairRedeem(code, label) {
  const res = await fetch(apiBase() + "/api/auth/pair-redeem", {
    method: "POST", credentials: "include", cache: "no-store",
    headers: { "content-type": "application/json", ...sessionModeHeaders() },
    body: JSON.stringify({ code, label: label || navigator.platform || "paired device" }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  clearPairCode();
  return acceptSession(data);
}
export const live = {
  health: () => api("/health?compact=1"),
  chat: (prompt, opts = {}) => api("/chat", { method: "POST",
    body: JSON.stringify({ prompt, model: opts.model || undefined,
      provider: opts.provider || undefined,
      conversationId: opts.conversationId || undefined,
      fileIds: opts.fileIds || undefined, attachments: opts.attachments || undefined,
      regenerate: opts.regenerate || undefined, skipCache: opts.skipCache || undefined,
      deep: opts.deep || undefined, mode: opts.mode || undefined,
      targetMessageId: opts.targetMessageId || undefined,
      previousReply: opts.previousReply || undefined,
      previousProvider: opts.previousProvider || undefined,
      previousModel: opts.previousModel || undefined,
      editSignal: opts.editSignal || undefined,
      voiceMode: opts.voiceMode || undefined,
      voiceLanguage: opts.voiceLanguage || undefined,
      browserContext: opts.browserContext || undefined,
      messages: opts.messages || undefined }) }),
  uploadFile: payload => api("/api/files/upload", { method: "POST",
    body: JSON.stringify(payload) }),
  files: conversationId => api("/api/files" +
    (conversationId ? "?conversationId=" + encodeURIComponent(conversationId) : "")),
  file: id => api("/api/files/" + encodeURIComponent(id)),
  linkFile: (id, conversationId) => api("/api/files/" + encodeURIComponent(id) + "/link",
    { method: "POST", body: JSON.stringify({ conversationId }) }),
  deleteFile: (id, approvalId) => api("/api/files/" + encodeURIComponent(id),
    { method: "DELETE", body: JSON.stringify({ approvalId }) }),
  chatStream,
  transcribeVoice,
  vision: ({ imageDataUrl, prompt, forceVision }) => api("/api/vision",
    { method: "POST", body: JSON.stringify({ imageDataUrl, prompt, forceVision }) }),
  tasks: () => api("/api/tasks"),
  taskAction: (id, action) => api(`/api/tasks/${id}/${action}`, { method: "POST", body: "{}" }),
  approvals: () => api("/api/approvals"),
  decide: (id, decision) => api(`/api/approvals/${id}/decide`,
    { method: "POST", body: JSON.stringify({ decision }) }),
  schedules: () => api("/api/schedules"),
  memory: q => api("/api/memory?includeDisabled=1" + (q ? `&q=${encodeURIComponent(q)}` : "")),
  updateMemory: (id, patch) => api(`/api/memory/${encodeURIComponent(id)}`,
    { method: "PATCH", body: JSON.stringify(patch) }),
  deleteMemory: id => api(`/api/memory/${encodeURIComponent(id)}`, { method: "DELETE", body: "{}" }),
  engineTelemetry: () => api("/api/engine/telemetry"),
  styleProfile: () => api("/api/style-profile"),
  saveStyleProfile: patch => api("/api/style-profile",
    { method: "PUT", body: JSON.stringify(patch) }),
  optimizationMetrics: () => api("/api/optimization/metrics"),
  optimizationBenchmark: () => api("/api/optimization/benchmark",
    { method: "POST", body: "{}" }),
  skills: () => api("/api/skills"),
  skillsCatalog: () => api("/api/skills/catalog"),
  skillInspect: url => api("/api/skills/inspect-git",
    { method: "POST", body: JSON.stringify({ url }) }),
  skillInstall: urls => api("/api/skills/install",
    { method: "POST", body: JSON.stringify({ urls }) }),
  skillBrowse: url => api("/api/skills/browse-repo",
    { method: "POST", body: JSON.stringify({ url }) }),
  skillDiscover: query => api("/api/skills/discover",
    { method: "POST", body: JSON.stringify({ query }) }),
  skillToggle: (id, enabled) => api("/api/skills/" +
    encodeURIComponent(id), { method: "PATCH",
    body: JSON.stringify({ enabled }) }),
  skillDelete: id => api("/api/skills/" + encodeURIComponent(id),
    { method: "DELETE", body: "{}" }),
  forgeGenerate: prompt => api("/api/forge/generate",
    { method: "POST", body: JSON.stringify({ prompt }) }),
  forgeProjects: () => api("/api/forge/projects"),
  usageSummary: range => api("/api/usage/summary?range=" +
    encodeURIComponent(range || "today")),
  usageThread: id => api("/api/usage/thread/" + encodeURIComponent(id)),
  golden: () => api("/api/golden"),
  saveGolden: payload => api("/api/golden", { method: "POST",
    body: JSON.stringify(payload) }),
  updateGolden: (id, patch) => api("/api/golden/" + encodeURIComponent(id),
    { method: "PATCH", body: JSON.stringify(patch) }),
  deleteGolden: id => api("/api/golden/" + encodeURIComponent(id),
    { method: "DELETE", body: "{}" }),
  optimizePrompt: () => api("/api/improve/optimize-prompt",
    { method: "POST", body: "{}" }),
  promptCandidates: () => api("/api/improve/prompt-candidates"),
  decidePromptCandidate: (id, action) =>
    api("/api/improve/prompt-candidates/" + encodeURIComponent(id) +
      "/" + action, { method: "POST", body: "{}" }),
  feedbackSignal: payload => api("/api/feedback/signal",
    { method: "POST", body: JSON.stringify(payload) }),
  profile: () => api("/api/profile"),
  saveProfile: profile => api("/api/profile", { method: "PUT", body: JSON.stringify(profile) }),
  entities: () => api("/api/entities"),
  saveEntity: entity => api("/api/entities", { method: "POST", body: JSON.stringify(entity) }),
  proposals: () => api("/api/memory-proposals"),
  decideProposal: (id, decision) => api(`/api/memory-proposals/${encodeURIComponent(id)}/decide`,
    { method: "POST", body: JSON.stringify({ decision }) }),
  routerTestReadiness: () => api("/api/router/test"),
  conversations: () => api("/api/conversations"),
  conversation: (id, { limit = 30, before = null } = {}) =>
    api(`/api/conversations/${encodeURIComponent(id)}?limit=${limit}` +
      (before ? `&before=${encodeURIComponent(before)}` : "")),
  chatStorageStatus: () => api("/api/chat-storage/status"),
  chatStorageFlush: () => api("/api/chat-storage/flush",
    { method: "POST", body: "{}" }),
  createConversation: title => api("/api/conversations",
    { method: "POST", body: JSON.stringify({ title }) }),
  updateConversation: (id, patch) => api(`/api/conversations/${encodeURIComponent(id)}`,
    { method: "PATCH", body: JSON.stringify(patch) }),
  deleteConversation: id => api(`/api/conversations/${encodeURIComponent(id)}`,
    { method: "DELETE", body: "{}" }),
  routerStatus: () => api("/api/router/status"),
  routerSettings: () => api("/api/router/settings"),
  saveRouterSettings: settings => api("/api/router/settings",
    { method: "PUT", body: JSON.stringify(settings) }),
  testProvider: (provider, model) => api("/api/router/test",
    { method: "POST", body: JSON.stringify({ provider, model }) }),
  session: () => api("/api/auth/session"),
  devices: () => api("/api/devices"),
  androidStatus: () => api("/api/android/status"),
  androidPairStart: () => api("/api/android/pair/start",
    { method: "POST", body: "{}" }),
  androidConfigSave: config => api("/api/android/config",
    { method: "PATCH", body: JSON.stringify({ config }) }),
  androidRevoke: id => api("/api/android/devices/" + encodeURIComponent(id),
    { method: "DELETE", body: "{}" }),
  deviceRoute: ({ goal, origin, target, approvedPlan }) =>
    api("/api/device/route", { method: "POST",
      body: JSON.stringify({ goal, origin, target, approvedPlan }) }),
  browserStatus: () => api("/api/browser/status"),
  webRead: (url) => api("/api/web/read", { method: "POST", body: { url } }),
  webSearch: (goal) => api("/api/web/search", { method: "POST", body: { goal } }),
  browserPreviewSubscribe: () => api("/api/browser/preview/subscribe",
    { method: "POST", body: "{}" }),
  browserControl: control => api("/api/browser/control",
    { method: "POST", body: JSON.stringify({ control }) }),
  browserApprove: binding => api("/api/browser/approve",
    { method: "POST", body: JSON.stringify(binding || {}) }),
  browserTask: ({ goal, tabIds }) => api("/api/browser/tasks",
    { method: "POST", body: JSON.stringify({ goal, tabIds: tabIds || [] }) }),
  browserJobs: () => api("/api/devices/jobs"),
  browserAction: (action, payload, extra = {}) => api("/api/browser/action",
    { method: "POST", body: JSON.stringify({ action, payload, ...extra }) }),
  // Mint a Chrome-extension device token. Returned ONCE by the server
  // (only its hash is stored); caller keeps it in RAM only, never storage.
  pairChromeExtension: () => api("/api/devices", { method: "POST",
    body: JSON.stringify({ name: "Chrome laptop", kind: "chrome-extension" }) }),
  filesRecent: () => api("/api/files/recent"),
  filesStatus: () => api("/api/files/status"),
  models: () => api("/models?compact=1&limit=24"),
  reliability: () => api("/api/reliability/status"),
  dailyDriver: () => api("/api/daily-driver/status"),
  v2Status: () => api("/api/system/v2-status"),
  pushStatus: () => api("/api/push"),
  pushThisDevice: endpoint => api("/api/push/status", { method: "POST", body: JSON.stringify({ endpoint }) }),
  pushSubscribe: sub => api("/api/push/subscribe", { method: "POST", body: JSON.stringify(sub) }),
  pushUnsubscribe: body => api("/api/push/unsubscribe", { method: "POST", body: JSON.stringify(body) }),
  pushTest: () => api("/api/push/test", { method: "POST", body: "{}" }),
  autopilotJobs: () => api("/api/autopilot/jobs"),
  autopilotCreateJob: job => api("/api/autopilot/jobs",
    { method: "POST", body: JSON.stringify(job) }),
  autopilotUpdateJob: (id, patch) => api("/api/autopilot/jobs/" +
    encodeURIComponent(id), { method: "PATCH", body: JSON.stringify(patch) }),
  autopilotDeleteJob: id => api("/api/autopilot/jobs/" +
    encodeURIComponent(id), { method: "DELETE", body: "{}" }),
  flows: () => api("/api/flows"),
  flowCompile: text => api("/api/flows/compile",
    { method: "POST", body: JSON.stringify({ text }) }),
  flowCreate: flow => api("/api/flows",
    { method: "POST", body: JSON.stringify({ flow }) }),
  flowPatch: (id, flow) => api("/api/flows/" + encodeURIComponent(id),
    { method: "PATCH", body: JSON.stringify({ flow }) }),
  flowDelete: id => api("/api/flows/" + encodeURIComponent(id),
    { method: "DELETE", body: "{}" }),
  flowRun: id => api("/api/flows/" + encodeURIComponent(id) + "/run",
    { method: "POST", body: "{}" }),
  flowRuns: () => api("/api/flows/runs"),
  flowTick: id => api("/api/flows/runs/" + encodeURIComponent(id) + "/tick",
    { method: "POST", body: "{}" }),
  flowApprove: id => api("/api/flows/runs/" + encodeURIComponent(id) + "/approve",
    { method: "POST", body: "{}" }),
  flowRetry: (id, stepId) => api("/api/flows/runs/" + encodeURIComponent(id) +
    "/retry-step", { method: "POST", body: JSON.stringify({ stepId }) }),
  flowCancel: id => api("/api/flows/runs/" + encodeURIComponent(id) + "/cancel",
    { method: "POST", body: "{}" }),
  autopilotRunJob: id => api("/api/autopilot/jobs/" +
    encodeURIComponent(id) + "/run", { method: "POST", body: "{}" }),
  autopilotRuns: () => api("/api/autopilot/runs"),
  artifacts: () => api("/api/artifacts"),
  artifact: id => api("/api/artifacts/" + encodeURIComponent(id)),
  generateArtifact: payload => api("/api/artifacts/generate",
    { method: "POST", body: JSON.stringify(payload) }),
  saveArtifactDrive: id => api("/api/artifacts/" +
    encodeURIComponent(id) + "/save-drive", { method: "POST", body: "{}" }),
  deleteArtifact: id => api("/api/artifacts/" + encodeURIComponent(id),
    { method: "DELETE", body: "{}" }),
  pairCode: () => api("/api/auth/pair-code", { method: "POST", body: "{}" }),
  sessions: () => api("/api/auth/sessions"),
  revokeSession: id => api(`/api/auth/sessions/${encodeURIComponent(id)}/revoke`,
    { method: "POST", body: "{}" })
};
