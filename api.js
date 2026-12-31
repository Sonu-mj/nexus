// Live backend connector (design branch only, not deployed).
// Reuses the production dashboard's storage keys so an existing revocable
// session on the same origin carries over. Admin token is exchanged once
// for a session and never stored. Rs 0: existing Worker free tier only.
const DEFAULT_API = "https://nexus-api.crazzyjadu.workers.dev";
export const apiBase = () => localStorage.getItem("nexus_api") || DEFAULT_API;
export const hasSession = () => Boolean(localStorage.getItem("nexus_session"));
export async function api(path, opt = {}) {
  const token = localStorage.getItem("nexus_session");
  const res = await fetch(apiBase() + path, {
    ...opt, credentials: "include",
    headers: { "content-type": "application/json", "x-nexus-request": "1",
      ...(token ? { authorization: "Bearer " + token } : {}), ...(opt.headers || {}) }
  });
  if (res.status === 401) localStorage.removeItem("nexus_session");
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}
export async function login(adminToken) {
  const res = await fetch(apiBase() + "/api/auth/login", {
    method: "POST", credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminToken, label: "companion-prototype" })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  localStorage.setItem("nexus_session", data.sessionToken);
  localStorage.removeItem("nexus_token");
  return data;
}
export async function logout() {
  try { await api("/api/auth/logout", { method: "POST", body: "{}" }); } catch {}
  localStorage.removeItem("nexus_session");
}
export const live = {
  health: () => api("/health?compact=1"),
  chat: prompt => api("/chat", { method: "POST", body: JSON.stringify({ prompt }) }),
  tasks: () => api("/api/tasks"),
  taskAction: (id, action) => api(`/api/tasks/${id}/${action}`, { method: "POST", body: "{}" }),
  approvals: () => api("/api/approvals"),
  decide: (id, decision) => api(`/api/approvals/${id}/decide`,
    { method: "POST", body: JSON.stringify({ decision }) }),
  schedules: () => api("/api/schedules"),
  memory: q => api("/api/memory" + (q ? `?q=${encodeURIComponent(q)}` : "")),
  deleteMemory: id => api(`/api/memory/${id}`, { method: "DELETE" }),
  conversations: () => api("/api/conversations"),
  devices: () => api("/api/devices"),
  models: () => api("/models"),
  reliability: () => api("/api/reliability/status"),
  dailyDriver: () => api("/api/daily-driver/status")
};
