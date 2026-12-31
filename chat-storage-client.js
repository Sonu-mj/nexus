// Zero-local chat client helpers (pure/testable). Chat content lives in
// volatile RAM only; startup wipes legacy chat/session keys from local
// and session storage and deletes nexus-named IndexedDB databases.
// Only non-chat UI prefs (theme/rail/split) may persist.
export const UI_PREF_KEYS = ["nexus_theme", "nexus_rail", "nexus_split_w"];
const LEGACY_EXACT = new Set(["nexus_api", "nexus-engine-theme",
  "nexus_threads", "nexus_active_thread", "nexus_session",
  "nexus_session_present", "nexus_token", "nexus_pair_code"]);
const LEGACY_RE = /(chat|thread|memory|draft|session|token|pair)/i;

export function isLegacyChatKey(key) {
  const k = String(key || "");
  if (UI_PREF_KEYS.includes(k)) return false;
  if (LEGACY_EXACT.has(k)) return true;
  return LEGACY_RE.test(k);
}

function wipeStore(store) {
  const removed = [];
  if (!store) return removed;
  try {
    const keys = [];
    for (let i = 0; i < store.length; i++) keys.push(store.key(i));
    for (const k of keys) if (k && isLegacyChatKey(k)) {
      store.removeItem(k); removed.push(k);
    }
  } catch { /* best effort: private mode / quota */ }
  return removed;
}

// Returns {removedLocal, removedSession, deletedDatabases:Promise<string[]>}
export function wipeLegacyChatStorage({ local = null, session = null,
  indexedDBRef = null } = {}) {
  const removedLocal = wipeStore(local);
  const removedSession = wipeStore(session);
  const deletedDatabases = (async () => {
    const deleted = [];
    try {
      if (!indexedDBRef || typeof indexedDBRef.databases !== "function")
        return deleted;
      const dbs = await indexedDBRef.databases();
      await Promise.all((dbs || [])
        .filter(d => d && /nexus/i.test(String(d.name || "")))
        .map(d => new Promise(resolve => {
          try {
            const req = indexedDBRef.deleteDatabase(d.name);
            req.onsuccess = () => { deleted.push(d.name); resolve(); };
            req.onerror = () => resolve();
            req.onblocked = () => resolve();
          } catch { resolve(); }
        })));
    } catch { /* best effort */ }
    return deleted;
  })();
  return { removedLocal, removedSession, deletedDatabases };
}

export const SYNC_BADGE_LABELS = { synced: "Synced to Drive",
  syncing: "Syncing", queued: "Queued", blocked: "Not synced",
  not_synced: "Not synced" };
export function syncBadgeLabel(sync) {
  if (!sync) return "Not synced";
  if (typeof sync === "string") return SYNC_BADGE_LABELS[sync] || "Not synced";
  if (sync.label && Object.values(SYNC_BADGE_LABELS).includes(sync.label))
    return sync.label;
  return SYNC_BADGE_LABELS[sync.status] || "Not synced";
}
