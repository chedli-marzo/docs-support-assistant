# Spec 035: `Check pull request titles and descriptions in CI`

**Issue:** #35 · **Milestone:** M2 · **Status:** Tests approved (2026-12-10)

## Goal

Add a required check, `pr-title`, that fails a pull request into `develop` or `main` until its title follows Conventional Commits. For PRs into `develop`, it also fails until the description names the PR's issue. Squash merges copy both into the commit on `develop` (and merge commits into `main`), so every commit there reads `type(scope): subject` and links back to its ticket, without relying on reminders.

## Context

- **PRD:** §7 CI/CD ("tests and lint run on every pull request; merging to develop deploys to staging").
- **Architecture:** §7 Hosting and deploy (GitHub Actions on every PR; `develop` → staging, `main` → production).
- **`CLAUDE.md` → Git rules:**
  - Squash merges into `develop`, merge commits into `main`, and both enforced by the rulesets.
  - "PR titles follow Conventional Commits, because they become the squash or merge commit message."
  - Commit messages end with `Refs #N`.
  - The branch types: feat, fix, chore, spike, docs, test, refactor, hotfix.
- **Repository settings (read 2026-12-10):**
  - Squash and merge commits both take the PR title as their title and the PR body as their message (`PR_TITLE`, `PR_BODY`).
  - "protect develop" allows squash only, "protect main" allows merge commits only, and both require `api` and `ingest`.
- **What happened without a check (from the issue):**
  - 7 squash commits on `develop` have a branch-name title: #21, #22, #24, #25, #29, #30, #33.
  - #32 and #34 were fixed by hand just before merging.
  - #33 landed with no description, so its commit doesn't reference #9 (spec 009, Gaps).
- **Depends on:** #5 (spec 005: `ci.yml`, the rulesets, and the habit of adding a required check once it has reported).
- **Testing rules:** this ticket is configuration, so its criteria are proved with real PR runs and local runs of the same check, as in spec 005.

## Scope

**In:**

- A new workflow, `.github/workflows/pr-title.yml`, with one job, `pr-title`, which is the required check's name.
- The title rule for PRs into `develop` and `main`, and the description rule for PRs into `develop`.
- `pr-title` added as a required check to "protect develop" and "protect main". The developer changes the rulesets.
- `CLAUDE.md` → Git rules: the check and its list of types.
- Also on this branch, outside this ticket's criteria: two workflow changes the developer asked for on 2026-12-10, both already committed:
  - `0eb754b`: a plain-language page for each spec.
  - `df4109c`: one folder per ticket in `specs/`.

  The PR description lists them.

**Out:**

- The commit message field in GitHub's merge dialog. It is filled from the PR title and body, but can still be edited at merge time, and no check can see that edit.
- Commit messages on the PR's own commits. Only the squash or merge commit reaches `develop` and `main`.
- Moving `specs/010-ingest-embeddings.md` into its folder. That happens on `feat/010-ingest-save`, to avoid a conflict with PR 2.
- A PR template. Not asked for.

## Interface

**Workflow** (sketch; the plan sets the exact script):

```yaml
name: PR title
on:
  pull_request:
    branches: [develop, main]
    types: [opened, edited, reopened, synchronize]
permissions: {}
jobs:
  pr-title:
    runs-on: ubuntu-latest
    steps:
      - name: Check title and description
        env:
          TITLE: ${{ github.event.pull_request.title }}
          BODY: ${{ github.event.pull_request.body }}
          BASE: ${{ github.base_ref }}
        run: |
          # reads "$TITLE", "$BODY" and "$BASE" only; no ${{ }} in here
```

**Title rule** (every PR into `develop` or `main`):
- The title is `type: subject` or `type(scope): subject`.
- `type` is one of the types in `CLAUDE.md` (decision 1): feat, fix, chore, spike, docs, test, refactor, hotfix, ci.
- `scope` is lowercase letters, digits and hyphens.
- `subject` is not empty, after one space.

Passes: `feat(ingest): embed chunks with Gemini in batches`, `docs: add PRD to README`, `chore(release): v0.2.0`.
Fails: `Feat/009 ingest run`, `Feat: x`, `feat(): x`, `feat:x`, `feat: ` (empty subject), `feat(Ingest): x`.

**Description rule** (PRs into `develop` only): the description holds `Closes #N`, `Fixes #N` or `Refs #N`, where N is a number, in any letter case. An empty description fails.

**Messages:**
- On failure, the job prints one `::error::` line per broken rule, which also shows in the PR's checks, with the rule and a valid example. For example: `Title must be "type(scope): subject" or "type: subject", with type one of: … Example: feat(ingest): embed chunks`.
- The title and body are never printed as part of a shell command.

## Data changes

- New file: `.github/workflows/pr-title.yml`.
- Repository settings: `pr-title` added to the required status checks of "protect develop" and "protect main".
- `CLAUDE.md` → Git rules: one bullet on the check and its types.
- No env variables, secrets or dependencies.

## Acceptance criteria

- **AC1:** Given a pull request into `develop` or `main`, when it is opened, edited, reopened or gets new commits, then the `pr-title` job runs on it.
- **AC2:** Given a PR whose title is not `type(scope): subject` or `type: subject` with an allowed type, when the check runs, then it fails. When the title is then fixed, with no new commit, the check runs again and passes. Titles with an uppercase type, an empty scope, no space after the colon or an empty subject fail (added).
- **AC3:** Given a PR into `develop` whose description has no `Closes #N`, `Fixes #N` or `Refs #N`, including an empty description, when the check runs, then it fails. Adding one makes it pass with no new commit. The keywords are matched in any letter case (added). Given a PR into `main` with a valid title and no issue reference, then the check passes.
- **AC4:** Given the workflow, then the title and description reach the script only through environment variables, never through `${{ }}` inside `run:`. The workflow has `permissions: {}`, checks out no code, and uses no third-party action (added). A title holding shell syntax, such as `` feat: $(id) `x` ``, is treated as plain text (added).
- **AC5:** Given the rulesets "protect develop" and "protect main", then `pr-title` is one of their required status checks, and a PR whose `pr-title` check fails can't be merged.
- **AC6:** Given `CLAUDE.md` → Git rules, then it mentions the `pr-title` check, and its list of types is the same list the check uses.
- **AC7 (added):** Given a PR whose title or description is edited, then only `pr-title` runs again: `ci.yml`'s `api` and `ingest` jobs don't, because the check lives in its own workflow file (issue notes).
- **AC8 (added):** Given a failing check, then its log and the PR's checks show which rule failed, with a valid example, so the fix needs no lookup.

## Test plan

Like spec 005, each criterion is proved with evidence, because this ticket is configuration. Two kinds:
- **Local:** the workflow's script run with `bash` on a table of sample titles and descriptions, set through the same environment variables. It runs the script itself, not a copy.
- **Real:** runs of this ticket's own PR. Its first PR is the first one the check reads. PRs into `main` are proved on the M2 release PR, since a PR into `main` is opened only at milestone end.

| Criterion | Test |
| --- | --- |
| AC1 | Evidence `pr_title_runs_on_every_event`: this PR's checks list `pr-title` after opening it, after editing its title (no commit), and after a push. For `main`: the M2 release PR shows `pr-title`. |
| AC2 | Evidence `title_rule_table`: the local run accepts the passing titles in Interface and rejects every failing one. Evidence `fixing_title_turns_check_green`: this PR, opened with a branch-name title, shows `pr-title` red, then green after the title is fixed, with the same head commit. |
| AC3 | Evidence `description_rule_table`: the local run rejects an empty description and one with no reference, and accepts `Closes #35`, `fixes #35` and `Refs #35`. With base `main`, it accepts a description with no reference. Evidence `adding_refs_turns_check_green`: this PR, opened with an empty description, goes red and then green after `Refs #35` is added. |
| AC4 | Evidence `inputs_only_through_env`: `grep` shows no `github.event.pull_request.title` or `.body` inside a `run:` block, `permissions: {}`, and no `uses:`. Evidence `shell_syntax_is_text`: the local run with the title `` feat: $(id) `x` `` passes the title rule as text, and runs nothing. |
| AC5 | Evidence `pr_title_is_required`: `gh api repos/{owner}/{repo}/rules/branches/develop` (and `/main`) lists `pr-title` beside `api` and `ingest`. While red, this PR's `mergeStateStatus` is `BLOCKED`. |
| AC6 | Evidence `types_match`: the types in `CLAUDE.md` → Git rules and in `pr-title.yml` are the same list, compared with `grep`. |
| AC7 | Evidence `edit_runs_only_pr_title`: the runs started by a title edit on this PR show `PR title` and no `CI` run. |
| AC8 | Evidence `error_names_the_rule`: the red runs above show the `::error::` line with the rule and an example. |

## Plan

About half a day, so no split is needed. The ticket is configuration, so its "failing test" is a case table, `specs/035-pr-title-check/check_cases.py`, kept in the ticket's folder.
- **What it runs:** the workflow's own script, taken from `pr-title.yml`, against sample titles and descriptions, and it checks the workflow's text.
- **What it covers:** AC2, AC3, AC4, AC6 and AC8, on a laptop and with no network.
- **What it leaves to real runs:** AC1, AC5 and AC7, on this ticket's PR.
- **How it runs:** `python3` with the standard library only. It finds the `run: |` block by its indentation, because the machine has no PyYAML. CI doesn't run it: it is the evidence, re-runnable by anyone.

0. **Commit the approved spec, its page and the plan.**
   - Files: `specs/035-pr-title-check/spec.md`, with Status `Plan approved (<date>)`, and `specs/035-pr-title-check/page.html`.
   - Commit: `docs(specs): add spec and plan for the PR title check` / `Refs #35`

1. **The case table, failing** (AC2, AC3, AC4, AC6, AC8). Stop for approval.
   - File: `specs/035-pr-title-check/check_cases.py`.
   - It reads `.github/workflows/pr-title.yml` and takes the script from its `run: |` block. Each case runs `bash -c <script>` with `TITLE`, `BODY` and `BASE` set, and checks the exit code: `0` passes, `1` fails.
   - **Title cases**, with base `develop` and body `Refs #35` (AC2):
     - Pass: `feat(ingest): embed chunks with Gemini in batches`, `docs: add PRD to README`, `chore(release): v0.2.0`, and `<type>: subject` for each of the 9 types.
     - Fail: `Feat/009 ingest run`, `Feat: x`, `feat(): x`, `feat:x`, `feat: ` (empty subject), `feat(Ingest): x`, `feat(ingest) : x`, `feat!: x`, `build: x` (a type not in the list).
   - **Description cases**, with a valid title (AC3):
     - Base `develop` fails on an empty body, `No issue here`, `Refs #abc` and `Refs#35`.
     - Base `develop` passes on `Closes #35`, `fixes #35`, `REFS #35`, and `Refs #35` on the third line of a longer body.
     - Base `main` passes on an empty body. A bad title fails on `main` too.
   - **Injection** (AC4):
     - A title ``feat: $(touch D/a) `touch D/b` `` and a body `Refs #1 $(touch D/c)`, where `D` is a temporary folder, pass, and create no file.
     - The workflow file has `permissions: {}` and no `uses:`, and its `run:` block holds no `${{`.
   - **Messages** (AC8): each failing case prints a line starting `::error`, naming the rule (`Title must …` or `Description must …`) and holding `Example:`. The output never holds the title or the body: a title that reached `::error` text could also inject workflow commands.
   - **Types** (AC6): the list in the script's `types=` line equals the list after `Types:` in the `CLAUDE.md` line that mentions `pr-title`.
   - Baseline today, read-only:
     - `python3 specs/035-pr-title-check/check_cases.py` exits `1` with `.github/workflows/pr-title.yml not found`.
     - `gh api repos/{owner}/{repo}/rules/branches/develop` (and `/main`) lists only `api` and `ingest` as required checks.
     - `grep -n pr-title CLAUDE.md` finds nothing.
   - The spec's Status becomes `Tests approved (<date>)` in this commit.
   - Commit: `test(specs): add the case table for the PR title check` / `Refs #35`

2. **Add the check, and its types to `CLAUDE.md`** (AC2, AC3, AC4, AC6, AC8). Together, because AC6 asks the two lists to match.
   - File `.github/workflows/pr-title.yml`:
     - `name: PR title`, triggered on `pull_request` with `branches: [develop, main]` and `types: [opened, edited, reopened, synchronize]`.
     - `permissions: {}`, and one job, `pr-title`, on `ubuntu-latest`, with one step and no checkout.
     - The step's `env:` sets `TITLE`, `BODY` and `BASE` from `github.event.pull_request.title`, `.body` and `github.base_ref`, and its `run:` reads only those:

       ```bash
       types='feat|fix|chore|spike|docs|test|refactor|hotfix|ci'
       title_re="^(${types})(\([a-z0-9-]+\))?: [^[:space:]]"
       status=0
       if [[ ! $TITLE =~ $title_re ]]; then
         echo "::error title=PR title::Title must be \"type(scope): subject\" or \"type: subject\", with type one of: ${types//|/, }. Example: feat(ingest): embed chunks"
         status=1
       fi
       if [[ $BASE == develop ]] && ! grep -qiE '(^|[^[:alnum:]_])(closes|fixes|refs) #[0-9]+' <<< "$BODY"; then
         echo "::error title=PR description::Description must name the PR's issue with Closes #N, Fixes #N or Refs #N. Example: Closes #35"
         status=1
       fi
       exit $status
       ```

     - Both rules are always checked, so one run names every problem.
     - `[[ =~ ]]` and the `<<<` here-string treat the values as text, so nothing in them is expanded or run.
     - The pattern avoids `\b` so it behaves the same on GNU grep (the runner) and BSD grep (`check_cases.py` on macOS).
   - `CLAUDE.md` → Git rules, a bullet after the one on the rulesets: "The required check `pr-title` fails a PR into `develop` or `main` whose title isn't `type(scope): subject` or `type: subject`, and a PR into `develop` whose description has no `Closes #N`, `Fixes #N` or `Refs #N`. Types: feat, fix, chore, spike, docs, test, refactor, hotfix, ci."
   - Checks:
     - `python3 specs/035-pr-title-check/check_cases.py` passes every case.
     - `ci.yml` is unchanged, so `api` and `ingest` behave as before.
   - Commit: `ci: check pull request titles and descriptions` / `Refs #35`

3. **Open the PR with GitHub's defaults on purpose** (AC1, AC2, AC3, AC7, AC8, real runs). No commit.
   - The developer pushes and opens the PR into `develop` without changing anything. GitHub then names it `Chore/035 pr title check`, and the description may be empty. Expected: `pr-title` is red, and its log shows both `::error` lines.
   - Fix the title to `ci: check pull request titles and descriptions`, with no new commit. Expected:
     - A new `PR title` run, and no new `CI` run (AC1 edited, AC7).
     - Still red, now for the description only.
   - Set the description, which must start with `Closes #35` and lists the two extra changes on the branch (`0eb754b`, `df4109c`). Expected: green, on the same head commit as the red runs (AC2, AC3).
   - Close the PR and reopen it. Expected: a new `PR title` run (AC1 reopened).
   - Claude reads the runs with `gh run list --workflow pr-title.yml` and `gh pr checks`, and notes each head SHA.

4. **Require `pr-title`** (AC5, decision 3). No commit: these are repository settings.
   - In Settings → Rules, add `pr-title` to the required status checks of "protect develop" and "protect main", with GitHub Actions as its source, as for `api` in spec 005.
   - Evidence:
     - `gh api repos/{owner}/{repo}/rules/branches/develop` (and `/main`) lists `api`, `ingest` and `pr-title`.
     - Set the title back to `Chore/035 pr title check` for a moment: `gh pr view --json mergeStateStatus` returns `BLOCKED`. Restore the title: it returns `CLEAN` again.

5. **Verify, update the page, merge** (all criteria).
   - `/verify-spec 35` fills the Verification section: step 1's table output, step 3's and step 4's runs, and the rules API output.
   - `/spec-page 35` updates `page.html`.
   - Commit: `docs(specs): record verification for spec 035` / `Refs #35`. Its push starts a `PR title` run on new commits (AC1, synchronize).
   - Push it **before** merging. `gh pr view --json title` shows the Conventional Commits title, `git status -sb` shows nothing ahead of origin, and the squash dialog keeps the PR title.

6. **`main`, at the M2 release** (AC1 and AC3 for `main`). No commit in this ticket.
   - The release PR from `develop` to `main` runs `pr-title`. A title such as `chore(release): v0.2.0` with no issue reference passes.
   - Its run is added to this spec's Verification then. Until it is, `/verify-spec` lists it as the one open gap.

**New dependencies:** none. The workflow uses no action, and `check_cases.py` uses Python's standard library. **Env variables:** none.

## Decisions

The developer approved the spec on 2026-12-10 and took every proposal in the draft's open questions.

1. **The types are the 8 branch types plus `ci`:** feat, fix, chore, spike, docs, test, refactor, hotfix and ci. A PR can always use its branch's type, and `ci:` covers workflow changes, as spec 009 did. There is no `revert`; a reverted change is titled `fix: revert …`.
2. **Our own script, no third-party action.** It is about 15 lines of bash with two regular expressions, in the same style as `ci.yml`, with no outside code running with access to the repo. `amannn/action-semantic-pull-request` checks titles only, so the description rule would need a script anyway.
3. **`pr-title` becomes required after its first run on this PR,** as `api` did in spec 005: a check appears in the ruleset's picker only once it has reported.

## Open questions

- None.

## Notes for other tickets

Not part of this ticket. Raise them when drafting these specs.

- **The M2 release PR** (`develop` → `main`): its title must pass, for example `chore(release): v0.2.0`. Its run is AC1's and AC3's evidence for `main`.
- **#10, PR 2, and the docs PR that closes #10:** their titles and descriptions are checked from the moment this merges.

## Verification

Checked on 2026-12-10 by hand, in the session that wrote the code, not by the `/verify-spec` skill. Claude ran the case table, read every run of PR #37 and the rules API, and, with the developer's permission for this once, made the PR edits that produced the red runs. The developer saved the rulesets. `/verify-spec 35` can re-check all of it as an independent reviewer.

- **PR:** #37, head `eb7e8e5`. Every run below is on that commit.
- **Case table:** `python3 specs/035-pr-title-check/check_cases.py` prints `41 of 41 checks as expected` and exits `0`. Before the workflow existed it exited `1` with `pr-title.yml not found`. Against a scratch copy of plan step 2's script, before the tests were approved, it gave 40 of 41: only the `CLAUDE.md` types check failed, since that line came in step 2.
- **Runs of PR #37** (UTC):

  | Time | What happened | `PR title` | `CI` |
  | --- | --- | --- | --- |
  | 12:16:19 | Opened, with a valid title and description | ✅ `48543841787` | ✅ `48543841744` |
  | 12:21:27 | Title set to `Chore/035 pr title check` | ❌ `48544719466`: the Title error only | none |
  | 12:21:52 | Description emptied | ❌ `48544791605`: the Title and Description errors | none |
  | 12:22:15 | Title and description restored, no commit | ✅ `48544857643` | none |
  | 12:22:47 | Closed and reopened | ✅ `48544947840` | ✅ `48544947848` |
  | 12:31:35 | `pr-title` now required; title set to `Chore/035 pr title check` | ❌ `48546485165`; `mergeStateStatus` = `BLOCKED` | none |
  | 12:31:56 | Title restored | ✅ `48546547565`; `mergeStateStatus` = `CLEAN` | none |

  The PR's timeline records the four renames, the close and the reopen. Description edits don't show in the timeline; the runs do.
- **Rulesets:** "protect develop" (saved 12:30:16) and "protect main" (saved 12:30:55) both list `api`, `ingest` and `pr-title` as required checks, each with GitHub Actions (integration 15368) as its source.

| Criterion | Result | Evidence |
| --- | --- | --- |
| AC1 | ⏳ Partly | `pr-title` ran on opened (12:16:19), edited (12:21:27, 12:21:52, 12:22:15, 12:31:35, 12:31:56) and reopened (12:22:47). **Open:** new commits (`synchronize`), shown by this verification commit's push, and a PR into `main`, shown by the M2 release PR. |
| AC2 | ✅ | The table: the 13 passing titles pass, and the 9 failing ones fail with the Title error (uppercase type, empty scope, no space after the colon, empty subject, and the rest). On PR #37, the branch-name title went red (`48544719466`), and fixing it went green with no commit (`48544857643`). |
| AC3 | ✅ | The table: on `develop`, an empty description and 5 bad references fail, and `Closes #35`, `fixes #35`, `REFS #35` and a reference on line 3 pass. On `main`, an empty description passes. On PR #37, the empty description went red (`48544791605`), and restoring `Closes #35` went green with no commit. |
| AC4 | ✅ | The workflow reads `TITLE`, `BODY` and `BASE` from `env:` (lines 21 to 23), with `permissions: {}` (line 11) and no `uses:`. The table checks there is no `${{` inside `run:`. A title holding `$(touch …)` and backticks passed as text and created no file. |
| AC5 | ✅ | The rules API lists `pr-title` for `develop` and `main`. With the check required, the red run left PR #37 `BLOCKED`; once green, it was `CLEAN`. |
| AC6 | ✅ | `CLAUDE.md` → Git rules has the `pr-title` line ending `Types: feat, fix, chore, spike, docs, test, refactor, hotfix, ci.` The table's "types match CLAUDE.md" check compares it with the workflow's `types=` line and decision 1. |
| AC7 | ✅ | The five title and description edits started a `PR title` run each and no `CI` run. `CI` ran only on opened and reopened, which `ci.yml` always reacts to. |
| AC8 | ✅ | Each red run's log shows `##[error]Title must be … Example: feat(ingest): embed chunks` and, when the description was empty, `##[error]Description must name the PR's issue … Example: Closes #35`. Neither line repeats the PR's own text, which the table also checks. |

**Gaps:**

- **AC1, new commits:** pushing this verification commit starts a `synchronize` run. Claude checks it before the merge, and it is recorded with the next gap.
- **AC1, `main`:** the M2 release PR's `pr-title` run, recorded in this spec once the release PR opens.

**Deviations from the plan:**

- **Step 3 order.** The developer opened PR #37 with its final title and description rather than GitHub's defaults. The red runs came from editing the open PR to the defaults and back. This proves the same thing, and it also proves the `edited` trigger.
- **Who made the edits.** The plan gave them to the developer. The developer asked Claude to run them, for this ticket only.
- **The first ruleset save didn't take.** The rules API still showed only `api` and `ingest`, with update times of 2026-12-09. The second save worked, at 12:30.
- **`check_cases.py` takes an optional workflow path.** It was added in step 1, to check the table against a scratch copy of the planned script before approval.
- **Spec 010 moved on this branch.** Scope "Out" left the move to `feat/010-ingest-save`, but the developer committed it here as `059afa6`, a pure rename. Git should follow the rename when PR 2 merges.

## Done when

- [x] All criteria have evidence, except AC1's `synchronize` and `main` runs (Gaps)
- [ ] `/verify-spec` shows no gaps (the `main` part waits for the M2 release PR)
- [x] `/spec-page 35` updates `page.html` with the results
- [ ] PR into `develop` with `Closes #35` (#37, open)
