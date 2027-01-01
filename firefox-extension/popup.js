// Popup: pairing only. Token goes to storage.local, never logged or shown.
const api = globalThis.browser || globalThis.chrome;
const $ = (id) => document.getElementById(id);
const show = (t) => { $("status").textContent = String(t).slice(0, 2000); };
async function refresh() {
  const st = await api.runtime.sendMessage({ type: "nexus-get-state" })
    .catch((e) => ({ error: String(e.message || e) }));
  show(st.error ? "Error: " + st.error
    : (st.paired ? "Paired" : "Not paired yet") + " · v" + st.version +
      " · " + st.supportedActions.length + " primitives");
}
$("save").addEventListener("click", async () => {
  const base = $("api").value.trim().replace(/\/$/, "");
  const token = $("token").value.trim();
  if (!/^https:\/\//.test(base)) return show("API origin must be https://");
  if (!token) return show("Paste the device token first.");
  await api.storage.local.set({ api: base, token });
  $("token").value = "";
  await api.runtime.sendMessage({ type: "nexus-heartbeat" }).catch(() => {});
  show("Saved. Heartbeat sent; check the dashboard device list.");
  refresh();
});
$("tabs").addEventListener("click", async () => {
  const r = await api.runtime.sendMessage(
    { type: "nexus-driver-command", action: "list_tabs", payload: {} })
    .catch((e) => ({ ok: false, error: String(e.message || e) }));
  show(r.ok ? r.result : "Error: " + r.error);
});
refresh();
