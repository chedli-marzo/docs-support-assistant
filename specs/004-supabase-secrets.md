# Spec 004: `Create the Supabase projects and secrets`

**Issue:** #4 · **Milestone:** M0 · **Status:** Spec approved (2026-12-07)

## Goal

Create two Supabase projects, staging and production, with pgvector enabled. Store the secrets the ingest Action needs in matching GitHub Environments, so the schema (#8), ingest (#10, #11) and deploy (#19) tickets have a database to work against. Each app's `.env.example` names its variables, and the Supabase secret key can never reach the browser.

## Context

- **PRD:** §7 tech stack (Supabase Postgres + pgvector + Auth), hosting (free tiers only), security and privacy.
- **Architecture:** §3 Loading the docs (ingest runs as a GitHub Action), §4 Data model (needs pgvector), §7 Hosting and deploy ("Two environments, each a GitHub Environment with its own Supabase project and secrets: `staging` and `production`", "no required reviewer on the environment", "`.env` is local only and never committed").
- **Invariants that apply:** never commit `.env` files or secrets; each app has its own `.env.example`, updated when a variable is added; never print secret values; free tiers only (Supabase: 2 projects, staging and prod); tests never call Supabase, so the CI lint and test job needs no secret.
- **Depends on:** #5 (CI, merged). Its AC2 records that the repo has no Actions secrets. This ticket keeps that true by storing secrets only in the environments. Used by #8, #10, #11, #15 and #19.

## Scope

**In:**

- Two free Supabase projects in the same region, each with the `vector` extension enabled.
- GitHub Environments `staging` and `production`, each with the secrets `GEMINI_API_KEY` and `SUPABASE_DB_URL`. `production` only accepts jobs from `main` (added, AC5).
- New files `ingest/.env.example` and `web/.env.example`. `api/.env.example` stays as it is, because the API reads no Supabase variable until v2.
- One line in `CLAUDE.md` naming the only variables allowed to use the `NEXT_PUBLIC_` prefix (added, AC8).
- Fix the root `.gitignore` `lib/` rule, so it no longer hides `web/lib/` (added, decided 2026-12-07). The rule comes from the Python template and matches a `lib` folder at any depth, but nothing in this repo builds into `lib/` and `.venv` is ignored on its own, so the line is removed. `lib64/` stays, since no app uses that name.

**Out:**

- Tables, indexes and row level security: #7 and #8. The #8 migration should also run `create extension if not exists vector with schema extensions`, so a clean database works without this ticket's manual step.
- Vercel environment variables (Supabase URL and keys, Gemini key for `web/`): #19.
- The GitHub token for the Re-index button and the variable that names the environment: #15.
- Admin user and Supabase Auth settings: #15.
- The FastAPI URL and shared API key: v2 tickets.
- Supabase free-tier pause prevention, handled by the future daily uptime Action. Supabase pauses a free project after a week with no activity, so that Action must reach both projects.
- Locking `staging` to `develop` and `main`: a small follow-up once #11 is merged and stable.
- Row level security: #8 (see open question 5).
- `ingest/` and `web/` code and their CI jobs.

## Interface

**Supabase projects**

| Setting | staging | production |
| --- | --- | --- |
| Name | `docs-support-assistant-staging` | `docs-support-assistant-production` |
| Plan | Free | Free |
| Region | `eu-central-1` (Frankfurt) | `eu-central-1` (Frankfurt) |
| Extension | `vector`, in schema `extensions` | same |
| Database password | generated, letters and digits only, kept in a password manager | same |

- The password goes inside a URL. Characters such as `@ : / ? #` would break `SUPABASE_DB_URL` unless they were percent-encoded, so the password uses letters and digits only.
- `SUPABASE_DB_URL` is the **session pooler** URI, copied from Connect → Session pooler:
  `postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require`
  - The direct host `db.<project-ref>.supabase.co` is IPv6-only on the free plan, and GitHub-hosted runners have no IPv6, so ingest (#11) could not connect with it. The pooler host has an IPv4 address.
  - Session mode (port 5432), not transaction mode (port 6543): ingest is a long batch job that keeps one connection open, and session mode supports prepared statements.

**GitHub Environments**

| Setting | staging | production |
| --- | --- | --- |
| Secrets | `GEMINI_API_KEY`, `SUPABASE_DB_URL` | the same names, production values |
| Deployment branches | any branch, until #11 is stable (open question 3) | `main` only |
| Required reviewers | none (architecture §7) | none |
| Wait timer | none | none |

- The repository itself holds no Actions secrets.
- The two `GEMINI_API_KEY` values are separate keys in one Google Cloud project, named `gemini-key-staging` and `gemini-key-production`. Each can be revoked on its own, and they share one free quota.
- Vercel functions run in `fra1` (Frankfurt), next to the database. #19 sets this.

**`.env.example` files**

| App | Variable | Example value | Sent to the browser |
| --- | --- | --- | --- |
| `api/` (unchanged) | `GEMINI_API_KEY` | empty | n/a |
| | `GEMINI_MODEL` | `gemini-3.8-flash` | n/a |
| `ingest/` (new) | `GEMINI_API_KEY` | empty | n/a |
| | `SUPABASE_DB_URL` | the pooler URI above, with `<project-ref>`, `<password>` and `<region>` placeholders | n/a |
| `web/` (new) | `NEXT_PUBLIC_SUPABASE_URL` | `https://<project-ref>.supabase.co` | yes |
| | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | empty | yes |
| | `SUPABASE_SECRET_KEY` | empty | **never** |
| | `GEMINI_API_KEY` | empty | **never** |
| | `GEMINI_MODEL` | `gemini-3.8-flash` | no |

- Each file starts with one comment saying where the real values go: `api/.env` and `ingest/.env` locally; `web/.env.local` locally and Vercel (#19) once deployed; the GitHub Environment when ingest runs in Actions.
- `web/.env.example` puts a comment above `SUPABASE_SECRET_KEY`: server only, never `NEXT_PUBLIC_`.
- The names follow Supabase's current keys, publishable (`sb_publishable_…`) and secret (`sb_secret_…`). If a new project only shows the legacy `anon` and `service_role` keys, the plan renames the two variables to match them.
- `web/` uses `GEMINI_API_KEY` like the other apps, rather than the Vercel AI SDK's default `GOOGLE_GENERATIVE_AI_API_KEY`. The web ticket passes it to the provider explicitly.

## Data changes

- No tables. Two Supabase projects with the `vector` extension.
- GitHub: two environments, four environment secrets, one deployment branch rule on `production`.
- New env variables: `SUPABASE_DB_URL` (ingest); `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY` (web); `GEMINI_API_KEY` (ingest and web); `GEMINI_MODEL` (web).
- `.gitignore`: the `lib/` line is removed (see Scope). The env rules need no change: `.env` and `.env*.local` are ignored at any depth, and `.env.example` is not.

## Acceptance criteria

- **AC1:** Given two free Supabase projects, staging and production, when the developer runs `select extversion from pg_extension where extname = 'vector'` on each, using that project's `SUPABASE_DB_URL`, then each query returns a version. The two URLs carry different project refs.
- **AC2:** Given the repository settings, when the developer lists its environments, then `staging` and `production` exist, and `gh secret list --env staging` and `gh secret list --env production` each list exactly `GEMINI_API_KEY` and `SUPABASE_DB_URL`.
- **AC3 (added):** Given each environment's `SUPABASE_DB_URL`, then it is the session pooler URI (`*.pooler.supabase.com`, port 5432) of that environment's own project, its host resolves to an IPv4 address, and the value passed the AC1 query before it was stored. A GitHub-hosted runner, which has no IPv6, can therefore connect.
- **AC4 (added):** Given the repository, when the developer lists its repository-level Actions secrets, then there are none. The CI `api` job names no environment, so it runs with no secret, and #5 AC2 stays true.
- **AC5 (added):** Given the `production` environment, when a job on any branch other than `main` names `environment: production`, then GitHub refuses to run it, so production secrets never reach a feature branch or a pull request. Neither environment has required reviewers or a wait timer.
- **AC6:** Given the repository, then `api/.env.example`, `ingest/.env.example` and `web/.env.example` each list the variables in the Interface table: secrets with empty values, other variables with example or placeholder values.
- **AC7 (added):** Given a developer creates `api/.env`, `ingest/.env` or `web/.env.local`, when they run `git status`, then none of them is listed, while the three `.env.example` files are tracked. Push protection is on, so a pushed Gemini or Supabase key is blocked.
- **AC8:** Given `web/.env.example`, then only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` carry the `NEXT_PUBLIC_` prefix, and `SUPABASE_SECRET_KEY` and `GEMINI_API_KEY` do not. `CLAUDE.md` states this rule, so the web tickets keep it.

## Test plan

This ticket is configuration, so, as in #5, each criterion is checked with evidence instead of a pytest test. No command prints a secret value: URLs are read into a shell variable with `read -s`, and `gh secret list` shows names and dates only.

| Criterion | Test |
| --- | --- |
| AC1 | Evidence: the extension query run through each project's pooler URL returns a version, and the two project refs differ. The Verification section records both project refs and their region, `eu-central-1`. Project refs are not secret: they appear in the public `NEXT_PUBLIC_SUPABASE_URL`. |
| AC2 | Evidence: `gh api repos/{owner}/{repo}/environments --jq '.environments[].name'` lists both environments. `gh secret list --env staging` and `--env production` list the two names. |
| AC3 | Evidence: for each project, the Session pooler connection string in Supabase's Connect dialog, which shows the password as `[YOUR-PASSWORD]`, uses `*.pooler.supabase.com:5432`, not `db.<project-ref>.supabase.co:5432`. `dig +short A` on each pooler host returns an IPv4 address, and `dig +short A db.<project-ref>.supabase.co` returns none (the reason for the pooler). Each secret is set from the same shell variable that passed AC1. |
| AC4 | Evidence: `gh secret list` (repository level) is empty. |
| AC5 | Evidence: `gh api repos/{owner}/{repo}/environments/production` shows a custom branch policy, and its `deployment-branch-policies` list holds only `main`. Neither environment lists protection rules for reviewers or a wait timer. |
| AC6 | Evidence: the three files in the PR diff, checked against the Interface table. |
| AC7 | Evidence: `git check-ignore -v api/.env ingest/.env web/.env.local` prints the matching rule for each path. `git ls-files '*.env.example'` lists the three files. `gh api repos/{owner}/{repo} --jq .security_and_analysis.secret_scanning_push_protection` shows `enabled` (already true today). |
| AC8 | Evidence: `grep -n NEXT_PUBLIC_ web/.env.example` shows only the two public variables, and the `CLAUDE.md` line appears in the PR diff. |

## Plan

<Filled by /plan-from-spec once the spec is approved: numbered steps, each with the files it touches and the criteria it covers.>

## Open questions

None. Resolved with the developer on 2026-12-07:

1. **Region:** `eu-central-1` (Frankfurt) for both projects, with Vercel functions in `fra1` (#19). A project's region cannot be changed after it is created. Vercel's default region is US East, which would add a transatlantic round trip to every database query.
2. **Gemini keys:** two keys in one Google Cloud project, named `gemini-key-staging` and `gemini-key-production`. Each can be revoked on its own, and sharing the free quota is acceptable.
3. **Staging branch rule:** open to every branch, so #11 can test ingest against staging from its feature branch. Once #11 is merged and stable, a follow-up locks `staging` to `develop` and `main`.
4. **`web/.env.example`:** created in this ticket. `create-next-app` refuses a folder that already holds it, so the web ticket moves the file aside while it scaffolds, then puts it back.
5. **Row level security:** the publishable key is in the frontend bundle, so Supabase's REST API exposes any table in the `public` schema that has RLS off, for anyone to read and write. When #8's spec is drafted, it gets a criterion (added): every table has RLS enabled. Tables have no policies by default, so the publishable key cannot read or write them. Any policy added must name the access it grants and why. Server code (secret key) and ingest (database URL) bypass RLS, so the app needs no policy to work. Requiring a policy on every table would push toward opening access to `rate_limits` and `questions`.
6. **`.gitignore` `lib/` rule:** fixed in this ticket by removing the line (see Scope).
7. **Supabase pause:** out of scope. The future daily uptime Action pings both projects.

## Done when

- [ ] Every criterion has its evidence
- [ ] No secret value appears in any commit, log or PR comment
- [ ] `git check-ignore -v web/lib/example.ts` prints nothing (root `.gitignore` `lib/` rule removed)
- [ ] `/verify-spec` shows no gaps
- [ ] PR into `develop` with `Closes #4`
