// Prompt compiler: Zone A byte-stable prefix (cache-friendly, no
// volatile timestamps), Zone B dynamic context with token budgets.
export const BUDGETS = { profile: 450, memories: 650, golden: 700,
  skills: 1200, history: 3200 };
const estTokens = (s) => Math.ceil(String(s || "").length / 4);
function truncateTokens(text, budget) {
  const s = String(text || "");
  return estTokens(s) <= budget ? s : s.slice(0, budget * 4);
}
export function compilePrompt({ persona = "", security = "",
  tier1 = "", style = "", ist = "", memories = "", golden = "",
  skills = "", untrusted = "", history = [] } = {}) {
  const zoneA = [persona, security, tier1, style].filter(Boolean)
    .join("\n");
  const zoneB = [
    ist ? "Current IST: " + ist : "",
    truncateTokens(memories, BUDGETS.memories),
    truncateTokens(golden, BUDGETS.golden),
    truncateTokens(skills, BUDGETS.skills),
    untrusted,
  ].filter(Boolean).join("\n");
  // History: priority truncation, never drop immediate previous.
  let kept = [...history];
  while (kept.length > 2 &&
      estTokens(kept.map(m => m.content).join(" ")) > BUDGETS.history)
    kept.splice(0, 1);
  return { zoneA, zoneB, history: kept,
    tokens: { zoneA: estTokens(zoneA), zoneB: estTokens(zoneB),
      history: estTokens(kept.map(m => m.content).join(" ")) } };
}
export function rollingSummaryNeeded(messages = []) {
  return messages.length > 12;
}
export function splitRolling(messages = []) {
  if (!rollingSummaryNeeded(messages))
    return { summarySource: [], verbatim: messages };
  return { summarySource: messages.slice(0, -10),
    verbatim: messages.slice(-10) };
}
