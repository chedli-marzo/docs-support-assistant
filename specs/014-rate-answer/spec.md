# Spec 014: `[Story] Asker rates an answer`

**Issue:** #14 · **Milestone:** M3 · **Status:** Draft

## Goal

An asker can say whether an answer helped, with a thumbs up or a thumbs down under it. `POST /api/feedback` saves that rating on the answer's `questions` row, so the admin can later find the answers that failed (#16).

## Context

- **PRD:** §4 M3 (ratings are part of v1), §5 in scope (ratings), §7 privacy (no personal data: a rating says nothing about who gave it).
- **Architecture:** §4 `questions.rating` (`1` or `-1`, null until rated), §5 `POST /api/feedback` (request, `204`, `400`, `404`, `500`; rating again overwrites) and the admin page reads ("thumbs down" is `rating = -1`).
- **Invariants that apply:**
  - The API contract is the same in v1 and v2: in v2 this route forwards to FastAPI's `/v1/feedback`.
  - Functional core, imperative shell: checking the request body is a pure function in `web/lib/`, and the route stays thin.
  - Tests never call Gemini or Supabase.
  - UI rules: token classes only, 4.5:1 contrast, no sideways scroll at 320px.
- **Depends on:**
  - #7 (merged): the contract and the `rating` column, with its check on `1` and `-1`. Question ids are UUIDs, so they can't be guessed.
  - #8 (merged): `service_role`, the secret key's role, gets only the privileges each ticket needs. Today it can insert into `questions` but can't read or update it (`0002_match_chunks.sql`).
  - #12 (merged): `start` carries `question_id` in its `messageMetadata`. The row is saved before `finish`. An answer that stopped early has no row.
  - #13 (merged): an "I don't know" has a `question_id` and a saved row too. Spec 013 leaves it to this ticket whether the thumbs show under it.
  - #45 (merged): Button's `ghost` variant and icon sizes. Spec 045 leaves the icon package to this ticket.
- **Used by:** #16 (the "thumbs down" filter).

## Scope

**In:**

- `POST /api/feedback` in `web/`, as architecture §5 defines it.
- Thumbs up and down buttons under each finished answer on the chat page, and what they show once clicked.
- `db/migrations/0004_rate_questions.sql`: the privileges that saving a rating needs. The developer applies it.
- The icon package, `lucide-react`.
- `docs/design-system.md`: the icons, and the look of a pressed thumb.

**Out:**

- Seeing ratings, and the "thumbs down" filter: #16.
- Taking a rating back to "not rated": the contract has no value for it. The asker can switch between up and down.
- A comment or a reason with a rating: not in the PRD.
- Keeping the pressed thumb after a page reload: the conversation itself isn't kept (PRD §6).
- A rate limit on `/api/feedback`: architecture §5 limits `/api/ask` only (#18).
- Forwarding to FastAPI `/v1/feedback`: v2.

## Interface

### `POST /api/feedback`

As in architecture §5, which doesn't change:

```json
{ "question_id": "8f1c2a4e-5b6d-4c3e-9f10-2a3b4c5d6e7f", "rating": 1 }
```

| Status | When | Body |
| --- | --- | --- |
| `204` | The rating is saved. Rating again overwrites it. | none |
| `400` | The body is not a JSON object, `question_id` is missing or not a UUID, or `rating` is not the number `1` or `-1`. | `{ "error": "Send a question_id and a rating of 1 or -1." }` |
| `404` | No question has that id. | `{ "error": "This answer wasn't found, so it can't be rated." }` |
| `500` | Any other failure, such as the database being unreachable or an env variable missing. | `{ "error": "Something went wrong. Please try again." }` |

- `rating` must be a number: `"1"` and `true` are refused. Unknown fields are ignored, as in `/api/ask`.
- The route changes `rating` and nothing else on the row.
- A `500` is logged with the HTTP status and the database's error code when there are any, never with a secret or the database's own text, as in `/api/ask`.

### Chat page

- **Where:** a row under the answer's card, or under the amber "I don't know" message (question 1). It holds two icon buttons, thumbs up and thumbs down, named "Good answer" and "Bad answer" for screen readers.
- **When:** once the answer has finished. There are no thumbs while it streams. An answer that stopped early never gets them, because it has no row to rate, and that stays true after the next question.
- **Each answer has its own thumbs.** An older answer can still be rated, also while a new one streams.
- **On a click,** the page sends the answer's `question_id` and `1` or `-1`.
  - On `204`, that thumb shows as pressed and the other one doesn't (question 3).
  - While the rating is being saved, other clicks on that answer's thumbs do nothing.
  - Clicking the other thumb changes the rating. Clicking the pressed one sends nothing (question 2).
- **On any failure,** the thumbs stay as they were, and the text "Your rating wasn't saved. Please try again." shows next to them. It goes away at the next click. The question box and the other answers aren't affected.
- **Look:**

| State | Icon | Colours |
| --- | --- | --- |
| Not pressed | outline | `muted-foreground` on the page, `accent-foreground` on `accent` under the pointer |
| Thumbs up pressed | filled | `success` on `success-bg` |
| Thumbs down pressed | filled | `destructive` on `card` |
| Error text | none | `destructive` on the page, `text-sm` |

All these pairs are already in the design system's contrast test. The filled icon shows the state without relying on colour, and `aria-pressed` gives it to screen readers.

## Data changes

- **New migration `db/migrations/0004_rate_questions.sql`**, in one transaction and safe to run again. Where the role exists, as in `0002` and `0003`, it grants `service_role`:
  - `update (rating)` on `public.questions`, so the route can't change a question or its answer;
  - `select (id)` on `public.questions`, to find the row and tell a `404` from a `204`.
- **Applied by the developer** to staging with `psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f db/migrations/0004_rate_questions.sql`. The database production uses gets it at the M3 release (#19).
- **Order:** the migration goes in before the new route runs. Without it, every rating gets a `500`. `/api/ask` isn't affected.
- **New package in `web/package.json`:** `lucide-react`, at an exact version chosen in the plan. `components.json` already names it as the icon library.
- **No new** table, column, setting or env variable.

## Acceptance criteria

- **AC1:** Given a finished answer, then a thumbs up and a thumbs down button show under it, neither pressed. Given a finished "I don't know", then they show under it too (added). Given an answer that is still streaming, or one that stopped early, then it has no thumbs, also after the next question (added).
- **AC2:** Given a saved question, when `POST /api/feedback` gets its `question_id` and a rating of `1` or `-1`, then that rating is on its `questions` row, no other column or row changes, and the response is `204` with no body. Given a question already rated, when it is rated again, then the new rating replaces the old one (added, architecture §5).
- **AC3 (added, architecture §5):** Given a body that isn't a JSON object, a missing or malformed `question_id`, or a `rating` other than the numbers `1` and `-1`, then `400` and the database isn't called. Given an id that no question has, then `404`. Given any other failure, then `500`, and neither the body nor the log holds a secret or the database's own text. Every error body is `{ "error": … }`.
- **AC4 (added):** Given a finished answer, when the asker clicks a thumb, then the page sends one request with that answer's `question_id` and `1` or `-1`, and the thumb shows as pressed once the rating is saved. When they click the other thumb, then the new rating is sent and only that thumb is pressed. When they click the pressed thumb, or click again while a rating is being saved, then nothing is sent. Given two answers, then each keeps its own rating.
- **AC5 (added):** Given a rating that fails, with an error status or no network, then "Your rating wasn't saved. Please try again." shows next to the thumbs, and they stay as they were before the click. When the asker clicks again and it works, then the text is gone and the thumb is pressed.
- **AC6 (added, design system):** Given the chat page, then each thumb can be reached and pressed with the keyboard, keeps the focus after a click, shows the focus ring, has a name for screen readers, and shows its pressed state by more than colour. Its colours are tokens with at least 4.5:1. The row fits a 320px screen without sideways scroll.
- **AC7 (added, spec 008):** Given `0004_rate_questions.sql` run twice on a throwaway database that has `0001` to `0003`, then both runs exit 0. `service_role` can update `questions.rating` by id, and can't update another column or read the question text. `anon` and `authenticated` can do neither. The same privileges hold on staging once the developer applies it.
- **AC8 (added):** Given `web/` running locally against staging, when the developer rates an answer up and then down, and rates an "I don't know", then the `questions` rows hold `-1` and the rating given. A request with an id that doesn't exist gets `404`.

## Test plan

Route and `lib/` tests use Vitest with a fake database edge, or a fake `fetch` under the real Supabase client. Page tests use Testing Library and jsdom with `fetch` stubbed. No test calls Gemini or Supabase. Evidence is recorded in Verification.

| Criterion | Test |
| --- | --- |
| AC1 | `thumbs show under a finished answer`; `thumbs show under an "I don't know"`; `no thumbs while an answer streams or after it stopped early` |
| AC2 | `saves the rating and returns 204`; `writes only the rating, on the question with that id`. Evidence: `rate_on_staging` (AC8) shows the second rating replacing the first |
| AC3 | `rejects a bad rating with 400 and saves nothing` (one case per rule); `ignores unknown fields in a rating`; `returns 404 when no question has that id`; `returns 500 when the rating can't be saved` (also checks the body and the log) |
| AC4 | `a thumb sends the rating and shows as pressed once saved`; `the other thumb changes the rating`; `a pressed thumb sends nothing`; `clicks are ignored while a rating is being saved`; `each answer keeps its own rating` |
| AC5 | `a failed rating shows an error and keeps the earlier rating` (an error status, then no network, then a retry that works) |
| AC6 | `components use token classes only` and `text and button colours meet 4.5:1` (from spec 045). Evidence: `thumbs_in_browser` (a browser at 320px and at full width, with both routes stubbed: keyboard, focus, names, pressed look, sideways scroll) |
| AC7 | Evidence: `migration_0004_twice`. A throwaway `pgvector/pgvector:0.8.2-pg17` container with Supabase's three roles, as in spec 013. The privilege queries are run again on staging. |
| AC8 | Evidence: `rate_on_staging`. 2 question embeddings and 1 Gemini answer, before that day's ingest run. |

## Plan

<Filled by /plan-from-spec once the spec is approved: numbered steps, each with the files it touches and the criteria it covers.>

## Open questions

Each has a recommendation, and the spec above is written as if it were accepted.

1. **Do the thumbs show under an "I don't know"?** Recommended: yes. The issue says "under each answer", and the row exists. A thumbs down there is the only way an asker can say "the docs do cover this", which helps check the threshold while the index is partial. The other way is to hide them, because a thumbs up on "I don't know" is unclear, and #16's "no source" filter already lists these rows.
2. **What does a click on the pressed thumb do?** Recommended: nothing. Many sites use it to take the rating back, but the contract has no "not rated" value. Adding one would change architecture §5 for v1 and v2.
3. **When does a thumb show as pressed?** Recommended: once the rating is saved, so the page never shows a rating that was lost. The other way is at the click, undone if the save fails. It feels faster, but needs the extra undo step.
4. **Is the wording right?** "Good answer" and "Bad answer" as the buttons' names, and "Your rating wasn't saved. Please try again." when it fails.

## Notes for other tickets

Not part of this ticket. Raise them when drafting these specs.

- **#16:** `service_role` can read only `questions.id` after `0004`. The admin page still needs `select` on the columns it shows. A thumbs down on a row with no source means the asker disagrees with an "I don't know".
- **#18:** `/api/feedback` has no limit. Each call is one small database write and uses no Gemini quota.
- **#19:** `0004_rate_questions.sql` must be applied to the database production uses before the new route is deployed.
- **v2:** FastAPI's `/v1/feedback` needs the same checks and statuses, so `/api/feedback` can pass its response through.

## Done when

- [ ] All criteria have passing tests or recorded evidence
- [ ] Lint and type check pass
- [ ] `docs/design-system.md` is updated
- [ ] `/verify-spec` shows no gaps
- [ ] PR into `develop` with `Closes #14`
