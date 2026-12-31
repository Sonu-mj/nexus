---
name: nexus-eval-to-test
description: Convert a recorded NEXUS Daily Driver failure, correction, or recurring mistake into a permanent mocked regression test. Use after any real failure is found in daily use, evaluation, or owner feedback.
---

# NEXUS Eval To Test

Turn one real failure into a test that would have caught it, so it can
never silently return. Follow `AGENTS.md` invariants throughout.

## Inputs
- The recorded failure: Daily Driver journal entry, task record,
  correction, approval/rejection, or owner report. Quote the symptom,
  not private content. Redact secrets, email bodies, and personal data.
- The code path involved (`worker-single.js`, `src/`, frontend files).

## Procedure
1. Reproduce first. Write the smallest mocked test that fails for the
   recorded reason: fake D1 (`env.DB` stub), fake provider fetch, or
   pure-function input. No live provider calls, no real credentials,
   no network. Fake secret values must be obviously fake.
2. Name the test after the failure, e.g.
   `regression: second concurrent reply does not overwrite first`.
   Put it in the matching `tests/*.test.js`; add the file to the
   `npm test` list in `package.json` if it is new.
3. Fix the root cause minimally. Do not weaken auth, approvals, the
   zero-cost gate, or evidence labelling to make the test pass.
4. Assert the observable contract: status code, persisted row, reply
   slot content, cooldown/fallback behaviour, or honest unknown state.
   Assert what must NOT happen too (no paid call, no secret stored,
   no completion claim without evidence) when relevant.
5. Run the single test file, then the full `npm test`. Report counts.
6. Record in `PROJECT_STATE.md`: failure, root cause, test name, and
   evidence label `mocked`. Live re-verification stays `unverified`
   until the owner exercises it with a real session.

## Rules
- One failure, one focused test. Do not bundle unrelated cleanups.
- Simulated 429/timeout is preferred over spending real free quota.
- If the failure cannot be reproduced, say so and keep the test as a
  characterization test only if it pins current correct behaviour.
- Never paste the failing private payload into the repo; synthesize an
  equivalent fixture.
