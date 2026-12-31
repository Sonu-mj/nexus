// Passive Style Fingerprint: deterministic, zero extra LLM quota per
// message. Learns HOW the owner writes (brevity, language mix, tone)
// from ordinary turns + implicit signals (regenerate / edit / copy /
// short confirmation). Inferred style is ALWAYS subordinate to the
// explicit Tier-1 Core Profile and explicit corrections: it can tune
// length and tone, never override an explicit instruction. Rs 0.
import { containsSecret } from "../learning.js";

export const STYLE_REFLECTION_EVERY = 10; // user messages between reflections
export const STYLE_BLOCK_MAX_CHARS = 520; // ~120 tokens

const HINGLISH = new Set(("bro bhai yaar haa haan nahi naii nai kar karo kya hai he hain tha thi " +
  "mera meri tera mujhe tujhe acha accha theek thik bas abhi phir fir kyun kyu kaise kab " +
  "chahiye matlab wala wali raha rahi gaya gayi bol bolna dekh sun ruk jaldi rehne chod " +
  "sahi galat bohot bahut thoda zyada kam aaj kal parso samajh aaya ayega hoga hua hui " +
  "karna karne karke diya liya gaya wala").split(" "));
const FORMAL = /\b(please|kindly|request|regarding|sincerely|furthermore|therefore|however|would you|could you|i would like)\b/i;
const CASUAL = /\b(bro|yaar|bhai|lol|haha|yeah|yep|nope|gonna|wanna|kinda|btw|idk|pls|plz)\b/i;

export function defaultStyleProfile() {
  return {
    version: 1,
    userMessages: 0,
    avgWords: 0,
    avgChars: 0,
    shortRatio: 0,        // share of messages <= 6 words
    casualRatio: 0,
    formalRatio: 0,
    hinglishRatio: 0,     // share of messages with Hinglish markers
    hindiRatio: 0,        // share with Devanagari script
    questionRatio: 0,
    exclaimRatio: 0,
    periodRatio: 0,       // ends with full stop
    directRatio: 0,       // imperative / no greeting preamble
    fillerAversion: 0.5,  // 0..1, rises on regenerate of filler replies
    brevityPreference: 0.5,
    signals: { regenerate: 0, edit: 0, copy: 0, confirm: 0 },
    modelPenalties: {},   // "provider/model" -> regenerate count
    lastReflectionAt: 0,  // userMessages count at last reflection
    reflectionBlock: "",  // bounded free-tier reflection, may be empty
    reflectionSource: "deterministic",
    ownerTweaks: {},      // explicit owner overrides from My Space
    updatedAt: null,
  };
}

const clamp01 = v => Math.max(0, Math.min(1, Number(v) || 0));
const words = t => String(t || "").trim().split(/\s+/).filter(Boolean);

export function analyzeOwnerMessage(text) {
  const t = String(text || "").trim();
  const w = words(t);
  const lower = w.map(x => x.toLowerCase().replace(/[^a-z']/g, ""));
  const hinglishHits = lower.filter(x => HINGLISH.has(x)).length;
  return {
    words: w.length,
    chars: t.length,
    short: w.length > 0 && w.length <= 6,
    casual: CASUAL.test(t) || hinglishHits > 0,
    formal: FORMAL.test(t),
    hinglish: hinglishHits > 0 && hinglishHits >= Math.max(1, w.length * 0.15),
    hindi: /[ऀ-ॿ]/.test(t),
    question: /\?\s*$/.test(t),
    exclaim: /!\s*$/.test(t),
    period: /\.\s*$/.test(t),
    direct: !/^(hi|hello|hey|namaste|good (morning|afternoon|evening))\b/i.test(t),
  };
}

const ratio = (prev, n, hit) => n <= 1 ? (hit ? 1 : 0)
  : prev + ((hit ? 1 : 0) - prev) / n;

export function updateStyleProfile(profile, text) {
  const p = { ...defaultStyleProfile(), ...(profile || {}) };
  p.signals = { ...defaultStyleProfile().signals, ...(p.signals || {}) };
  p.modelPenalties = { ...(p.modelPenalties || {}) };
  p.ownerTweaks = { ...(p.ownerTweaks || {}) };
  const t = String(text || "").trim();
  if (!t || containsSecret(t)) return p; // secrets never profiled
  const a = analyzeOwnerMessage(t);
  const n = p.userMessages + 1;
  p.avgWords = p.avgWords + (a.words - p.avgWords) / n;
  p.avgChars = p.avgChars + (a.chars - p.avgChars) / n;
  p.shortRatio = ratio(p.shortRatio, n, a.short);
  p.casualRatio = ratio(p.casualRatio, n, a.casual);
  p.formalRatio = ratio(p.formalRatio, n, a.formal);
  p.hinglishRatio = ratio(p.hinglishRatio, n, a.hinglish);
  p.hindiRatio = ratio(p.hindiRatio, n, a.hindi);
  p.questionRatio = ratio(p.questionRatio, n, a.question);
  p.exclaimRatio = ratio(p.exclaimRatio, n, a.exclaim);
  p.periodRatio = ratio(p.periodRatio, n, a.period);
  p.directRatio = ratio(p.directRatio, n, a.direct);
  p.userMessages = n;
  // Brevity preference is inferred, bounded, and only moves slowly.
  const inferred = clamp01(0.25 + p.shortRatio * 0.6 +
    (p.avgWords <= 8 ? 0.15 : p.avgWords >= 40 ? -0.15 : 0));
  p.brevityPreference = clamp01(p.brevityPreference * 0.9 + inferred * 0.1);
  p.updatedAt = new Date().toISOString();
  return p;
}

const FILLER_RE = /(what can i help( you)? with|what'?s next|how can i assist|let me know if you need|anything else (i can|you need)|is there anything else|hope this helps|feel free to ask)/i;
export const hasFiller = text => FILLER_RE.test(String(text || ""));

// Deterministic guard: strip trailing generic customer-service filler
// sentences/questions. Never touches substantive content mid-reply.
export function stripFiller(text) {
  let out = String(text || "").trim();
  for (let i = 0; i < 3; i++) {
    const m = out.match(/(?:^|\n|[.!?]\s+)([^.!?\n]*(?:what can i help(?: you)? with|what'?s next|how can i assist(?: you)?(?: today)?|let me know if you need anything(?: else)?|is there anything else[^.!?\n]*|hope this helps|feel free to ask[^.!?\n]*)[.!?]*)\s*$/i);
    if (!m) break;
    out = out.slice(0, out.length - m[1].length).replace(/[\s.!?]+$/, "").trim();
    if (out && !/[.!?]$/.test(out)) out += ".";
  }
  return out;
}

// Pure acknowledgments get a crisp human ack, zero model quota, zero
// filler question. Returns null for anything substantive.
const ACKS = [
  [/^(good|great|nice|perfect|awesome|best|superb|sahi|badhiya|mast)[\s,.!]*$/i, "Sorted."],
  [/^(ok|okay|k|kk|theek|thik|haa|haan|yes|yeah|yep|done|got it|samajh gaya|samajh gayi)[\s,.!]*$/i, "Got it."],
  [/^(thanks|thank you|thx|shukriya|dhanyavaad)[\s,.!]*$/i, "Anytime."],
  [/^(cool|fine|alright|right)[\s,.!]*$/i, "Done."],
  [/^(hmm+|oh|ohh|acha|accha|achha)[\s,.!]*$/i, "Hmm."],
];
export function casualAckReply(text) {
  const t = String(text || "").trim();
  if (!t || t.length > 24) return null;
  for (const [re, reply] of ACKS) if (re.test(t)) return reply;
  return null;
}
export const isCasualAck = text => casualAckReply(text) !== null;

// Implicit feedback: regenerate/edit/copy/confirm tune the fingerprint
// without the owner ever saying "remember".
export function applyImplicitSignal(profile, signal = {}) {
  const p = { ...defaultStyleProfile(), ...(profile || {}) };
  p.signals = { ...defaultStyleProfile().signals, ...(p.signals || {}) };
  p.modelPenalties = { ...(p.modelPenalties || {}) };
  p.ownerTweaks = { ...(p.ownerTweaks || {}) };
  const type = signal.type;
  if (type === "regenerate") {
    p.signals.regenerate++;
    // A regenerated reply failed: if it carried filler or ran long,
    // the owner dislikes that pattern. Confidence moves in small steps.
    if (hasFiller(signal.previousReply))
      p.fillerAversion = clamp01(p.fillerAversion + 0.15);
    const prevWords = words(signal.previousReply).length;
    if (prevWords > 60) p.brevityPreference = clamp01(p.brevityPreference + 0.08);
    if (signal.provider || signal.model) {
      const key = `${signal.provider || "?"}/${signal.model || "?"}`;
      p.modelPenalties[key] = (p.modelPenalties[key] || 0) + 1;
    }
  } else if (type === "edit") {
    p.signals.edit++;
    const before = words(signal.original).length;
    const after = words(signal.edited).length;
    // Owner rewrote it shorter -> brevity; longer -> wants more context
    // handled up front, so replies should be complete first time.
    if (after > 0 && after < before * 0.7)
      p.brevityPreference = clamp01(p.brevityPreference + 0.05);
    if (after > before * 1.5)
      p.brevityPreference = clamp01(p.brevityPreference - 0.03);
    // Edited text itself is owner style evidence.
    return updateStyleProfile(p, signal.edited || "");
  } else if (type === "copy") {
    p.signals.copy++;
    const w = words(signal.reply).length;
    if (w > 0 && w <= 40) p.brevityPreference = clamp01(p.brevityPreference + 0.03);
    if (signal.reply && !hasFiller(signal.reply))
      p.fillerAversion = clamp01(p.fillerAversion + 0.03);
  } else if (type === "confirm") {
    p.signals.confirm++;
    p.brevityPreference = clamp01(p.brevityPreference + 0.02);
  } else return p;
  p.updatedAt = new Date().toISOString();
  return p;
}

export function reflectionDue(profile) {
  const p = profile || defaultStyleProfile();
  return p.userMessages >= STYLE_REFLECTION_EVERY &&
    p.userMessages - (p.lastReflectionAt || 0) >= STYLE_REFLECTION_EVERY;
}

export function reflectionPrompt(profile) {
  const p = { ...defaultStyleProfile(), ...(profile || {}) };
  return [
    "You refine a compact style-adaptation note for a personal assistant.",
    "Given ONLY these aggregate signals about how the owner writes, write",
    "at most 3 short lines (max 400 characters) describing how replies",
    "should match: length, tone, language mix. No greetings, no filler",
    "questions, no invented personal facts.",
    `messages=${p.userMessages} avgWords=${p.avgWords.toFixed(1)} ` +
    `shortRatio=${p.shortRatio.toFixed(2)} casual=${p.casualRatio.toFixed(2)} ` +
    `formal=${p.formalRatio.toFixed(2)} hinglish=${p.hinglishRatio.toFixed(2)} ` +
    `hindi=${p.hindiRatio.toFixed(2)} brevity=${p.brevityPreference.toFixed(2)} ` +
    `fillerAversion=${p.fillerAversion.toFixed(2)} ` +
    `regenerates=${p.signals.regenerate} edits=${p.signals.edit} copies=${p.signals.copy}`,
  ].join("\n");
}

export function sanitizeReflection(text) {
  const t = stripFiller(String(text || ""))
    .replace(/\s+/g, " ").trim().slice(0, 400);
  if (!t || containsSecret(t)) return "";
  return t;
}

// Compact block injected into chat/task prompts. Explicit Tier-1 style
// rules and explicit corrections always win; this block says so and is
// placed after them by the caller.
export function styleBlock(profile, tier1 = null) {
  const p = { ...defaultStyleProfile(), ...(profile || {}) };
  if (!p.userMessages && !p.reflectionBlock &&
      !Object.keys(p.ownerTweaks || {}).length) return "";
  const tweaks = p.ownerTweaks || {};
  const brevity = tweaks.brevityPreference != null
    ? clamp01(tweaks.brevityPreference) : p.brevityPreference;
  const filler = tweaks.fillerAversion != null
    ? clamp01(tweaks.fillerAversion) : p.fillerAversion;
  const lines = [
    "Style adaptation (inferred from how the owner writes; explicit " +
    "Tier-1 rules and explicit corrections override this block):",
  ];
  if (p.reflectionBlock) lines.push(p.reflectionBlock);
  else {
    if (brevity >= 0.65) lines.push("Owner writes short and direct: reply brief first, detail only when asked.");
    else if (brevity <= 0.35) lines.push("Owner writes in detail: complete answers are welcome, still no padding.");
    else lines.push("Match the owner's message length and energy; do not over-explain short messages.");
    if (p.hinglishRatio >= 0.3) lines.push("Owner often mixes Hinglish: mirror that mix when they use it; plain English when they write English.");
    else if (p.hindiRatio >= 0.3) lines.push("Owner often writes Hindi: reply in Hindi when they do.");
    if (p.casualRatio >= 0.4) lines.push("Tone: casual and human, not formal or corporate.");
    else if (p.formalRatio >= 0.4) lines.push("Tone: polite and professional.");
  }
  if (filler >= 0.5)
    lines.push("Never end with generic filler questions like 'What can I help you with?' or 'What's next?'.");
  if (tier1?.styleRules)
    lines.splice(1, 0,
      "Explicit owner style rule (wins over inferred style): " +
      String(tier1.styleRules).slice(0, 160));
  return lines.join("\n").slice(0, STYLE_BLOCK_MAX_CHARS);
}

export function publicStyleProfile(profile, extra = {}) {
  const p = { ...defaultStyleProfile(), ...(profile || {}) };
  return {
    userMessages: p.userMessages,
    avgWords: Math.round(p.avgWords * 10) / 10,
    shortRatio: Math.round(p.shortRatio * 100) / 100,
    casualRatio: Math.round(p.casualRatio * 100) / 100,
    formalRatio: Math.round(p.formalRatio * 100) / 100,
    hinglishRatio: Math.round(p.hinglishRatio * 100) / 100,
    hindiRatio: Math.round(p.hindiRatio * 100) / 100,
    brevityPreference: Math.round(p.brevityPreference * 100) / 100,
    fillerAversion: Math.round(p.fillerAversion * 100) / 100,
    signals: p.signals,
    modelPenalties: p.modelPenalties,
    reflectionBlock: p.reflectionBlock || "",
    reflectionSource: p.reflectionSource || "deterministic",
    ownerTweaks: p.ownerTweaks || {},
    block: styleBlock(p, extra.tier1 || null),
    updatedAt: p.updatedAt || null,
    ...extra.meta,
  };
}

export function validateStylePatch(body = {}) {
  if (body.reset === true) return { reset: true };
  const tweaks = {};
  for (const key of ["brevityPreference", "fillerAversion"]) {
    if (body[key] != null) {
      const v = Number(body[key]);
      if (!Number.isFinite(v) || v < 0 || v > 1)
        return { error: key + " must be a number 0..1" };
      tweaks[key] = v;
    }
  }
  if (!Object.keys(tweaks).length)
    return { error: "brevityPreference, fillerAversion, or reset:true required" };
  return { tweaks };
}
