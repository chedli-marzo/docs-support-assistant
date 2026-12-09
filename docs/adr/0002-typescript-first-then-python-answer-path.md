# 0002. TypeScript first, then the answer path in Python

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

v1 must be live by Dec 20 ([PRD §4](../prd.md#4-milestones)). Its answer path needs only API calls: embed the question with Gemini, search pgvector, and stream Gemini's answer ([architecture §2](../architecture.md#2-answer-flow)). v2 embeds with a local MiniLM model and is scored by a Python eval, and both run best in Python ([§6](../architecture.md#6-models), [§8](../architecture.md#8-quality-and-monitoring)).

## Decision

We build v1 in TypeScript: Next.js on Vercel, with the Vercel AI SDK for streaming, and the answer path in Next.js API routes. In v2 (Dec 31) only the answer path moves, to a FastAPI service on Cloud Run. Next.js stays the frontend and forwards `/api/ask` and `/api/feedback` to it ([§5](../architecture.md#5-api-contract-same-in-v1-and-v2)). The ingest job is Python from the start ([ADR 0003](0003-python-ingest-from-the-start.md)).

## Alternatives considered

- **Python from the start.** A FastAPI answer service behind Next.js in v1 would also work. It means two services and an API deploy pipeline before the first release, which delays v1.

## Consequences

- v1 is one codebase with one deploy, so it ships sooner.
- The API contract is the same in v1 and v2 ([§5](../architecture.md#5-api-contract-same-in-v1-and-v2)). The chat page and the eval call `/api/ask` unchanged, so v1 and v2 are scored the same way and can be compared.
- The answer path is written twice, once in TypeScript and once in Python.
- Little time is left for the move. To lower that risk, the FastAPI skeleton starts in M4 ([PRD §8](../prd.md#8-risks-and-mitigations)). The move is planned for M5 and is not done yet.
