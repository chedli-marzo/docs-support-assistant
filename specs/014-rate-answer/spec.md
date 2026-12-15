# Spec 014: `[Story] Asker rates an answer`

**Issue:** #14 · **Milestone:** M3 · **Status:** Tests approved (2026-12-15)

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

- **Where:** a row under the answer's card, or under the amber "I don't know" message (decision 1). It holds two icon buttons, thumbs up and thumbs down, named "Good answer" and "Bad answer" for screen readers.
- **When:** once the answer has finished. There are no thumbs while it streams. An answer that stopped early never gets them, because it has no row to rate, and that stays true after the next question.
- **Each answer has its own thumbs.** An older answer can still be rated, also while a new one streams.
- **On a click,** the page sends the answer's `question_id` and `1` or `-1`.
  - On `204`, that thumb shows as pressed and the other one doesn't (decision 3).
  - While the rating is being saved, other clicks on that answer's thumbs do nothing.
  - Clicking the other thumb changes the rating. Clicking the pressed one sends nothing (decision 2).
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

About half a day, in one PR into `develop` with `Closes #14`. No split is needed.

**Checked on 2026-12-15,** in a scratch copy of `web/` (without its env files) and throwaway containers. Nothing from it is committed.

- **It works end to end with fakes.** With every step below applied, 103 tests pass (77 today, 26 new), and lint, type check and `next build` are clean. The steps were applied in order, and each one turned exactly the tests it names green.
- **The tests can fail.** 14 deliberate breaks, such as `"1"` accepted as a rating, thumbs under an answer that stopped early, or a thumb pressed before the rating is saved, each made at least one test fail.
- **The migration's two privileges are enough.** Supabase's API is PostgREST, so the real `supabase-js` call was run against PostgREST 16.8 as `service_role`, after `0004`. A rating was saved and then replaced, an unknown id was reported as not found, and the other row didn't change.
- **The page can tell a finished answer from a stopped one.** `useChat` calls `onFinish` with `isError` when the stream held an `error` part or the network failed, so the stream's format doesn't change.
- **It looks right in Chrome 159** at 1024px and 320px. At 320px the error text wraps under the thumbs, and nothing scrolls sideways.

**Files.**

```text
db/migrations/0004_rate_questions.sql    the two privileges                             step 2
web/lib/feedback.ts                      the request check and the handler              steps 1, 3
web/lib/edges.ts                         rateFromEnv, the database write                steps 1, 3
web/app/api/feedback/route.ts            the route                                      steps 1, 3
web/lib/log.ts                           the failure log, moved out of answer.ts        step 3
web/lib/answer.ts                        uses lib/log.ts                                step 3
web/components/rating.tsx                the two thumbs                                 step 4
web/app/page.tsx                         shows them under each finished answer          step 4
web/package.json, web/pnpm-lock.yaml     lucide-react                                   step 4
docs/design-system.md                    icons, the pressed look                        step 4
web/lib/feedback.test.ts (new), web/lib/edges.test.ts, web/app/page.test.tsx            step 1
```

**New dependency:** `lucide-react` `1.90.0` (ISC, no dependency of its own besides React). It isn't the newest: 1.92.0 came out today, and a version that has been out for a few days is safer. **Env variables:** none.

### Steps

0. **Commit this plan.** No code. The spec and its page are committed already. The Status becomes `Plan approved (<date>)`.
   - Create the ticket branch first: the two commits made so far are on local `develop`.
   - Commit: `docs(specs): add the plan for spec 014` / `Refs #14`

1. **Failing tests** (AC1 to AC5). Stop for approval.
   - Typed stubs that throw `not implemented`: `handleFeedback` in `lib/feedback.ts` (with the `Feedback` and `Rate` types), `rateFromEnv` in `lib/edges.ts`, and `POST` in `app/api/feedback/route.ts`. The page needs none.
   - **26 tests marked `test.fails`:**
     - `feedback.test.ts`, 16 tests: AC2 `saves the rating and returns 204`; AC3 `rejects a bad rating with 400 and saves nothing` (11 cases: not JSON, `null`, a list, no id, an id that isn't a UUID, an id with text after it, no rating, `0`, `2`, `"1"`, `true`), `ignores unknown fields in a rating`, `returns 404 when no question has that id`, `returns 500 when the rating can't be saved`, and `returns 500 when a setting is missing`.
     - `edges.test.ts`, 1 test: AC2 and AC3 `writes only the rating, on the question with that id`. It checks the exact request, that only the `id` is read back, that no Gemini variable is needed, and that a refusal keeps the status and code, not the database's text.
     - `page.test.tsx`, 9 tests: the 3 of AC1, the 5 of AC4 and the 1 of AC5, named as in the test plan.
   - **One test beyond the test plan:** `returns 500 when a setting is missing`. The Interface lists that case.
   - No new test passes already, and no existing test is edited. AC6's two tests exist since spec 045 and stay as they are.
   - Expected: `pnpm test` gives 77 passed and 26 expected fails. Lint and type check are clean.
   - Result (2026-12-15): as expected, 77 passed and 26 expected fails. Lint and type check are clean. With the scratch copy's implementation, all 103 tests pass.
   - The spec's Status becomes `Tests approved (<date>)` in this commit.
   - Commit: `test(web): add failing tests for rating an answer` / `Refs #14`

2. **The migration** (AC7). File: `db/migrations/0004_rate_questions.sql`.
   - One transaction: `grant select (id), update (rating) on public.questions to service_role`, where the role exists.
   - Claude runs it twice in a throwaway container after `0001` to `0003`, with Supabase's three roles, and checks what each role can and can't do.
   - The developer applies it to staging, then runs the privilege query. This must come before step 5, or every rating gets `500`.
   - Result in the throwaway container (2026-12-15, Claude), with spec 012's `roles_012.sql` and `0001` to `0003` first:
     - Two runs, both exit 0.
     - `service_role` went from neither privilege to `update` on `rating` and `select` on `id`. It set a rating to `1` and then to `-1` on one row, and got no row back for an unknown id. The other row kept a null rating.
     - `service_role` still can't update `answer` or read `question` (`permission denied for table questions`), and can still insert a question, as `/api/ask` does.
     - `anon` and `authenticated` get `permission denied` for both.
     - It also runs on a plain Postgres, without Supabase's roles.
   - Result on staging (2026-12-15, the developer): applied. The privilege query printed `anon|f|f|f|f`, `authenticated|f|f|f|f` and `service_role|t|t|f|f` (update `rating`, read `id`, update `answer`, read `question`), the same as in the throwaway run.
   - Commit: `feat(db): let the server save a rating` / `Refs #14`

3. **The route** (AC2, AC3). Files: `web/lib/feedback.ts`, `web/lib/edges.ts`, `web/app/api/feedback/route.ts`, `web/lib/log.ts`, `web/lib/answer.ts`.
   - `parseFeedback(body)` is the pure part: it returns the rating, or null for a `400`. `handleFeedback(request, rate)` turns the outcome into `204`, `400`, `404` or `500`.
   - `rateFromEnv()` updates `rating` where `id` matches and reads the `id` back. No row means `404`. It needs only the two Supabase variables, so a Gemini setting can't break ratings. `edgesFromEnv` shares the code that makes the Supabase client.
   - The failure log moves from `answer.ts` to `lib/log.ts`, so both routes hide secrets with the same code. `/api/ask`'s log lines stay the same, and spec 012's tests check them.
   - Removes 17 markers: 16 in `feedback.test.ts`, 1 in `edges.test.ts`. Expected: 94 passed and 9 expected fails.
   - Result (2026-12-15): exactly those 17 tests started passing. `pnpm test` gives 94 passed and 9 expected fails; lint and type check are clean. `answer.test.ts` wasn't edited, so `/api/ask`'s log lines are unchanged.
   - Also tried over HTTP in the scratch copy, on the built app with fake settings: a bad rating gets `400`, an unreachable database and a missing setting get `500`, and no reply or log line holds the key.
   - Commit: `feat(web): add POST /api/feedback` / `Refs #14`

4. **The thumbs** (AC1, AC4, AC5, AC6). Files: `web/components/rating.tsx`, `web/app/page.tsx`, `web/package.json`, `web/pnpm-lock.yaml`, `docs/design-system.md`.
   - `pnpm add -E lucide-react@1.90.0`.
   - `Rating` holds one answer's two buttons (`ghost`, `size="icon"`, 36px), its rating and its error. The buttons are never disabled while saving, because that would take the keyboard's focus away: extra clicks are ignored instead.
   - The page keeps the ids of the answers that ended well, from `onFinish`, and shows `Rating` under those only. It takes `question_id` from the message's metadata, as the contract says.
   - The guide gets a short "Icons" part (the package, the sizes, a name for every icon button, filled when pressed), and says that the success colours are in use.
   - Removes the last 9 markers. Expected: 103 passed, and CI's marker search finds nothing.
   - Result (2026-12-15): `pnpm test` gives 103 passed and no expected fail, and the marker search finds nothing. Lint and type check are clean, and `next build` passes in the scratch copy.
   - `thumbs_in_browser` (AC6) was run here, on this step's files, rather than at step 5 (2026-12-15, Claude). Chrome 159 on the built page, with both routes answered inside the browser, at 1024x700 and 320x568, gave the same result at both sizes:
     - **Keyboard:** Tab reaches the thumb, which shows the 2px `rgb(37, 99, 235)` ring. Space rates, and the focus stays on the thumb.
     - **Screen readers:** the buttons are "Good answer" and "Bad answer", each with its pressed state.
     - **Look:** not pressed, an outline icon in `rgb(71, 85, 105)`. Pressed, a filled icon: `rgb(22, 101, 52)` on `rgb(220, 252, 231)` for up, also under the pointer, and `rgb(220, 38, 38)` on white for down. Each button is 36px square.
     - **A failed rating:** the 14px red text shows, and the earlier thumb stays pressed. At 320px the text wraps under the thumbs.
     - **Width:** the page and the conversation are as wide as the window, so nothing scrolls sideways. No console error.
   - Commit: `feat(web): let the asker rate an answer with thumbs` / `Refs #14`

5. **Check in a browser and on staging** (AC6, AC8). No commit: results go into Verification at step 6.
   - `thumbs_in_browser` (Claude): the built page in Chrome, with both routes answered inside the browser, at 1024px and 320px. It checks the keyboard, the focus ring, the names, the pressed look, the error text and sideways scroll.
   - `rate_on_staging` (the developer, before that day's ingest run), with `pnpm dev`:
     1. ask "How do I copy a workflow from one n8n to another?", then rate the answer up and then down;
     2. ask "What is the capital of Australia?", then rate the "I don't know" down;
     3. send a rating for an id that doesn't exist, with the `curl` command Claude gives, and expect `404`;
     4. run the `select` Claude gives, and expect `-1` on both rows.
   - Result of `rate_on_staging` (2026-12-15, the developer), on step 4's code. The unknown id got `{"error":"This answer wasn't found, so it can't be rated."}` with `404`. The two newest rows:

     | Question | `rating` | Sources | `model` |
     | --- | --- | --- | --- |
     | How do I copy a workflow from one n8n to another? | -1 | 3 | `gemini-3.1-flash-lite` |
     | What is the capital of Australia? | -1 | 0 | null |

     The developer confirmed that the first answer was rated up before it was rated down, and that each thumb showed as pressed. So the second rating replaced the first.

   - **Added on 2026-12-15, after the staging check** (decision 7): `cursor-pointer` on Button, in `web/components/ui/button.tsx`, and a note in the design guide. Tailwind v4 leaves buttons with the arrow cursor.
     - Result (2026-12-15, Claude): in Chrome 159, the cursor is now a hand over Ask and over both thumbs. A disabled Ask (empty question box) keeps the arrow. The hover colours are unchanged. `pnpm test` gives 103 passed; lint and type check are clean.
     - Commit: `feat(web): show the hand cursor over buttons` / `Refs #14`

6. **Verify and open the PR** (all criteria).
   - `/verify-spec 14` fills Verification, then `/spec-page 14` updates the page. Both are committed and pushed before the merge.
   - Commit: `docs(specs): record verification for spec 014` / `Refs #14`
   - PR into `develop`: title `feat(web): let the asker rate an answer`, description with `Closes #14`. It also mentions the `/spec` skill change, which is in the branch's first commit.

| Criterion | Steps |
| --- | --- |
| AC1 | 1, 4 |
| AC2 | 1, 3, 5 |
| AC3 | 1, 3 |
| AC4 | 1, 4 |
| AC5 | 1, 4 |
| AC6 | 4, 5 |
| AC7 | 2 |
| AC8 | 5 |

### Two limits (decision 6)

- **A stream that ends without `finish` and without an error** would still get thumbs, because the AI SDK doesn't report it. Our route always sends one or the other, so this needs the server to be cut off and the connection to close cleanly. A rating may then get a `404`, and the page shows the error text.
- **If a rating request never gets a reply,** that answer's thumbs ignore clicks until the browser gives up on it. The rest of the page isn't affected.

## Open questions

None open. The developer decided the following on 2026-12-15, taking each recommendation, and the spec above uses each decision.

1. **The thumbs show under an "I don't know" too.** The issue says "under each answer", and the row exists. A thumbs down there is the only way an asker can say "the docs do cover this", which helps check the threshold while the index is partial. The other way was to hide them, because a thumbs up on "I don't know" is unclear, and #16's "no source" filter already lists these rows.
2. **A click on the pressed thumb does nothing.** Many sites use it to take the rating back, but the contract has no "not rated" value. Adding one would change architecture §5 for v1 and v2.
3. **A thumb shows as pressed once the rating is saved,** so the page never shows a rating that was lost. The other way was at the click, undone if the save fails. It feels faster, but needs the extra undo step.
4. **The wording:** "Good answer" and "Bad answer" as the buttons' names, and "Your rating wasn't saved. Please try again." when it fails.

Decided with the plan on 2026-12-15:

5. **The icon package is `lucide-react` 1.90.0,** not the 1.92.0 that came out the same day: a version that has been out for a few days is safer.
6. **The two limits at the end of the plan are accepted:** thumbs may show under an answer whose stream was cut off without an error, and a rating request that never gets a reply blocks that answer's thumbs until the browser gives up.

Asked by the developer on 2026-12-15, after the staging check:

7. **The mouse shows a hand over every button,** Ask and the thumbs included. It goes in the shared Button, so the admin pages get it too.

## Notes for other tickets

Not part of this ticket. Raise them when drafting these specs.

- **#16:** `service_role` can read only `questions.id` after `0004`. The admin page still needs `select` on the columns it shows. A thumbs down on a row with no source means the asker disagrees with an "I don't know".
- **#18:** `/api/feedback` has no limit. Each call is one small database write and uses no Gemini quota.
- **#19:** `0004_rate_questions.sql` must be applied to the database production uses before the new route is deployed.
- **v2:** FastAPI's `/v1/feedback` needs the same checks and statuses, so `/api/feedback` can pass its response through.

## Verification

Checked on 2026-12-15 by /verify-spec, on `6616714`. Claude ran the tests, the lint, the type check, the marker search, the migration in a throwaway container, the built route against a throwaway database, the page in a browser and 26 deliberate breaks in a scratch copy. The developer ran what needs staging: applying `0004` with its privilege query (step 2) and `rate_on_staging` (step 5). Those results are taken from the plan's notes and weren't rerun.

- **PR:** not opened yet, and the branch isn't on GitHub yet, so there is no CI run.
- **Files:** `git diff --stat develop...HEAD` lists 18 files: the 14 the Plan names, this spec and its page, `web/components/ui/button.tsx` (decision 7) and `.claude/skills/spec/SKILL.md` (step 6).
- **Tests:** `vitest run --reporter=verbose` in `web/` gives 103 passed: 8 in `ask.test.ts`, 8 in `edges.test.ts`, 16 in `feedback.test.ts`, 37 in `answer.test.ts`, 28 in `page.test.tsx` and 6 in `design-system.test.ts`. No `fails`, `skip`, `only` or `todo` is left. `pnpm lint` and `pnpm typecheck` are clean, and `next build` passes in a copy without an env file. `api/` and `ingest/` aren't touched.
- **No real I/O in tests:** the new tests use a fake `Rate`, a fake `fetch` under the real Supabase client, and a stubbed `fetch` on the page.
- **The tests catch breakage:** each of the 26 breaks made at least one test fail. Among them: any number accepted as a rating, another column changed, the other rows rated, an unknown id answered with `204`, the database's text in the body, thumbs while streaming or on a stopped answer, no thumbs under an "I don't know", and a thumb pressed before the rating is saved.
- **Route against a real database:** the built app with the real Supabase client, PostgREST and Postgres with `0001` to `0004`, all in throwaway containers, called with `curl`. Results are under AC2 and AC3.
- **Real run:** `rate_on_staging`, by the developer. Results are under AC8.

| Criterion | Result | Evidence |
| --- | --- | --- |
| AC1 | ✅ | `thumbs show under a finished answer` (both there, neither pressed, after the answer's text), `thumbs show under an "I don't know"` and `no thumbs while an answer streams or after it stopped early` (none once the text and sources are there but `finish` isn't, none after the `error` part, and still only one pair after the next question) pass. |
| AC2 | ✅ | `saves the rating and returns 204` (`1` and `-1`, empty body) and `writes only the rating, on the question with that id` (one `PATCH` on `id=eq.<id>` whose body is only `rating`, reading back only `id`) pass. **Against a real database:** `1` then `-1` on one question gave `204` twice, and its rating went from null to `1` to `-1`. A hash of its other main columns didn't change, and the other row kept a null rating. |
| AC3 | ✅ | `rejects a bad rating with 400 and saves nothing` (11 cases, the exact body, no save), `ignores unknown fields in a rating`, `returns 404 when no question has that id`, `returns 500 when the rating can't be saved` and `returns 500 when a setting is missing` (the exact body and log line) pass. **Over HTTP:** 13 bad bodies got `400`, and an unknown id got `404`. An unreachable database, a missing key and a refused update got `500`. They logged `feedback: save failed (HTTP 0)`, `feedback: SUPABASE_SECRET_KEY is not set` and `feedback: save failed (HTTP 403, 42501)`: no key and no database text. |
| AC4 | ✅ | `a thumb sends the rating and shows as pressed once saved`, `the other thumb changes the rating`, `a pressed thumb sends nothing`, `clicks are ignored while a rating is being saved` and `each answer keeps its own rating` (the first one rated while the second streams) pass. Each checks the exact requests sent. |
| AC5 | ✅ | `a failed rating shows an error and keeps the earlier rating` passes: a `500`, then no network, then a retry that works. The text goes away, and the question box still works. |
| AC6 | ✅ | `components use token classes only` and `text and button colours meet 4.5:1` pass, and the second covers every pair in the Look table. **`thumbs_in_browser`, rerun today** on the built page in Chrome 159 at 1024x700 and 320x568, with `/api/ask` stubbed and the ratings saved by the real route: Tab reaches each thumb, with a 2px `rgb(37, 99, 235)` ring. Space and Enter rate, and the focus stays. Screen readers get "Good answer" and "Bad answer" with their pressed state. Pressed thumbs are filled: `rgb(22, 101, 52)` on `rgb(220, 252, 231)` for up, `rgb(220, 38, 38)` on white for down, also under the pointer. At 320px the error text wraps under the thumbs, and the page and the conversation are 320px wide. No console error. |
| AC7 | ✅ | **`migration_0004_twice`, rerun today** in `pgvector/pgvector:0.8.2-pg17` with Supabase's three roles, after `0001` to `0003`: two runs, both exit 0. `service_role` goes from neither privilege to both, sets a rating by id, and gets no row for an unknown id. It gets `permission denied` when it updates `answer`, reads `question` or deletes, and it can still insert a question. `anon` and `authenticated` get `permission denied` for all of it. It also runs on a Postgres without these roles. **Staging** (the developer, step 2): the same privileges. |
| AC8 | ✅ | **`rate_on_staging`** (the developer, step 5, 2026-12-15): the n8n question was rated up, then down, and its row holds `-1`. The "I don't know" was rated down, and its row holds `-1`, with no source and a null `model`. An unknown id got `404`. |

**Gaps:** None.

**Deviations from the plan:**

- **`cursor-pointer` on Button** (`web/components/ui/button.tsx`), with a note in the design guide. The developer asked for it after the staging check (decision 7). Seen in Chrome today: a hand over the thumbs, and a disabled Ask takes no pointer events, so it keeps the arrow.
- **One test beyond the test plan:** `returns 500 when a setting is missing` (listed in step 1).
- **The results of steps 4 and 5 were written under those steps,** not kept for this section, and `thumbs_in_browser` first ran at step 4.
- **The branch also changes the `/spec` skill,** which isn't part of this ticket. Step 6 says to mention it in the PR.
- **The first three commits (`52c8db3`, `c676fd6`, `578c20b`) have no `Refs #14` line.** The squash commit takes the PR description, so `develop` still gets `Closes #14`.

## Done when

- [x] All criteria have passing tests or recorded evidence
- [x] Lint and type check pass
- [x] `docs/design-system.md` is updated
- [x] `/verify-spec` shows no gaps
- [ ] PR into `develop` with `Closes #14`
