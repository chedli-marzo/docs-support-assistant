# 0003. Ingest job in Python from the start

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

The ingest job reads the docs sitemap, keeps each page's main text, splits it into chunks by heading, embeds the chunks and saves them ([architecture §3](../architecture.md#3-loading-the-docs)). It runs as a GitHub Action started by the admin Re-index button, not inside the web app ([§5](../architecture.md#5-api-contract-same-in-v1-and-v2)). In v2 it must also embed with MiniLM, using the same ONNX file as the API so the vectors match ([§6](../architecture.md#6-models)).

## Decision

We write the ingest job in Python from v1 onward, as a pipeline of functions (sitemap → pages → chunks → embeddings → upsert), run as a GitHub Action.

## Alternatives considered

- **TypeScript in v1, Python in v2.** It would match v1's stack. The job would then be rewritten in Python a few weeks later, when v2 needs the MiniLM model.

## Consequences

- No rewrite at v2: only the answer path moves ([ADR 0002](0002-typescript-first-then-python-answer-path.md)).
- Python has the libraries we want for parsing pages and for running the embedding model.
- In v2 the ingest and the API load the same ONNX file, so the stored vectors and the question vectors match ([ADR 0005](0005-onnx-runtime-instead-of-pytorch.md)).
- v1 has two languages from the start, TypeScript for the web app and Python for the ingest, each with its own dependencies, tests and CI job.
- Ingest runs count against Gemini's free embedding limits: 30,000 tokens a minute, about 150 chunks a minute ([spike results](../architecture.md#spike-results-3-2026-12-07)). Embeddings are made in batches with retries ([§3](../architecture.md#3-loading-the-docs)).
