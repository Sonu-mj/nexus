// Sidebar: read-only state + tab list. Task control stays in NEXUS itself.
const api = globalThis.browser || globalThis.chrome;
const $ = (id) => document.getElementById(id);
const show = (t) => { $("status").textContent = String(t).slice(0, 3000); };
async function refresh() {
  const st = await api.runtime.sendMessage({ type: "nexus-get-state" })
    .catch((e) => ({ error: String(e.message || e) }));
  show(st.error ? "Error: " + st.error
    : (st.paired ? "Paired" : "Not paired yet (use the toolbar popup)") +
      "\nv" + st.version + " · Firefox compatibility package" +
      "\nPrimitives: " + st.supportedActions.join(", "));
}
$("refresh").addEventListener("click", refresh);
$("tabs").addEventListener("click", async () => {
  const r = await api.runtime.sendMessage(
    { type: "nexus-driver-command", action: "list_tabs", payload: {} })
    .catch((e) => ({ ok: false, error: String(e.message || e) }));
  show(r.ok ? r.result : "Error: " + r.error);
});
refresh();
