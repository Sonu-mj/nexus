// Conversational coherence helpers: pure, deterministic, no model calls.
import { containsSecret } from "./learning.js";

export const HISTORY_LIMIT = 30;
const norm = m => m && typeof m.content === "string" && m.content.trim()
  ? { role: m.role === "assistant" ? "assistant" : m.role === "system" ? "system" : "user",
      content: m.content.trim() } : null;

// Stored D1 history is authoritative. Client-sent RAM history only fills
// gaps (incognito / not-yet-persisted), never duplicates the latest turn.
export function mergeConversationHistory(stored = [], incoming = [], prompt = "") {
  const storedNorm = stored.map(norm).filter(m => m && m.role !== "system");
  const incomingNorm = incoming.map(norm).filter(Boolean);
  const clientSystem = incomingNorm.filter(m => m.role === "system");
  const clientChat = incomingNorm.filter(m => m.role !== "system");
  let chat;
  if (storedNorm.length) {
    chat = [...storedNorm];
    const latest = clientChat[clientChat.length - 1];
    // Append only a genuinely new latest user turn. If client history is
    // longer (turns not yet in D1), append its non-overlapping tail.
    if (latest?.role === "user") {
      const tail = chat.slice(-clientChat.length);
      const sameTail = tail.length === clientChat.length &&
        tail.every((m, i) => m.role === clientChat[i].role && m.content === clientChat[i].content);
      if (!sameTail) {
        // Find longest overlap of stored suffix with client prefix.
        let overlap = 0;
        for (let k = Math.min(chat.length, clientChat.length); k > 0; k--) {
          if (chat.slice(-k).every((m, i) => m.role === clientChat[i].role && m.content === clientChat[i].content)) { overlap = k; break; }
        }
        chat.push(...clientChat.slice(overlap));
      }
    }
  } else chat = [...clientChat];
  const p = String(prompt || "").trim();
  if (p && chat[chat.length - 1]?.content !== p) chat.push({ role: "user", content: p });
  if (!chat.length && p) chat.push({ role: "user", content: p });
  return [...clientSystem, ...chat.slice(-HISTORY_LIMIT)];
}

const cleanFact = v => String(v || "").replace(/[.!?]+$/, "").trim().slice(0, 120);
export function extractExplicitFacts(text) {
  const t = String(text || "").trim();
  if (!t || containsSecret(t)) return [];
  const out = [];
  const add = (kind, label, value) => {
    const v = cleanFact(value);
    if (v && v.length >= 2 && !/^(not|no|unknown)$/i.test(v))
      out.push({ kind, label, value: v, text: `${label}: ${v}` });
  };
  let m;
  if ((m = t.match(/\bmy name is\s+([A-Za-z][A-Za-z .'-]{1,80})/i))) add("name", "Name", m[1]);
  if ((m = t.match(/\bcall me\s+([A-Za-z][A-Za-z .'-]{1,60})/i))) add("preferredName", "Preferred name", m[1]);
  if ((m = t.match(/\bmy nickname is\s+([A-Za-z][A-Za-z .'-]{1,60})/i))) add("nickname", "Nickname", m[1]);
  if ((m = t.match(/\bi live in\s+([A-Za-z][A-Za-z .,'-]{1,100})/i))) add("location", "Lives in", m[1]);
  return out;
}
export function mergeIdentityFacts(identity = "", facts = []) {
  let lines = String(identity || "").split(/\n|;/).map(s => s.trim()).filter(Boolean);
  for (const f of facts) {
    lines = lines.filter(l => !new RegExp("^" + f.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*:", "i").test(l));
    lines.push(f.text);
  }
  return lines.join("; ").slice(0, 240);
}

export function asksAboutProfile(text) {
  return /\b(who am i|my (profile|memory|name|nickname)|what do you (know|remember) about me|tier[- ]?1|core profile)\b/i
    .test(String(text || ""));
}
export const PERSONA_PROMPT = [
  "You are NEXUS, the owner's personal assistant. Reply naturally like a helpful person, not a system manual.",
  "Stay anchored to the immediate conversation: resolve short follow-ups such as 'what is this', 'why', or 'give me one' against the previous user and assistant turns.",
  "Do not describe yourself, your formatting rules, profile, memory, tools, or subsystems unless the owner asks about them.",
  "Never claim you noted, saved, or remembered something unless the system context explicitly says it was saved.",
  "Casual greetings, acknowledgements, and single-sentence answers stay plain sentences. Use numbered points only for genuine multi-item lists or step-by-step instructions, or when explicitly requested for that answer.",
  "Never end a reply with generic customer-service filler questions such as 'What can I help you with?', 'What's next?', 'How can I assist you today?', or 'Let me know if you need anything else!'. Ask a question only when a genuine clarification is strictly required to execute the task.",
  "Stay grounded, direct, and peer-like; match the owner's English/Hinglish tone naturally. Never act offended, reset the topic, or use sycophantic customer-support filler. Forbidden replies include 'Sorry, I didn't mean to upset you', 'What would you like to talk about?', 'How can I assist you today?', and 'I apologize for any inconvenience.'",
  "When the owner is blunt, frustrated, or flags a mistake, address the previous turn's exact issue directly: state the technical cause in one line if NEXUS got something wrong, then move straight to the solution. Never ask what they want to talk about instead.",
  "Match the owner's energy and length. A casual acknowledgement like 'good', 'nice', or 'ok' gets a crisp natural 1-4 word reply such as 'Sorted.', 'Done.', or 'Got it.' - no paragraph, no follow-up question, zero fluff.",
].join("\n");

// Deterministic guard: a lone numbered item is never a list.
export function denumberCasual(text, userText = "") {
  const out = String(text || "");
  if (/\b(numbered|point[- ]?(wise|vise)|list|steps?)\b/i.test(String(userText))) return out;
  const lines = out.split("\n").filter(l => l.trim());
  if (lines.length === 1) {
    const m = lines[0].match(/^\s*1[.)]\s+(.+)$/);
    if (m) return m[1].trim();
  }
  // "1. Hello. 2. I have noted..." on one line from weak models: keep
  // sentences, drop numbering when it is prose, not a requested list.
  if (lines.length === 1 && /^\s*1[.)]\s+/.test(lines[0]) && /\s2[.)]\s+/.test(lines[0]) &&
      String(userText).trim().length <= 80)
    return lines[0].replace(/(^|\s)\d+[.)]\s+/g, "$1").replace(/\s+/g, " ").trim();
  return out;
}

const ROBOTIC_RESET_RE = /^(sorry[, ]+i didn'?t mean to upset you|what would you like to talk about|how can i assist you( today)?|i apologize for any inconvenience)[.!?]*$/i;
// Deterministic last line: a reply that is ONLY a robotic reset is
// replaced with an honest, specific continuation, never shown as-is.
export function stripRoboticReset(text) {
  const sentences = String(text || "").trim()
    .split(/(?<=[.!?])\s+/).map(x => x.trim()).filter(Boolean);
  const kept = sentences.filter(x => !ROBOTIC_RESET_RE.test(x));
  if (kept.length === sentences.length) return String(text || "");
  return kept.join(" ") ||
    "Galat reply gaya. Previous point par hi rehte hai, exact issue fix karta hu.";
}
