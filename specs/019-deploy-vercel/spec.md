# Spec 019: `Deploy v1 to Vercel`

**Issue:** #19 · **Milestone:** M3 · **Status:** Tests approved (2026-12-18)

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

This should take about a day, so the ticket does not need splitting. As in #4, it is setup work: no tests are written, every criterion is checked with evidence (see the test plan), and step 1 records that the criteria fail today, in place of the failing-tests step. Approving this plan also counts as `Tests approved`.

The developer runs every step that touches Vercel, Supabase or Gemini, and is the only one who handles secret values. Secrets are read with `read -rs` into shell variables that are never exported, and piped into the tool, so they never appear in output or shell history. In zsh, run `setopt pipefail` first, so a failed command on the left of a pipe fails the line.

Facts read in Vercel's docs on 2026-12-18 that shape the steps:

- **Hobby functions get 300 s by default, and 300 s at most** (Fluid compute, on by default for new projects). That is above the 60 s the spec asks for, so the time limit stays at its default and is only checked.
- **Vercel's "sensitive" type is now called "Secret"** (write-only once saved). The CLI's `--sensitive` flag sets it. The spec's "sensitive" means this type.
- **The default Node.js is 26.x,** so 24.x is set by hand.
- **pnpm:** a lockfile at version `9.0` gets pnpm 9 or 10, and "newer projects prefer 10". The build log shows which one ran.
- **Every push builds.** Vercel skips unchanged folders only in a workspace monorepo, and this repo has no workspace, so docs-only pull requests get a preview too.
- **The GitHub default branch is `develop`.** A project imported from the dashboard would take `develop` as its production branch, so step 2 creates the project from the CLI and switches it to `main` before any variable is set.

0. **Commit the plan.** The spec and its page were committed in `cb3dbec`.
   - File: `specs/019-deploy-vercel/spec.md`, with the Status line set to `Tests approved (2026-12-18)`.
   - Commit: `docs(specs): add plan for the Vercel deploy` / `Refs #19`

1. **Baseline: the criteria fail today** (AC1, AC5, AC7). No commit: read-only checks.
   - `vercel project ls` doesn't list `docs-support-assistant` (AC1).
   - `README.md` has no "Live demo" line (AC5). Already confirmed while writing this plan.
   - `gh api repos/{owner}/{repo}/environments --jq '.environments[].name'` lists only `production` and `staging`. Already confirmed; step 5 compares against it.
   - Production's database has no tables (production's URL read with `read -rs PROD_DB_URL`): `psql "$PROD_DB_URL" -Atc "select to_regclass('public.chunks')"` prints nothing (AC7). If Supabase paused the project, restore it first from its dashboard page.

2. **Create the Vercel project and its settings** (AC1, AC6, and AC2's region). No commit: Vercel settings. In `web/`:
   - `vercel project add docs-support-assistant`, then `vercel link --project docs-support-assistant --yes`. The link writes `web/.vercel/`, which `web/.gitignore` already ignores.
   - In the dashboard, Settings:
     - Build and Deployment: framework Next.js, root directory `web`, Node.js version 24.x. Install and build commands stay at their defaults.
     - Functions: Function Regions holds only `fra1`. Fluid compute is on, and Function Max Duration shows 300 s: no change.
     - Deployment Protection: Vercel Authentication on, Standard Protection (decision 4). Check it, change nothing.
     - Security: Git Fork Protection on (AC6). Check it, change nothing.
     - Domains: note the production domain, `docs-support-assistant.vercel.app` or the name Vercel gave. Step 4 needs it.
   - `vercel git connect`, then at once set the Production environment's branch to `main` (Settings → Environments → Production). If the Deployments list then shows a production deployment built from `develop`, remove it with `vercel remove <its URL> --yes`, so production never serves anything but `main`.
   - If Vercel refuses `fra1` on Hobby, stop: the spec needs a new decision.

3. **Set the variables** (AC1). No commit: Vercel settings. In `web/`, with the values from each Supabase project's API Keys page and from AI Studio's key list:

   ```sh
   for env in production preview; do
     printf %s gemini-3.1-flash-lite | vercel env add GEMINI_MODEL --environment $env --no-sensitive
     printf %s gemini-3.5-flash-lite | vercel env add GEMINI_FALLBACK_MODEL --environment $env --no-sensitive
     printf %s 5 | vercel env add RATE_LIMIT_PER_DAY --environment $env --no-sensitive
     # A new secret per environment, never shown (spec 018).
     openssl rand -hex 32 | tr -d '\n' | vercel env add RATE_LIMIT_SECRET --environment $env --sensitive
   done
   printf %s 300 | vercel env add RATE_LIMIT_TOTAL_PER_DAY --environment production --no-sensitive
   printf %s 100 | vercel env add RATE_LIMIT_TOTAL_PER_DAY --environment preview --no-sensitive

   printf %s https://<production-ref>.supabase.co | vercel env add NEXT_PUBLIC_SUPABASE_URL --environment production --no-sensitive
   printf %s https://<staging-ref>.supabase.co | vercel env add NEXT_PUBLIC_SUPABASE_URL --environment preview --no-sensitive
   read -rs V; printf %s "$V" | vercel env add NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY --environment production --no-sensitive
   read -rs V; printf %s "$V" | vercel env add NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY --environment preview --no-sensitive
   read -rs V; printf %s "$V" | vercel env add SUPABASE_SECRET_KEY --environment production --sensitive
   read -rs V; printf %s "$V" | vercel env add SUPABASE_SECRET_KEY --environment preview --sensitive
   read -rs V; printf %s "$V" | vercel env add GEMINI_API_KEY --environment production --sensitive  # gemini-key-production
   read -rs V; printf %s "$V" | vercel env add GEMINI_API_KEY --environment preview --sensitive     # gemini-key-staging
   unset V
   ```

   - Preview without `--git-branch` means every branch. If the CLI still asks for a branch, leave it empty, or add that variable in the dashboard instead.
   - Evidence: `vercel env ls --environment production` and `vercel env ls --environment preview` each list the nine names. The dashboard shows `SUPABASE_SECRET_KEY`, `GEMINI_API_KEY` and `RATE_LIMIT_SECRET` as Secret, and the two `NEXT_PUBLIC_SUPABASE_URL` values with different project refs.

4. **Write down the deploy** (AC5). Files: `README.md`, `docs/architecture.md`, `docs/adr/0010-develop-and-main-for-staging-and-production.md`.
   - `README.md`: `**Live demo:** <production URL>` as the line after the title.
   - Architecture §7: one bullet on the Vercel project as built (root `web`, functions in `fra1`, Production from `main`, Preview from `develop` and every pull request with staging's values, previews behind a Vercel login), and a revision history line for 2026-12-18.
   - ADR 0010, Consequences: "Deploy on merge is planned, not done" becomes done for the web app (#19); the API stays planned for v2.
   - Commit: `docs: add the live demo link and the Vercel setup` / `Refs #19`

5. **Push and open the pull request** (AC4). No commit: the developer pushes and opens it into `develop`, with `Closes #19`.
   - Vercel builds the branch with the Preview variables. It is the first `next build` outside the developer's machine: the build log shows pnpm 10 and Node 24. If it shows pnpm 9, stop and raise it: pinning pnpm needs Corepack and one more Vercel variable.
   - Evidence: Vercel's bot comment with the preview link on the PR. A question asked on the preview (logged in to Vercel) streams an answer with sources. This PR changes no file in `web/` and still gets a preview, so a PR that changes `web/` gets one too.
   - GitHub Deployments: `gh api repos/{owner}/{repo}/environments --jq '.environments[] | {name, deployment_branch_policy}'` and `gh secret list --env production`. `production` still allows only `main` and holds its two secrets. Record any environment name Vercel added.

6. **Check the rate limit and the time to the first word on the preview** (AC8, AC9, and AC2's region). No commit: the results go into Verification in step 8.
   - The preview runs with staging's values, database and region, so it is staging on Vercel; only its address differs. Doing these checks now keeps every result in this PR.
   - Do them after Gemini's 08:00 UTC reset and before the day's ingest run, so the embedding quota isn't used up (decision 3). Ask no question locally meanwhile.
   - Each visitor has 5 questions a day: home Wi-Fi gets 5, mobile data 2.
   - AC9: on Wi-Fi, ask 5 covered questions. For each, note the browser's Network → `/api/ask` → Timing → "Waiting for server response". Its response headers hold `x-vercel-id`, which names `fra1` (AC2's region). Then `select model, latency_ms from questions order by created_at desc limit 5` on staging.
   - AC8: run `select count(*) from rate_limits where ip_hash <> 'all' and window_start = (select max(window_start) from rate_limits)` on staging. Then ask one question on mobile data (phone logged in to Vercel), run it again (one more row), ask a second one on mobile data, and run it again (no new row). With the Wi-Fi row from AC9, that is two networks, two rows.

7. **Prepare production's database** (AC7). No commit: database work. Don't run ingest on staging during the copy.

   ```sh
   setopt pipefail
   read -rs STAGING_DB_URL; read -rs PROD_DB_URL
   # Tables, functions and grants. Each migration is safe to run again.
   for f in db/migrations/000[1-5]_*.sql; do psql "$PROD_DB_URL" -v ON_ERROR_STOP=1 -f "$f" || break; done
   # Same columns, in the same order, on both sides.
   for db in "$STAGING_DB_URL" "$PROD_DB_URL"; do
     psql "$db" -Atc "select table_name, string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_schema = 'public' and table_name in ('documents', 'chunks') group by 1 order by 1"
   done
   # The index. COPY keeps the ids, so chunks still point at their documents.
   for t in documents chunks; do
     psql "$STAGING_DB_URL" -c "\copy $t to stdout" | psql "$PROD_DB_URL" -v ON_ERROR_STOP=1 -c "\copy $t from stdin"
   done
   psql "$PROD_DB_URL" -v ON_ERROR_STOP=1 -c "select setval(pg_get_serial_sequence('documents', 'id'), (select max(id) from documents)); select setval(pg_get_serial_sequence('chunks', 'id'), (select max(id) from chunks));"
   # The settings row: production's has the migration's defaults; take staging's values.
   psql "$STAGING_DB_URL" -Atc "select format('update settings set docs_base_url = %L, threshold_v1 = %L, threshold_v2 = %L, updated_at = now();', docs_base_url, threshold_v1, threshold_v2) from settings" | psql "$PROD_DB_URL" -v ON_ERROR_STOP=1
   ```

   - The `setval` lines move the id counters past the copied rows, so a later ingest on production doesn't collide with them.
   - The HNSW index is filled row by row during the copy; it can take several minutes.
   - Evidence, run on both and compared:
     `psql "$db" -Atc "select (select count(*) from documents), (select count(*) from chunks), (select count(*) from settings), (select docs_base_url || ' ' || threshold_v1 from settings), to_regprocedure('public.match_chunks(extensions.vector, integer)') is not null, to_regprocedure('public.count_question(text, timestamptz)') is not null"`
   - Close the terminal afterwards.

8. **`/verify-spec 019`.** Records the evidence of steps 1 to 7 in a Verification section. AC2's "staging serves the merge commit" waits for the merge (step 10), and AC3 for the M3 release.
   - Commit: `docs(specs): record spec 019 verification` / `Refs #19`

9. **`/spec-page 019`.** Fills the page with what was done and the check results. Merge only after this commit is pushed.
   - Commit: `docs(specs): finish the spec 019 page` / `Refs #19`

10. **After the merge: staging** (AC2). No commit, so nothing is stranded on the branch.
    - Staging's deployment (`vercel ls docs-support-assistant`) shows the squash commit's SHA from `gh api repos/{owner}/{repo}/commits/develop --jq .sha`.
    - One covered question on the staging URL, from mobile data, ends with sources, and `x-vercel-id` names `fra1`.
    - The developer posts this as a comment on the merged PR.

11. **At the M3 release** (AC3). No commit. After merging the release PR, the production deployment shows the merge commit's SHA with no approval step, and a covered question on the production URL ends with sources. The result goes as a comment on the release PR. Once staging's index is complete (about 2026-12-26), the developer repeats step 7's copy after `truncate documents, chunks`, and its evidence.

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

## Verification

Checked on 2026-12-22 by /verify-spec, five times: at about 09:05, 09:15, 09:20, 09:30 and 10:05 UTC, each pass doing over every check Claude can run. Claude read the Vercel project, its variables (names and types; the non-secret values of `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL` and the two limits; the two `NEXT_PUBLIC_SUPABASE_URL` values compared without printing them), its deployments, build log, runtime log and request log with the Vercel CLI, checked the PR and GitHub's environments with `gh`, requested both URLs, and scanned for secrets. The developer asked the questions on the PR's preview from home Wi-Fi, logged in to Vercel, timed them in the browser's network tools, ran the queries on staging's and production's databases, which need their URLs, and pasted the output. Vercel's request log, read again at 10:04, shows no new question since the first pass, so the developer's evidence below is the same as then. At the fourth and fifth passes the developer put the mobile data question off again (AC8), and brought no new evidence for AC7 or AC9.

- **PR:** #52, `chore(web): deploy v1 to Vercel`, into `develop`, open. The body starts with `Closes #19`, and `closingIssuesReferences` lists #19. Merge state `CLEAN`. GitHub's head is `7e401a8`; the local `HEAD`, `7977bb9`, is four commits ahead, `16403a7`, `747d4e5`, `1d4832e` and `7977bb9` (each `docs(specs): record spec 019 verification`, from the first four passes), not pushed yet. CI run [50773780946](https://github.com/chedli-marzo/docs-support-assistant/actions/runs/50773780946): `changes` passed; `api`, `ingest` and `web` skipped, since no app folder changed. Run [50773780937](https://github.com/chedli-marzo/docs-support-assistant/actions/runs/50773780937): `pr-title` passed. `Vercel` and `Vercel Preview Comments` passed.
- **Tests:** none, by plan. `git diff --stat develop...HEAD` lists `README.md`, `docs/architecture.md`, ADR 0010 and this spec's two files, the files the plan names. No `xfail` or `test.fails` marker in `api/`, `ingest/` or `web/`.
- **Vercel project** (`vercel project inspect` and the project API, read-only): root directory `web`, framework Next.js, Node.js 24.x, production branch `main`, functions in `fra1` only, Fluid compute on with no time limit set, so Hobby's default of 300 s applies (no change needed), Git fork protection on, Vercel Authentication on Standard Protection (`all_except_custom_domains`), production domain `docs-support-assistant.vercel.app`. The Development environment has no variables. The non-secret values match the Variables table: `GEMINI_MODEL` `gemini-3.1-flash-lite` and `GEMINI_FALLBACK_MODEL` `gemini-3.5-flash-lite` in both, `RATE_LIMIT_PER_DAY` `5` in both, `RATE_LIMIT_TOTAL_PER_DAY` `300` in Production and `100` in Preview (decision 2).
- **Build:** the PR's preview, `dpl_6zzEPNcR5Gv9D9TWWWFhhkbykFHd` from `7e401a8`, built in 35 s: `Done in 13.7s using pnpm v10.33.0` (taken from `package.json#packageManager`), Next.js 16.5.1, deployment `regions` `["fra1"]`. Its runtime log reports `nodejs24.x`.
- **Deployments:** that preview is the project's only deployment, with target preview (`target: null` in the deployments API; the project lists only a `preview` target). None has the production target, so production never served `develop`. The production URL answers `404` with `x-vercel-error: DEPLOYMENT_NOT_FOUND`, as expected until the release. The preview's URL redirects to Vercel's login (`302` to `vercel.com/sso-api`), and an anonymous `POST /api/ask` at the first pass got `401` without reaching the function. Vercel reports to GitHub through commit statuses (context `Vercel`) and made no GitHub Deployment (`deployments` is empty), so GitHub's environments are still `production` (branch policy `main` only, secrets `GEMINI_API_KEY` and `SUPABASE_DB_URL`) and `staging`.
- **Secrets:** no Gemini key, Supabase key or database URL pattern in the branch's commits, the PR's body and comments, the preview's build log, or its runtime log since 2026-12-22 08:30 UTC (all read again at the fifth pass, the runtime log from 09:05, where it holds no line; from 08:30 at the fourth, from 2026-12-21 21:30 at the second). The runtime log from 08:30 to 10:04 holds one line, `ask: model (no text in 15 s) failed`, at 08:38:30, region `fra1`, request `kk9cx-…`, the first question below; the route never logs an error's own text. A start an hour back or more is refused as past Hobby's retention.
- **Real run, questions on the preview** (developer, 2026-12-22). Each response's `x-vercel-id` matches a `POST /api/ask` with status `200` in Vercel's request log. They are the only three with `200` since 2026-12-21 21:30 UTC (request log read again at 10:04); the only other `/api/ask` or `/api/feedback` request is the first pass's `401` at 09:04. The other columns come from staging's `questions`:

  | Asked (UTC) | Question (cut by `psql`) | Waiting for server response | `latency_ms` | Model | Sources | `x-vercel-id` |
  | --- | --- | --- | --- | --- | --- | --- |
  | 08:38:13 | How do I copy a workflow from one n8n to anot… | 17.28 s | 16,645 | `gemini-3.5-flash-lite` | 3 | `cdg1::fra1::kk9cx-…` |
  | 08:39:37 | How do I get a newer n8n version on Cloud? | 2.40 s | 1,886 | `gemini-3.1-flash-lite` | 3 | `cdg1::fra1::q5rp7-…` |
  | 08:39:56 | How do I rerun a failed execution with the sa… | 10.48 s | 10,389 | `gemini-3.1-flash-lite` | 3 | `cdg1::fra1::nn78s-…` |

  For the first one, the main model sent no text in 15 s (the log line above), so the fallback answered. `latency_ms` runs from the request's arrival to the first text; the browser's time adds the network and the function's start. The route sends nothing before the first text (`lib/answer.ts`), so the browser's wait is the time to the first word. All three ran while ingest run 12 was embedding on staging: it started at 08:17:59 and ended `failed`, `embedding: HTTP 429 after 6 attempts`.
- **Real run, `rate_limits` on staging** (developer, window 2026-12-22): `de3329` with 3 requests, created at 08:38:14, just before the first question above; `d482ec` with 4, the local runs (see Deviations); `all` with 7.
- **Real run, production's database** (developer, pasted again at the fourth and fifth passes): 602 `documents` and 6,118 `chunks`. Staging's last finished run before the copy, on 2026-12-21 at 09:31 UTC, recorded the same 602 and 6,118 (`index_runs` stores the table counts when a run ends), and nothing wrote to staging's index again until run 12 started on 2026-12-22 at 08:17. Staging now holds 731 and 6,882.

| Criterion | Result | Evidence |
| --- | --- | --- |
| AC1 | ✅ | The env API for production and for preview each lists the nine names in `web/.env.example`; development lists none. `GEMINI_API_KEY`, `SUPABASE_SECRET_KEY` and `RATE_LIMIT_SECRET` have the type Secret (`sensitive`) in both, the other six Config (`encrypted`). Only the two Supabase variables carry `NEXT_PUBLIC_`. The two `NEXT_PUBLIC_SUPABASE_URL` values, read from the env API and compared without printing them, are `https://<20-character ref>.supabase.co` with different refs. Preview's is staging's, since the preview's questions landed in staging's `questions` and `rate_limits`; so Production's is the other project, production's. |
| AC2 | ⏳ After the merge (step 10) | On the PR's preview, which runs with staging's values: three questions streamed answers, each saved with 3 sources (the route saves the row just before `finish`). `x-vercel-id` names `fra1` on all three, the runtime log reports region `fra1`, and the deployment's `regions` is `["fra1"]`. Left for step 10: staging's deployment showing the squash commit's SHA, and one question on the staging URL. |
| AC3 | ⏳ M3 release (step 11) | The production branch is `main`, and there is no production deployment yet: the URL gives `DEPLOYMENT_NOT_FOUND`. That the URL opens without a Vercel login (decision 4) is part of this check. |
| AC4 | ✅ | Vercel's bot commented on #52 on 2026-12-21 with the preview link (`docs-support-assistant-git-chore-c34f5b-…vercel.app`), and the `Vercel` status passed. The deployment's target is preview, so it runs with the Preview variables, and its questions wrote to staging's tables. #52 changes no file in `web/` and still got a preview, since every push builds, so a pull request that changes `web/` gets one too (step 5). |
| AC5 | ✅ | `README.md`, the line after the title: `**Live demo:** <https://docs-support-assistant.vercel.app>`, the project's production domain. |
| AC6 | ✅ | The project API returns `gitForkProtection: true`. |
| AC7 | ⏳ Gap | Production's `documents` and `chunks` exist and hold 602 and 6,118 rows, the counts staging had at the copy. Not shown yet: the `settings` row against staging's, and the functions `match_chunks` (migration 0002) and `count_question` (0005), which show that all five migrations ran. |
| AC8 | ⏳ Gap | Same network: the three Wi-Fi questions on the preview made one row, `de3329`, with `request_count` 3, not three rows. Two networks: not checked; the developer put the mobile data questions off, again at the fourth and fifth passes. |
| AC9 | ⏳ Gap | 3 of the 5 times are recorded, in the table above: 17.28 s, 2.40 s and 10.48 s, with the model of each. Two are missing. |

**Gaps:**

- **AC7, production's `settings` and functions (Developer).** Run step 7's evidence command with production's URL: `psql "$PROD_DB_URL" -Atc "select (select count(*) from documents), (select count(*) from chunks), (select count(*) from settings), (select docs_base_url || ' ' || threshold_v1 from settings), to_regprocedure('public.match_chunks(extensions.vector, integer)') is not null, to_regprocedure('public.count_question(text, timestamptz)') is not null"`. Expected: `602|6118|1|<staging's docs_base_url and threshold_v1>|t|t`. On staging, only `select docs_base_url || ' ' || threshold_v1 from settings` still compares, since its index has grown since the copy.
- **AC8, the second network (Developer).** On the preview from mobile data, logged in to Vercel: run `select count(*) from rate_limits where ip_hash <> 'all' and window_start = (select max(window_start) from rate_limits)` on staging, ask one covered question, run it again, ask a second, run it again. Today it starts at 2 (`d482ec` from the local runs and `de3329` from Wi-Fi), so expect 3, then 3 again. Since the developer has put it off, step 10's mobile data question on the staging URL can be the first of the two, with the same queries around it; then the result goes in the comment on the merged PR, not here.
- **AC9, two more times (Developer).** Either add the browser times of the two questions of 2026-12-21 (asked at 09:55 and 09:57 UTC, `latency_ms` 4,180 and 2,628, `gemini-3.1-flash-lite`), if they were asked and timed on the preview: the preview existed from 09:49, but Vercel's request log for that window is still refused on Hobby (`plan_upgrade_required`, tried again at the fifth pass), so Claude couldn't check where they came from. Or ask two new covered questions on the preview from Wi-Fi (`de3329` has 2 of its 5 left today) and note their "Waiting for server response" and `questions.model`.

**Deviations from the plan:**

- **Local questions in the check window.** Step 6 says to ask no question locally meanwhile. Four were asked from a local run against staging between 08:31 and 08:35 UTC: Vercel's request log holds only the three preview calls that morning, and one pasted response came from `localhost:3000`. They made the `d482ec` row, count in staging's daily total and the shared Gemini quota, and are left out of AC9.
- **Timed during an ingest run.** Step 6 asks for the questions before the day's ingest run, and decision 3 has it run just before 08:00 UTC. Run 12 started at 08:17:59, after the reset, and was still embedding while the three questions ran. The times may not be a quiet day's; the M4 eval measures again.
- **The branch's first preview is gone.** Its first build, `dpl_D6MsTiURMMx74KV8wgAcKe2Y97z3` at 09:49 UTC, no longer exists. The live preview is a redeploy of it from the CLI at 09:51 (`meta.action: redeploy`, `originalDeploymentId` the first build), of the same commit, and the bot's comment links it. No reason is recorded.
- **No `web/.vercel/` folder** on this machine, though step 2's `vercel link` writes one. The checks here name the project with `--project` and `--scope`. No criterion depends on it.
- **Architecture's revision line is dated Dec 21, 2026,** the day of the setup, not the plan's 2026-12-18.

## Done when

- [ ] Every criterion has its evidence (AC3 at the M3 release)
- [x] No secret value in any log, commit or PR comment
- [ ] `/verify-spec` shows no gaps
- [x] PR into `develop` with `Closes #19` (decided 2026-12-18). The merge closes the issue before AC3 is checked; AC3's evidence is added at the M3 release
