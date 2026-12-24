# n8n Docs Assistant

**Live demo:** <https://docs-support-assistant.vercel.app>

Ask a question about n8n and get a short answer in seconds, with links to the exact docs sections it came from. If the docs don't cover it, it says "I don't know" instead of guessing.

**Status:** in progress, milestone M0 (kickoff). v1 goes live Dec 20, v1 results come Dec 27, and v2 ships Dec 31. Progress: [milestones](https://github.com/chedli-marzo/docs-support-assistant/milestones).

## Why

Product docs are large, and search returns pages, not answers. Users give up and open support tickets for questions the docs already answer. This assistant answers from the docs themselves, cites its sources so every answer can be checked, and refuses when it has no good source. The docs site is a setting, so the same app can be pointed at another product's docs without code changes.

## Results

Results land Dec 27 for v1 and Dec 31 for v2. Until then, these are the targets, measured on a fixed test set of 40 questions: 30 real questions from n8n users, and 10 the docs don't cover.

| Metric | Target |
| --- | --- |
| Correct answer with the right source | ≥ 80% |
| Says "I don't know" when the docs don't cover it | ≥ 90% |
| Time to first word (p95) | < 3 s |
| Cost per 1,000 questions | measured and published |
| API memory with the embedding model loaded (v2) | fits in 512 MB |

Each covered question has an expected source page. The full scoring method is published with the results, and `eval/run_eval.py` reruns it.

## How it works

```mermaid
flowchart LR
    browser["Browser"] --> web["Next.js on Vercel"]
    web -->|"forwards to /v1/ask"| api["FastAPI on Cloud Run<br/>MiniLM on ONNX Runtime"]
    api --> db[("Supabase<br/>Postgres + pgvector")]
    api --> gemini["Gemini"]
    web -->|"admin: Re-index"| ingest["Ingest job, Python<br/>GitHub Action"]
    ingest -->|"sitemap → chunks → embeddings"| db
```

v2 is shown. In v1, Next.js API routes do the FastAPI part, with Gemini embeddings.

1. The ingest job reads the docs sitemap, splits each page by heading into chunks of about 200 tokens, and stores their embeddings. It skips pages that haven't changed.
2. A question is embedded and matched against the 5 closest chunks.
3. If the best match is below the threshold for that embedding model, the answer is "I don't know", with no model call.
4. Otherwise Gemini answers only from those chunks, streams the answer, and cites 1 to 3 sources.
5. Every question, its sources, latency and rating are logged, and the admin page shows which questions failed.

Each visitor has a rate limit, tracked by a hashed IP, to protect the free Gemini quota. No personal data is stored: the question text is all that's kept from a visitor.

Full design: [docs/architecture.md](docs/architecture.md) · Requirements: [docs/prd.md](docs/prd.md)

## Stack, and why it changed between v1 and v2

| | v1 | v2 |
| --- | --- | --- |
| Frontend | Next.js | Next.js (unchanged) |
| Answer path | Next.js API routes + Vercel AI SDK | FastAPI on Google Cloud Run |
| Answer model | Gemini (`gemini-3.1-flash-lite`, fallback `gemini-3.5-flash-lite`) | same |
| Embeddings | Gemini embeddings | all-MiniLM-L6-v2 on ONNX Runtime |
| Database and admin login | Supabase (Postgres + pgvector + Auth) | same |
| Ingest | Python, GitHub Actions | same |

- **v1 in TypeScript:** API calls were enough, and one codebase shipped fastest.
- **v2 in Python:** running the embedding model inside the API is easiest with Python's ML tools (sentence-transformers to export the model, ONNX Runtime to run it), so the answer path moved to a FastAPI service.
- **ONNX Runtime instead of PyTorch:** it runs the same model with a much smaller install and less memory, which matters on a 512 MB Cloud Run instance. Measured numbers come with the v2 results.
- **Same API contract in both versions,** so the same test set scores v1 and v2 fairly.

## How it was built

Built solo, run like a team project: a PRD, an approved architecture with decision records, milestones and [tickets](https://github.com/chedli-marzo/docs-support-assistant/issues) on GitHub Projects, `develop` for staging and `main` for production, and every change through a pull request with CI that I review before merging.

I used AI with a spec-driven workflow. Each ticket gets a written spec with Given/When/Then acceptance criteria before any code. I approve the spec, then the plan, then the tests, and only then does Claude Code implement, inside the limits of that spec. I review every change, and I do all the git work: commits, merges and releases. Details: [CLAUDE.md](CLAUDE.md) (the rules Claude Code follows), [.claude/skills/](.claude/skills/) (the `/spec` and `/plan-from-spec` commands) and [specs/](specs/) (one spec per ticket).

## Run it locally

Requirements: Python 3.12, Node 20+, `psql`, a Supabase project and a Gemini API key. Each part runs once it has landed (see Status).

```bash
# Env files: one per app, then fill in the keys
cp api/.env.example api/.env
cp ingest/.env.example ingest/.env
cp web/.env.example web/.env.local

# Database
set -a; . ingest/.env; set +a            # loads SUPABASE_DB_URL into this shell
psql "$SUPABASE_DB_URL" -f db/migrations/001_init.sql

# Load the docs
cd ingest && python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt && python -m ingest --env local
cd ..

# API (v2 answer path), in its own terminal
cd api && python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt
uvicorn app.main:app --reload            # http://localhost:8000

# Web, in another terminal
cd web && npm install && npm run dev     # http://localhost:3000

# Tests and evaluation, in a third terminal from the repo root
(cd api && source .venv/bin/activate && pytest)
(cd web && npm test)
python3 eval/run_eval.py --base-url http://localhost:3000
```

## Environments and deploy

| | Staging (`develop`) | Production (`main`) |
| --- | --- | --- |
| Web | Vercel staging URL | Vercel production |
| API | Cloud Run `api-staging` | Cloud Run `api-prod` |
| Database | Supabase staging project | Supabase production project |

Pull requests run lint and tests. Merging to `develop` deploys staging. A release PR from `develop` to `main` deploys production and is tagged `vX.Y.Z`; merging it is the approval. GitHub Actions signs in to Google Cloud with Workload Identity Federation, so no key files are stored. Everything runs on free tiers, and Cloud Run is capped at one instance with a budget alert.

## Project layout

- `api/` — FastAPI service (Python). Own requirements, tests, .env.example.
- `web/` — Next.js app (TypeScript). Added with the v1 frontend ticket.
- `ingest/` — docs ingest job (Python), run as a GitHub Action.
- `eval/` — test set (`questions.jsonl`) and scoring (`run_eval.py`).
- `db/` — SQL migrations.
- `specs/` — one folder per ticket (`NNN-slug/`): its spec (`spec.md`) and a plain-language page (`page.html`).
- `docs/` — PRD, architecture, decisions.
- `.github/workflows/` — CI and deploy.

Each app is self-contained; CI jobs run only when their folder changes. No monorepo tooling.

## Licence

[MIT](LICENSE). Independent project, not affiliated with n8n.
