# 0008. Paid Gemini key for ingest embeddings

- **Status:** Superseded by [ADR 0009](0009-free-gemini-key-for-ingest.md) on 2026-12-11. The billed project needed a minimum payment of 90 €, so ingest stays on the free key.
- **Date:** 2026-12-10

## Context

The ingest job embeds every chunk of the n8n docs with `gemini-embedding-2` ([architecture §3](../architecture.md#3-loading-the-docs), [§6](../architecture.md#6-models)). A full index is about 15,700 chunks (#9's real run, 2026-12-09). The PRD asks for free tiers only ([PRD §7](../prd.md#7-non-functional-requirements-and-tech-stack)).

On 2026-12-10, #10 measured the free tier with real calls:

- A call with 100 texts counts as 100 requests. After 2 such calls, AI Studio showed 200 of the 1,000 requests a day used. The free tier allows 100 texts a minute and 1,000 texts a day.
- After 10 calls, the next one was refused: `embed_content_free_tier_requests, limit: 1000, model: gemini-embedding-2`.
- `gemini-embedding-001` has the same free limits: 100 a minute, 30,000 tokens a minute, 1,000 a day.

On the free tier, a first full index would take about 16 days. In v1, every question asked also embeds one text from the same 1,000 a day.

## Decision

The ingest job uses a Gemini API key from its own Google Cloud project, which is linked to a billing account with a prepaid balance (at least $5) and a budget alert. That key goes in `ingest/.env` and in the `GEMINI_API_KEY` secret of both GitHub Environments. The web app, and in v2 the API, keep free-tier keys from another project for answers and question embeddings.

## Alternatives considered

- **Index over many days on the free tier.** Runs resume where the last one stopped, so the index would fill in about 16 days. It misses M2, and while it fills, questions compete with ingest for the same quota.
- **Index fewer pages.** Staying under about 1,000 chunks means leaving out most integration pages, which many forum questions are about.
- **Switch to `gemini-embedding-001`.** It has the same free limits.
- **Gemini's Batch API.** It costs half as much, but it is not available on the free tier and it runs asynchronously. A full run already costs less than a dollar.

## Consequences

- A full re-index costs at most about $0.65: about 3.1 M tokens at $0.20 per million for `gemini-embedding-2` text (pricing page, read 2026-12-10). Runs after the first embed only changed pages, which costs cents. The prepaid balance limits what can be spent.
- This is the one exception to PRD §7's "free tiers only". Answers and question embeddings stay free, and so does the whole free embedding quota, which is left to questions.
- Embeddings don't depend on the project, so questions embedded with a free key match chunks embedded with the paid key.
- The `GEMINI_API_KEY` secret in the GitHub Environments now holds a billed key. A deploy that needs a free key for answers (#19) must use a secret of its own.
- This amends [ADR 0006](0006-gemini-as-model-provider.md)'s "building and testing cost nothing" for ingest, and [ADR 0003](0003-python-ingest-from-the-start.md)'s free-limit note.
