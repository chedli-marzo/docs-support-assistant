# CLAUDE.md

This file guides Claude Code when working in this repository.

## Status

M0 in progress: PRD (`docs/prd.md`), architecture (`docs/architecture.md`) and the FastAPI spike in `api/` (issue #3). Read both docs before any work; they are the source of truth for scope and design. User stories live on the GitHub Projects board. Anything not in PRD §5 "In scope" goes to the board's "Later" column, not into code.

## How we work (spec-driven)

Every ticket follows this flow. Do not skip steps or write code before the spec is approved.

1. Branch from `develop` (hotfixes from `main`): `type/NNN-slug` (NNN = zero-padded issue number; types: feat, fix, chore, spike, docs, test, refactor, hotfix).
2. `/spec NNN`: create the ticket's folder `specs/NNN-slug/` (same NNN-slug as the branch) from `specs/_template/`: the spec `spec.md`, drafted from the issue, and its draft page `page.html`. The page explains the spec in plain words: the goal, a drawing, the tables or files involved, words to know, the scope, the planned checks marked "Not checked yet", and the open questions. Stop and wait for the developer to approve or change both.
3. `/plan-from-spec NNN`: plan the change, mapping every step to an acceptance criterion. Stop and wait for approval.
4. Tests first: write failing tests for each Given/When/Then criterion, marked `xfail(strict=True)`, and run them to confirm they xfail. Stop and wait for approval. Then implement one plan step at a time: remove that step's markers, run tests and lint, suggest the step's commit message and stop. Start the next step only after the developer has committed it (`git status` clean).
5. `/verify-spec NNN`: check every criterion against a test or evidence; list gaps.
   - 5b. `/spec-page NNN`: update the same page with what was really done, the check results (Passed, Failed or Not checked yet, with the real tally), any surprise, the decisions and what comes next. Stop and wait for approval.
6. The developer commits (Conventional Commits, `Refs #N`), pushes and opens a PR into `develop` with `Closes #N`. The page goes in the same PR. You may suggest the commit message.

When the developer approves a step, update the spec's Status line to `Spec approved`, `Plan approved` or `Tests approved`, with the date. Never write implementation code before `Tests approved`.

The developer reviews and owns the code. Explain your reasoning, keep changes to the current spec, and ask before adding anything the spec does not list. If a ticket needs more than 1 to 2 days, propose splitting it.

## Git rules

- The developer does all git work (branch, add, commit, pull, push, merge). Never run git commands that change the repo; read-only `git status`, `git diff` and `git log` are fine. Suggest commands and commit messages instead.
- `develop` = staging, `main` = production. Never commit or push directly to either.
- Feature branches merge into `develop` by PR, with a squash merge.
- Releases are PRs from `develop` to `main`, opened only at the end of a milestone, merged with a merge commit and tagged `vX.Y.Z`. The merge commit keeps the tip of `develop` as an ancestor of `main`, so the next release PR shows only new changes.
- Hotfixes branch from `main`, merge into `main` with a merge commit and back into `develop` with a squash merge.
- The rulesets enforce these merge methods ("protect develop": squash only; "protect main": merge commit only). PR titles follow Conventional Commits, because they become the squash or merge commit message.
- The required check `pr-title` fails a PR into `develop` or `main` whose title isn't `type(scope): subject` or `type: subject`, and a PR into `develop` whose description has no `Closes #N`, `Fixes #N` or `Refs #N`. Types: feat, fix, chore, spike, docs, test, refactor, hotfix, ci.
- Commit messages: Conventional Commits, for example `feat(api): add /v1/ask endpoint`, ending with `Refs #N`.
- Never commit `.env` files or secrets. Each app (`api/`, `ingest/`, `web/`) has its own `.env.example`; update it when adding a variable. Never print secret values.

## Commands

`api/` (FastAPI, Python 3.12):

- Install: `cd api && python -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt -r requirements-dev.txt`
- Run: `uvicorn app.main:app --reload`
- Test: `pytest` (one test: `pytest tests/test_ask.py::test_name`)
- Lint: `ruff check . && ruff format --check .`

`ingest/` (docs ingest job, Python 3.12):

- Install: `cd ingest && python -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt -r requirements-dev.txt`
- Run: `python -m ingest` (reads `SUPABASE_DB_URL` and `GEMINI_API_KEY` from `ingest/.env`; embeds new and changed pages and writes `documents`, `chunks` and `index_runs`)
- Test: `pytest` (one test: `pytest tests/test_chunks.py::test_name`)
- Lint: `ruff check . && ruff format --check .`

`web/` (Next.js, TypeScript, Node 24 from `web/.nvmrc`, pnpm pinned in `package.json`):

- Install: `cd web && nvm use && pnpm install`
- Run: `pnpm dev` (reads `web/.env.local`, copied from `web/.env.example`)
- Test: `pnpm test` (one test: `pnpm test app/page.test.tsx -t "<name>"`)
- Lint: `pnpm lint && pnpm typecheck` (`typecheck` runs `next typegen` first: a bare `tsc` misses Next's generated route types)

Add `eval/` commands here when it lands.

## What it is

RAG Q&A over n8n docs: the asker gets a streamed answer with 1 to 3 source links, or "I don't know".

- **v1:** Next.js on Vercel (frontend + API routes, Vercel AI SDK) -> Supabase (Postgres + pgvector + Auth) + Gemini.
- **v2:** the answer path moves to FastAPI on Cloud Run; Next.js stays the frontend and forwards to it.
- **Ingest:** Python from v1 onward, run as a GitHub Action (input: staging or production), started by the admin Re-index button.

## Repo layout

- `api/` — FastAPI service (Python). Own requirements, tests, .env.example.
- `web/` — Next.js app (TypeScript). Added with the v1 frontend ticket.
- `ingest/` — docs ingest job (Python), run as a GitHub Action.
- `eval/` — test set (`questions.jsonl`) and scoring (`run_eval.py`).
- `db/` — SQL migrations.
- `specs/` — one folder per ticket (`NNN-slug/`) holding its files: `spec.md` and the plain-language `page.html`, both from `_template/`.
- `docs/` — PRD, architecture, decisions, the design system, and the workflow map (`workflow.html`).
- `.github/workflows/` — CI and deploy.

Each app is self-contained; CI jobs run only when their folder changes. No monorepo tooling.

## Invariants across components

- **Answer flow:** embed question -> top 5 chunks. If best similarity < the threshold for that embedding model (from `settings`), return "I don't know" without calling Gemini. Else Gemini answers only from those chunks. Similarity = `1 - (embedding <=> query)`. The prompt rule is a second guard, not the primary one.
- **Two embedding columns:** `chunks.embedding_v1` (`gemini-embedding-2`, 768; ingest and query both request `output_dimensionality=768`) and `chunks.embedding_v2` (all-MiniLM-L6-v2, 384). Thresholds are per embedding model; never compare scores across them. `questions` logs the embedding model used.
- v2 uses the same ONNX file for ingest and API so vectors match. Runtime is ONNX Runtime only: no PyTorch in the Docker image.
- **Chunking:** split by headings, about 200 tokens (MiniLM reads at most 256), keep the heading anchor.
- **API contract is fixed across v1 and v2:** `POST /api/ask`, `POST /api/feedback` and admin routes live in Next.js. In v2, ask and feedback forward to FastAPI `/v1/ask` and `/v1/feedback` with a shared API key; FastAPI also exposes `/health`. The eval calls `/api/ask`, so it scores either version unchanged.
- Models come from `.env`: answers `gemini-3.1-flash-lite`, fallback `gemini-3.5-flash-lite`. Keep the model behind one small layer.
- Every table has `created_at timestamptz not null default now()`. Tables: `documents`, `chunks`, `index_runs`, `questions`, `settings`, `rate_limits`.

## Code style

Functional core, imperative shell. This keeps Clean Architecture's dependency rule without its layers.

- **Core:** pure functions over plain data (frozen dataclasses, Pydantic models). Examples: the "I don't know" decision, similarity, prompt building, source picking, chunking, rate-limit windows. Core modules never import `fastapi`, `google.genai`, Supabase or ONNX Runtime.
- **Edges:** routes, the Gemini client, pgvector, the ONNX session. A small class or function holds the client; it is injected with `Depends` (Python) or passed in as an argument (TypeScript). Edges depend on the core, never the reverse.
- **Coupling:** pass data between modules, not live objects. Add a `typing.Protocol` only when two real implementations exist (the v1 Gemini embedder and the v2 MiniLM embedder).
- **Skip:** class hierarchies, abstract base classes, Repository/Service/Factory layers, and separate entity, use-case and adapter folders.
- Ingest is a pipeline of functions (sitemap → pages → chunks → embeddings → upsert). In `web/`, pure logic lives in `lib/` and route handlers stay thin.

## UI rules (`web/`)

`docs/design-system.md` holds the colours, type, spacing and components. Read it before building or changing a screen.

- **Colours:** token classes only (`bg-primary`, `text-muted-foreground`). No raw hex, no Tailwind palette class (`bg-blue-600`), no `text-white`, no see-through text or button fill (`bg-primary/90`). Values live in `web/app/globals.css`.
- **Contrast:** at least 4.5:1 for text and buttons. Add a new text and background pair to `TEXT_ON` in `web/app/design-system.test.ts`.
- **Components:** use those in `web/components/ui/`. Add one with shadcn's command only when a screen needs it, then follow "Add a component" in the design system.
- **Type and spacing:** `text-sm`, `text-base`, `text-lg`, `text-2xl`; spacing steps 1, 2, 3, 4, 6, 8, 12.
- **Light theme only.** Every page works on a 320px screen without sideways scroll.

## Testing rules

- Tests never call Gemini or Supabase. Inject them with `Depends` and replace them with fakes via `app.dependency_overrides` (Python) or mocks (TypeScript).
- Every acceptance criterion in the spec maps to at least one test, named after the behaviour.
- Unimplemented tests are committed marked `xfail(strict=True)` and import app code inside fixtures, so collection never fails. CI fails on any xfail marker, so develop and main never hold one.
- In `web/`, unimplemented tests use Vitest's `test.fails`, which is strict the same way. The modules they import exist as typed stubs that throw `not implemented`, so the type check passes. CI fails on any `test.fails`.

## Constraints

- Free tiers only: Vercel, Supabase (2 projects: staging, prod), Gemini, Cloud Run (0 to 1 instance, 512 MB), Artifact Registry under 0.5 GB. Ingest too: a first full index fills over about 16 daily runs on the free embedding quota, which question embeddings share (ADR 0009).
- Per-visitor rate limit (hashed IP in `rate_limits`) protects the Gemini quota.
- Privacy: no personal data stored; log only the question text.
- Secrets stay server-side: in `web/`, only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` use the `NEXT_PUBLIC_` prefix.
- CI: lint and tests on every PR to `develop` and `main`. `develop` deploys to staging, `main` to production (Vercel for web; an Action builds and deploys the API image to Cloud Run via Workload Identity Federation, no key files).
- Out of scope for v1 and v2: asker accounts, cross-session history, multiple docs sites at once, embeddable widget, non-English.
