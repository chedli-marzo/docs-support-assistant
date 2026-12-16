# 0006. Gemini as the model provider

- **Status:** Accepted
- **Date:** 2026-12-03
- **Amended by:** [ADR 0015](0015-flash-lite-first-flash-as-fallback.md), which swaps the answer model and the fallback

## Context

The assistant needs a model that writes answers and, in v1, a model that embeds text ([architecture §2](../architecture.md#2-answer-flow), [§6](../architecture.md#6-models)). Everything must run on free tiers ([PRD §7](../prd.md#7-non-functional-requirements-and-tech-stack)). Free-tier limits can change or run out ([PRD §8](../prd.md#8-risks-and-mitigations)).

## Decision

We use Gemini: `gemini-3.8-flash` for answers, `gemini-3.1-flash-lite` as the fallback, and `gemini-embedding-2` at 768 dimensions for v1 embeddings ([§6](../architecture.md#6-models)). Model names come from `.env`, and the Gemini client sits behind one small layer. That layer is passed into the routes, so tests replace it with a fake and never call Gemini.

## Alternatives considered

- **OpenAI or Claude.** Both are strong choices. Gemini's free tier lets us build and test without spending money. If its limits stop fitting, we would compare providers on the eval score and the cost per 1,000 questions, not on brand.

## Consequences

- Building and testing cost nothing, but the free tier is tight. `gemini-3.8-flash` allows 20 requests a day and `gemini-3.1-flash-lite` 500. `gemini-embedding-2` allows 30,000 tokens a minute and 1,000 requests a day ([spike results](../architecture.md#spike-results-3-2026-12-07), read 2026-12-07).
- At 20 a day, Flash cannot carry the visitors and the eval together. Whether to swap the main and fallback models is an open question, with its own ticket before M3.
- Free-tier numbers change without notice. The per-visitor rate limit protects the quota.
- Switching the answer model is a change in `.env` and in the one model layer. Switching the v1 embedding model also means re-embedding every chunk and setting a new threshold, because scores are not comparable across embedding models.
