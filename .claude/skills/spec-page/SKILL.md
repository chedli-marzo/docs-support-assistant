---
description: Update a ticket's plain-language page (docs/spec-pages/NNN-slug.html) after /verify-spec, with what was done and the check results.
argument-hint: "<issue number>"
disable-model-invocation: true
---

# /spec-page: finish the page for one ticket

Issue: $ARGUMENTS

## 1. Find the files

- Open `specs/NNN-*.md` (NNN = the issue number padded to 3 digits) and `docs/spec-pages/NNN-slug.html` with the same NNN-slug.
- No spec: ask the developer to run `/spec NNN` first, then stop.
- No Verification section in the spec: ask the developer to run `/verify-spec NNN` first, then stop.
- No page, because the spec is older than the pages: create it from `docs/spec-pages/_template.html`, filling sections 1 and 2 as `/spec` step 4 describes, then go on.

## 2. Read the spec

All of it: Status, Goal, Scope, Plan (each step, and who did it), Decisions, Verification (results, gaps, deviations), and "Notes for other tickets". The page adds no fact the spec doesn't hold.

## 3. Update the page

- **Header:**
  - The status pill follows the spec's Status line: `status-approved` once verified with no gap, `status-draft` while work or gaps remain, `status-blocked` when blocked.
  - Pull request: its number.
  - The lead stays 3 or 4 sentences: what existed before, what was done, and what it lets the app do now.
- **Section 1:**
  - Keep the picture.
  - Bring the table and the scope boxes in line with what was really done.
  - "Why it matters" names the tickets this one unblocks.
- **Section 2:** keep the terms, and add one if the work brought in a new thing a reader needs, up to 6.
- **Section 3:** one step card per Plan step (merge tiny ones). Each says what really changed or ran, with real names in `<code>`, and who did it (`Developer` or `Claude`).
- **Section 4:**
  - One row per acceptance criterion, with results taken only from the Verification section:
    - `<span class="res pass">Passed</span>`
    - `<span class="res fail">Failed</span>`
    - `<span class="res todo">Not checked yet</span>` for a gap.
  - The tally is `X of Y`: X criteria passed, out of Y criteria. The bar's width is X/Y as a percentage.
  - A gap is never counted as passed.
- **Section 5:**
  - The callout holds the biggest surprise (from the plan's "Checked" notes or the deviations): what it was, why it mattered, and what changed. Delete the callout if nothing surprising happened.
  - The card lists the spec's Decisions, with their date, one sentence each.
- **Section 6:** what comes next, from "Notes for other tickets", the open gaps, and the release (who does what, and when).

Rules:
- Plain words, for a reader who doesn't know the codebase. Real names go in `<code>`.
- Fill every `{{…}}` slot and delete every template comment. `grep -nE '\{\{|<!--' <page>` prints nothing.
- Don't change the design tokens, the CSS or the script. The page stays one self-contained file, with no external fonts, scripts or images.
- No secret, key or real connection string.

## 4. Check

If the `browser-automation` skill is available, load the page. It renders with no console errors, and every section is reachable from the sidebar and the arrow keys.

## 5. Stop

Show the page path, the tally, and what changed since the draft. Ask the developer to approve or change it. The page is committed in the same PR as the ticket's code; the developer does all git work. Do not run any git command that changes the repo.
