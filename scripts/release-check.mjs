// Release verification (Rs 0): health + models + blaze-disabled check.
// Usage: node scripts/release-check.mjs [baseUrl]
const base = process.argv[2] || "https://nexus-api.crazzyjadu.workers.dev";
const h = await (await fetch(base + "/health?compact=1")).json();
const blaze = (h.providers || []).find((p) => p.id === "blaze");
const m = await (await fetch(base + "/models?compact=1")).json();
const checks = {
  healthOk: h.ok === true,
  persistenceD1: h.persistence === "d1",
  adminConfigured: h.adminAuthConfigured === true,
  blazeDisabled: Boolean(h.disabledProviders?.blaze) && blaze?.keyConfigured === false,
  blazeNotRanked: !(m.ranked || []).some((x) => x.provider === "blaze"),
  oauthBlockedFlagged: h.drive?.oauthBlocked === true,
};
console.log(JSON.stringify({ base, checks, providers: h.providers?.length }, null, 2));
if (!Object.values(checks).every(Boolean)) process.exit(1);
