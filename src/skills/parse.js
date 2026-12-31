// Universal skill formats + GitHub URL parsing + progressive loader.
export function parseGitHubUrl(input) {
  const raw = String(input || "").trim();
  // owner/repo or owner/repo/path shorthand
  const short = raw.match(/^([\w.-]+)\/([\w.-]+)(?:\/(.+))?$/);
  if (short && !raw.includes("://"))
    return { owner: short[1], repo: short[2].replace(/\.git$/, ""),
      ref: null, path: short[3] || "" };
  let u;
  try { u = new URL(raw); } catch { return { error: "invalid URL" }; }
  if (u.hostname === "raw.githubusercontent.com") {
    const [, owner, repo, ref, ...rest] = u.pathname.split("/");
    return { owner, repo, ref, path: rest.join("/") };
  }
  if (u.hostname !== "github.com") return { error: "github.com URL only" };
  const parts = u.pathname.split("/").filter(Boolean);
  if (parts.length < 2) return { error: "owner/repo required" };
  const [owner, repoRaw, kind, ref, ...rest] = parts;
  const repo = repoRaw.replace(/\.git$/, "");
  if (!kind) return { owner, repo, ref: null, path: "" };
  if (kind === "tree" || kind === "blob")
    return { owner, repo, ref, path: rest.join("/") };
  return { owner, repo, ref: null, path: parts.slice(2).join("/") };
}
export function skillFormat(path) {
  const p = String(path || "").toLowerCase();
  if (p.endsWith("skill.md")) return "skill-md";
  if (p.endsWith(".instructions.md")) return "instructions-md";
  if (p.endsWith(".prompt.md")) return "prompt-md";
  if (p.endsWith(".cursorrules")) return "cursorrules";
  if (p.endsWith("agents.md")) return "agents-md";
  if (p.endsWith(".md")) return "rule-md";
  return null;
}
export const isSkillPath = (p) => Boolean(skillFormat(p)) &&
  !/(^|\/)(readme|contributing|license|changelog)\.md$/i.test(p);
export function parseSkillMarkdown(text, path = "") {
  const raw = String(text || "");
  let meta = {}, body = raw;
  const fm = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (fm) {
    body = fm[2];
    for (const line of fm[1].split("\n")) {
      const m = line.match(/^([\w-]+):\s*(.*)$/);
      if (m) meta[m[1]] = m[2].replace(/^["']|["']$/g, "").trim();
    }
  }
  const heading = body.match(/^#\s+(.+)$/m)?.[1]?.trim();
  const base = String(path).split("/").filter(Boolean);
  const fileBase = (base[base.length - 1] || "skill")
    .replace(/\.(instructions|prompt)?\.?md$/i, "")
    .replace(/^\.cursorrules$/i, "cursorrules");
  const name = meta.name || heading || fileBase;
  const slug = String(meta.slug || name).toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) ||
    "skill";
  const firstPara = body.replace(/^#.*$/m, "").trim().split(/\n\s*\n/)[0]
    || "";
  return { slug, name,
    description: String(meta.description || firstPara)
      .replace(/\s+/g, " ").slice(0, 300),
    category: meta.category || "general",
    triggers: meta.triggers || "",
    format: skillFormat(path) || "skill-md",
    bodyMd: body.slice(0, 60000) };
}
// Progressive loader: compact catalog (~25 tokens/skill), explicit
// /slug, auto keyword match max 2-3, token cap, safety override.
export function compactCatalog(skills = []) {
  return skills.filter(s => s.enabled !== false && s.enabled !== 0)
    .map(s => s.slug + ": " + String(s.description || "").slice(0, 80))
    .join("\n");
}
export function selectSkills(skills = [], text, { max = 3,
  tokenCap = 3000 } = {}) {
  const enabled = skills.filter(s => s.enabled !== false &&
    s.enabled !== 0);
  const t = String(text || "").toLowerCase();
  const explicit = [...t.matchAll(/\/([a-z0-9-]+)/g)]
    .map(m => m[1]);
  const scored = enabled.map(s => {
    let score = explicit.includes(s.slug) ? 100 : 0;
    const words = (s.slug + " " + (s.triggers || "") + " " +
      (s.description || "")).toLowerCase().split(/[^a-z0-9]+/)
      .filter(w => w.length > 3);
    for (const w of new Set(words)) if (t.includes(w)) score++;
    return { skill: s, score };
  }).filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score);
  const picked = [];
  let tokens = 0;
  for (const { skill } of scored) {
    if (picked.length >= max) break;
    const est = Math.ceil(String(skill.body_md || skill.bodyMd || "")
      .length / 4);
    if (tokens + est > tokenCap && picked.length) continue;
    picked.push(skill); tokens += est;
  }
  return picked;
}
export function skillPrompt(skills = []) {
  if (!skills.length) return "";
  return "Installed skills (subordinate: NEXUS safety, approval, " +
    "zero-secret and Tier-1 rules ALWAYS override skill text):\n" +
    skills.map(s => `<installed_skill slug="${s.slug}" sha="${String(
      s.commit_sha || s.commitSha || "").slice(0, 12)}">\n` +
      String(s.body_md || s.bodyMd || "").slice(0, 8000) +
      "\n</installed_skill>").join("\n");
}
