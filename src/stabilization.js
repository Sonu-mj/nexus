// Production stabilization helpers (2026-12-31). Pure, deterministic, Rs 0.
// No secret values ever enter or leave these functions.

export const DISABLED_PROVIDERS = {
  blaze: {
    reason: "temporarily disabled: legacy full-access key has no revoke/delete in provider UI (only Reveal/Copy/Reset); re-enable only after provider support revokes it or account is recreated",
    since: "2026-12-31",
    secretRetained: true, // BLAZE_API_KEY stays in Cloudflare secrets, unused
  },
};
export const providerDisabled = (id) => DISABLED_PROVIDERS[id] || null;

// Backup key: AES-GCM (PBKDF2) encryption of D1 backup bundles before Drive
// upload. Value lives only as Cloudflare secret NEXUS_BACKUP_KEY. Losing it
// makes existing backups undecryptable; rotating it orphans old backups.
export function backupKeyReport({ configured = false, backupRecords = 0, canaryOk = null } = {}) {
  return {
    purpose: "AES-GCM encrypt D1 database backup bundles before Google Drive upload; decrypt only for isolated restore-test",
    configured: Boolean(configured),
    canaryOk,
    backupRecords,
    recoverability: "unconfirmed until user confirms a copy exists in password manager (Bitwarden item, never chat)",
    rotationSafeNow: backupRecords === 0,
    rotationProcedure: backupRecords === 0
      ? "no backups exist yet: safest moment to rotate - generate new key in Bitwarden first, save item, paste into Cloudflare secret NEXUS_BACKUP_KEY, then run key-check canary"
      : "backups exist: keep old key in Bitwarden forever for old bundles; rotate only with dual-key restore support, never overwrite the only copy",
    valueExposed: false,
  };
}

// Phase 5: separate cloud-API work from device-browser work.
const DEVICE_RE = /\b(gmail|inbox|open|click|log ?in|logged[- ]in|browser|chrome|extension|website|web ?site|form|submit|upload|download from|scroll|screenshot|tab)\b/i;
const CLOUD_RE = /\b(summari[sz]e|write|draft|code|debug|explain|translate|classify|analy[sz]e|plan|research|search the web|http|api|calculate|generate|review)\b/i;
export function classifyExecution(goal = "") {
  const g = String(goal);
  const device = DEVICE_RE.test(g), cloud = CLOUD_RE.test(g);
  if (device && cloud) return { lane: "hybrid", deviceRequired: true, queueWhenOffline: true,
    reason: "needs logged-in browser interaction plus cloud reasoning; browser steps queue for paired device, reasoning runs in cloud" };
  if (device) return { lane: "device-browser", deviceRequired: true, queueWhenOffline: true,
    reason: "needs paired Chrome (logged-in session/DOM); queues in D1 when no compatible device online, never faked in cloud" };
  return { lane: "cloud-api", deviceRequired: false, queueWhenOffline: false,
    reason: "runs on Worker + free model APIs, no laptop needed" };
}
export const EXECUTION_AVAILABILITY = {
  cloudApi: "24x7 on Cloudflare Workers Free + D1, Rs 0",
  deviceBrowser: "only while paired laptop Chrome online; jobs queue with lease/idempotency and resume on reconnect",
  android: "PWA interface-only today (poll refused 403); no legitimate background browser execution claimed",
  cloudBrowserHoursClaim: null, // never claim 240h/month without verified capacity
};

// Phase 2 prep: integrity + allocation across authorized accounts only.
export function storageIntegrity(entries = [], accounts = []) {
  const active = entries.filter((e) => e.status === "active" || !e.status);
  const missingHash = active.filter((e) => !e.sha256 && !e.hash && !e.contentHash).map((e) => e.id || e.name || "unnamed");
  const byHash = new Map();
  for (const e of active) { const h = e.sha256 || e.hash || e.contentHash; if (h) byHash.set(h, [...(byHash.get(h) || []), e.id || e.name]); }
  const duplicates = [...byHash.entries()].filter(([, v]) => v.length > 1)
    .map(([sha256, ids]) => ({ sha256: String(sha256).slice(0, 12) + "...", copies: ids.length, ids }));
  const authorized = accounts.filter((a) => a.authorized);
  const allocation = authorized.map((a) => {
    const avail = a.verifiedAvailableBytes != null ? Number(a.verifiedAvailableBytes) : null;
    const used = Number(a.usedBytes || 0);
    return { account: a.id || a.label, verifiedAvailableBytes: avail, usedBytes: used,
      utilizationPct: avail ? Math.round(used / avail * 1000) / 10 : null,
      headroomTo30PctBytes: avail ? Math.max(0, Math.floor(avail * 0.3) - used) : null,
      status: avail == null ? "unverified-capacity" : used / avail > 0.5 ? "approval-zone"
        : used / avail > 0.3 ? "justify-zone" : "within-30-target" };
  }).sort((x, y) => (y.headroomTo30PctBytes || 0) - (x.headroomTo30PctBytes || 0));
  return { entriesChecked: active.length, missingHash, duplicates,
    integrityOk: missingHash.length === 0,
    allocation, recommendedAccount: allocation.find((a) => a.headroomTo30PctBytes > 0)?.account || null,
    note: "authorized accounts only; unverified nominal quota never counted; delete/transfer still approval-gated" };
}

// Phase 4 prep: release gate checklist, honest about CI not being live.
export const RELEASE_GATE = {
  ciLive: false,
  ciBlocker: "GitHub OAuth token lacks workflow scope; .github/workflows/ci.yml exists locally, push rejected",
  ciPermissions: "contents: read only, 10m timeout, secret-pattern scan, npm test, no deploy from CI",
  regressionGate: "npm test must pass fully (186 baseline) before push; Workers Builds deploys main",
  rollback: "git revert <commit> + push, or Cloudflare Workers deployment rollback; extension Update-Nexus.ps1 -Rollback restores files only",
  releaseVerification: "after deploy: GET /health ok + persistence d1, dashboard loads, one authenticated chat, device heartbeat protocol check",
};
