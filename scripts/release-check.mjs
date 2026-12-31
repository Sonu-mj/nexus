// Release verification (Rs 0): health + models + blaze-removed check.
// Usage: node scripts/release-check.mjs [baseUrl]
// Drive OAuth: the Worker's reported oauthBlocked must match the intended
// deployment configuration in wrangler.toml (GOOGLE_DRIVE_OAUTH_BLOCKED).
// A mismatch or a missing health field fails. This does not test an actual
// Drive upload; that stays unverified unless separately exercised.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function intendedOauthBlocked(toml) {
  const m = String(toml).match(/GOOGLE_DRIVE_OAUTH_BLOCKED\s*=\s*"?([^"\n]+)"?/);
  if (!m) return null;
  const v = m[1].trim().toLowerCase();
  if (["1", "true", "yes"].includes(v)) return true;
  if (["0", "false", "no"].includes(v)) return false;
  return null;
}

const FORBIDDEN_SCOPES = ["https://mail.google.com/",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/calendar",
  "https://www.googleapis.com/auth/drive"];
export function googleScopesHonest(h) {
  // Undeployed Phase 4 field: labelled unverified, not a fake pass.
  if (!h.google) return { ok: true, evidence: "unverified: google field not deployed yet" };
  for (const [svc, v] of Object.entries(h.google)) {
    if (typeof v.configured !== "boolean" || !Array.isArray(v.requiredScopes))
      return { ok: false, evidence: svc + " malformed google status" };
    const bad = v.requiredScopes.filter((x) => FORBIDDEN_SCOPES.includes(x));
    if (bad.length) return { ok: false, evidence: svc + " forbidden scope " + bad.join(",") };
  }
  return { ok: true, evidence: "declared scopes least-privilege; granted scopes unverified by this check" };
}
export function releaseChecks(h, m, toml) {
  const blaze = (h.providers || []).find((p) => p.id === "blaze");
  const intended = intendedOauthBlocked(toml);
  return {
    healthOk: h.ok === true,
    persistenceD1: h.persistence === "d1",
    adminConfigured: h.adminAuthConfigured === true,
    blazeRemoved: Boolean(h.removedProviders?.blaze) && blaze === undefined,
    blazeNotRanked: !(m.ranked || []).some((x) => x.provider === "blaze"),
    oauthBlockedMatchesConfig:
      intended !== null && typeof h.drive?.oauthBlocked === "boolean" &&
      h.drive.oauthBlocked === intended,
    googleScopesHonest: googleScopesHonest(h).ok,
  };
}

async function main() {
  const base = process.argv[2] || "https://nexus-api.crazzyjadu.workers.dev";
  const toml = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  const h = await (await fetch(base + "/health?compact=1")).json();
  const m = await (await fetch(base + "/models?compact=1")).json();
  const checks = releaseChecks(h, m, toml);
  console.log(JSON.stringify({ base, checks, providers: h.providers?.length,
    driveUpload: "unverified by this check",
    googleScopes: googleScopesHonest(h).evidence }, null, 2));
  if (!Object.values(checks).every(Boolean)) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
