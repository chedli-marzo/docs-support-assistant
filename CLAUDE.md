# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Status

Spike in progress (Issue 3): `api/`. The spike's Gemini endpoint is `POST /v1/ask` (not `/ask`), so it needs no renaming in v2. PRD: [README.md](README.md). Architecture: [docs/architecture.md](docs/architecture.md). Read both before starting work; they are the source of truth for scope and design. User stories live on the GitHub Projects board; anything not in PRD §5 "In scope" goes to the board's "Later" column, not into code.

## What it is

RAG Q&A over n8n docs: asker gets a streamed answer with 1–3 source links, or "I don't know".

- **v1 (Pattern B):** Next.js on Vercel (frontend + API routes, Vercel AI SDK) → Supabase (Postgres + pgvector + Auth) + Gemini.
- **v2 (Pattern A):** answer path moves to FastAPI on Cloud Run; Next.js stays the frontend and proxies to it.
- **Ingest:** Python from v1 onward, runs as a GitHub Action triggered by the admin Re-index button (both versions).

## Planned layout

`web/` (Next.js), `api/` (FastAPI + `Dockerfile`), `ingest/` (Python), `eval/` (`questions.jsonl`, `run_eval.py`), `docs/`, `.github/workflows/`.

## Invariants that span components

- **Answer flow:** embed question → top 5 chunks. If best similarity < threshold for *that embedding model* (from `settings`), return "I don't know" **without calling Gemini**. Else Gemini answers only from those chunks. Similarity = `1 − (embedding <=> query)`. Prompt rule is a second guard, not the primary one.
- **Two embedding columns:** `chunks.embedding_v1` (Gemini `gemini-embedding-2`) and `chunks.embedding_v2` (all-MiniLM-L6-v2, 384-dim). Thresholds are per embedding model; never compare scores across them. `questions` logs which embedding model was used.
- **Same ONNX file for ingest and API** in v2 so vectors match. MiniLM exported once from sentence-transformers; runtime is ONNX Runtime only — no PyTorch in the Docker image.
- **Chunking:** split by headings, ~200 tokens (MiniLM max 256), keep heading anchor for source links.
- **API contract is fixed across v1/v2:** `POST /api/ask`, `POST /api/feedback`, admin routes live in Next.js. In v2 ask/feedback forward to FastAPI `/v1/ask`, `/v1/feedback` with a shared API key; FastAPI also exposes `/health`. Eval hits `/api/ask`, so it scores either version unchanged.
- **Models from `.env`:** answers `gemini-3.8-flash`, fallback `gemini-3.1-flash-lite`. Keep the model behind one small layer (free-tier limits may change).
- **Every table** has `created_at timestamptz not null default now()`. Tables: `documents`, `chunks`, `index_runs`, `questions`, `settings`, `rate_limits` (see architecture §4).

## Testing

Tests never call Gemini. Inject the LLM layer with `Depends` and swap in a fake through `app.dependency_overrides`.

## Git

- `develop` is the default branch; feature PRs go into `develop`.
- Branch names: `type/NNN-slug` (e.g. `spike/003-fastapi-ask`), where NNN is the issue number.
- Commits: Conventional Commits, with `Refs #N` or `Closes #N`.
- Urgent fixes: `hotfix/NNN-...` branched from `main`.

## Deploys

- `develop` deploys to staging; `main` deploys to production after manual approval.
- Two Supabase projects (staging, production), one per GitHub Environment: `staging` and `production`.
- Never commit `.env`; secrets live in GitHub Environments.

## Constraints

- Free tiers only (Vercel, Supabase, Gemini, Cloud Run 0–1 instance / 512 MB, Artifact Registry < 0.5 GB).
- Per-visitor rate limit (hashed IP in `rate_limits`) to protect Gemini quota.
- Privacy: store no personal data; log only question text.
- CI: lint + tests on every PR. Vercel deploys web; an Action builds/deploys the API image via Workload Identity Federation (no key files).
- Out of scope v1/v2: asker accounts, cross-session history, multiple docs sites, embeddable widget, non-English.
