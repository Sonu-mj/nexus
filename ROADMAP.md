# Roadmap

Permanent detailed roadmap: [BACKLOG.md](BACKLOG.md). This file is only the
phase summary. Strict budget Rs 0; no item is solved without its acceptance
test in BACKLOG.md passing with recorded evidence.

## Done and live-verified (2026-12-30)
- Dashboard on GitHub Pages, Worker API on Cloudflare, D1 persistence,
  Workers AI binding, Workers Builds deploy from `main`.
- Intelligent multi-model router with dynamic free-model registry, fallback,
  cooldowns, zero-cost guard. Live-tested: Gemini, Groq, OpenRouter free,
  Cohere trial, Z.AI, Cloudflare Workers AI, NVIDIA NIM prototyping, FreeModel.
- Agent engine, safe tools, approvals, memory, workflows.
- Software-engineering module and live demo full-stack app.
- Continuous Improvement Engine, adaptive learning, Storage Intelligence
  with 30% policy, Intelligent File Organization.
- 87-provider audit: connected, eligible, unverified, and rejected states in
  `PROVIDER_REGISTRY.json` / `PROVIDER_AUDIT.csv`.

## Now - P0/P1 (see BACKLOG NEX-001 to NEX-024)
1. Registry integrity + green tests; admin token; rotate exposed FreeModel key.
2. D1 backup/restore drill; connect authorized Google Drive accounts.
3. Cloud browser compute decision: Azure student credit check or Oracle
   Always Free; Northflank rejected. Public-site browser + vision tests.
4. CI workflow scope and approval-gated GitHub token.
5. Continue eligible provider onboarding with Continue with Google, Rs 0,
   real inference test per provider. Pollinations key only if genuinely free.
6. Quota truth from headers, terms guardrails, model catalog freshness.

## Next - P2 (see BACKLOG NEX-030 to NEX-036)
Scheduled autonomous tasks with quota-aware resume, embeddings/semantic memory,
artifact storage/previews, workflow runner UI, report generation, storage
growth/pruning with verified capacity, dashboard auth/usability audit.

## Closed
Northflank browser hosting, paid/trial-only providers, premium catalog,
local-runtime dependency, quota bypass, CAPTCHA bypass, arbitrary shell and
banking automation. Reopen only on new official evidence.
