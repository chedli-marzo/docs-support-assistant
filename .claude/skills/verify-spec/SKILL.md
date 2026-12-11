---
description: Check every acceptance criterion of a finished ticket against a test or evidence, record the results in the spec's Verification section, and list the gaps.
argument-hint: "<issue number>"
disable-model-invocation: true
context: fork
background: false
---

# /verify-spec: check one finished ticket

Issue: $ARGUMENTS

You run as a separate checker. You did not write this code and you don't see the conversation that did: everything comes from the repo, `gh` and the commands you run. Check as a reviewer. Don't take the plan's notes or an earlier Verification section on trust: rerun what you can.

## 1. Find the spec and check it is ready

- Open `specs/NNN-*/spec.md` (NNN = the issue number padded to 3 digits). No spec: report that and stop.
- Status must be `Tests approved`. If not, report that the ticket isn't implemented yet and stop.
- `git status`: the branch must follow `type/NNN-slug` with this NNN. If any file outside `specs/NNN-slug/` is uncommitted, report that and stop: verification runs on committed code.

## 2. Read the context

- The whole spec: Acceptance criteria, Test plan, Plan, Decisions, Delivery (if the ticket ships in several PRs), Done when.
- The "Invariants", "Testing rules" and "Commands" sections of `CLAUDE.md`.
- Every test the Test plan and Plan name, and the code they cover.

## 3. Run the checks

- For each app the Plan touches (`api/`, `ingest/`, `web/`): the test and lint commands from `CLAUDE.md` → Commands, tests in verbose mode. Record the counts.
- No markers left: `grep -rnE 'xfail|test\.fails' <app>/tests` prints nothing.
- No test calls Gemini, Supabase or the network: they use fakes, `dependency_overrides` or mocks.
- Files changed: `git diff --stat develop...HEAD` (or the PR's file list), compared with the files the Plan names.
- PR, if one exists: `gh pr view --json number,title,body,headRefOid,statusCheckRollup`. The title follows Conventional Commits (not the branch name), the body holds `Closes #N`, `headRefOid` is the local `HEAD` (nothing unpushed), and the required checks passed. No PR yet: say so, it is not a gap.

## 4. Check each criterion

For each AC, read the test body, not only its name:

- **✅ Passed:** a test passes and asserts the criterion's Then, or the evidence shows it.
- **❌ Failed:** its test fails, or the evidence contradicts it.
- **⏳ Gap:** no test, a test that doesn't assert the Then, or evidence not gathered yet.

Evidence that needs a secret (`.env`, a database URL, an API key) or that writes to staging or production is the developer's: name the exact command as a gap, owned by the developer. Never read `.env` or print a secret. Read-only checks on public resources (a public URL, `gh`) you may run yourself.

In a ticket delivered in several PRs, criteria planned for a later PR are marked "later PR", not gaps.

## 5. Write the Verification section

Put `## Verification` before "Done when", in the format spec 009 uses:

- First line: `Checked on <date> by /verify-spec.`, and what you ran versus what the developer ran.
- Bullets: **PR** (number, head commit, CI run link and results, or "not opened yet"), **Tests** (counts per app, markers, lint), **Real run** (command and output), when the spec needs one.
- Table: `| Criterion | Result | Evidence |`, one row per AC, naming the tests and what they assert.
- **Gaps:** each one with what is missing, who closes it (Developer or Claude) and how. "None" if none.
- **Deviations from the plan:** files, tests or behaviour that differ from the Plan, with the reason if the spec or the commits give one. "None" if none.

If the section exists, rewrite it, but keep evidence you can't rerun (the developer's real runs, CI links) unless your checks contradict it. Tick a "Done when" box only when the section shows it holds.

Edit nothing else: no code, no tests, no other spec section, no Status line. Don't fix gaps, only list them. Don't run any git command that changes the repo.

## 6. Report

Your final message goes back to the main session, so make it the report: the tally (`X of Y` criteria passed), each gap with who closes it, the deviations, and the next step: close the gaps and run `/verify-spec NNN` again, or, with no gap, `/spec-page NNN`. Suggest the commit: `docs(specs): record spec NNN verification`, then `Refs #N`.
