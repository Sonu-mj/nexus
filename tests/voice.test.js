import test from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs";
import worker from "../worker-single.js";
import { audioMagic, voicePrompt, sentenceChunks, voiceTransition, transcribeGroq } from "../src/voice/index.js";
const T = "test-admin-token-123456";
const webm = new Uint8Array([0x1a,0x45,0xdf,0xa3,0,0,0,0,0,0,0,0,1,2,3]);
test("transcribe magic/size, groq forwarding, 429 fallback", async () => {
  assert.equal(audioMagic(webm).format, "webm");
  assert.equal(audioMagic(new Uint8Array([1,2,3])).ok, false);
  assert.equal(audioMagic(new Uint8Array(5*1024*1024+1)).ok, false);
  let seen = null;
  const ok = await transcribeGroq({ GROQ_API_KEY: "x" }, webm, "audio/webm",
    async (url, opt) => { seen = { url, model: opt.body.get("model") };
      return new Response(JSON.stringify({ text: "namaste bhai" }), { status: 200 }); });
  assert.equal(ok.text, "namaste bhai"); assert.match(seen.url, /groq\.com/);
  assert.equal(seen.model, "whisper-large-v3-turbo");
  const limited = await transcribeGroq({ GROQ_API_KEY: "x" }, webm, "audio/webm",
    async () => new Response("{}", { status: 429 }));
  assert.equal(limited.fallback, "browser-speech-recognition");
});
test("voiceMode prompt, chunks, barge state machine", () => {
  assert.match(voicePrompt("hinglish"), /No URLs, tables, markdown/);
  assert.match(voicePrompt(), /spoken confirmation/);
  assert.deepEqual(sentenceChunks("Hello bhai. Kaise ho? https://x.com"), ["Hello bhai.", "Kaise ho?"]);
  let s = "idle";
  for (const n of ["listening","thinking","speaking","interrupted","listening"]) {
    const t = voiceTransition(s, n); assert.equal(t.ok, true, s+"->"+n); s = t.state; }
});
test("transcribe route 401, zero storage, mobile overlay", async () => {
  const unauth = await worker.fetch(new Request("https://x/api/voice/transcribe",
    { method: "POST", body: webm }), { NEXUS_ADMIN_TOKEN: T });
  assert.equal(unauth.status, 401);
  const bad = await worker.fetch(new Request("https://x/api/voice/transcribe",
    { method: "POST", headers: { Authorization: "Bearer " + T }, body: new Uint8Array([9,9,9]) }),
    { NEXUS_ADMIN_TOKEN: T });
  assert.equal(bad.status, 400);
  const app = fs.readFileSync("app.js", "utf8");
  assert.match(app, /Live Voice|voice-overlay|Listening/);
  assert.ok(!/localStorage/.test(app.split("Live Voice")[1]?.slice(0, 6000) || ""));
  const css = fs.readFileSync("styles.css", "utf8");
  assert.match(css, /voice|orb/i);
});
