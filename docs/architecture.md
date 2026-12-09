# Architecture: n8n Docs Assistant

Project 1, milestone M1. Status: approved Dec 3, 2026. Companion to the PRD and Technical Decisions pages.

## 1. System

```
v1 (Dec 20)
Browser → Next.js on Vercel → Supabase (pgvector) + Gemini
GitHub Action "ingest" (Python) → sitemap → pages → chunks → embeddings → Supabase

v2 (Dec 31)
Browser → Next.js on Vercel → FastAPI on Cloud Run → Supabase + Gemini
                              (MiniLM on ONNX Runtime)
```

## 2. Answer flow

Embed the question and fetch the 5 closest chunks. If the best similarity is below that embedding model's threshold, reply "I don't know" without calling Gemini. Otherwise Gemini answers only from those chunks and cites 1 to 3 links. Similarity = 1 − pgvector's `<=>` distance. The prompt rule is a second guard.

## 3. Loading the docs

Read `sitemap.xml`, keep each page's main text, split by headings into chunks of about 200 tokens (MiniLM reads at most 256), and keep the heading anchor for links. Embeddings are made in batches with retries to stay inside Gemini's free limits. Written in Python from v1 and run as a GitHub Action, started from the admin page. In v2 only the answer path moves to Python.

## 4. Data model

Every table has `created_at timestamptz not null default now()`. Exact columns, types and constraints: `db/migrations/0001_init.sql`.

| Table | Holds |
| --- | --- |
| `documents` | `url` (unique), `title`, `content_hash`, `fetched_at`, `updated_at` |
| `chunks` | `document_id` (deleting a document deletes its chunks), `content`, `heading_anchor`, `token_count`, `embedding_v1` (Gemini, 768), `embedding_v2` (MiniLM, 384) |
| `index_runs` | `base_url`, `finished_at`, `pages`, `chunks`, `status` (`running`, `succeeded`, `failed`), `error`; `created_at` is the start time |
| `questions` | `id` (UUID), `question`, `answer`, `sources`, `best_score`, `rating` (`1` or `-1`), `latency_ms`, `input_tokens`, `output_tokens`, `model`, `embedding_model` |
| `settings` | one row: `docs_base_url`, `threshold_v1`, `threshold_v2`, `updated_at` |
| `rate_limits` | `ip_hash`, `window_start`, `request_count`; one row per hashed IP per window |

## 5. API contract (same in v1 and v2)

- `POST /api/ask`, `POST /api/feedback` and the admin routes stay in Next.js.
- In v2, `/api/ask` and `/api/feedback` forward to FastAPI's `/v1/ask` and `/v1/feedback`, protected by a shared API key. FastAPI also has `/health`.
- The admin Re-index button starts the GitHub Action in both versions.

## 6. Models

- Answers: `gemini-3.8-flash`, fallback `gemini-3.1-flash-lite`, read from `.env`.
- v1 embeddings: `gemini-embedding-2` at 768 dimensions. Its default is 3072, which pgvector can't index, so both ingest and the ask route request `output_dimensionality=768`.
- v2 embeddings: all-MiniLM-L6-v2, exported once from sentence-transformers to ONNX. The ingest job and the API use the same file, so vectors match.

## 7. Hosting and deploy

- Vercel (Next.js), Supabase (database and admin login), Cloud Run (FastAPI) in a European region on Google's free-tier list.
- Cloud Run: 0 to 1 instances, 512 MB memory, budget alert on the billing account.
- Docker image: slim Python, ONNX Runtime and the model file, no PyTorch. A cleanup rule keeps only recent images, to stay under Artifact Registry's free 0.5 GB.
- Two environments, each a GitHub Environment with its own Supabase project and secrets: `staging` and `production`. Merging to `develop` deploys to staging; merging the release PR from `develop` to `main` deploys to production, and that merge is the approval (no required reviewer on the environment). `.env` is local only and never committed.
- GitHub Actions: lint and tests on every PR. On deploy, Vercel deploys the frontend and an Action builds and deploys the API image. GitHub signs in to Google Cloud with Workload Identity Federation (no stored key file).
- A daily Action checks the live demo and keeps Supabase awake.

## 8. Quality and monitoring

`eval/questions.jsonl`: 40 questions, 30 from real n8n forum questions with expected sources and 10 the docs don't cover. `eval/run_eval.py` scores each version through `/api/ask`; results are saved per version so v1 and v2 can be compared. The `questions` table and Cloud Run logs are the monitoring.

## 9. Repo layout

`web/`, `api/` (with `Dockerfile`), `eval/`, `ingest/`, `docs/`, `.github/workflows/`.

## Open items for the spike

- Confirm `gemini-3.8-flash` works on the free tier with your key; otherwise use `gemini-3.1-flash-lite`.
- Confirm the vector size of `gemini-embedding-2`.
- Note your free-tier limits from aistudio.google.com/rate-limit to set the visitor rate limit.

## Revision history

- Dec 3, 2026: review changes. Cloud Run and ONNX Runtime, exact model names, `created_at` on every table, threshold per embedding model, chunks of about 200 tokens.
- Dec 3, 2026: ingest job written in Python from v1 (from the ticket review).
- Dec 4, 2026: staging and production environments (two Supabase projects); `develop` deploys to staging, `main` to production when the release PR is merged.