---
description: Draft a spec for one ticket from a GitHub issue number or pasted ticket text.
argument-hint: "<issue number or ticket text>"
disable-model-invocation: true
---

# /spec: draft a spec for one ticket

Ticket: $ARGUMENTS

## 1. Get the ticket

- If the argument is a number, run `gh issue view <number> --json number,title,body,labels,milestone`.
- If it is text, treat it as the ticket.
- If `gh` fails or nothing was given, ask the developer to paste the ticket, then stop.
- Read the current branch with `git status` (`git branch` is blocked). It must follow `type/NNN-slug` and match the issue number, if there is one. If not, ask the developer to create that branch first, then stop.

## 2. Read the context

- `docs/prd.md` and `docs/architecture.md` (the sections this ticket touches).
- The "Invariants" and "Testing rules" sections of `CLAUDE.md`.
- Existing files in `specs/` that this ticket depends on.

## 3. Write the spec

- Copy `specs/_template.md` to `specs/NNN-slug.md`, with NNN and slug taken from the branch (`spike/003-fastapi-ask` → `specs/003-fastapi-ask.md`).
- If the file already exists, show what you would change and ask before overwriting.
- Set Status to `Draft` and leave the Plan section as it is.
- Every acceptance criterion in the issue becomes at least one Given/When/Then criterion (AC1, AC2, ...).
- Add the edge cases a reviewer would ask about (validation, errors, limits, empty results) and mark them "(added)" so the developer sees what is new.
- Do not invent scope. Anything not in the issue, the PRD or the architecture goes under "Open questions".
- Fill the test plan: one test name per criterion, named after the behaviour.

## 4. Size check

If the spec has more than about 8 criteria, or looks like more than 1 to 2 days of work, propose how to split it into smaller tickets.

## 5. Stop

Show a short summary: the file path, the criteria count, what you added, and the open questions. Ask the developer to approve or change the spec. Do not write code. Do not run any git command that changes the repo; the developer does all git work.
