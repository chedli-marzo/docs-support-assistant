# 0009. Free Gemini key for ingest, filled over daily runs

- **Status:** Accepted
- **Date:** 2026-12-11
- **Supersedes:** [ADR 0008](0008-paid-gemini-key-for-ingest.md)

## Context

[ADR 0008](0008-paid-gemini-key-for-ingest.md) moved the ingest job to a paid Gemini key, because the free tier counts each embedded text as a request and allows 1,000 a day, while a full index is about 15,800 chunks. When the billed ingest project was set up, Google asked for a minimum payment of 90 €. A full index costs about $0.65 ([ADR 0008](0008-paid-gemini-key-for-ingest.md), Consequences), so nearly all of that payment would sit unused.

The ingest job (#10) resumes where the last run stopped: pages already saved are skipped as unchanged. On 2026-12-11, two runs on staging with the free key saved 76 pages and 995 chunks. The second stopped at the daily limit with `embedding: HTTP 429 after 6 attempts` and kept everything it had saved.

## Decision

The ingest job keeps the free-tier key, in `ingest/.env` and in the `GEMINI_API_KEY` secret of both GitHub Environments. A first full index fills with one run a day, after the quota resets at midnight Pacific time. Each run stops at the daily limit, and the next one continues where it stopped. After the first full index, runs embed only changed pages, which fits in a day. PRD §7's "free tiers only" holds again, with no exception.

## Alternatives considered

- **Pay the 90 € minimum (ADR 0008).** The first index would take one run, but it would cost more than a hundred times what a full index uses.
- **Index fewer pages, switch to `gemini-embedding-001`, or use Gemini's Batch API.** ADR 0008 ruled these out, and those reasons still hold.

## Consequences

- Staging's first full index takes about 15 more daily runs: about 14,850 chunks were left on 2026-12-11. With one run a day from 2026-12-12, it completes around 2026-12-26. #10, and M2's "a search returns the right pages", wait for it.
- Until the index is complete, every run ends `failed` with the daily-limit error and exits `1`, so the GitHub Action (#11) shows red on those days.
- The staging and production keys share one free quota. While a first index fills, ingest uses each day's 1,000 texts, so question embeddings (#12) get a 429 that day. A forced full rebuild (spec 009's Runbook) takes as long again.
- Production's first full index needs another ~16 days on the same quota, unless staging's `documents` and `chunks` rows are copied over. The vectors come from the same model and don't depend on the database. This is decided with #11 or at the M2 release.
- ADR 0006's "building and testing cost nothing" and ADR 0003's free-limit note hold again as written.
