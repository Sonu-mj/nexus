// 30-minute long-running acceptance task. Real elapsed time, checkpoints to
// /tmp/nexus-acceptance-long.json. Steps every ~2 min: public fetch, context
// assembly, checkpoint. At ~12 min the process exits (interruption); a second
// invocation resumes from checkpoint (recovery + replanning) and completes.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
const FILE = "/tmp/nexus-acceptance-long.json";
const TOTAL_STEPS = 15, STEP_MS = 120000, INTERRUPT_AFTER = 6;
let state = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8"))
  : { startedAt: new Date().toISOString(), steps: [], interruptions: 0, replans: 0, errors: 0 };
const save = () => writeFileSync(FILE, JSON.stringify(state, null, 1));
if (state.done) { console.log("already done", state.finishedAt); process.exit(0); }
const resumed = state.steps.length > 0;
if (resumed) { state.replans++; state.resumedAt = new Date().toISOString(); }
console.log((resumed ? "RESUME" : "START"), "step", state.steps.length, new Date().toISOString());
for (let i = state.steps.length; i < TOTAL_STEPS; i++) {
  const t = Date.now();
  let evidence = "";
  try {
    const r = await fetch("https://example.com/", { signal: AbortSignal.timeout(15000) });
    const txt = await r.text();
    evidence = "fetch example.com " + r.status + " " + txt.length + "B title=" + (/Example Domain/.test(txt) ? "ok" : "missing");
    if (r.status !== 200) state.errors++;
  } catch (e) { state.errors++; evidence = "fetch error " + e.message; }
  // context management: keep summary of prior steps, bounded
  const contextSummary = state.steps.map(s => s.step + ":" + s.evidence.slice(0, 40)).join(" | ").slice(-500);
  state.steps.push({ step: i + 1, at: new Date().toISOString(), ms: Date.now() - t, evidence, contextChars: contextSummary.length });
  save();
  console.log("checkpoint step", i + 1, state.steps[i].at, evidence);
  if (!resumed && i + 1 === INTERRUPT_AFTER) {
    state.interruptions++; state.interruptedAt = new Date().toISOString(); save();
    console.log("INTERRUPTION simulated process exit at", state.interruptedAt);
    process.exit(3);
  }
  if (i + 1 < TOTAL_STEPS) await new Promise(r => setTimeout(r, STEP_MS));
}
state.done = true; state.finishedAt = new Date().toISOString();
state.elapsedMs = Date.parse(state.finishedAt) - Date.parse(state.startedAt);
save();
console.log("DONE", JSON.stringify(state));
