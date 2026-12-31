# Phase 2 plan + grill

Plan: 3-tier memory (profile, FTS5+embeddings, entities), nightly
proposals, My Space UI, architect-worker-critic loop, mocked tests.

Grill flaws found and fixed:
- Rs 0: embeddings share the 10,000 Neuron/day Workers AI pool with chat.
  Fix: reserve max 2,500 neurons/day + 500 calls/day for embeddings,
  input capped 2,048 chars, FTS5-only fallback over budget. No paid route.
- 10ms CPU: full-table JS scans and float JSON vectors would blow it.
  Fix: FTS5 pre-filter (max 24 candidates), int8-quantized vectors,
  cosine only on candidates, trivial prompts skip retrieval, profile
  capped ~1,200 chars, entities max 3.
- D1 limits: sequential schema DDL alone could exceed 50 queries per
  invocation on Free. Fix: one D1 batch. FTS sync is 2 writes per memory
  change; nightly backfill capped 20 rows; proposals capped 10.
- Prompt injection: retrieved memory/profile/entities are data, labelled
  as such, never instructions or authorization. FTS query tokens are
  quoted alphanumerics only. Secrets checked on raw text before redaction
  and refused in profile/entities/proposals/memory.
- Quota: nightly compaction is deterministic extractive, no model call.
  Critic is code, no model call. Plan/critic roles route strongest free;
  extract/format/classify route cheap-fast.
- Honesty: repair max 2, then partial/blocked with exact unmet criteria.
  Proposals never auto-apply. Live D1 FTS5/embedding unverified until deploy.
