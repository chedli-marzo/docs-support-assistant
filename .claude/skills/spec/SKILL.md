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
- Existing specs in `specs/` (`specs/NNN-slug/spec.md`) that this ticket depends on.

## 3. Write the spec

- Copy the folder `specs/_template/` to `specs/NNN-slug/`, with NNN and slug taken from the branch (`spike/003-fastapi-ask` → `specs/003-fastapi-ask/`). It holds `spec.md` and `page.html`, and any other file the ticket's spec needs goes there too.
- If the folder already exists, show what you would change and ask before overwriting.
- In `spec.md`, set Status to `Draft` and leave the Plan section as it is.
- Every acceptance criterion in the issue becomes at least one Given/When/Then criterion (AC1, AC2, ...).
- Add the edge cases a reviewer would ask about (validation, errors, limits, empty results) and mark them "(added)" so the developer sees what is new.
- Do not invent scope. Anything not in the issue, the PRD or the architecture goes under "Open questions".
- Fill the test plan: one test name per criterion, named after the behaviour.

## 4. Draft the page

Fill `specs/NNN-slug/page.html`, copied with the folder in step 3. The page explains the spec to a reader who doesn't know the codebase. The spec stays the source of truth: the page adds no fact the spec doesn't hold.

- **Header:** `status-draft` pill reading `Draft · <date>`. The title says what the ticket does, verb first. The lead (3 or 4 sentences): what exists today, naming the file or ticket, what this ticket adds, and what it lets the app do. Pull request: "not opened yet".
- **Section 1, the big picture:**
  - Explain the goal with an everyday analogy, drawn as 2 to 4 stations: simple inline SVG shapes, `lock` for checks and limits, `data` for data and results.
  - Add a table of the tables, files, endpoints or env variables the ticket touches.
  - "Why it matters" names the tickets this one unblocks.
  - The scope boxes come from Scope In and Out.
- **Section 2, words to know:** 4 to 6 terms. Each names the real file, column or command, then gives a "Like …" comparison.
- **Section 3, what we did:** one step card saying the plan comes with `/plan-from-spec`, and that `/spec-page` fills this section once the work is done.
- **Section 4, how we checked:**
  - The tally reads `0 of N`, with the bar at `0%`.
  - One row per criterion: the criterion in plain words, and "Planned: " plus its test or evidence from the test plan, with `<span class="res todo">Not checked yet</span>`.
- **Section 5:** delete the surprise callout. The card is titled "Open questions" and lists them, or says "None".
- **Section 6:** "For later tickets" comes from "Notes for other tickets", if any. The other card says what happens after this ticket, such as its PR or the next milestone.

Rules:
- Fill every `{{…}}` slot, repeat the blocks marked "repeat", and delete every template comment. `grep -nE '\{\{|<!--' specs/NNN-slug/page.html` prints nothing.
- Don't change the design tokens, the CSS or the script. The page stays one self-contained file, with no external fonts, scripts or images.
- No secret, key or real connection string, even in an example.

## 5. Size check

If the spec has more than about 8 criteria, or looks like more than 1 to 2 days of work, propose how to split it into smaller tickets.

## 6. Open the page and stop

Once both files are written and the `grep` in step 4 prints nothing, run `open specs/NNN-slug/page.html`, so the developer can read the page in the browser. If it fails, give the path instead.

Then show a short summary: the folder and its two files, the criteria count, what you added, and the open questions. Ask the developer to approve or change the spec and the page. Do not write code. Do not run any git command that changes the repo; the developer does all git work.
