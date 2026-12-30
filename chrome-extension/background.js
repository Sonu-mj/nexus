// Heartbeat every minute while Chrome is open. Token lives only in
// chrome.storage.local on this device; server stores only its hash.
async function heartbeat() {
  const { api, token } = await chrome.storage.local.get(["api", "token"]);
  if (!api || !token) return;
  try {
    await fetch(api.replace(/\/$/, "") + "/api/devices/heartbeat", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify({ capabilities: ["dom", "accessibility", "screenshot", "click", "type", "scroll"] }),
    });
  } catch (e) { /* offline: NEXUS checkpoints tasks until next heartbeat */ }
}
chrome.runtime.onInstalled.addListener(() => chrome.alarms.create("nexus-heartbeat", { periodInMinutes: 1 }));
chrome.runtime.onStartup.addListener(() => { chrome.alarms.create("nexus-heartbeat", { periodInMinutes: 1 }); heartbeat(); });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "nexus-heartbeat") heartbeat(); });
