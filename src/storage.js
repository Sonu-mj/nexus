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
    storageClass: classifyFile(a), accountId: a.accountId || null,
    compressedBytes: a.compressedBytes == null ? null : Math.max(0, Math.round(Number(a.compressedBytes) || 0)),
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
    policy: storagePolicyReport(active, opts.accounts || [], opts),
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

// ---- Storage-first optimization policy: normal use <=30% of VERIFIED
// authorized capacity, 70% reserved. >30% needs justification, >50%
// needs user approval, >100% blocked. Never fill storage unnecessarily.
export const STORAGE_POLICY = {
  targetUtilization: 0.30, reserveFraction: 0.70,
  justifyAbove: 0.30, approvalAbove: 0.50, hardLimit: 1.0,
  classes: ["Permanent", "Active", "Temporary", "Archive", "Backup"],
  // Default per-project budget = share of the 30% target envelope.
  defaultProjectShareOfTarget: 0.25,
  screenshotRetention: "task-duration unless explicitly marked useful",
  tempAutoExpireOnly: "clearly Temporary + retention due + approved retention rule; user files never auto-expire",
  capacityRule: "verified available space only; nominal/advertised quota never counted until verified",
};
const TEMP_TYPES = ["cache", "screenshot", "observation", "temp", "download"];
const ARCHIVE_TYPES = ["archive", "log-summary", "old-log", "export"];
export function classifyFile(a = {}) {
  if (STORAGE_POLICY.classes.includes(a.storageClass)) return a.storageClass;
  const type = String(a.type || "").toLowerCase();
  if (type === "backup" || a.backupStatus === "is-backup" || /backup/i.test(a.name || "")) return "Backup";
  if (TEMP_TYPES.includes(type) || a.importance === "disposable" || a.retention === "task-duration") return "Temporary";
  if (ARCHIVE_TYPES.includes(type) || a.retention === "1-year" && a.importance === "low") return "Archive";
  if (["source", "code", "doc", "documentation", "credential", "memory", "learning", "workflow"].includes(type)
      || a.retention === "permanent" || ["critical", "high"].includes(a.importance) && a.retention !== "30-days") return "Permanent";
  return "Active";
}
// Verified capacity: only authorized accounts with a verified available
// figure (verifiedAvailableBytes, or verified quota-used with verifiedAt).
export function verifiedCapacity(accounts = []) {
  let total = 0; const counted = [], ignored = [];
  for (const ac of accounts) {
    const avail = ac.verifiedAvailableBytes != null ? Number(ac.verifiedAvailableBytes)
      : (ac.verifiedAt && ac.quotaBytes != null ? Math.max(0, Number(ac.quotaBytes) - Number(ac.usedBytes || 0)) : null);
    if (ac.authorized && avail != null && avail > 0) { total += avail; counted.push(ac.id || ac.label || ac.provider); }
    else ignored.push({ account: ac.id || ac.label || ac.provider, why: !ac.authorized ? "not authorized" : "capacity not verified (nominal quota ignored)" });
  }
  return { verifiedAvailableBytes: total, countedAccounts: counted, ignoredAccounts: ignored,
    targetBytes: Math.floor(total * STORAGE_POLICY.targetUtilization),
    reserveBytes: Math.ceil(total * STORAGE_POLICY.reserveFraction),
    approvalBytes: Math.floor(total * STORAGE_POLICY.approvalAbove) };
}
export function accountQuotaMonitoring(accounts = [], entries = []) {
  return accounts.map((ac) => {
    const used = ac.usedBytes != null ? Number(ac.usedBytes)
      : entries.filter((e) => e.status === "active" && (e.accountId === ac.id || e.location === ac.provider))
               .reduce((s, e) => s + (e.sizeBytes || 0), 0);
    const cap = verifiedCapacity([ac]).verifiedAvailableBytes;
    const pct = cap ? Math.round(used / cap * 1000) / 10 : null;
    return { account: ac.id || ac.label || ac.provider, provider: ac.provider, authorized: Boolean(ac.authorized),
      verifiedAvailableBytes: cap || null, nominalQuotaBytes: ac.quotaBytes ?? null, usedBytes: used,
      utilizationPct: pct, status: !ac.authorized ? "not-authorized" : !cap ? "unverified-capacity"
        : pct > 50 ? "approval-zone" : pct > 30 ? "justify-zone" : "within-30-target",
      verifiedAt: ac.verifiedAt || null };
  });
}
export function projectBudgets(entries = [], capacityBytes = 0, budgets = {}) {
  const target = Math.floor(capacityBytes * STORAGE_POLICY.targetUtilization);
  const by = {};
  for (const e of entries.filter((x) => x.status === "active")) {
    const p = e.project || "nexus"; by[p] = by[p] || { project: p, bytes: 0, count: 0 };
    by[p].bytes += e.sizeBytes || 0; by[p].count++;
  }
  return Object.values(by).map((p) => {
    const budget = budgets[p.project] != null ? Number(budgets[p.project])
      : Math.floor(target * STORAGE_POLICY.defaultProjectShareOfTarget);
    return { ...p, budgetBytes: budget, budgetSource: budgets[p.project] != null ? "explicit" : "default 25% of 30% target envelope",
      pctOfBudget: budget ? Math.round(p.bytes / budget * 1000) / 10 : null,
      status: !capacityBytes ? "unverified-capacity" : p.bytes > budget ? "over-budget: justification required" : "within-budget" };
  }).sort((a, b) => b.bytes - a.bytes);
}
// Lossless compression: real gzip via CompressionStream when content given,
// else deterministic estimate by type. Already-compressed formats skipped.
const COMPRESSIBLE = ["text", "markdown", "json", "csv", "log", "source", "code", "doc", "html", "xml", "record"];
const INCOMPRESSIBLE = ["zip", "archive", "png", "jpg", "jpeg", "webp", "mp4", "mp3", "pdf", "gz"];
export function compressionPlan(a = {}) {
  const type = String(a.type || "").toLowerCase(), size = a.sizeBytes || 0;
  if (INCOMPRESSIBLE.includes(type) || /\.(zip|png|jpe?g|webp|mp4|mp3|pdf|gz)$/i.test(a.name || ""))
    return { compressible: false, why: "already compressed/binary format", estimatedBytes: size, estimatedSavedBytes: 0 };
  if (!COMPRESSIBLE.includes(type)) return { compressible: false, why: "unknown type: verify before compressing", estimatedBytes: size, estimatedSavedBytes: 0 };
  const ratio = type === "log" ? 0.12 : type === "json" || type === "csv" ? 0.18 : 0.30;
  const est = Math.ceil(size * ratio);
  return { compressible: true, method: "gzip (lossless)", estimatedBytes: est, estimatedSavedBytes: Math.max(0, size - est) };
}
export async function compressLossless(text) {
  const bytes = new TextEncoder().encode(String(text));
  if (typeof CompressionStream === "undefined") return { ok: false, why: "CompressionStream unavailable", originalBytes: bytes.length };
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
  const out = new Uint8Array(await new Response(stream).arrayBuffer());
  return { ok: true, method: "gzip", originalBytes: bytes.length, compressedBytes: out.length,
    savedBytes: bytes.length - out.length, ratio: bytes.length ? Math.round(out.length / bytes.length * 1000) / 1000 : 1 };
}
export function selectiveBackupPlan(entries = []) {
  const seen = new Set(), include = [], exclude = [];
  for (const e of entries.filter((x) => x.status === "active")) {
    const cls = classifyFile(e);
    if (cls === "Temporary" || cls === "Backup") { exclude.push({ name: e.name, why: cls + " class" }); continue; }
    if (!["critical", "high"].includes(e.importance) && cls !== "Permanent") { exclude.push({ name: e.name, why: "not important enough for selective backup" }); continue; }
    if (e.contentHash && seen.has(e.contentHash)) { exclude.push({ name: e.name, why: "duplicate hash: one backup copy only" }); continue; }
    if (e.contentHash) seen.add(e.contentHash);
    include.push({ name: e.name, bytes: e.sizeBytes || 0, class: cls, alreadyBackedUp: e.backupStatus === "backed-up" });
  }
  return { include, exclude, totalBytes: include.reduce((s, x) => s + x.bytes, 0),
    gapBytes: include.filter((x) => !x.alreadyBackedUp).reduce((s, x) => s + x.bytes, 0) };
}
// Temp expiry: auto-expire ONLY clearly Temporary, retention-due, under an
// approved retention rule. Everything else needs consent. Never user files.
export function tempExpiryPlan(entries = [], opts = {}) {
  const nowMs = opts.nowMs || Date.now(), approved = opts.approvedRetentionRule === true;
  const autoExpire = [], needsConsent = [];
  for (const e of entries.filter((x) => x.status === "active")) {
    if (!retentionDue(e, nowMs).due) continue;
    const clearlyTemp = classifyFile(e) === "Temporary" && TEMP_TYPES.includes(String(e.type || "").toLowerCase());
    if (clearlyTemp && approved) autoExpire.push({ id: e.id, name: e.name, bytes: e.sizeBytes || 0, why: "Temporary + retention due + approved rule" });
    else needsConsent.push({ id: e.id, name: e.name, bytes: e.sizeBytes || 0, class: classifyFile(e),
      why: clearlyTemp ? "no approved retention rule" : "not clearly temporary: user consent required, never auto-delete" });
  }
  return { autoExpire, needsConsent, autoExpireBytes: autoExpire.reduce((s, x) => s + x.bytes, 0) };
}
export function screenshotDecision(a = {}) {
  const useful = a.useful === true || a.keepScreenshot === true;
  return useful
    ? { keep: true, class: "Active", retention: a.retention || "30-days", why: "marked useful: retained with expiry" }
    : { keep: false, class: "Temporary", retention: "task-duration", why: "screenshots retained only when useful; discard after task" };
}
// Incremental version: line-level delta; store delta only if smaller.
export function incrementalVersion(prevText = "", nextText = "") {
  const prev = String(prevText).split("\n"), next = String(nextText).split("\n");
  const prevSet = new Map(); prev.forEach((l) => prevSet.set(l, (prevSet.get(l) || 0) + 1));
  const added = []; for (const l of next) { const c = prevSet.get(l) || 0; if (c) prevSet.set(l, c - 1); else added.push(l); }
  const removedCount = [...prevSet.values()].reduce((s, c) => s + c, 0);
  const fullBytes = new TextEncoder().encode(String(nextText)).length;
  const deltaBytes = new TextEncoder().encode(added.join("\n")).length + 64;
  return { addedLines: added.length, removedLines: removedCount, fullBytes, deltaBytes,
    store: deltaBytes < fullBytes ? "delta" : "full", savedBytes: Math.max(0, fullBytes - deltaBytes),
    note: "version history kept; rollback reconstructs from base + deltas" };
}
export async function summarizeLogs(logs = []) {
  const byEvent = {}, errors = [];
  for (const l of logs) { const k = l.event || "unknown"; byEvent[k] = (byEvent[k] || 0) + 1;
    if (/error|fail/i.test(k + " " + (l.detail || "")) && errors.length < 10) errors.push(String(l.detail || k).slice(0, 200)); }
  const summary = { count: logs.length, byEvent, errorSamples: errors,
    from: logs.at(-1)?.at || logs.at(-1)?.createdAt || null, to: logs[0]?.at || logs[0]?.createdAt || null };
  const rawBytes = new TextEncoder().encode(JSON.stringify(logs)).length;
  const gz = await compressLossless(JSON.stringify(summary));
  return { summary, rawBytes, summaryBytes: gz.compressedBytes ?? JSON.stringify(summary).length,
    savedBytes: Math.max(0, rawBytes - (gz.compressedBytes ?? 0)),
    policy: "old logs replaced by compressed summary after 30 days (approval); error samples retained" };
}
export function growthForecast(entries = [], capacityBytes = 0, opts = {}) {
  const nowMs = opts.nowMs || Date.now();
  const active = entries.filter((e) => e.status === "active");
  const used = active.reduce((s, e) => s + (e.sizeBytes || 0), 0);
  const inDays = (d) => active.filter((e) => nowMs - Date.parse(e.createdAt || 0) < d * DAY)
    .reduce((s, e) => s + (e.sizeBytes || 0), 0);
  const perDay = Math.max(inDays(7) / 7, inDays(30) / 30);
  const daysTo = (frac) => !capacityBytes ? null : perDay <= 0 ? Infinity
    : Math.max(0, Math.ceil((capacityBytes * frac - used) / perDay));
  return { usedBytes: used, bytesPerDay: Math.round(perDay),
    forecast30DaysBytes: Math.round(used + perDay * 30), forecast90DaysBytes: Math.round(used + perDay * 90),
    daysTo30Pct: daysTo(0.30), daysTo50Pct: daysTo(0.50), daysTo100Pct: daysTo(1.0),
    basis: "linear from 7/30-day registry growth; unknown-size entries excluded" };
}
export function savingsReport(entries = [], opts = {}) {
  const active = entries.filter((e) => e.status === "active");
  const dupWasted = duplicateGroups(active).reduce((s, g) => s + g.wastedBytes, 0);
  const compressionSaved = active.reduce((s, e) => s + (e.compressedBytes != null && e.sizeBytes
    ? Math.max(0, e.sizeBytes - e.compressedBytes) : compressionPlan(e).estimatedSavedBytes), 0);
  const expiry = tempExpiryPlan(active, opts);
  const total = dupWasted + compressionSaved + expiry.autoExpireBytes;
  const used = active.reduce((s, e) => s + (e.sizeBytes || 0), 0);
  return { duplicateWastedBytes: dupWasted, compressionSavedBytes: compressionSaved,
    tempExpiryBytes: expiry.autoExpireBytes, totalSavedBytes: total,
    pctOfUsed: used ? Math.round(total / used * 1000) / 10 : 0,
    note: "compression estimated by type unless compressedBytes measured; duplicates/expiry need approval or approved rule before actual removal" };
}
// Admission gate for a new artifact against verified capacity + budgets.
const COUNTED_LOCATIONS = ["github", "github-pages", "d1", "google-drive"];
export function countedUsedBytes(entries = []) {
  return entries.filter((e) => e.status === "active" && (!e.location || COUNTED_LOCATIONS.includes(e.location)))
    .reduce((s, e) => s + (e.sizeBytes || 0), 0);
}
export function admissionCheck(entries = [], accounts = [], candidate = {}, opts = {}) {
  const cap = verifiedCapacity(accounts);
  const used = countedUsedBytes(entries);
  const size = Math.max(0, Number(candidate.sizeBytes) || 0);
  const projected = used + size;
  const pct = cap.verifiedAvailableBytes ? projected / cap.verifiedAvailableBytes : null;
  const budget = projectBudgets([...entries, { ...candidate, status: "active" }], cap.verifiedAvailableBytes, opts.budgets)
    .find((p) => p.project === (candidate.project || "nexus"));
  let verdict = "allow", why = "within 30% target";
  if (!cap.verifiedAvailableBytes) { verdict = "allow-unverified"; why = "no verified capacity yet: register metadata, verify account space before relying on %"; }
  else if (pct > STORAGE_POLICY.hardLimit) { verdict = "block"; why = "would exceed verified capacity"; }
  else if (pct > STORAGE_POLICY.approvalAbove) { verdict = opts.approved ? "allow-approved" : "approval-required"; why = "projected over 50% of verified capacity: user approval required"; }
  else if (pct > STORAGE_POLICY.justifyAbove) { verdict = opts.justification ? "allow-justified" : "justification-required"; why = "projected over 30% target: temporary expansion must be justified"; }
  if (budget?.status?.startsWith("over-budget") && verdict === "allow")
    { verdict = opts.justification ? "allow-justified" : "justification-required"; why = "project over its storage budget"; }
  return { verdict, why, usedBytes: used, candidateBytes: size, projectedBytes: projected,
    verifiedAvailableBytes: cap.verifiedAvailableBytes,
    projectedPct: pct == null ? null : Math.round(pct * 1000) / 10,
    reserveAfterBytes: cap.verifiedAvailableBytes ? cap.verifiedAvailableBytes - projected : null, projectBudget: budget || null };
}
export function storagePolicyReport(entries = [], accounts = [], opts = {}) {
  const cap = verifiedCapacity(accounts);
  const active = entries.filter((e) => e.status === "active");
  const used = countedUsedBytes(active);
  const pct = cap.verifiedAvailableBytes ? Math.round(used / cap.verifiedAvailableBytes * 1000) / 10 : null;
  const byClass = {}; for (const e of active) { const c = classifyFile(e);
    byClass[c] = byClass[c] || { count: 0, bytes: 0 }; byClass[c].count++; byClass[c].bytes += e.sizeBytes || 0; }
  const warnings = [];
  if (!cap.verifiedAvailableBytes) warnings.push("no verified authorized capacity: % utilization unknown, nominal quotas ignored until verified");
  else if (pct > 50) warnings.push(`utilization ${pct}% over 50%: approval required for further expansion`);
  else if (pct > 30) warnings.push(`utilization ${pct}% over 30% target: expansion must be justified, 70% reserve eroding`);
  const budgets = projectBudgets(active, cap.verifiedAvailableBytes, opts.budgets);
  for (const b of budgets.filter((x) => x.status.startsWith("over-budget"))) warnings.push(`project ${b.project} over budget (${b.bytes}/${b.budgetBytes} bytes)`);
  return { policy: STORAGE_POLICY, capacity: cap, usedBytes: used, utilizationPct: pct,
    status: pct == null ? "unverified-capacity" : pct > 50 ? "approval-zone" : pct > 30 ? "justify-zone" : "within-30-target",
    reserveIntact: pct == null ? null : pct <= 30, byClass, projectBudgets: budgets,
    accounts: accountQuotaMonitoring(accounts, active),
    backupPlan: selectiveBackupPlan(active), tempExpiry: tempExpiryPlan(active, opts),
    forecast: growthForecast(active, cap.verifiedAvailableBytes, opts),
    savings: savingsReport(active, opts), warnings };
}
