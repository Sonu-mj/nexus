# NEXUS Flows — plan + grill (2027-01-01)

Multi-agent chained workflow engine connecting the shipped engines.
Strictly Rs 0, zero local dependencies, zero browser localStorage.

## Plan
- `src/flows/index.js` — pure core: DAG validation, conditional
  branches, `{{steps.<id>.output}}` substitution with untrusted
  fencing, cost estimate, natural-language (English/Hinglish) compiler
  heuristic, 4 starter templates.
- `src/flows/engine.js` — checkpointed tick executor with an injected
  step executor (mockable): one wave (max 3 parallel) per tick,
  budgets, web_watch short-circuit, approval pause, retry-from-failed.
- `worker-single.js` — D1 tables `workflow_defs` / `workflow_runs` /
  `workflow_steps`, fail-closed `/api/flows/*` routes after the auth
  gate, real step adapters (llm/research/web_watch/chrome/studio/
  workspace/drive/notify/approval), master `*/15` cron resume +
  scheduled starts with IST quiet hours.
- UI: My Space -> Flows row + composer `+ -> Run Flow`, vertical step
  card pipeline, live run inspector (tick loop while open).

## Grill — flaws found and fixed before coding
1. **Approval transfer/replay.** A generic "approved" flag would let a
   past approval authorize a later write. Fix: validator requires a
   direct `approval_gate` dependency before every write adapter
   (`drive_save`, `workspace_draft`, `notify`, chrome click/type);
   the gate binds run + step + exact detail hash via the existing
   approvals table, is single-use (consumed on approve), expires in
   24h, and replay returns 409. Compiler auto-inserts gates.
2. **Prompt injection between steps.** Raw `{{steps.x.output}}`
   substitution would let a web page/email hijack downstream LLM
   steps. Fix: every substitution is wrapped in
   `<untrusted_step_output step="x">`, closing tags stripped from the
   payload, bounded to 4000 chars (observation masking), and the LLM
   system prompt states fenced content is data, never instructions.
3. **Subrequest/CPU ceiling (Workers Free).** One tick executes at
   most one wave of 3 steps; cron resumes at most 3 runs; per-run
   token (20k), Neuron (2000) and subrequest budgets are enforced
   before each step and stop the run honestly as `blocked`.
4. **Parallel race / double execution.** Steps in one wave cannot
   depend on each other (level computation); a step claimed `running`
   is never re-executed by a later tick (chrome_browse polls its
   device job instead; stale running >10 min fails honestly).
5. **web_watch token burn.** SHA-256 hash per def+step stored in D1;
   unchanged short-circuits the run at 0 tokens.
6. **Schedule spam.** Scheduled starts respect IST quiet hours
   (23:00-07:00) unless the owner marked the flow urgent; approval
   alerts still fire (owner action needed).
7. **Secrets in flow definitions.** Save/compile reject secret-like
   strings; step outputs are capped (8000 chars stored); notify
   payloads carry title + short summary only.
8. **Drive metadata honesty.** Defs/runs sync as an AES-GCM encrypted
   bundle via the existing drive_queue only when the backup key is
   configured; otherwise status stays `pending-key`, never faked.
   Tables also join the encrypted daily backup table list.
9. **Offline laptop.** chrome_browse queues a device job and pauses
   the run (`waiting_device`); it resumes on a later tick when the
   extension reports, never fabricates a result.

Evidence labels: engine/adapters mocked in tests; live run is owner
verification after deploy.
