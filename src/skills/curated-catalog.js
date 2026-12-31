// Curated skill repo pointers. Entries are NOT live-verified
// contents; Browse fetches the live tree and errors honestly.
export const CURATED_REPOS = [
  { repo: "obra/superpowers", note: "Core Pack" },
  { repo: "garrytan/gstack", note: "Core Pack" },
  { repo: "sceiler/skills", path: "agent-best-practices",
    note: "Core Pack" },
  { repo: "anthropics/skills", path: "frontend-design",
    note: "Core Pack" },
  { repo: "pbakaus/impeccable", note: "Core Pack" },
  { repo: "vercel-labs/agent-skills", note: "Core Pack" },
  { repo: "github/awesome-copilot", note: "Core Pack" },
  { repo: "PatrickJS/awesome-cursorrules", note: "catalog" },
  { repo: "vercel-labs/skills", note: "catalog" },
  { repo: "kodustech/awesome-agent-skills", note: "catalog, linked repos" },
];
export const CORE_PACK_REPOS = CURATED_REPOS
  .filter(r => r.note === "Core Pack").map(r => r.repo);
