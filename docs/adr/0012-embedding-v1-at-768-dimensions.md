# 0012. `embedding_v1` at 768 dimensions

- **Status:** Accepted
- **Date:** 2026-12-09

## Context

In v1, every docs chunk and every question is to be embedded with `gemini-embedding-2`, and pgvector finds the chunks closest to the question ([architecture §2](../architecture.md#2-answer-flow), [§4](../architecture.md#4-data-model), [§6](../architecture.md#6-models)). The spike measured the model and the database limits ([issue #3 comment](https://github.com/chedli-marzo/docs-support-assistant/issues/3#issuecomment-7478485933), 2026-12-07):

- `gemini-embedding-2` returns 3,072 values by default. Sizes from 128 to 3,072 can be requested, and Google's docs recommend 768, 1,536 or 3,072.
- pgvector's HNSW and IVFFlat indexes take at most 2,000 dimensions for a `vector` column, so the default size can't be indexed.

The Supabase free plan includes "500 MB database size per project" ([Supabase pricing](https://supabase.com/pricing), accessed 2026-12-13), and the `chunks` table holds a vector and an index entry for every chunk.

## Decision

We store `embedding_v1` at 768 dimensions. The ingest job requests `output_dimensionality=768`, the ask route (#12) must request the same, and `chunks.embedding_v1` is `vector(768)` with the HNSW cosine index `chunks_embedding_v1_idx` (#7, #8).

## Alternatives considered

- **3,072, the default.** Over pgvector's 2,000-dimension index limit, so the column couldn't have an index.
- **1,536.** It fits under the limit and is also a recommended size, but each vector takes twice the space of a 768-value one, on a 500 MB free database.

## Consequences

- The column refuses a vector of any other size: inserting 3,072 values fails with `expected 768 dimensions, not 3072` ([spec 007 → Verification](../../specs/007-data-model-api-contract/spec.md#verification), 2026-12-09). So the ingest job and the ask route must both request 768 ([`CLAUDE.md` → Invariants](../../CLAUDE.md#invariants-across-components)).
- Changing the size or the model means a migration and re-embedding every chunk. On the free tier, a full index fills over daily runs ([ADR 0009](0009-free-gemini-key-for-ingest.md)).
- `threshold_v1` applies to these vectors only. Scores are never compared with `embedding_v2`, which comes from another model ([§6](../architecture.md#6-models)).
- Whether 3,072 would retrieve better has not been measured.
