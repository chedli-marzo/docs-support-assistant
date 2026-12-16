# PRD: n8n Docs Assistant

Project 1 (SaaS). Repo: docs-support-assistant. Status: approved Dec 2, 2026. User stories live on the GitHub Projects board.

## 1. Problem

n8n's docs are large, and users struggle to find the exact page for specific questions like "how do I retry a failed node?" Standard search returns pages, not direct answers. Consequently, support teams receive redundant questions that the documentation already answers.

## 2. Users

- **Asker:** an n8n user who wants a quick, correct answer with a link to verify it.
- **Admin (docs owner):** the person who refreshes the docs index and monitors which questions fail to find good sources.

## 3. Goals and success metrics

| Metric | Target |
| --- | --- |
| Correct answer with the right source link (on a 40-question test set) | 80% or more |
| Says "I don't know" for questions the docs don't cover | 90% or more |
| Time to first word of the answer (95% of requests) | Under 3 seconds |
| Cost per 1,000 questions | Measured and published |
| Live demo availability | A daily uptime check passes |

## 4. Milestones

| # | Milestone | Done when | Date |
| --- | --- | --- | --- |
| M0 | Kickoff | PRD approved, repo and board set up, Gemini /v1/ask spike merged | Fri Dec 4 |
| M1 | Architecture approved | Architecture doc and decision records reviewed | Tue Dec 8 |
| M2 | Docs indexed | n8n docs loaded, split and embedded in Supabase; a search returns the right pages; CI green | Sun Dec 13 |
| M3 | v1 live (Pattern B) | Chat with streamed answers and sources, "I don't know", ratings, admin page, deployed on Vercel | Sun Dec 20 |
| M4 | Quality measured | 40-question test set scored, cost per 1,000 measured, rate limit and logging on, write-up drafted, FastAPI service skeleton started | Sun Dec 27 |
| M5 | v2 shipped (Pattern A) | FastAPI service on Cloud Run deployed, Next.js uses it, score measured again, README and demo video | Thu Dec 31 |
| M6 | v2.1 | Fixes from the test results and logs | Sun Jan 3 |

Days off: Dec 28 and Dec 29.

## 5. In scope for v1

Chat page, admin page, docs loading and indexing, answers with sources, ratings, basic logs, configurable docs base URL in the admin panel, a test set with a score, and a live deployment.

## 6. Out of scope for v1 and v2

Asker accounts, chat history across sessions, querying more than one docs site simultaneously, an embeddable widget for other websites, and languages other than English.

## 7. Non-functional requirements and tech stack

- **v1 (Pattern B):** Next.js (frontend and API routes), Vercel AI SDK, Supabase (Postgres + pgvector + Auth), gemini-3.1-flash-lite (fallback gemini-3.5-flash-lite, [ADR 0015](adr/0015-flash-lite-models-for-answers.md)).
- **v2 (Pattern A):** the AI logic moves to a FastAPI service. Embeddings use a MiniLM model from sentence-transformers, run with ONNX Runtime (no PyTorch). Next.js stays as the frontend.
- **Hosting:** free tiers only: Vercel, Supabase, Gemini, and Google Cloud Run for FastAPI (billing account, 1 instance max, budget alert). The ingest job stays on Gemini's free tier too: it allows 1,000 texts a day and a full index is about 15,800 chunks, so a first full index fills over about 16 daily runs ([ADR 0009](adr/0009-free-gemini-key-for-ingest.md)).
- **Security:** a rate limit per visitor to protect the Gemini free quota. Basic protection against prompt injection (the model must answer only from the retrieved docs).
- **Privacy:** no personal data stored; only the question text is logged.
- **CI/CD:** tests and lint run on every pull request; merging to develop deploys to staging; merging the release pull request from develop to main deploys to production, and that merge is the approval.

## 8. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Gemini free-tier limits change or run out | Model is abstracted behind one small layer; strict rate limits are enforced. |
| Docs change after indexing | Re-index button in the admin UI; the date of the last run is clearly displayed. |
| Free-tier host sleeps when idle (cold starts) | Cloud Run starts in seconds; ONNX Runtime keeps app startup to about 1 second. |
| Only Dec 30-31 left for the v2 move | Start the FastAPI service skeleton in the light week (M4). |
| Scope grows | Anything not explicitly listed in "In scope" goes to a "Later" column on the GitHub Projects board. |