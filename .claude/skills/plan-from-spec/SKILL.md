---
description: Plan the change for an approved spec, mapping every step to an acceptance criterion.
argument-hint: "<issue number>"
disable-model-invocation: true
---

# /plan-from-spec: plan one approved spec

Issue: $ARGUMENTS

## 1. Find the spec

- Open `specs/NNN-*.md` (NNN = the issue number padded to 3 digits).
- No spec: ask the developer to run `/spec NNN` first, then stop.
- Status still `Draft`: ask the developer to approve the spec first, then stop.

## 2. Read the context

- The spec, the sections of `docs/architecture.md` it cites, and the existing code it touches.
- The "Invariants", "Testing rules" and "Commands" sections of `CLAUDE.md`.

## 3. Write the plan

Fill the spec's "Plan" section with numbered steps. If it is already filled, show what you would change and ask before overwriting.

- Step 1 is the failing tests from the test plan, each marked
  `@pytest.mark.xfail(strict=True, reason="ACn: not implemented")` (TypeScript: `test.fails`).
  A test that passes before implementation stays unmarked: flag it at approval.
- Each later step is one logical change: it implements one or more criteria and removes
  the markers of every test it makes pass (strict mode fails any it misses). Keep together
  what must change together (a dependency and the code that first uses it); never mix
  unrelated changes. The last code step leaves no markers.
- Every step leaves lint and tests passing.
- Each step ends with its suggested commit message: `type(scope): subject`
  (scope = folder: api, web, ingest, specs, ci), then `Refs #N`.
- A step that changes no repo file (GitHub settings, manual checks, /verify-spec)
  says "No commit" and why.
- The approved spec, its draft page (`docs/spec-pages/NNN-slug.html`) and the plan are committed first (`docs(specs): ...`). The
  `Tests approved` status line goes in the failing-tests commit.
- Each step names the files it creates or changes and the criteria it covers (AC1, AC2, ...).
- Every criterion appears in at least one step. A code step that covers no criterion is out of scope: move it to "Open questions".
- List new dependencies and env variables (with their `.env.example` line).

## 4. Size check

If the plan looks like more than 1 to 2 days of work, propose how to split the ticket.

## 5. Stop

Show the steps, the criteria each one covers, each step's commit message, and any new dependencies. Ask the developer to approve or change the plan. Do not write tests or code. Do not run any git command that changes the repo; the developer does all git work.
