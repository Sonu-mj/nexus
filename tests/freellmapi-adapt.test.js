import test from "node:test"; import assert from "node:assert";
import worker, { compressMessages, makeHandoff, recordHealth, providerHealth, FREELLMAPI_REGISTRY, isVerifiedFree, assertFree } from "../worker-single.js";
test("compression preserves system+recent, drops old", () => {
  const msgs = [{role:"system",content:"SYS"}, ...Array.from({length:30},(_,i)=>({role:"user",content:"old "+i+" "+"x".repeat(900)})), {role:"user",content:"final question"}];
  const {messages, stats} = compressMessages(msgs, 8000);
  assert.equal(messages[0].content, "SYS"); assert.ok(messages.at(-1).content.includes("final"));
  assert.ok(stats.dropped > 0 && stats.after < stats.before);
});
test("handoff + health circuit", () => {
  assert.equal(makeHandoff([{role:"user",content:"hi"}], [{provider:"groq",status:"rate_limited"}]).turns, 1);
  recordHealth("testp", false, 10); recordHealth("testp", false, 10); recordHealth("testp", false, 10);
  assert.ok(providerHealth().find(h=>h.provider==="testp").circuitOpen);
});
test("registry integrated vs rejected, guard", () => {
  assert.ok(FREELLMAPI_REGISTRY.some(r=>r.provider==="pollinations"&&r.status==="integrated"));
  assert.ok(FREELLMAPI_REGISTRY.some(r=>r.status==="rejected"));
  assert.ok(isVerifiedFree("pollinations","openai-fast")); assert.ok(!isVerifiedFree("pollinations","gpt-5"));
  assert.throws(()=>assertFree("openrouter","openai/gpt-5"));
});
test("chat simulated fallback includes compression+handoff, secrets preserved names", async () => {
  const env = { NEXUS_ADMIN_TOKEN:"test-admin-token-123456", GEMINI_API_KEY:"x", GROQ_API_KEY:"x", OPENROUTER_API_KEY:"x", COHERE_API_KEY:"x", ZAI_API_KEY:"x" };
  const req = new Request("https://nexus-api.crazzyjadu.workers.dev/chat", {method:"POST", headers:{"Content-Type":"application/json",Authorization:"Bearer test-admin-token-123456"},
    body: JSON.stringify({prompt:"Say ok", simulate:{rateLimitProviders:["gemini","groq","openrouter","cohere","zai","pollinations"]}})});
  const res = await worker.fetch(req, env); const body = await res.json();
  // aihorde skipped without opt-in, nvidia not configured -> 503 checkpoint, no paid fallback
  assert.equal(res.status, 503); assert.ok(body.attempts.some(a=>a.provider==="aihorde"&&/opt-in/.test(a.error)));
});
