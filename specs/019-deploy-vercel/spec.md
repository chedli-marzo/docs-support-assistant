# Spec 019: `Deploy v1 to Vercel`

**Issue:** #19 · **Milestone:** M3 · **Status:** Spec approved (2026-12-18)

## Goal

Put v1 live on Vercel. Every merge to `develop` updates staging, every pull request gets its own preview link, and merging the M3 release PR into `main` updates production, with no other approval step. The README opens with the link to the live demo.

## Context

- **PRD:** §3 metrics (live demo availability), §4 M3 "deployed on Vercel", §5 in scope ("a live deployment"), §7 hosting (free tiers only, Vercel) and CI/CD ("merging to develop deploys to staging; merging the release pull request from develop to main deploys to production, and that merge is the approval").
- **Architecture:** §1 v1 (Next.js on Vercel), §5 `/api/ask` time limits (15 s for the embedding and for each model's first text), §7 hosting and deploy ("Vercel deploys the frontend", two environments each with its own Supabase project, no required reviewer), [ADR 0010](../../docs/adr/0010-develop-and-main-for-staging-and-production.md) ("Deploy on merge is planned, not done: the web app with #19"), [ADR 0015](../../docs/adr/0015-flash-lite-models-for-answers.md) (timings measured again once deployed).
- **Invariants that apply:** secrets stay server-side, and in `web/` only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` use the `NEXT_PUBLIC_` prefix; never print secret values; free tiers only; `develop` is staging and `main` is production; releases only at the end of a milestone.
- **Depends on:**
  - #4 (merged): the two Supabase projects in `eu-central-1`, their keys, and the Gemini keys `gemini-key-staging` and `gemini-key-production`. Spec 004 left the Vercel variables and the `fra1` region to this ticket.
  - #12, #13, #14, #18, #50 (merged): the app being deployed. Each left a note that the database production uses gets its migration "at the M3 release (#19)": `0002_match_chunks.sql`, `0003_settings_threshold.sql`, `0004_rate_questions.sql`, `0005_count_question.sql`.
  - #11 (draft, on hold): its decision 2 has production's GitHub Environment point at staging's database for now, and asks #19 to decide whether Vercel's production does the same (decision 1).
- **Used by:** #15, #16 and #17 (the admin page runs on these deployments), the M3 release, the M4 eval (calls `/api/ask` on a deployed server).

## Scope

**In:**

- A Vercel project on the free Hobby plan, linked to this GitHub repository, that builds `web/`.
- Its Production environment (branch `main`) with production's values, and its Preview environment (`develop` and every pull request branch) with staging's values, for every variable in `web/.env.example`.
- Functions in `fra1` (Frankfurt), next to both Supabase projects (added, from spec 004).
- A function time limit long enough for the slowest answer the route allows (added, from spec 012's note).
- Pull requests from forks build only once the developer allows them, so their code never runs with staging's secrets on its own (added).
- Production's Supabase project ready before the release merge: migrations `0001` to `0005` applied, and the index copied from staging (added, from the notes of #12 to #50; decision 1).
- The rate limit checked on Vercel: two networks give two visitors (added, from spec 018's note).
- The time to the first word measured on staging (added, from ADR 0015 and spec 050's decision 4).
- The live demo link at the top of `README.md`.
- `docs/architecture.md` §7 and ADR 0010 updated as built (added).

**Out:**

- A custom domain: the free `*.vercel.app` addresses are enough.
- Deploying `api/`: v2, on Cloud Run.
- The variables, the Supabase Auth URLs and the GitHub token the admin page needs: #15.
- The daily uptime check that keeps both Supabase projects awake (architecture §7): its own ticket. Until then, production's project pauses after a week with no request.
- Giving questions their own share of the embedding quota while the first full index fills, and the reason missing from the `ask: embed failed` log line (spec 050's note): decision 3.
- A protection bypass for scripts on staging, and a server with a higher `RATE_LIMIT_PER_DAY`: the M4 eval.
- The rest of `README.md`, such as its Status line, which still says M0: the release.
- Opening the M3 release PR. The developer opens it at the end of the milestone. AC3 is checked on it.

## Interface

No code changes. The app, its routes and its responses are the ones on `develop` today.

**Vercel project**

| Setting | Value |
| --- | --- |
| Plan | Hobby (free), on the developer's personal account |
| Name | `docs-support-assistant` |
| Git repository | `chedli-marzo/docs-support-assistant`, through Vercel's GitHub app |
| Root directory | `web` |
| Framework | Next.js |
| Install and build | Vercel's defaults: pnpm, picked from `web/pnpm-lock.yaml` (spec 012, decision 10), then `next build` |
| Node.js | 24.x, as in `web/.nvmrc` |
| Production branch | `main` |
| Function region | `fra1` (Frankfurt) |
| Function time limit | at least 60 s. The route can wait up to 45 s before the first word (15 s for the embedding, 15 s for the main model, 15 s for the fallback), and the answer still has to stream after that. The plan checks Vercel's default and sets the limit only if the default is lower. |
| Deployment protection | Vercel's default: preview URLs, staging's included, need a Vercel login; the production URL is public (decision 4) |
| Git fork protection | on: a pull request from a fork waits for the developer's approval before it builds |

- Every setting lives in the Vercel dashboard. No `vercel.json` file.
- `next build` has never run in CI (spec 012). The first Vercel build is the first time it runs anywhere but on the developer's machine.

**Environments and URLs**

| Vercel environment | Built from | URL | Stands for |
| --- | --- | --- | --- |
| Production | `main` | `https://docs-support-assistant.vercel.app`, or the name Vercel gives if that one is taken | production |
| Preview | `develop` | the branch URL `https://docs-support-assistant-git-develop-<scope>.vercel.app` | staging |
| Preview | each pull request branch | one URL per push, posted on the PR by Vercel's bot | staging's data |

- A pull request preview uses staging's values: its questions land in staging's `questions` table and count in staging's limits.
- `main` holds only the M0 release today, with no `web/` folder. Production's first build that works is the M3 release merge. Until then the production URL shows Vercel's "not found" page.
- When a build fails, the URL keeps serving the last deployment that worked.
- A changed variable reaches a URL only with its next deployment. `NEXT_PUBLIC_` values are written into the page at build time.
- Vercel reports each deployment to GitHub's Deployments. The plan checks the environment names it uses there, so they don't land on the existing `production` GitHub Environment, which allows only `main` and holds ingest's secrets.

**Variables**

Every name in `web/.env.example`, set in both environments. A value marked sensitive can't be read back from the Vercel dashboard once saved.

| Variable | Production | Preview (staging) | Sensitive |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | production project's URL | staging project's URL | no, it is public |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | production project's key | staging project's key | no, it is public |
| `SUPABASE_SECRET_KEY` | production project's key | staging project's key | yes |
| `GEMINI_API_KEY` | `gemini-key-production` | `gemini-key-staging` | yes |
| `GEMINI_MODEL` | `gemini-3.1-flash-lite` | `gemini-3.1-flash-lite` | no |
| `GEMINI_FALLBACK_MODEL` | `gemini-3.5-flash-lite` | `gemini-3.5-flash-lite` | no |
| `RATE_LIMIT_SECRET` | a new value, made with `openssl rand -hex 32` | another new value | yes |
| `RATE_LIMIT_PER_DAY` | `5` | `5` | no |
| `RATE_LIMIT_TOTAL_PER_DAY` | `300` | `100` | no (decision 2) |

- The Development environment stays empty: local runs read `web/.env.local`.
- The publishable key isn't read by any code yet. It is set now so the admin login (#15) needs no variable change.
- The two Gemini keys are the ones in the GitHub Environments of the same name (spec 004). They share one free quota.
- Values go in through the dashboard, or `vercel env add` with the value piped in, never typed on the command line. `vercel env ls` shows names, not values.

**Production database** (decision 1)

Before the release merge, the developer prepares production's Supabase project:

1. Restores it if Supabase paused it (spec 011 note).
2. Applies `db/migrations/0001_init.sql` to `0005_count_question.sql` in order, with `psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f <file>` and production's URL.
3. Copies staging's `documents`, `chunks` and `settings` rows into it, so production answers from the same index without a second full ingest ([ADR 0010](../../docs/adr/0010-develop-and-main-for-staging-and-production.md) foresaw this copy). `questions`, `rate_limits` and `index_runs` stay empty.
4. Copies them again once staging's first full index is complete (about 2026-12-26).

**`README.md`**

The line after the title reads `**Live demo:** <production URL>`. On `develop` the link is ahead of production until the release; on `main` it lands with the release that makes it work.

## Data changes

- No new table, column or env variable name.
- Production's Supabase project gets migrations `0001` to `0005` and a copy of staging's `documents`, `chunks` and `settings` rows (decision 1).
- Vercel: one project, two environments, nine variables in each.

## Acceptance criteria

- **AC1:** Given the Vercel project linked to this repository with root directory `web`, when the developer lists its variables, then Production and Preview each hold the nine names in `web/.env.example`. Production's Supabase URL carries production's project ref, and Preview's carries staging's. Only the two `NEXT_PUBLIC_` variables are public; `SUPABASE_SECRET_KEY`, `GEMINI_API_KEY` and `RATE_LIMIT_SECRET` are sensitive.
- **AC2:** Given a pull request merged into `develop`, when Vercel's build finishes, then the staging URL serves that commit, and a question asked there streams an answer with 1 to 3 sources to its `finish` part. Its function ran in `fra1`.
- **AC3:** Given the M3 release PR from `develop` to `main`, when the developer merges it, then Vercel deploys that merge commit to the production URL with no other approval, and a question asked there streams an answer with sources.
- **AC4:** Given a pull request into `develop` that changes `web/`, when it is opened or pushed to, then Vercel's bot posts a preview link on it, and that preview uses staging's values.
- **AC5:** Given `README.md`, then its first lines after the title hold the production URL as the live demo link.
- **AC6 (added):** Given a pull request from a fork, when it is opened, then Vercel doesn't build it until the developer allows it, so no code from outside runs with staging's secrets unseen.
- **AC7 (added):** Given production's Supabase project, before the release merge, then migrations `0001` to `0005` are applied, and its `documents`, `chunks` and `settings` rows match staging's at the time of the copy.
- **AC8 (added):** Given staging on Vercel, when the developer asks a question from two networks (home Wi-Fi and mobile data), then `rate_limits` gets two new visitor rows, and a second question from the same network adds to its row instead of making a third.
- **AC9 (added):** Given staging on Vercel, when the developer asks 5 covered questions, then the time to each first word is recorded in Verification. No target here: the M4 eval scores the PRD's 3 s.

## Test plan

This ticket is configuration, so, as in #4 and #5, each criterion is checked with evidence instead of a test. No command prints a secret value. The route sends its headers only once the first text is ready (a failure before it is a `502`), so the browser's "waiting for server response" time is the time to the first word.

| Criterion | Test |
| --- | --- |
| AC1 | Evidence: `vercel env ls production` and `vercel env ls preview` list the nine names, and the dashboard marks the three sensitive ones. The project's settings show root directory `web` and Node.js 24.x. The two `NEXT_PUBLIC_SUPABASE_URL` values, which are public, carry different project refs. |
| AC2 | Evidence: this ticket's PR merged into `develop`; the staging deployment shows the merge commit's SHA. A covered question asked on the staging URL ends with sources; the response's `x-vercel-id` header names `fra1`. |
| AC3 | Evidence, deferred to the M3 release PR: the production deployment shows the merge commit's SHA, it started with no approval step, and a covered question asked on the production URL ends with sources. |
| AC4 | Evidence: Vercel's comment with the preview link on a PR that changes `web/` (this ticket's own PR if Vercel builds it, else the next one), and that preview's deployment listing the Preview variables. |
| AC5 | Evidence: the `README.md` diff in this ticket's PR. |
| AC6 | Evidence: the project's Git settings show fork protection on. |
| AC7 | Evidence: on production, `select count(*) from documents`, `chunks` and `settings` match the same counts on staging at the time of the copy, and the functions `match_chunks` and `count_question` exist. |
| AC8 | Evidence: `select count(*) from rate_limits where ip_hash <> 'all' and window_start = <today>` on staging, before and after the three questions: two more rows, not three. |
| AC9 | Evidence: the "waiting for server response" times of 5 covered questions on staging, from the browser's network tools, and the model each one used (`questions.model`). |

## Plan

<Filled by /plan-from-spec once the spec is approved: numbered steps, each with the files it touches and the criteria it covers.>

## Open questions

None open. The developer decided the following on 2026-12-18, taking each recommendation, and the spec above uses each decision.

1. **Production gets its own Supabase project,** as the issue says, filled with a copy of staging's index (see Interface). Public questions and ratings stay apart from test ones, so the admin page (#16) shows only real ones. The cost is two copies, now and once staging's index is complete, and no ingest on production until then. #11's decision 2 changes with it (see Notes).
2. **The daily total is 300 for production and 100 for staging,** which the previews share. Each database counts its own total while the Gemini quota stays shared, so together they stay at 400 (spec 050's note).
3. **The daily ingest runs just before Gemini's daily reset at 08:00 UTC** until the first full index is complete (about 2026-12-26). It takes what the day's questions left, and questions get the fresh quota all day. No code change; the index fills a bit more slowly. Bringing back the reason (`HTTP 429`) in the `ask: embed failed` log line is a code change, left to a small ticket of its own or #16.
4. **Vercel's default protection stays:** every preview URL, staging's included, asks for a Vercel login, and the production URL is public. Only the developer needs staging, and strangers can't use staging's share of the quota. The M4 eval needs Vercel's bypass for scripts, or runs against production.

## Notes for other tickets

Not part of this ticket. Raise them when drafting these specs.

- **#15:** Supabase Auth's site URL and redirect URLs need the staging and production URLs. The Re-index route's variables go in Vercel's two environments.
- **#11:** production keeps its own project (decision 1), so production's GitHub Environment keeps its own `SUPABASE_DB_URL`, and #11's decision 2 changes.
- **The uptime check ticket (not created yet):** request the production URL and both Supabase projects once a day, so neither pauses.
- **M4 eval:** staging needs a protection bypass for scripts, and the server it calls needs `RATE_LIMIT_PER_DAY` above 40.
- **v2:** the FastAPI URL and the shared API key become two more server-only variables in both Vercel environments.

## Done when

- [ ] Every criterion has its evidence (AC3 at the M3 release)
- [ ] No secret value in any log, commit or PR comment
- [ ] `/verify-spec` shows no gaps
- [ ] PR into `develop` with `Closes #19` (decided 2026-12-18). The merge closes the issue before AC3 is checked; AC3's evidence is added at the M3 release
