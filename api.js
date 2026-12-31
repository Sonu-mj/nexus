// Live backend connector. Phase 3: session lives in an HttpOnly cookie
// (SameSite=Strict on single-origin Pages); localStorage holds only a
// non-secret "signed in" flag. A legacy localStorage session token from the
// GitHub Pages rollback surface is still honoured until it expires/revokes.
// Admin token is exchanged once and never stored. Rs 0.
const DEFAULT_API = "https://nexus-api.crazzyjadu.workers.dev";
export const apiBase = () => localStorage.getItem("nexus_api")
  || (location.hostname.endsWith(".pages.dev") ? "" : DEFAULT_API);
export const hasSession = () => Boolean(
  localStorage.getItem("nexus_session_present") || localStorage.getItem("nexus_session"));
const clearSessionFlag = () => { localStorage.removeItem("nexus_session");
  localStorage.removeItem("nexus_session_present"); };
export async function api(path, opt = {}) {
  const token = localStorage.getItem("nexus_session");
  const res = await fetch(apiBase() + path, {
    ...opt, credentials: "include", cache: "no-store",
    headers: { "content-type": "application/json", "x-nexus-request": "1",
      ...(token ? { authorization: "Bearer " + token } : {}), ...(opt.headers || {}) }
  });
  if (res.status === 401) clearSessionFlag();
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`),
    { status: res.status, data });
  return data;
}
export async function login(adminToken) {
  const res = await fetch(apiBase() + "/api/auth/login", {
    method: "POST", credentials: "include",
    headers: { "content-type": "application/json", "x-nexus-cookie-only": "1" },
    body: JSON.stringify({ adminToken, label: "companion" })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  localStorage.setItem("nexus_session_present", "1");
  localStorage.removeItem("nexus_session"); // token stays in HttpOnly cookie
  localStorage.removeItem("nexus_token");
  return data;
}
export async function logout() {
  try { await api("/api/auth/logout", { method: "POST", body: "{}" }); } catch {}
  clearSessionFlag();
}
// SSE chat: real provider deltas relayed by the Worker. Status events
// surface routing/failover (e.g. 429 -> switching provider) live.
export async function chatStream(prompt, opts = {}) {
  const token = localStorage.getItem("nexus_session");
  const res = await fetch(apiBase() + "/chat", {
    method: "POST", credentials: "include", cache: "no-store", signal: opts.signal,
    headers: { "content-type": "application/json", "x-nexus-request": "1",
      accept: "text/event-stream",
      ...(token ? { authorization: "Bearer " + token } : {}) },
    body: JSON.stringify({ prompt, stream: true, model: opts.model || undefined,
      provider: opts.provider || undefined, conversationId: opts.conversationId || undefined,
      messages: opts.messages || undefined })
  });
  if (res.status === 401) clearSessionFlag();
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
      else if (event === "done") final = payload;
      else if (event === "error")
        throw Object.assign(new Error(payload.error || "stream failed"),
          { status: payload.status || 503, data: payload });
    }
  }
  if (!final) throw new Error("stream ended without a result");
  return final;
}

// Live task/approval/device events via NEXUS_BRAIN WebSocket (hibernating).
// Receive-only; any failure silently falls back to existing HTTP polling.
export function connectBrain(onEvent) {
  if (!hasSession() || typeof WebSocket === "undefined") return null;
  try {
    const base = apiBase() || location.origin;
    const ws = new WebSocket(base.replace(/^http/, "ws") + "/api/brain/ws");
    ws.onmessage = e => { try { onEvent?.(JSON.parse(e.data)); } catch {} };
    ws.onerror = () => { try { ws.close(); } catch {} };
    return ws;
  } catch { return null; }
}
export const live = {
  health: () => api("/health?compact=1"),
  chat: (prompt, opts = {}) => api("/chat", { method: "POST",
    body: JSON.stringify({ prompt, model: opts.model || undefined,
      provider: opts.provider || undefined,
      conversationId: opts.conversationId || undefined,
      messages: opts.messages || undefined }) }),
  chatStream,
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
  profile: () => api("/api/profile"),
  saveProfile: profile => api("/api/profile", { method: "PUT", body: JSON.stringify(profile) }),
  entities: () => api("/api/entities"),
  saveEntity: entity => api("/api/entities", { method: "POST", body: JSON.stringify(entity) }),
  proposals: () => api("/api/memory-proposals"),
  decideProposal: (id, decision) => api(`/api/memory-proposals/${encodeURIComponent(id)}/decide`,
    { method: "POST", body: JSON.stringify({ decision }) }),
  routerTestReadiness: () => api("/api/router/test"),
  conversations: () => api("/api/conversations"),
  conversation: id => api(`/api/conversations/${encodeURIComponent(id)}`),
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
  filesRecent: () => api("/api/files/recent"),
  filesStatus: () => api("/api/files/status"),
  models: () => api("/models?compact=1&limit=60"),
  reliability: () => api("/api/reliability/status"),
  dailyDriver: () => api("/api/daily-driver/status"),
  v2Status: () => api("/api/system/v2-status")
};
