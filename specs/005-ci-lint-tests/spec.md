# Spec 005: `Run lint and tests on every pull request`

**Issue:** #5 · **Milestone:** M0 · **Status:** Tests approved (2026-12-07)

## Goal

Every pull request into `develop` or `main` runs lint and tests automatically. A red check blocks the merge, so broken code never reaches staging or production.

## Context

- **PRD:** §7 CI/CD ("tests and lint run on every pull request"), §4 M2 ("CI green").
- **Architecture:** §7 Hosting and deploy ("GitHub Actions: lint and tests on every PR"), §9 Repo layout (`.github/workflows/`).
- **Invariants that apply:** tests never call Gemini or Supabase, so CI needs no secrets; `.env` is never committed, so CI runs without one; each app is self-contained and its CI job runs only when its folder changes; no monorepo tooling; `develop` and `main` change only through pull requests.
- **Depends on:** #3, which added `api/` with ruff and pytest (merged in #21). `api/.python-version` (`3.12`) was added in #3 so that CI uses the same Python version as local development.

## Scope

**In:**

- `.github/workflows/ci.yml`, triggered by pull requests into `develop` and `main`.
- An `api` job that installs `api/` requirements and runs `ruff check .`, `ruff format --check .` and `pytest`, the same commands as in `CLAUDE.md`.
- Each job skips when its folder has not changed, and a skipped job still lets the PR merge.
- The `api` job fails if `api/tests` holds any xfail marker, so unfinished work never merges.
- Turning on the existing ruleset "protect both main and develop" (currently `disabled`) and adding a required status check `api` to it.

**Out:**

- `web/` job: the issue adds it once `web/` exists (v1 frontend ticket).
- `ingest/` job: the ticket that creates `ingest/` adds it, with its required check, the same way as `web/`.
- Allowing merge commits for release PRs from `develop` into `main`: done as a separate commit in the verification PR (see open question 3).
- Deploy workflows (staging and production), Docker image build, eval run, daily uptime check: separate tickets.
- CI on push to `develop` or `main`: the PR run already covers it.
- Testing on several Python versions, dependency update bots, README badge.

## Interface

**Workflow** `.github/workflows/ci.yml`:

```
on:          pull_request into develop or main (opened, synchronize, reopened)
permissions: contents: read

job "api"   (this name is the required check name)
  runs when: the PR changes api/** or .github/workflows/ci.yml
  skipped:   otherwise. A job skipped by a condition counts as passed.
  steps:     Python from api/.python-version
             cd api
             pip install -r requirements.txt -r requirements-dev.txt
             ruff check .
             ruff format --check .
             no xfail marker in tests/ (prints file:line of each one found)
             pytest
```

- The workflow always runs and skips individual jobs. It must not use a workflow-level `paths:` filter: a workflow that never starts leaves its required check at "Expected" forever, which blocks docs-only PRs. The plan picks how the workflow finds the changed folders.
- Renaming the `api` job breaks the required check. A future `ingest` or `web` job must also be added to the ruleset.

**Ruleset** "protect both main and develop" (id 28735987), targets `refs/heads/main` and `refs/heads/develop`. The developer applies these changes in Settings → Rules:

| Setting | Now | After |
| --- | --- | --- |
| Enforcement | disabled | active |
| Restrict deletions | on | on (unchanged) |
| Block force pushes | on | on (unchanged) |
| Require a pull request, 0 approvals | on | on (unchanged): one developer, and the merge is the approval |
| Require status checks | none | `api`; the branch does not need to be up to date |
| Bypass list | empty | empty |

## Data changes

- No database changes, no new env variables, no secrets.
- Repository settings: the ruleset changes in the table above.

## Acceptance criteria

- **AC1:** Given a pull request into `develop` or `main`, when it is opened, reopened or updated with a new push, then the `CI` workflow from `ci.yml` runs on it.
- **AC2:** Given a pull request that changes `api/`, when CI runs on the current `api/` code with no repository secrets and no `api/.env`, then the `api` job installs both requirements files on Python 3.12 (from `api/.python-version`), runs `ruff check .`, `ruff format --check .` and `pytest`, and passes.
- **AC3 (added):** Given a pull request whose `api/` code has a ruff error, a formatting error or a failing test, when CI runs, then the `api` job fails at the step that found the problem.
- **AC4 (added):** Given a pull request that changes nothing under `api/` and does not change `ci.yml` (for example, docs only), when CI runs, then the `api` job is skipped and the pull request can still be merged. Given a pull request that changes only `ci.yml`, the `api` job runs.
- **AC5:** Given the ruleset is active, when anyone, admins included, pushes directly to `develop` or `main`, force-pushes to them or deletes them, then GitHub rejects it. Changes reach these branches only through a pull request.
- **AC6:** Given a pull request into `develop` or `main` whose `api` check is failing or still running, when the developer tries to merge it, then GitHub blocks the merge. Once the check passes (or is skipped), the merge is allowed with no approving review.
- **AC7 (added):** Given `ci.yml`, then it triggers on `pull_request` only (never `pull_request_target`) and its token has only `contents: read`. A pull request from a fork therefore cannot read secrets or write to the repo.
- **AC8:** Given a pull request into `develop` or `main` whose `api/tests` still contain an xfail marker, when CI runs, then the `api` job fails at the "no xfail markers" step, which prints the file and line of each marker.

## Test plan

This ticket is configuration, so each criterion is checked with evidence from real runs instead of a pytest test. The developer runs every scratch branch and PR below and closes it without merging.

| Criterion | Test |
| --- | --- |
| AC1 | Evidence: this PR's Checks tab shows the `CI` run. For `main`, the M0 release PR (`develop` → `main`) shows it. |
| AC2 | Evidence: the run log of this PR's `api` job shows Python 3.12.x and the three commands passing. The repo has no Actions secrets (`gh secret list` is empty). |
| AC3 | Evidence: a scratch PR with three commits pushed one at a time (an unused import, then a badly formatted line, then `assert False` in a test). Each run goes red at the matching step. |
| AC4 | Evidence: a scratch PR that changes only `docs/` shows `api` as skipped and `gh pr view --json mergeStateStatus` returns `CLEAN`. This PR, which changes `ci.yml`, shows `api` running. |
| AC5 | Evidence: `gh api repos/{owner}/{repo}/rules/branches/develop` (and `/main`) lists `deletion`, `non_fast_forward`, `pull_request` and `required_status_checks`, and the ruleset shows `enforcement: active` with no bypass actors. There is no live direct-push test: if the rules were wrong, that test would itself commit to `develop`. |
| AC6 | Evidence: the AC3 scratch PR, while red, returns `mergeStateStatus` = `BLOCKED` and its merge box names the failing `api` check. After the last commit is reverted it returns `CLEAN`. |
| AC7 | Evidence: `grep` of `ci.yml` shows `pull_request:`, no `pull_request_target` and `permissions: contents: read`. |
| AC8 | Evidence: a 4th commit on the AC3 scratch PR adds a test marked `xfail(strict=True)`. The run goes red at the "no xfail markers" step and prints that file and line. |

## Plan

This should take about half a day, so the ticket does not need splitting. It is configuration only: no pytest tests are written, and every criterion is checked with evidence from real runs (see the test plan). Step 1 records that the criteria fail today, which takes the place of the failing-tests step.

0. **Commit the approved spec and plan.**
   - File: `specs/005-ci-lint-tests/spec.md`, with the Status line set to `Tests approved (2026-12-07)` (see open question 5).
   - Commit: `docs(specs): add spec and plan for CI checks` / `Refs #5`

1. **Baseline: the criteria fail today** (AC1, AC5, AC6). No commit: these are read-only checks.
   - `ls .github/workflows` fails because there is no workflow yet (AC1).
   - `gh api repos/{owner}/{repo}/rules/branches/develop` and `/main` both return `[]` because the ruleset is disabled (AC5, AC6).

2. **Add the workflow** (AC1, AC2, AC3, AC4, AC7, AC8). File: `.github/workflows/ci.yml`.
   - **Trigger and token:** `pull_request` with `branches: [develop, main]`, and `permissions: contents: read` at the top of the file (AC1, AC7).
   - **Job `changes`:** finds the changed folders using git alone (AC4).
     - `actions/checkout` with `fetch-depth: 2` checks out the PR's merge commit. That commit's first parent is the tip of the base branch, so `git diff --name-only HEAD^1 HEAD` lists the files the PR changes.
     - The step writes `api=true` to `$GITHUB_OUTPUT` if any path matches `^(api/|\.github/workflows/ci\.yml$)`, and `api=false` otherwise.
     - Rejected alternative: `dorny/paths-filter`. It is a third-party action, and it reads the PR's files through the API, which needs `pull-requests: read`. AC7 rules that permission out.
   - **Job `api`:** `needs: changes` and `if: ${{ !cancelled() && needs.changes.outputs.api != 'false' }}`.
     - If the `changes` job itself fails, its output is empty and `api` still runs. A broken change check therefore never skips the required check without anyone noticing.
     - Steps, with `working-directory: api`: `actions/checkout`, then `actions/setup-python` with `python-version-file: api/.python-version`. After that, one step each for the install, `ruff check .`, `ruff format --check .`, the xfail check and `pytest`, so a failure names its step (AC2, AC3).
   - **xfail check:** `if grep -rn --include='*.py' xfail tests; then echo "::error::Remove xfail markers before merging"; exit 1; fi`. `grep -n` prints the file, line and text of each marker (AC8).
   - **Action versions:** the latest major tag of `actions/checkout` and of `actions/setup-python`, checked when the file is written.
   - **Local checks:**
     - `cd api && ruff check . && ruff format --check . && pytest` passes, and the xfail grep finds nothing.
     - The change check gives `api=false` for commit `94445dd` (docs only) and `api=true` for commit `86413cc` (the spike, which touched `api/`).
   - Commit: `ci(api): run lint and tests on pull requests` / `Refs #5`

3. **Open the PRs** (AC1, AC2, AC4 second half, AC7). No commit: the developer pushes and opens them.
   - Open this PR into `develop` as a draft, with `Closes #5`.
     - The PR changes `ci.yml`, so the `api` job runs (AC4, second half).
     - The run log shows Python 3.12.x and every step passing, and `gh secret list` is empty (AC2).
   - AC1 for `main` is checked on the M0 release PR, not here (see open question 7).
   - Run `grep -nE 'pull_request|permissions|contents' .github/workflows/ci.yml` (AC7).

4. **Turn on the ruleset** (AC5, AC6). No commit: this is a repository setting. Do it after step 3, so the `api` check has reported once and appears in the picker.
   - In Settings → Rules, open "protect both main and develop":
     - Add "Require status checks to pass" with the check `api`. Set its source to GitHub Actions, so no other app can report a check with that name.
     - Leave "Require branches to be up to date" off.
     - Set enforcement to Active. Leave the other rules and the empty bypass list as they are.
   - Evidence:
     - `gh api repos/{owner}/{repo}/rules/branches/develop --jq '[.[].type]'` (and the same for `/main`) lists `deletion`, `non_fast_forward`, `pull_request` and `required_status_checks`.
     - `gh api repos/{owner}/{repo}/rulesets/28735987 --jq '{enforcement, bypass_actors}'` returns `active` and `[]` (AC5).

5. **Scratch PR for the failure paths** (AC3, AC6, AC8). No commit on this branch.
   - Create a scratch branch `test/005-ci-red` from this branch and open a normal (not draft) PR into `develop`: a draft PR reports `DRAFT` instead of `BLOCKED`. Close it without merging, then delete the branch.
   - Claude makes each edit, and the developer commits and pushes it. Each commit undoes the previous break, so the job stops at a different step each time:
     1. Add an unused import to `api/app/main.py`. The job goes red at `ruff check`, and `gh pr view --json mergeStateStatus` returns `BLOCKED`. Check `mergeStateStatus` once while the run is still in progress as well (AC3, AC6).
     2. Remove the import and add a badly formatted line. The job goes red at `ruff format --check` (AC3).
     3. Fix the formatting and add `assert False` to a test. The job goes red at `pytest` (AC3).
     4. Remove the assert and add a test marked `xfail(strict=True)`. The job goes red at the xfail check, which prints the file and line (AC8).
     5. Remove that test. The job goes green and `mergeStateStatus` returns `CLEAN` (AC6).

6. **`/verify-spec 5`**. No commit. After it, mark the PR ready and merge it once it is green.

7. **After merge: the docs-only path** (AC4, first half). No commit on this branch.
   - Open a scratch PR into `develop` that changes one line in `docs/`. It should show `api` as skipped and `mergeStateStatus` = `CLEAN`. Close it without merging.
   - This check cannot run before the merge (see open question 6). Until then, the local check of the change logic in step 2 covers it.

**New dependencies:** none in `api/`. The workflow uses two GitHub actions, `actions/checkout` and `actions/setup-python`.

**New env variables or secrets:** none.

**Skipped:** the pip cache in `setup-python`, since installs take about 30 seconds. Add it if CI gets slow.

## Open questions

None. Resolved with the developer on 2026-12-07:

1. **`ingest/` job:** the ticket that creates `ingest/` adds its job and required check, the same way as `web/`. This issue closes with `api/` only.
2. **Who changes the ruleset:** the developer, in Settings → Rules, following the table in "Interface".
3. **Release merge method:** the repo allowed only squash and rebase merges, so a squash-merged release PR would leave `main` with a commit that `develop` lacks. On 2026-12-07 the developer chose to fix this in the verification PR as a separate commit, with no ticket of its own, because it must land before the M0 release. The ruleset is split into "protect develop" (squash only) and "protect main" (merge commit only), both keeping the required check `api`. Merge commits are allowed in the repository settings, with the PR title as the merge commit message. The merge method for each kind of PR is in the CLAUDE.md Git rules.
4. **"Branch must be up to date":** off. With one contributor a stale branch is rare.
5. **The `Tests approved` gate:** this ticket has no pytest tests to approve, so approving the plan also counts as `Tests approved`. Step 0 commits the spec with that status.
6. **The docs-only path is only checked after merge:** a PR runs the workflow file from its own merge commit, so a docs-only PR gets CI only once `ci.yml` is in `develop`. `/verify-spec` accepts the local check from step 2 for AC4's first half, and step 7 confirms it on a real PR right after the merge.
7. **AC1 for `main`:** a PR from `develop` into `main` is a release, and releases happen only at the end of a milestone, never within a ticket. The M0 release PR provides the evidence, and `/verify-spec` marks it as deferred until then.

## Verification

Checked by hand on 2026-12-07. The `/verify-spec` skill does not exist yet. PR #22 added the workflow, and scratch PR #23 was closed without merging.

| Criterion | Result | Evidence |
| --- | --- | --- |
| AC1 | ✅ `develop`, ⏳ `main` | [Run 47809629980](https://github.com/chedli-marzo/docs-support-assistant/actions/runs/47809629980) is a `pull_request` run on PR #22 into `develop`. For `main`, the evidence is deferred to the M0 release PR (open question 7). |
| AC2 | ✅ | The same run: `Successfully set up CPython (3.12.16)`, and install, ruff check, ruff format, the xfail check and pytest all succeeded. `gh secret list` is empty. |
| AC3 | ✅ | PR #23. `03886e4` failed at Ruff check (``F401 `os` imported but unused``). `7608b0f` failed at Ruff format (`File would be reformatted`). `76482e8` failed at Pytest (`1 failed, 21 passed`). The later steps were skipped each time. |
| AC4 | ✅ | PR #22 changed `ci.yml` and `specs/` but not `api/`, and `api` ran. PR #23 at `35ebe16` changed only `docs/architecture.md`: `changes` passed, `api` was skipped, and `mergeStateStatus` was `CLEAN`. |
| AC5 | ✅ | The rules API lists `deletion`, `non_fast_forward`, `pull_request` and `required_status_checks` for both `develop` and `main`. The ruleset shows `enforcement: active`, `bypass_actors: []`, `current_user_can_bypass: never`, and required check `api` with source GitHub Actions (15368). |
| AC6 | ✅ | PR #23 was `BLOCKED` while the `03886e4` run was in progress and after each red run. At `d04f5fa`, with every step green, it was `CLEAN` with no approving review. |
| AC7 | ✅ | `ci.yml` line 4 is `pull_request:` and lines 7 to 8 are `permissions: contents: read`. There is no `pull_request_target`. |
| AC8 | ✅ | PR #23 at `6306974` failed at "No xfail markers", which printed `tests/test_ask.py:68:@pytest.mark.xfail(strict=True, ...)`. Pytest was skipped. |

**Gaps:** one, AC1 for `main`, which is deferred and accepted (open question 7).

**Deviations from the plan:**

- PR #22 was merged before verification. Its description had no `Closes #5`, and its squash commit (`Chore/005 ci lint tests (#22)`) does not follow Conventional Commits. The follow-up PR with this verification closes #5.
- Step 5 took 6 commits instead of 5. If the 5th commit had undone every change, the PR would have changed no files and `api` would have been skipped, so `d04f5fa` kept a harmless comment in `api/` to get a green run. The 6th commit (`35ebe16`) made the PR docs-only, which replaced step 7's separate PR after the merge.
- Step 4 needed a second try, because the first change to the ruleset was not saved.

**Known limit:** the xfail check matches the text `xfail` anywhere in `api/tests`, test names included. A false match blocks the merge, which is the safe direction. If one ever does, narrow the pattern to `mark.xfail` and `pytest.xfail(`.

## Done when

- [x] Every criterion has its evidence (AC1 for `main` deferred, see open question 7)
- [x] `ruff` and `pytest` pass in CI on this PR
- [x] `/verify-spec` shows no gaps (checked by hand on 2026-12-07; one accepted deferral)
- [ ] PR into `develop` with `Closes #5`
