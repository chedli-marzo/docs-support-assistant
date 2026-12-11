# Spec 004: `Create the Supabase projects and secrets`

**Issue:** #4 · **Milestone:** M0 · **Status:** Tests approved (2026-12-07)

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

This should take about half a day, so the ticket does not need splitting. As in #5, it is setup work: no pytest tests are written, and every criterion is checked with evidence (see the test plan). Step 1 records that the criteria fail today, which takes the place of the failing-tests step. Approving this plan also counts as `Tests approved`.

The developer runs every command that touches Supabase, Google or GitHub settings, and is the only one who handles secret values. Secret values are read with `read -rs` into shell variables that are never exported, and sent to `gh` on stdin, so they never appear in output, in shell history or in a process list. Close that terminal at the end of step 4.

0. **Commit the plan.** The spec itself was committed in `04101b1`.
   - File: `specs/004-supabase-secrets/spec.md`, with the Status line set to `Tests approved (2026-12-07)`.
   - Commit: `docs(specs): add plan for Supabase projects and secrets` / `Refs #4`

1. **Baseline: the criteria fail today** (AC2, AC4 to AC8, `lib/` check). No commit: these are read-only checks. Already confirmed on 2026-12-07 while writing this plan:
   - `gh api repos/{owner}/{repo}/environments` returns no environments (AC2, AC5).
   - `gh secret list` is empty. AC4 already holds and must still hold after step 4.
   - `ingest/` and `web/` do not exist, so neither does their `.env.example` (AC6, AC8).
   - `git check-ignore -v web/lib/example.ts` prints `.gitignore:17:lib/`, so the rule would hide `web/lib/`.
   - `git check-ignore -v api/.env ingest/.env web/.env.local` already prints a rule for each path (AC7: no change needed).
   - Push protection is `enabled` (AC7: no change needed).

2. **Remove the `lib/` rule** (the "Done when" check). File: `.gitignore`.
   - Delete line 17, `lib/`. Keep `lib64/`.
   - Check: `git check-ignore -v web/lib/example.ts` prints nothing. `git status --short` lists only `.gitignore`, which shows that no `lib` folder that was hidden until now is visible.
   - Commit: `chore: stop ignoring lib folders across the repo` / `Refs #4`

3. **Create the two Supabase projects** (AC1, AC3). No commit: these are Supabase settings. Do staging first, then repeat for production.
   - In the Supabase dashboard, create a new project on the free plan:
     - Name: `docs-support-assistant-staging`.
     - Region: Central EU (Frankfurt), `eu-central-1`.
     - Database password: generated in the password manager, 32 characters, letters and digits only. Save it there under the project name.
     - Leave the other options at their defaults.
   - In the SQL editor, run `create extension if not exists vector with schema extensions;`.
   - In Project Settings → API Keys, note whether the project shows publishable and secret keys (`sb_publishable_…`, `sb_secret_…`) or only the legacy `anon` and `service_role` keys. Step 5 names the `web/` variables after them.
   - Open Connect → Session pooler. Check that the string uses `*.pooler.supabase.com:5432`, and take a screenshot of it, which shows the password as `[YOUR-PASSWORD]` (AC3). Copy the string and replace `[YOUR-PASSWORD]` with the real password. Add `?sslmode=require` at the end if the string does not already have it.
   - In a terminal, check the URL and the extension without printing the URL (AC1, AC3):

     ```sh
     read -rs STAGING_DB_URL          # paste the full URI, then Enter
     psql "$STAGING_DB_URL" -Atc "select extversion from pg_extension where extname = 'vector'"
     h=${STAGING_DB_URL#*@}; h=${h%%:*}; echo "$h"   # host only, no password
     dig +short A "$h"                                # an IPv4 address
     dig +short A db.<staging-ref>.supabase.co        # empty: the direct host is IPv6 only
     ```

   - Note the project ref and region for the Verification section.
   - Repeat everything with `docs-support-assistant-production` and `PROD_DB_URL`. Check that the two project refs differ (AC1).
   - Keep this terminal open for step 4.

4. **Create the Gemini keys, the environments and their secrets** (AC2, AC3, AC4, AC5). No commit: these are Google and GitHub settings.
   - At aistudio.google.com/apikey, create two keys in the same Google Cloud project: `gemini-key-staging` and `gemini-key-production`. If AI Studio has no name field, rename them in Google Cloud Console → APIs & Services → Credentials.
   - Check each key before storing it. This prints only the HTTP status, which should be `200`:

     ```sh
     read -rs STAGING_GEMINI_KEY
     curl -s -o /dev/null -w '%{http_code}\n' -H "x-goog-api-key: $STAGING_GEMINI_KEY" \
       https://generativelanguage.googleapis.com/v1beta/models
     ```

     Do the same for `PROD_GEMINI_KEY`.
   - Create the environments. `staging` gets no rules. `production` accepts jobs from `main` only (AC5):

     ```sh
     gh api -X PUT repos/{owner}/{repo}/environments/staging
     gh api -X PUT repos/{owner}/{repo}/environments/production \
       -F 'deployment_branch_policy[protected_branches]=false' \
       -F 'deployment_branch_policy[custom_branch_policies]=true'
     gh api -X POST repos/{owner}/{repo}/environments/production/deployment-branch-policies \
       -f name=main -f type=branch
     ```

   - Store the secrets from the variables tested above, so each environment gets the URL that passed AC1 (AC2, AC3). `printf %s` adds no trailing newline:

     ```sh
     printf %s "$STAGING_DB_URL"     | gh secret set SUPABASE_DB_URL --env staging
     printf %s "$STAGING_GEMINI_KEY" | gh secret set GEMINI_API_KEY  --env staging
     printf %s "$PROD_DB_URL"        | gh secret set SUPABASE_DB_URL --env production
     printf %s "$PROD_GEMINI_KEY"    | gh secret set GEMINI_API_KEY  --env production
     ```

   - Close the terminal, which clears the four variables.
   - Evidence:
     - `gh api repos/{owner}/{repo}/environments --jq '.environments[] | {name, protection_rules, deployment_branch_policy}'`: both environments exist, there are no reviewer or wait-timer rules, `staging` has a `null` branch policy and `production` has a custom one (AC2, AC5).
     - `gh api repos/{owner}/{repo}/environments/production/deployment-branch-policies --jq '[.branch_policies[].name]'` returns `["main"]` (AC5).
     - `gh secret list --env staging` and `gh secret list --env production` each list exactly `GEMINI_API_KEY` and `SUPABASE_DB_URL` (AC2).
     - `gh secret list` (repository level) is still empty (AC4).

5. **Add the `.env.example` files and the `NEXT_PUBLIC_` rule** (AC6, AC7, AC8). Files: `ingest/.env.example`, `web/.env.example`, `CLAUDE.md`. `api/.env.example` is unchanged.
   - `ingest/.env.example`:

     ```
     # Copy to ingest/.env for local runs. In GitHub Actions the values come from the staging or production environment.
     GEMINI_API_KEY=
     # Session pooler URI (Supabase: Connect → Session pooler). The direct db.<project-ref>.supabase.co host is IPv6 only, which GitHub runners cannot reach.
     SUPABASE_DB_URL=postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require
     ```

     If the pooler host copied in step 3 has a different form (for example `aws-1-…`), the placeholder follows it.
   - `web/.env.example` (if step 3 found only legacy keys, the two key variables become `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`, here and in `CLAUDE.md`):

     ```
     # Copy to web/.env.local for local runs (git-ignored). Once deployed, Vercel holds the values for each environment (#19).
     # Sent to the browser: only these two variables may use the NEXT_PUBLIC_ prefix.
     NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
     NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
     # Server only: never prefix with NEXT_PUBLIC_.
     SUPABASE_SECRET_KEY=
     GEMINI_API_KEY=
     GEMINI_MODEL=gemini-3.8-flash
     ```

   - `CLAUDE.md`, a new bullet under "Constraints", after "Privacy":
     `- Secrets stay server-side: in web/, only NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY use the NEXT_PUBLIC_ prefix.` (with each name in backticks).
   - Local checks:
     - `grep -n NEXT_PUBLIC_ web/.env.example` shows only the two public variables, in the comment and their own lines (AC8).
     - `git check-ignore -v api/.env ingest/.env web/.env.local` prints a rule for each path (AC7).
     - After the commit, `git ls-files '*.env.example'` lists the three files (AC6, AC7).
   - No change to `api/`, so the CI `api` job is skipped on this PR, and lint and tests are unaffected.
   - Commit: `chore: add .env.example for ingest and web` / `Refs #4`

6. **Open the PR and verify** (all criteria). The developer pushes and opens a draft PR into `develop` with `Closes #4`. No commit for this part.
   - No `/verify-spec` skill exists yet, so the check is by hand, as in #5. Every criterion is matched against the evidence from steps 2 to 5.
   - Claude adds a "Verification" section to this spec: one row per criterion, with both project refs and the region (AC1), and no secret values.
   - Commit: `docs(specs): record evidence for Supabase setup` / `Refs #4`
   - Then mark the PR ready and merge it once it is green.

**New dependencies:** none. Locally, `psql` (already installed through Homebrew) and `dig` (part of macOS).

**New env variables:** `SUPABASE_DB_URL` (ingest); `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` and `GEMINI_MODEL` (web); `GEMINI_API_KEY` (ingest and web). Their `.env.example` lines are in step 5.

**Skipped:**
- Restricting the Gemini keys to the Generative Language API in Cloud Console: worth adding if a key ever leaks.
- A live test of the production branch rule (a scratch branch whose job names `environment: production`): the API evidence in step 4 covers AC5. Add the live test if the rule ever looks wrong.

## Open questions

None. Resolved with the developer on 2026-12-07:

1. **Region:** `eu-central-1` (Frankfurt) for both projects, with Vercel functions in `fra1` (#19). A project's region cannot be changed after it is created. Vercel's default region is US East, which would add a transatlantic round trip to every database query.
2. **Gemini keys:** two keys in one Google Cloud project, named `gemini-key-staging` and `gemini-key-production`. Each can be revoked on its own, and sharing the free quota is acceptable.
3. **Staging branch rule:** open to every branch, so #11 can test ingest against staging from its feature branch. Once #11 is merged and stable, a follow-up locks `staging` to `develop` and `main`.
4. **`web/.env.example`:** created in this ticket. `create-next-app` refuses a folder that already holds it, so the web ticket moves the file aside while it scaffolds, then puts it back.
5. **Row level security:** the publishable key is in the frontend bundle, so Supabase's REST API exposes any table in the `public` schema that has RLS off, for anyone to read and write. When #8's spec is drafted, it gets a criterion (added): every table has RLS enabled. Tables have no policies by default, so the publishable key cannot read or write them. Any policy added must name the access it grants and why. Server code (secret key) and ingest (database URL) bypass RLS, so the app needs no policy to work. Requiring a policy on every table would push toward opening access to `rate_limits` and `questions`.
6. **`.gitignore` `lib/` rule:** fixed in this ticket by removing the line (see Scope).
7. **Supabase pause:** out of scope. The future daily uptime Action pings both projects.

## Verification

Checked by hand on 2026-12-09, because the `/verify-spec` skill does not exist yet. The developer ran steps 3 and 4 on 2026-12-09, and Claude ran the read-only GitHub and git checks. No secret value was printed at any point.

| Project | Ref | Region |
| --- | --- | --- |
| `docs-support-assistant-staging` | `tsyudrjgiusswnucbukf` | `eu-central-1` |
| `docs-support-assistant-production` | `wlvkwxcezfwhotgcncck` | `eu-central-1` |

| Criterion | Result | Evidence |
| --- | --- | --- |
| AC1 | ✅ | The extension query, run through each project's pooler URL, returned `0.8.2` for both. The two refs differ (table above). Project Settings → General shows `eu-central-1` for both. |
| AC2 | ✅ | The environments API lists `staging` and `production`. `gh secret list --env staging` and `--env production` each list exactly `GEMINI_API_KEY` and `SUPABASE_DB_URL`, set on 2026-12-09. Both Gemini keys (`gemini-key-staging`, `gemini-key-production`, one Google Cloud project) returned HTTP `200` from the models endpoint before they were stored. |
| AC3 | ✅ | Each project's Connect dialog (Direct, method Session pooler) shows `aws-1-eu-central-1.pooler.supabase.com:5432`. `dig +short A` on that host returned `3.71.225.44`, `3.65.151.229` and `18.196.8.182`. `dig +short A` on `db.tsyudrjgiusswnucbukf.supabase.co` and `db.wlvkwxcezfwhotgcncck.supabase.co` returned nothing. Each secret was piped to `gh secret set` from the same shell variable that passed the AC1 query. |
| AC4 | ✅ | `gh secret list` at repository level is empty. |
| AC5 | ✅ | `production`: `deployment_branch_policy` is `{custom_branch_policies: true, protected_branches: false}`, its branch policies list is `["main"]`, its only protection rule is `branch_policy`, and `can_admins_bypass` is `false`. `staging`: no protection rules and a `null` branch policy. Neither environment has reviewers or a wait timer. |
| AC6 | ✅ | `api/.env.example` is unchanged. `ingest/.env.example` and `web/.env.example` match the Interface table: secrets are empty, and the other variables hold examples or placeholders. |
| AC7 | ✅ | `git check-ignore -v` matches `.gitignore:152:.env` for `api/.env` and `ingest/.env`, and `.gitignore:153:.env*.local` for `web/.env.local`. `git ls-files '*.env.example'` lists all three files. Push protection is `enabled`. |
| AC8 | ✅ | `grep -n NEXT_PUBLIC_ web/.env.example` matches only `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and two comment lines. `CLAUDE.md` → Constraints holds the rule. |

Also checked:

- `git check-ignore -v web/lib/example.ts` prints nothing after commit `9d44e31`.
- A search of the branch diff against `develop` for Gemini keys, Supabase keys, JWTs and database URLs with a password found nothing.

**Gaps:** none.

**Deviations from the plan:**

- "Enable RLS on new tables automatically" is on in both projects, where the plan said to keep the defaults. It backs up the RLS decision for #8 (open question 5). The #8 migration still enables RLS on each table itself.
- `production` has `can_admins_bypass` set to `false`, which the plan did not include. With bypass on, it was unclear whether an admin's job from another branch could get past the `main` rule. Production has no reviewers, so turning it off costs nothing.
- The Supabase Connect dialog has moved: the session pooler is under Connect → Direct (Connection string), with method Session pooler. Instead of the copied string being edited by hand, each URL was built in the shell from the host and a password read with `read -rs`. The URL is the same, and the password never appears in shell history.
- The pooler host has the form `aws-1-…`, so `ingest/.env.example` uses the real host `aws-1-eu-central-1.pooler.supabase.com`, not a `<region>` placeholder.

**Follow-ups for other tickets:**

- #8: the RLS criterion from open question 5. With "Grant API access to new tables automatically" off, check whether the secret key can reach new tables, and add a grant to the migration if it cannot.
- After #11 is stable: lock `staging` to `develop` and `main`.
- Daily uptime Action: reach both projects, so neither free project pauses.

## Done when

- [x] Every criterion has its evidence
- [x] No secret value appears in any commit, log or PR comment
- [x] `git check-ignore -v web/lib/example.ts` prints nothing (root `.gitignore` `lib/` rule removed)
- [x] `/verify-spec` shows no gaps (checked by hand on 2026-12-09)
- [ ] PR into `develop` with `Closes #4`
