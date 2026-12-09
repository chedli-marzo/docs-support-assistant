# 0001. Supabase instead of Neon

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

The assistant needs Postgres with pgvector to search the docs chunks, a login for the admin page, and two environments, staging and production ([architecture §4](../architecture.md#4-data-model), [§7](../architecture.md#7-hosting-and-deploy)). Everything must run on free tiers ([PRD §7](../prd.md#7-non-functional-requirements-and-tech-stack)).

## Decision

We use Supabase for the database, the vector search and the admin login, with one Supabase project per environment.

## Alternatives considered

- **Neon.** Serverless Postgres with pgvector, a strong choice for the database alone. The admin login and the client SDKs would then come from another service: one more account, more setup and more secrets.

## Consequences

- Postgres, pgvector, Auth and the client SDKs come from one platform, which cuts the backend setup.
- The free plan has a "Limit of 2 active projects" ([Supabase pricing](https://supabase.com/pricing), accessed 2026-12-09). That covers staging and production, and leaves no room for a third environment without paying.
- "Free projects are paused after 1 week of inactivity" (same source). A daily GitHub Action checks the live demo and keeps Supabase awake ([§7](../architecture.md#7-hosting-and-deploy)).
- The admin login is tied to Supabase Auth, so leaving Supabase means replacing the login as well as the database. The data is plain Postgres, and the schema in `db/migrations/` moves as it is.
