// GEPA-style weekly prompt optimizer: pure deterministic core.
// Replays golden examples + regenerate failures, critiques the current
// system prompt, proposes 2 mutated candidates, scores them with a
// rubric judge function supplied by the worker (bounded free model or
// deterministic fallback). NEVER auto-promotes: higher-scoring
// candidates are staged for owner Approve/Reject in Engine Room.
import { containsSecret } from "../learning.js";

export const OPTIMIZER_MAX_REPLAY = 15;
export const OPTIMIZER_MIN_GOLDEN_CRON = 10;

export function critiquePrompt(baseline, examples = [], failures = []) {
  const critiques = [];
  const text = String(baseline || "");
  const idealAvg = examples.length
    ? examples.reduce((s, e) => s + String(e.idealReply || "").split(/\s+/).length, 0) / examples.length
    : 0;
  if (idealAvg && idealAvg < 60 && !/short|brief|concise/i.test(text))
    critiques.push("Golden replies are short; baseline lacks an explicit brevity rule.");
  if (examples.some(e => /hinglish|bhai|bro/i.test(e.prompt || "")) &&
      !/hinglish|language/i.test(text))
    critiques.push("Owner mixes Hinglish; baseline lacks a language-mirroring rule.");
  if (failures.length && !/verify|ground|invent/i.test(text))
    critiques.push("Regenerate failures exist; baseline lacks a grounding/verify rule.");
  if (!/filler|what can i help/i.test(text))
    critiques.push("Baseline does not explicitly ban robotic filler closing questions.");
  if (examples.some(e => e.failureLesson) && !/lesson|rejected/i.test(text))
    critiques.push("Failure lessons exist; baseline does not tell the model to apply them.");
  if (!critiques.length)
    critiques.push("Baseline already covers brevity, language, grounding and filler rules; mutation is exploratory only.");
  return critiques.slice(0, 6);
}

const MUTATIONS = [
  "Answer in the owner's language mix (English/Hinglish) and match their length; short question, short answer. Never end with a filler question.",
  "Before answering, silently verify facts, numbers and dates; if unsure, say so honestly instead of inventing. Apply golden-example lessons and never repeat a rejected approach.",
];
export function mutatePrompt(baseline, critiques = []) {
  const base = String(baseline || "").trim().slice(0, 4000);
  return MUTATIONS.map((m, i) => ({
    promptText: (base + "\n" + m).slice(0, 4500),
    mutation: i === 0 ? "brevity+language" : "grounding+lessons",
    critiques,
  })).filter(c => !containsSecret(c.promptText));
}

// Deterministic rubric judge fallback (zero quota): scores a prompt by
// rule coverage against golden/failure evidence. Worker may replace
// with one bounded free-model judge; either way scores are labelled.
export function scorePromptDeterministic(promptText, examples = [],
  failures = []) {
  const t = String(promptText || "").toLowerCase();
  let score = 0;
  if (/short|brief|concise|length/.test(t)) score += 1;
  if (/hinglish|language/.test(t)) score += 1;
  if (/verify|ground|invent|honest/.test(t)) score += 1;
  if (/filler|what can i help/.test(t)) score += 1;
  if (/golden|lesson|rejected/.test(t)) score += 1;
  if (/tier-1|explicit.*override|owner.*rule/.test(t)) score += 1;
  const evidence = Math.min(2, examples.length / 5) +
    Math.min(1, failures.length / 5);
  return Math.round((score + evidence) * 100) / 100;
}

export async function optimizePrompt({ baseline, examples = [],
  failures = [], judge = null } = {}) {
  const replay = examples.slice(0, OPTIMIZER_MAX_REPLAY);
  const critiques = critiquePrompt(baseline, replay, failures);
  const candidates = mutatePrompt(baseline, critiques);
  const score = judge || (async (text) =>
    scorePromptDeterministic(text, replay, failures));
  const baselineScore = await score(baseline);
  const evaluated = [];
  for (const c of candidates) {
    const candidateScore = await score(c.promptText);
    evaluated.push({ ...c, baselineScore, candidateScore,
      evalCount: replay.length,
      // Stage only strictly higher; status is never "promoted" here.
      status: candidateScore > baselineScore ? "staged" : "rejected_low_score" });
  }
  return { baselineScore, critiques, evalCount: replay.length,
    candidates: evaluated,
    staged: evaluated.filter(c => c.status === "staged"),
    autoPromoted: false,
    judge: judge ? "bounded-free-model" : "deterministic" };
}
