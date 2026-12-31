---
name: nexus-release-gate
description: Run the mandatory NEXUS exit checks before finishing or deploying any change - syntax, secret scan, full tests, release-check - and update PROJECT_STATE.md with strict evidence labels.
---

# NEXUS Release Gate

The gate from `AGENTS.md`, in order. Stop at the first failure, fix it,
and restart the gate. Never report a check you did not run.

## Steps
1. Syntax: `node --check` on `worker-single.js`, `sw.js`, frontend JS,
   and every changed file under `src/`, `scripts/`, `tests/`.
   Sweep all JS/MJS in those trees when the change is broad:
   `find src scripts tests -name '*.js' -o -name '*.mjs'`.
2. Secret scan (same pattern as CI): search tracked files for
   high-confidence key patterns (`sk-`, `ghp_`, `github_pat_`, `AIza`,
   `AKIA`, `xox[baprs]-`, private-key headers), excluding the pinned
   extension public key and obviously fake test fixtures. Zero
   findings required. A real hit means rotate, not just delete.
3. Tests: full `npm test`. Record the exact pass/total count. New
   behaviour needs new tests; a count drop is a failure.
4. Release check: `node scripts/release-check.mjs`. It verifies live
   health, D1 persistence, admin configured, removed providers absent,
   and Drive `oauthBlocked` matching `wrangler.toml`. It does NOT test
   a Drive upload; report that as unverified unless separately done.
   If the network is unavailable, label the check unverified, not pass.
5. State update: append to `PROJECT_STATE.md` what changed, commit id
   when known, test count, and evidence labels per claim:
   `live-verified`, `mocked`, `sample`, `unverified`. List anything
   needing a live owner check (login, provider retest, device reload).
6. Rollback: name the exact rollback (revert commit / Cloudflare
   rollback / `/legacy.html`) before any production deploy.

## Report format
Short and direct: branch, commit, syntax pass/fail, secret scan
findings, `npm test` X/Y, release-check result, evidence labels,
live owner checks still needed. No deployment claim without a live
asset/health verification after the push.
