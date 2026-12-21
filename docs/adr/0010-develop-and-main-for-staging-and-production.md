# 0010. `develop` and `main` for staging and production

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

The assistant runs in two environments, staging and production, each a GitHub Environment with its own Supabase project and secrets ([architecture §7](../architecture.md#7-hosting-and-deploy), [ADR 0001](0001-supabase-instead-of-neon.md)). Merging to `develop` is meant to deploy to staging, and merging the release PR from `develop` to `main` to deploy to production, with that merge as the approval ([PRD §7](../prd.md#7-non-functional-requirements-and-tech-stack)). One person builds the project, but the release process should be one a team could follow.

## Decision

We keep two long-lived branches: `develop` is staging and `main` is production. Feature branches merge into `develop` by squash merge. A release is a PR from `develop` to `main`, opened at the end of a milestone, merged with a merge commit and tagged `vX.Y.Z`. Once the eval exists (M4), it runs on staging before each release. Hotfixes branch from `main`, merge into `main` with a merge commit and back into `develop` with a squash merge.

GitHub rulesets enforce the merge methods, and the required `pr-title` check ([`.github/workflows/pr-title.yml`](../../.github/workflows/pr-title.yml)) refuses a PR title that isn't Conventional Commits. The exact rules, including branch and commit naming, are in [`CLAUDE.md` → Git rules](../../CLAUDE.md#git-rules). This record gives the reasons.

## Alternatives considered

- **Trunk-based development with one branch.** Simpler for a solo project: no release PRs and no second branch to keep in step. It has no release step a team could follow, and every merge would go straight to production.

## Consequences

- Each change is tried against staging's own database before it reaches production. Today that is where the ingest's first full index runs ([ADR 0009](0009-free-gemini-key-for-ingest.md)). The web app deploys on merge through Vercel since #19 ([architecture §7](../architecture.md#7-hosting-and-deploy)). The API's deploy is planned for v2.
- The two Supabase projects use the free plan's "Limit of 2 active projects" ([Supabase pricing](https://supabase.com/pricing), accessed 2026-12-09). There is no room for a third, such as a database per PR, without paying.
- Production's first full index takes as long again as staging's, unless staging's rows are copied over ([ADR 0009](0009-free-gemini-key-for-ingest.md)).
- One developer carries the release PRs, the merge commits and the hotfix path back into `develop`. A squash merge takes the PR's title as its commit message, so a wrong title lands on `develop` for good; the `pr-title` check exists for that reason.
