# 0011. One repo with `api/`, `ingest/` and `web/`, without Turborepo or Nx

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

The project has two Python apps, the FastAPI service in `api/` and the ingest job in `ingest/`, and one TypeScript app, the Next.js site in `web/` ([architecture §9](../architecture.md#9-repo-layout)). They share no code: each is to run somewhere else (Vercel for `web/`, a GitHub Action for `ingest/`, Cloud Run for `api/` in v2) and they meet only through the database and HTTP calls. One person works on all three, and one PR often touches more than one, for example when the API contract changes.

## Decision

We keep all the apps in one repo, each in its own self-contained folder with its own dependencies, tests, lint setup and `.env.example`. The `changes` job in [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) runs an app's job only when its folder or `ci.yml` changes. We use no monorepo tooling. The layout rules are in [`CLAUDE.md` → Repo layout](../../CLAUDE.md#repo-layout).

## Alternatives considered

- **Turborepo or Nx.** They help when several apps share one language and code, by building and caching them as one graph. Here the two Python apps share no code and the TypeScript app is alone, so they would add setup with little gain.

## Consequences

- One PR can change the API contract and both sides of it, and issues, PRs and CI sit in one place.
- A docs-only PR runs no app job.
- Each app repeats its own setup. `api/` and `ingest/` each have their own `pyproject.toml`, `.python-version` and requirements files; `web/` has `package.json`, `.nvmrc` and `eslint.config.mjs`; and each app has its own job in `ci.yml`. A change to the Python version or the lint rules is made twice.
- In v2, `api/` and `ingest/` must load the same ONNX file so their vectors match ([§6](../architecture.md#6-models)). With no shared package, that file is the one thing they share.
- Revisit if two apps start sharing code.
