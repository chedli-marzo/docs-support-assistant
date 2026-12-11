# Spec 011: `GitHub Action to run the ingest job`

**Issue:** #11 · **Milestone:** M2 · **Status:** Draft, on hold since 2026-12-11: review once staging's first full index is complete

## Goal

Run the ingest job (`python -m ingest`) in GitHub Actions. A person starts it by hand for staging or production, and it uses that GitHub Environment's secrets. The admin page's Re-index button (#15) will start this workflow, and staging's index keeps growing through it, one run a day on the free Gemini key.

## Context

- **PRD:** §2 (the admin refreshes the docs index), §7 hosting (free tiers only; ingest on the free Gemini key, so a first full index takes about 16 daily runs) and CI/CD, §8 "Docs change after indexing" (Re-index button; the date of the last run is shown).
- **Architecture:**
  - §1: admin Re-index → `workflow_dispatch` → GitHub Action: ingest → `chunks`, `index_runs`.
  - §3: run as a GitHub Action, started from the admin page.
  - §5 `POST /api/admin/reindex`: dispatches the ingest workflow with the environment and branch from its own env variables. The Action reads `settings.docs_base_url` and writes the `index_runs` row.
  - §7: two GitHub Environments, each with its own Supabase project and secrets. This ticket points both at one database for now (decision 2).
  - ADR 0009: free key. Until the first full index is complete, every run ends `failed` at the daily limit and exits `1`, so this Action shows red on those days.
- **Invariants that apply:**
  - Never print secret values.
  - Secrets live only in the two GitHub Environments. The repository has none (spec 004 AC4).
  - Free tiers only. The repository is public, so GitHub-hosted runner minutes are free.
  - Tests never call Gemini or Supabase. So, as in #4, #5 and #35, this configuration ticket is checked with evidence.
- **Repository facts (read 2026-12-11):**
  - The default branch is `develop`. GitHub dispatches only workflows that exist on the default branch, so `ingest.yml` can run only after this ticket's PR is merged (see Test plan).
  - `production` accepts jobs from `main` only. `staging` accepts any branch (spec 004 AC5).
  - The repository is public, so every run's log is public.
  - Required checks on `develop` and `main`: `api`, `ingest`, `pr-title`.
- **Depends on:**
  - #4 (merged): the two environments, their `GEMINI_API_KEY` and `SUPABASE_DB_URL`. The URL is the session pooler, which runners reach over IPv4.
  - #8 (merged): staging's schema. The production Supabase project has none, and decision 2 means this ticket doesn't need it.
  - #9 and #10 (merged): what `python -m ingest` does.
    - It reads `settings.docs_base_url`, and writes `documents`, `chunks` and one `index_runs` row.
    - It exits `0` when the run succeeds and `1` when it fails.
    - On SIGINT it closes its row as `failed` with `interrupted` (spec 010 decision 8).
    - The next run continues where the last one stopped.
- **Used by:**
  - #15: the Re-index button dispatches this workflow.
  - #10: step 8b's daily runs.
  - The M2 release: the first production run.

## Decisions

Made by the developer on 2026-12-11, while this spec was drafted:

1. **The free Gemini key stays.** A paid account isn't possible for now. No criterion waits for one.
2. **Staging and production share one database for now.** The `production` environment's `SUPABASE_DB_URL` is set to staging's session pooler URL. Both environments then write to the staging Supabase project, and the production project stays unused. This replaces ADR 0009's open choice for production's first index (wait about 16 days, or copy staging's rows). It is revisited later (open question 2).
3. **#11 works with the data already in the database.** A run that fetches every page, embeds up to the daily limit and records its row is a complete run for this ticket, even though it ends `failed` with the daily-limit error. A run that ends `succeeded` on a complete index comes later (Out).

## Scope

**In:**

- A new workflow, `.github/workflows/ingest.yml`. It starts only by hand (`workflow_dispatch`) and has a required `environment` input: `staging` or `production`.
- One job that runs in the chosen GitHub Environment:
  - Checks out the dispatched branch.
  - Installs `ingest/requirements.txt` on the Python version in `ingest/.python-version`.
  - Runs `python -m ingest` from `ingest/`, with the environment's `SUPABASE_DB_URL` and `GEMINI_API_KEY`.
- One run at a time across both environments (added), a job timeout (added) and read-only permissions (added).
- The `production` environment's `SUPABASE_DB_URL` set to staging's URL (decision 2). The developer does this.
- The shared database recorded in the docs (decision 2, open question 2).
- `CLAUDE.md` → Commands → `ingest/`: the command that starts a run in Actions (added).
- Runs on staging that prove the criteria.

**Out:**

- The Re-index button, `POST /api/admin/reindex` and the GitHub token it uses: #15.
- A run on production: at the M2 release, from `main`. This ticket only makes it possible.
- A separate production database, with its own first full index: later (decision 2).
- A run that ends `succeeded` because the index is complete: later. That takes about 15 more daily runs on the free key, or a paid key (decisions 1 and 3).
- A daily schedule: open question 3.
- Marking rows that a killed runner left as `running` (spec 010 decision 8): open question 1.
- Any change to the `ingest/` code. The job already reads its secrets from environment variables.
- Locking `staging` to `develop` and `main`: spec 004's follow-up, once this workflow is stable.
- Linting workflow files in CI: the board's "Later" column.

## Interface

**`.github/workflows/ingest.yml`**

| Setting | Value |
| --- | --- |
| Workflow name | `Ingest` |
| Trigger | `workflow_dispatch` only |
| Input | `environment`: type `choice`, options `staging` and `production`, default `staging`, required |
| Permissions | `contents: read` |
| Concurrency | one group, `ingest`, for both environments; `cancel-in-progress: false` |
| Job | `index`, on `ubuntu-latest`, `environment: <input>`, `timeout-minutes: 90` |
| Steps | `actions/checkout`, `actions/setup-python` (`python-version-file: ingest/.python-version`), `pip install -r requirements.txt`, `python -m ingest`. The last two run in `ingest/`. |
| Secrets | `SUPABASE_DB_URL` and `GEMINI_API_KEY`, from the chosen environment. They are env variables of the last step only. |

- **Concurrency:** a second dispatch waits until the running one ends, whichever environment each names. The two environments share one database (decision 2) and one Gemini quota. GitHub keeps at most one waiting run per group, and a newer dispatch replaces it.
- **Timeout:** the longest measured run took 33 min 20 s: about 20 minutes of fetching, then embedding up to the daily limit (spec 010, run 3). 90 minutes leaves room for a slower network. It also stops a stuck run long before GitHub's default of 6 hours, which would block the group for that long.
- **Cancel and timeout:** GitHub sends SIGINT, then SIGTERM about 7.5 s later. The job closes its row on SIGINT (spec 010 decision 8), so the step must pass the signal to Python, not only to the shell around it. The plan picks how, for example with `exec python -m ingest`.
- **Job name:** `index`, not `ingest`. A check run takes its job's name, and `ingest` is a required check from `ci.yml`. A dispatched run on a PR's branch would otherwise stand in for that check or block it.
- **Result:** the job's result follows the step's exit code. It is green when the run `succeeded` and red when it `failed` (spec 010 AC7, AC8).

**The `production` environment (decision 2)**

| Secret | Value |
| --- | --- |
| `SUPABASE_DB_URL` | staging's session pooler URL (project `tsyudrjgiusswnucbukf`). It was production's own before. |
| `GEMINI_API_KEY` | unchanged: `gemini-key-production`, which shares the free quota with staging's key |

**Starting a run**

- GitHub: Actions → Ingest → Run workflow, then pick the branch and the environment.
- CLI: `gh workflow run ingest.yml --ref develop -f environment=staging`, then `gh run watch`.
- API (#15): `POST /repos/{owner}/{repo}/actions/workflows/ingest.yml/dispatches` with `{"ref": "develop", "inputs": {"environment": "staging"}}`. GitHub answers `204` when it accepts the dispatch.
- Staging runs from `develop`. Production runs from `main` only.
- Start at most one run a day, after Gemini's quota resets at midnight Pacific time (08:00 UTC).
  - Until the index is complete, expect the run to end red with `embedding: HTTP 429 after 6 attempts` (ADR 0009).
  - The pages it saved stay saved, and the next run continues from there.

## Data changes

- No table, column or migration. Each run writes `documents`, `chunks` and one `index_runs` row, as `python -m ingest` does today.
- New file: `.github/workflows/ingest.yml`.
- GitHub: the `production` environment's `SUPABASE_DB_URL` gets a new value (decision 2). No new secret name and no new env variable.
- Docs: the shared database is recorded, in a form set by open question 2.

## Acceptance criteria

- **AC1:** Given `ingest.yml` on `develop`, when the developer opens Actions → Ingest or runs `gh workflow view ingest.yml`, then the workflow has no trigger except `workflow_dispatch`. It asks for `environment`, a required choice of `staging` or `production`, with `staging` as the default.
- **AC2 (added):** Given a dispatch whose `environment` is neither `staging` nor `production`, such as `prod`, then GitHub refuses it, no run starts, and no new GitHub Environment is created. With a free-text input, GitHub would create an empty environment by that name and run the job with no secrets.
- **AC3:** Given `environment` is `staging`, when the workflow is dispatched on `develop`, then its job runs in the `staging` GitHub Environment. It runs `python -m ingest` from `ingest/` with staging's `SUPABASE_DB_URL` and `GEMINI_API_KEY`. The run's `index_runs` row is in staging's database, and its `base_url` is `settings.docs_base_url`.
- **AC4:** Given `environment` is `production`, when the workflow is dispatched on `main`, then its job runs in the `production` GitHub Environment with production's secrets, and its row is in the shared database. This is checked at the M2 release. When it is dispatched on any other branch, then GitHub refuses the job before any step runs, so production's secrets never reach that branch's code (added).
- **AC5 (decision 2):** Given the `production` environment, then its `SUPABASE_DB_URL` is staging's session pooler URL, so both environments write to one database. Its `GEMINI_API_KEY` is unchanged.
- **AC6 (added):** Given the workflow, then:
  - The two secrets are set only on the step that runs `python -m ingest`.
  - The workflow's token can only read the repository.
  - The only actions it uses are `actions/checkout` and `actions/setup-python`.

  Given a run, then its log, which anyone can read, holds no part of either secret's value.
- **AC7:** Given staging's database and a day's unused Gemini quota, when a run starts, then it fetches every page the sitemap lists. It embeds the chunks of new and changed pages until they are all done or the daily limit is hit. Then it closes its `index_runs` row with `finished_at`, `pages`, `chunks`, `status` and `error`, and the row's `pages` and `chunks` match what the database holds. The Action ends green when the row is `succeeded` and red when it is `failed`. Until the index is complete, the expected result is a red run whose row says `embedding: HTTP 429 after 6 attempts`, with more pages and chunks stored than before the run (decision 3).
- **AC8 (added):** Given a run in progress, when the workflow is dispatched again for either environment, then the second run waits and starts only after the first one ends. Two runs never write to the database at the same time.
- **AC9 (added):** Given a run in progress, when it is cancelled or reaches its 90-minute timeout, then its row gets `finished_at`, status `failed` and `error = 'interrupted'`, and the next run continues where it stopped.
- **AC10 (added):** Given the required checks on `develop` and `main` (`api`, `ingest`, `pr-title`), then the workflow's job has none of those names, so a run dispatched on a PR's branch can't pass or fail a required check.

## Test plan

As in specs 004, 005 and 035, every criterion is proved with evidence, because this ticket is configuration and tests never call Gemini or Supabase. The pytest tests from #9 and #10 already cover the job's own behaviour: exit codes, the row, SIGINT and resuming. This evidence shows that behaviour also holds inside Actions. No command prints a secret.

- **Before the merge:** the workflow file is read and checked with `actionlint`, run locally and not added to the repo. The developer sets production's `SUPABASE_DB_URL`.
- **After the merge:** runs dispatched on staging from `develop`. They are also staging's daily index runs, so they use no extra quota. Database checks are read-only `select`s.
- The evidence is recorded in a docs PR that closes #11, as #10 did with its evidence.
- AC4's production run is recorded at the M2 release, since `main` changes only at the end of a milestone.

| Criterion | Test |
| --- | --- |
| AC1 | Evidence `starts_only_by_hand`: the file's `on:` holds only `workflow_dispatch` and its input, and `actionlint` passes. After the merge, the Run workflow form shows `environment` with both options and `staging` selected. |
| AC2 | Evidence `unknown_environment_is_refused`: `gh workflow run ingest.yml --ref develop -f environment=prod` is refused, and `gh run list --workflow ingest.yml` shows no new run. The environments API still lists only `staging` and `production`. |
| AC3 | Evidence `staging_run_uses_staging`: the run's page shows environment `staging`. The latest `index_runs` row has a `created_at` inside the run's time and the `base_url` from `settings`. |
| AC4 | Evidence `production_refused_off_main`: `gh workflow run ingest.yml --ref develop -f environment=production` gives a failed job with GitHub's "not allowed to deploy to production" message, and no step ran. Evidence `production_run_from_main`, at the M2 release: a run on `main` shows environment `production` and adds a row to the shared `index_runs`. |
| AC5 | Evidence `production_uses_staging_database`: before setting the secret, a shell check on the URL prints only its project ref, `tsyudrjgiusswnucbukf`, which is not secret. `gh secret list --env production` then shows `SUPABASE_DB_URL` updated on that day. AC4's production run confirms it at the M2 release. |
| AC6 | Evidence `secrets_stay_out_of_the_log`: `grep` of the file shows `secrets.` only in the last step's `env`, `permissions: contents: read`, and `uses:` only for the two actions. A search of `gh run view <id> --log` for `postgresql://`, `pooler.supabase.com` and `AIza` (the start of every Gemini key) finds nothing. |
| AC7 | Evidence `full_run_closes_its_row`: the first staging run's summary and its row, with `pages` and `chunks` compared with `count(*)` of `documents` and `chunks` before and after. The run's colour matches the row's status. The summary's `failed` count is also the first proof that docs.n8n.io serves pages to a GitHub runner. |
| AC8 | Evidence `second_run_waits`: run A is dispatched for staging, then run B. While A runs, B shows as waiting for the `ingest` concurrency group, and B's job starts only after A ends. |
| AC9 | Evidence `cancelled_run_is_closed`: run A from AC8 is cancelled during its fetch phase, before any Gemini call. Its row is `failed` with `interrupted` and a `finished_at`. A timeout sends the same signal, and its value is checked in the file. Run B, which then starts, is the run used for AC3, AC6 and AC7. |
| AC10 | Evidence `job_name_is_not_a_required_check`: `gh api repos/{owner}/{repo}/rules/branches/develop` (and `/main`) lists `api`, `ingest` and `pr-title`, and the job is named `index`. |

## Plan

<Filled by /plan-from-spec once the spec is approved: numbered steps, each with the files it touches and the criteria it covers.>

## Open questions

1. **Rows left `running` (spec 010 decision 8 left this to #11).**
   - Only a SIGKILL or a lost runner leaves a row `running`. Cancels and timeouts close it (AC9).
   - The admin page shows the latest row, so the next run's row replaces it there.
   - Recommendation: skip it. #15 can treat a `running` row older than the 90-minute timeout as dead.
   - The alternative is a step before the job that marks any `running` row as `failed` with `did not finish`. It is safe only inside the concurrency group.
2. **How to record the shared database (decision 2).**
   - Recommendation: a short ADR 0010 in this ticket's PR, plus a line in architecture §7. It changes §7's "each with its own Supabase project", and #19 and the M2 release need to know about it.
   - The ADR says when to separate the databases again, for example once a paid key is possible or staging's index is complete.
3. **A daily schedule while the index fills.**
   - The issue asks only for a manual start.
   - Recommendation: no schedule. Start one run a day with `gh workflow run` until the index is complete.
   - A `schedule` trigger would go to the "Later" column.

## Notes for other tickets

- **#15:**
  - Dispatch with `POST /repos/{owner}/{repo}/actions/workflows/ingest.yml/dispatches` and `{"ref": <branch>, "inputs": {"environment": <env>}}`.
  - Staging runs from `develop`, production from `main`. Production refuses any other branch.
  - The token needs only Actions write on this repository.
  - Until the index is complete, a red run with an `embedding: HTTP 429 …` row is normal.
  - A `running` row older than 90 minutes is dead (open question 1).
- **#19:** for now, production's GitHub Environment points at staging's database (decision 2). Decide whether Vercel's production environment does the same.
- **#10:** step 8b's daily runs can go through this workflow. Its `succeeded` evidence still waits for the complete index.
- **M2 release:** AC4's production run from `main`. Its row lands in the shared database.
- **Spec 004 follow-ups:**
  - Lock `staging` to `develop` and `main` once this workflow is stable.
  - The unused production Supabase project will pause after a week with no activity. Restore it when the databases are separated again.

## Done when

- [ ] Every criterion has its evidence (AC4's production run at the M2 release)
- [ ] No secret value in any log, commit or PR comment
- [ ] `/verify-spec` shows no gaps
- [ ] Workflow PR into `develop` with `Refs #11`
- [ ] Evidence docs PR into `develop` with `Closes #11`
