// Hands-free voice core (Rs 0). Audio RAM only, never persisted.
export const MAX_AUDIO_BYTES = 5 * 1024 * 1024;
export function audioMagic(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (b.length > MAX_AUDIO_BYTES) return { ok: false, error: "audio exceeds 5MB" };
  if (b.length < 12) return { ok: false, error: "audio too small" };
  const ascii = (o, n) => String.fromCharCode(...b.slice(o, o + n));
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3)
    return { ok: true, format: "webm", mime: "audio/webm" };
  if (ascii(0, 4) === "OggS") return { ok: true, format: "ogg", mime: "audio/ogg" };
  if (ascii(4, 4) === "ftyp") return { ok: true, format: "mp4", mime: "audio/mp4" };
  if (ascii(0, 4) === "RIFF") return { ok: true, format: "wav", mime: "audio/wav" };
  return { ok: false, error: "unsupported audio magic bytes (webm/ogg/mp4 only)" };
}
export function voicePrompt(language = "auto") {
  return "VOICE MODE: reply in spoken prose, 1-3 short sentences per chunk. " +
    "Match owner language (" + language + ": English/Hinglish). " +
    "No URLs, tables, markdown, code blocks or bullet lists. " +
    "Keep memory, profile and tools; ask spoken confirmation before any approval-gated action.";
}
export function sentenceChunks(text) {
  return String(text || "").replace(/https?:\/\/\S+/g, "")
    .split(/(?<=[.!?।])\s+/).map(s => s.trim()).filter(Boolean);
}
// Barge-in state machine: idle-listening-thinking-speaking-interrupted-listening
export const VOICE_TRANSITIONS = {
  idle: ["listening"], listening: ["thinking", "idle"],
  thinking: ["speaking", "interrupted", "idle"],
  speaking: ["interrupted", "listening", "idle"],
  interrupted: ["listening", "idle"] };
export function voiceTransition(state, next) {
  return (VOICE_TRANSITIONS[state] || []).includes(next)
    ? { ok: true, state: next } : { ok: false, state, error: "invalid voice transition" };
}
export async function transcribeGroq(env, bytes, mime, fetchFn = fetch) {
  if (!env.GROQ_API_KEY) return { ok: false, status: 503, fallback: "browser-speech-recognition",
    error: "Groq key not configured; use browser SpeechRecognition" };
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: mime }), "audio." + mime.split("/")[1]);
  form.append("model", "whisper-large-v3-turbo");
  form.append("response_format", "json");
  const r = await fetchFn("https://api.groq.com/openai/v1/audio/transcriptions", {
    method: "POST", headers: { Authorization: "Bearer " + env.GROQ_API_KEY }, body: form });
  if (r.status === 429) return { ok: false, status: 429, fallback: "browser-speech-recognition",
    error: "Groq rate limited; fallback browser SpeechRecognition (honest label)" };
  const data = await r.json().catch(() => ({}));
  if (!r.ok) return { ok: false, status: r.status, fallback: "browser-speech-recognition",
    error: data.error?.message || "transcription failed" };
  return { ok: true, text: String(data.text || ""), provider: "groq",
    model: "whisper-large-v3-turbo", accuracy: "exact" };
}
