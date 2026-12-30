// NEXUS Storage Intelligence: pure deterministic policy logic, no model calls.
// Registry stores METADATA ONLY (never file content, never credentials).
// Deletion is approval-gated and soft (tombstone); nothing auto-deletes.

export const LOCATIONS = {
  "github":        { label: "GitHub repo Sonu-mj/nexus", kind: "permanent", public: true,  authorized: true,  quotaBytes: null, note: "source, docs, dashboard; git history is the backup; treat as public" },
  "github-pages":  { label: "GitHub Pages", kind: "permanent", public: true,  authorized: true,  quotaBytes: null, note: "derived static publish of repo; never sensitive data" },
  "d1":            { label: "Cloudflare D1 (nexus)", kind: "permanent", public: false, authorized: true,  quotaBytes: 5 * 1024 ** 3, note: "structured records; free plan 5 GB; no automated backup yet" },
  "worker-secret": { label: "Cloudflare Worker secrets / Secure Vault", kind: "permanent", public: false, authorized: true, quotaBytes: null, note: "credentials ONLY; encrypted; never ordinary file storage" },
  "google-drive":  { label: "Google Drive (authorized accounts)", kind: "permanent", public: false, authorized: false, quotaBytes: null, note: "NOT connected yet: needs user OAuth consent per account; no tokens stored until then" },
  "memory-temp":   { label: "Worker isolate memory", kind: "temporary", public: false, authorized: true,  quotaBytes: null, note: "cache/cooldowns/screenshots; lost on isolate restart" },
  "browser-local": { label: "Dashboard browser localStorage", kind: "temporary", public: false, authorized: true, quotaBytes: null, note: "settings + offline fallback only; device-local, not backup" },
  "browser-profile": { label: "Browser-engine persistent profile", kind: "temporary", public: false, authorized: false, quotaBytes: null, note: "cookies/sessions when engine deployed; sensitive, isolated, never exported to files" },
  "local-workspace": { label: "Local dev workspace ~/workspace/nexus", kind: "temporary", public: false, authorized: true, quotaBytes: null, note: "development copy; node_modules etc. is disposable, not cloud persistence" },
  "do-not-store":  { label: "Do not store", kind: "never", public: false, authorized: true, quotaBytes: null, note: "passwords, OTPs, raw keys in files, card data, private keys" },
};

// Audit of where NEXUS data lives today (2026-12-30), growth + retention.
export const AUDIT = [
  { category: "source code + docs", location: "github", permanence: "permanent", growth: "low (KB per change)", backup: "git history + GitHub", retention: "permanent", note: "54 tracked files ~620 KB; worker-single.js is the deployed Worker" },
  { category: "dashboard + demo + registry exports", location: "github-pages", permanence: "permanent (derived)", growth: "low", backup: "regenerated from repo", retention: "until next push", note: "public: no sensitive data may land here" },
  { category: "conversations + messages", location: "d1", permanence: "permanent", growth: "high (every chat)", backup: "NONE automated - gap", retention: "permanent until user deletes", note: "fastest-growing user data" },
  { category: "tasks + checkpoints + workflows", location: "d1", permanence: "permanent", growth: "medium (every task)", backup: "NONE automated - gap", retention: "permanent; workflows validated only", note: "" },
  { category: "memory + learning entries", location: "d1", permanence: "permanent", growth: "medium", backup: "NONE automated - gap", retention: "permanent; correctable/removable by user", note: "secrets refused at write time" },
  { category: "experience + benchmarks + proposals + reports", location: "d1", permanence: "permanent", growth: "high (every chat/task + daily cron)", backup: "NONE automated - gap", retention: "reports permanent; raw rows prunable after aggregation (approval)", note: "in-memory caps exist (500/2000) but D1 rows are unbounded" },
  { category: "provider usage + cooldowns + health", location: "d1+memory-temp", permanence: "mixed", growth: "low-medium", backup: "not needed (rebuildable)", retention: "usage permanent, cooldown/health temporary", note: "" },
  { category: "dev projects/files/versions + demo items", location: "d1", permanence: "permanent", growth: "medium (version snapshot per save)", backup: "NONE automated - gap; github-commit is approval-gated", retention: "versions permanent for rollback", note: "secret-like paths blocked" },
  { category: "approvals + logs", location: "d1", permanence: "permanent", growth: "medium", backup: "not critical", retention: "approvals permanent (audit); logs 30 days recommended", note: "in-memory log cap 200; D1 unbounded" },
  { category: "API keys + admin/browser tokens", location: "worker-secret", permanence: "permanent", growth: "none", backup: "provider consoles can re-issue", retention: "until rotated", note: "encrypted secrets only; NEVER in repo/D1/Drive/files/registry content" },
  { category: "model registry cache + router state", location: "memory-temp", permanence: "temporary", growth: "none (bounded)", backup: "not needed", retention: "1h cache / isolate life", note: "rediscovered from providers" },
  { category: "dashboard settings + offline fallback", location: "browser-local", permanence: "temporary", growth: "none", backup: "none (device-local)", retention: "until browser data cleared", note: "admin token in localStorage if user sets it: device risk, noted" },
  { category: "browser screenshots + observations", location: "memory-temp", permanence: "temporary", growth: "high if retained", backup: "never", retention: "task duration only; save only on explicit request", note: "may contain sensitive page content" },
  { category: "browser cookies/sessions", location: "browser-profile", permanence: "temporary", growth: "low", backup: "never", retention: "engine profile life; wipe on compromise", note: "never export to ordinary storage" },
  { category: "generated reports/files/artifacts", location: "d1 (metadata) + google-drive (planned)", permanence: "permanent", growth: "medium-high (MB per artifact)", backup: "Drive copy once connected", retention: "per importance", note: "today: registry metadata in D1; large binaries held until Drive/R2 authorized" },
  { category: "passwords, OTPs, card data, private keys", location: "do-not-store", permanence: "never", growth: "n/a", backup: "never", retention: "never retained", note: "refused by learning + storage policy" },
];

export const RETENTIONS = ["permanent", "until-user-deletes", "1-year", "90-days", "30-days", "7-days", "task-duration", "never"];
export const IMPORTANCE = ["critical", "high", "normal", "low", "disposable"];
export const D1_INLINE_MAX = 512 * 1024; // NEXUS policy cap for inline D1 content

const CREDENTIAL_NAME = /(^|[._/-])(\.env|credentials?|secrets?|password|passwd|api[_-]?key|private[_-]?key|id_rsa|.*\.(pem|key|p12|pfx))($|[._/-])/i;
const CREDENTIAL_TYPE = /^(credential|password|otp|api-key|secret|token|private-key|card)$/i;
export function isCredentialArtifact(a = {}) {
  return CREDENTIAL_TYPE.test(String(a.type || "")) || CREDENTIAL_NAME.test(String(a.name || ""))
    || a.containsCredentials === true || a.sensitivity === "credential";
}

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Policy engine: choose authorized storage for one artifact. Deterministic.
export function decideStorage(a = {}, opts = {}) {
  const name = String(a.name || "unnamed").slice(0, 200);
  const type = String(a.type || "file").toLowerCase();
  const size = a.sizeBytes == null ? null : Math.max(0, Number(a.sizeBytes) || 0);
  const importance = IMPORTANCE.includes(a.importance) ? a.importance : "normal";
  const sensitivity = a.sensitivity || (a.public ? "public" : "private");
  const driveConnected = Boolean(opts.driveConnected);
  const warnings = [], rejected = [];
  const reject = (loc, why) => rejected.push({ location: loc, why });

  if (type === "otp" || sensitivity === "never") {
    return { name, type, decision: "do-not-store", storeContent: false, retention: "never", backup: "never",
      warnings: ["never-retain category"], rejected: [] };
  }

  if (isCredentialArtifact(a)) {
    return { name, type, decision: "worker-secret", storeContent: false, registryMetadataOnly: true,
      retention: "until-rotated", backup: "re-issue from provider; never file backup",
      warnings: ["credential: ordinary storage refused (repo/D1/Drive/files); secret store only, no content or hash in registry"],
      rejected: [{ location: "github", why: "public" }, { location: "d1", why: "ordinary storage" }, { location: "google-drive", why: "ordinary storage" }] };
  }
  let decision, retention = a.retention && RETENTIONS.includes(a.retention) ? a.retention : null;
  if (["cache", "screenshot", "observation", "temp", "download"].includes(type) || importance === "disposable") {
    decision = "memory-temp"; retention = retention || (type === "screenshot" ? "task-duration" : "7-days");
    reject("d1", "temporary data must not grow permanent storage");
  } else if (["source", "code", "doc", "documentation", "config"].includes(type) && sensitivity !== "sensitive") {
    decision = "github"; retention = "permanent";
    if (a.public) warnings.push("also published via GitHub Pages: keep free of sensitive data");
  } else if (["static-site", "webpage", "dashboard"].includes(type) && sensitivity === "public") {
    decision = "github-pages"; retention = "permanent";
  } else if (["record", "conversation", "task", "memory", "learning", "log", "workflow", "registry"].includes(type)
             || (size != null && size <= D1_INLINE_MAX && ["json", "text", "markdown", "csv"].includes(type))) {
    decision = "d1"; retention = retention || (type === "log" ? "30-days" : "permanent");
    if (sensitivity === "sensitive") warnings.push("sensitive: D1 private only, admin token required for mutations; never GitHub/Pages");
  } else {
    // Large binary / report / media / document: Drive is the intended home.
    if (driveConnected) { decision = "google-drive"; }
    else {
      decision = "d1"; // registry metadata only, content held
      warnings.push("Google Drive not connected (user OAuth consent needed per account): register metadata in D1, hold content, do not upload blindly");
    }
    retention = retention || "permanent";
    if (size != null && size > D1_INLINE_MAX) reject("d1-content", `over ${D1_INLINE_MAX} byte inline policy cap`);
  }
  if (sensitivity === "sensitive") { reject("github", "public"); reject("github-pages", "public"); }
  if (!driveConnected) reject("google-drive", "not authorized/connected yet");

  const backupNeeded = ["critical", "high"].includes(importance) || a.backupNeeded === true;
  const backup = decision === "github" ? "git history"
    : decision === "memory-temp" ? "none (temporary)"
    : backupNeeded ? (driveConnected ? "second copy on Google Drive" : "REQUIRED but no backup target connected yet - gap")
    : "optional";
  if (backupNeeded && decision === "d1" && !driveConnected)
    warnings.push("important D1 data has no automated backup until Drive export is connected");
  return { name, type, sizeBytes: size, importance, sensitivity, decision, retention, backup,
    storeContent: decision !== "memory-temp", registryMetadataOnly: decision === "d1" && size != null && size > D1_INLINE_MAX,
    warnings, rejected };
}

export function normalizeRegistryEntry(a = {}, decision, now) {
  const name = String(a.name || "").trim().slice(0, 200);
  if (!name) return { error: "name required" };
  if (isCredentialArtifact(a) && a.registerMetadata !== true)
    return { error: "refused: credentials never enter ordinary registry; use Worker secrets/Secure Vault (metadata-only class entry needs registerMetadata:true and no content/hash)" };
  const size = a.sizeBytes == null ? null : Math.max(0, Math.round(Number(a.sizeBytes) || 0));
  return { entry: {
    id: a.id || null, name, sizeBytes: size, type: String(a.type || "file").toLowerCase().slice(0, 60),
    project: String(a.project || "nexus").slice(0, 80),
    importance: IMPORTANCE.includes(a.importance) ? a.importance : "normal",
    location: a.location && LOCATIONS[a.location] ? a.location : decision.decision,
    contentHash: isCredentialArtifact(a) ? null : (a.contentHash ? String(a.contentHash).slice(0, 128) : null),
    retention: a.retention && RETENTIONS.includes(a.retention) ? a.retention : decision.retention,
    backupStatus: a.backupStatus || (decision.decision === "github" ? "backed-up" : decision.backup.startsWith("REQUIRED") ? "backup-gap" : "not-required"),
    sensitivity: a.sensitivity || "private", status: "active",
    createdAt: a.createdAt || now, lastAccessedAt: a.lastAccessedAt || now, updatedAt: now,
    notes: String(a.notes || "").slice(0, 300),
  } };
}

// Exact duplicate by hash; probable duplicate by name+size. Active entries only.
export function findDuplicates(entries = [], candidate = {}) {
  const active = entries.filter((e) => e.status === "active" && e.id !== candidate.id);
  const exact = candidate.contentHash ? active.filter((e) => e.contentHash && e.contentHash === candidate.contentHash) : [];
  const probable = active.filter((e) => !exact.includes(e) && e.name === candidate.name
    && candidate.sizeBytes != null && e.sizeBytes === candidate.sizeBytes);
  return { exact, probable, isDuplicate: exact.length > 0,
    recommendation: exact.length ? "reuse existing copy; do not store a second copy"
      : probable.length ? "probable duplicate (same name+size): verify hash before storing" : "no duplicate found" };
}

export function duplicateGroups(entries = []) {
  const byHash = {};
  for (const e of entries.filter((x) => x.status === "active" && x.contentHash))
    (byHash[e.contentHash] ||= []).push(e);
  return Object.entries(byHash).filter(([, g]) => g.length > 1)
    .map(([hash, g]) => ({ hash, count: g.length, names: g.map((x) => x.name),
      wastedBytes: g.slice(1).reduce((s, x) => s + (x.sizeBytes || 0), 0) }));
}

const DAY = 86400e3;
export function retentionDue(entry, nowMs) {
  const days = { "7-days": 7, "30-days": 30, "90-days": 90, "1-year": 365 }[entry.retention];
  if (entry.retention === "task-duration") return { due: true, action: "expire after task (approval to delete registry entry)" };
  if (!days) return { due: false };
  const age = nowMs - Date.parse(entry.lastAccessedAt || entry.createdAt || 0);
  return { due: age > days * DAY, ageDays: Math.floor(age / DAY), action: "review for deletion - approval required, never auto-delete" };
}

// Real-time monitoring summary + warnings from registry entries.
export function monitor(entries = [], opts = {}) {
  const nowMs = opts.nowMs || Date.now();
  const active = entries.filter((e) => e.status === "active");
  const sum = (list) => list.reduce((s, e) => s + (e.sizeBytes || 0), 0);
  const by = (key) => { const o = {}; for (const e of active) { const k = e[key] || "unknown";
    o[k] = o[k] || { count: 0, bytes: 0 }; o[k].count++; o[k].bytes += e.sizeBytes || 0; } return o; };
  const byLocation = by("location"), byType = by("type"), byProject = by("project");
  const dups = duplicateGroups(active);
  const unbacked = active.filter((e) => ["critical", "high"].includes(e.importance) && e.backupStatus === "backup-gap");
  const stale = active.filter((e) => retentionDue(e, nowMs).due);
  const unknownSize = active.filter((e) => e.sizeBytes == null);
  const recent = (days) => active.filter((e) => nowMs - Date.parse(e.createdAt || 0) < days * DAY);
  const growth7 = sum(recent(7)), growth30 = sum(recent(30));
  const warnings = [];
  const d1Bytes = byLocation.d1?.bytes || 0;
  if (d1Bytes > LOCATIONS.d1.quotaBytes * 0.8) warnings.push(`D1 registry bytes over 80% of 5 GB free quota (${d1Bytes})`);
  else if (d1Bytes > LOCATIONS.d1.quotaBytes * 0.5) warnings.push("D1 registry bytes over 50% of 5 GB free quota");
  if (unbacked.length) warnings.push(`${unbacked.length} important item(s) without backup (Drive export not connected)`);
  if (dups.length) warnings.push(`${dups.length} duplicate group(s) wasting ${dups.reduce((s, g) => s + g.wastedBytes, 0)} bytes - deletion needs approval`);
  if (stale.length) warnings.push(`${stale.length} item(s) past retention - review, approval required, never auto-delete`);
  if (unknownSize.length) warnings.push(`${unknownSize.length} item(s) with unknown size - monitoring incomplete`);
  if (!opts.driveConnected) warnings.push("Google Drive not connected: large artifacts + D1 backup have no authorized target yet (user OAuth consent per account)");
  if (opts.adminTokenSet === false) warnings.push("NEXUS_ADMIN_TOKEN not set: storage mutations are unauthenticated - set the secret");
  return { totalEntries: active.length, totalBytes: sum(active), byLocation, byType, byProject,
    duplicates: dups, unbackedImportant: unbacked.map((e) => e.name), retentionDue: stale.map((e) => e.name),
    growth: { last7DaysBytes: growth7, last30DaysBytes: growth30,
      projected30DayBytes: growth7 ? Math.round(growth7 / 7 * 30) : growth30 },
    quotas: { d1: { usedBytes: d1Bytes, quotaBytes: LOCATIONS.d1.quotaBytes,
      pct: Math.round(d1Bytes / LOCATIONS.d1.quotaBytes * 1000) / 10 } },
    warnings, driveConnected: Boolean(opts.driveConnected),
    rules: "metadata only in registry; credentials in secret store only; never delete without approval; no blind uploads" };
}

// Seed entries describing the real current system (sizes measured 2026-12-30).
export const SEED_ENTRIES = [
  { id: "seed-repo", name: "Sonu-mj/nexus repository (tracked files)", sizeBytes: 620 * 1024, type: "source", project: "nexus", importance: "critical", location: "github", retention: "permanent", backupStatus: "backed-up", sensitivity: "public", notes: "54 tracked files; git history is backup" },
  { id: "seed-worker", name: "worker-single.js (deployed Worker)", sizeBytes: 122820, type: "source", project: "nexus", importance: "critical", location: "github", retention: "permanent", backupStatus: "backed-up", sensitivity: "public" },
  { id: "seed-dashboard", name: "index.html dashboard (Pages)", sizeBytes: 20158, type: "static-site", project: "nexus", importance: "high", location: "github-pages", retention: "permanent", backupStatus: "backed-up", sensitivity: "public" },
  { id: "seed-d1", name: "D1 nexus database (all tables)", sizeBytes: null, type: "record", project: "nexus", importance: "critical", location: "d1", retention: "permanent", backupStatus: "backup-gap", sensitivity: "sensitive", notes: "conversations/tasks/memory/learning/dev/experience; size unknown until measured; no automated backup" },
  { id: "seed-secrets", name: "Provider API keys + tokens (class entry, no values)", sizeBytes: null, type: "credential", project: "nexus", importance: "critical", location: "worker-secret", retention: "permanent", backupStatus: "not-required", sensitivity: "credential", registerMetadata: true, notes: "metadata only; values live in Worker secrets/Secure Vault" },
  { id: "seed-registry-json", name: "PROVIDER_REGISTRY.json + PROVIDER_AUDIT.csv", sizeBytes: 60004 + 19973, type: "doc", project: "nexus", importance: "normal", location: "github", retention: "permanent", backupStatus: "backed-up", sensitivity: "public" },
  { id: "seed-local", name: "Local workspace incl. browser-engine node_modules", sizeBytes: 15 * 1024 * 1024, type: "temp", project: "nexus", importance: "disposable", location: "local-workspace", retention: "7-days", backupStatus: "not-required", notes: "mostly node_modules; disposable, not cloud persistence" },
];
