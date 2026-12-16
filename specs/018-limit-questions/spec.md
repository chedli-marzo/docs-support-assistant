# Spec 018: `Limit questions per visitor`

**Issue:** #18 · **Milestone:** M3 · **Status:** Tests approved (2026-12-16)

## Goal

One visitor can't use up the day's free Gemini quota. `POST /api/ask` counts each visitor's questions per day and, past the limit, answers "try again later" without calling Gemini.

## Context

- **PRD:** §7 security (a rate limit per visitor to protect the Gemini free quota) and privacy (no personal data stored), §8 risks (strict rate limits are enforced). §4 lists the rate limit under M4; the board has it in M3, before the site goes public (#19).
- **Architecture:** §4 `rate_limits` (one row per hashed IP per window), §5 `POST /api/ask` (`429` with a `Retry-After` header in seconds, Gemini not called), and "Spike results" (free-tier limits, and the open point on a global daily cap).
- **Invariants that apply:**
  - The API contract is the same in v1 and v2, and the eval calls `/api/ask`.
  - Functional core, imperative shell: the window and the decision are pure functions in `web/lib/`. Counting is an edge.
  - Tests never call Gemini or Supabase.
  - Secrets stay server-side, and no personal data is stored.
  - UI rules: token classes only, 4.5:1 contrast, no sideways scroll at 320px.
- **Depends on:**
  - #7 (merged): the `rate_limits` table, with `primary key (ip_hash, window_start)`. Spec 007 leaves the window, the hash key and the cleanup of old rows to this ticket. It notes that a plain SHA-256 of an IPv4 address can be reversed by trying all 4 billion addresses.
  - #8 (merged): `service_role`, the secret key's role, has no privilege on `rate_limits` yet. The ticket that needs one grants it.
  - #12 (merged): the route (`web/lib/answer.ts`). Its note says the check goes before the embedding, as one more edge.
  - #13 and #45 (merged): Alert's `warning` variant and its colours, kept for "try again later".
- **Facts that shape the limit:**
  - Free-tier requests per day, read on 2026-12-07: `gemini-3.8-flash` 20, `gemini-3.1-flash-lite` 500, `gemini-embedding-2` 1,000. The whole project shares them.
  - Gemini's daily quotas reset at midnight Pacific time, which is 08:00 UTC in winter and 07:00 UTC in summer.
  - The M4 eval sends 40 questions through `/api/ask` from one machine, so a limit that can't be raised would block it.
  - Vercel sets `x-forwarded-for` to the client's public IP address and overwrites any value the client sends, to prevent IP spoofing ([Vercel's request headers](https://vercel.com/docs/headers/request-headers), read on 2026-12-16). Run locally, Next.js fills it with the socket's address, but only when the request has none.
- **Used by:** #19 (puts the site in public), the M4 eval, and v2, which keeps the same `429`.

## Scope

**In:**

- The limit check in `POST /api/ask`, after the body is validated and before the question is embedded.
- Identifying a visitor by a keyed hash of their IP address.
- The `429` reply: its text and its `Retry-After` header.
- The chat page showing that reply as a warning.
- `db/migrations/0005_count_question.sql`: the counting function, the privileges it needs and the cleanup of old rows. The developer applies it.
- Two server-only env variables in `web/.env.example`: `RATE_LIMIT_SECRET` and `RATE_LIMIT_PER_DAY`.
- `docs/architecture.md` §4 and §5 (the window, what counts, the `429` body) and `docs/design-system.md` (Alert's `warning` as built).

**Out:**

- A global daily cap, and the fallback answer model: their own ticket, as the architecture's spike results ask. It isn't on the board yet and should be done before #19, because a per-visitor limit doesn't cap the total: 4 visitors can use Flash's 20 answers.
- A limit on `/api/feedback`: architecture §5 limits `/api/ask` only, and a rating uses no Gemini quota.
- Showing how many questions are left: not in the PRD.
- Asker accounts, or any other way to recognise a visitor: PRD §6.
- Setting the new variables in Vercel: #19.

## Interface

### `POST /api/ask`

The request, the stream and the other errors stay as in architecture §5. The order becomes:

1. **Validate the body.** A `400` isn't counted.
2. **Count the question** for this visitor and this day. If counting fails: `500`, and Gemini isn't called.
3. **Over the limit:** `429`. Nothing is embedded or searched, the model isn't called and no `questions` row is saved.
4. **Otherwise,** embed, search and answer as today.

| Status | Header | Body |
| --- | --- | --- |
| `429` | `Retry-After: <seconds until the next day starts>` | `{ "error": "You've reached the limit of 5 questions a day. Please try again in 7 hours." }` |

- The text holds the real limit, and the time left rounded up to whole hours: "in 1 hour", "in 7 hours".
- **What counts:** every valid question, including one that gets "I don't know" and one that then fails with a `502` or `500`. It isn't given back, since it may already have used quota.

### The limit and the day

- **Limit:** `RATE_LIMIT_PER_DAY`, `5` in `.env.example`. With 5, the fifth question is answered and the sixth gets `429`. 5 is a quarter of Flash's 20 answers a day, and equals its 5 requests a minute, so one visitor can't go over that one either.
- **Day:** a fixed window that starts at 08:00 UTC and lasts 24 hours, the same for every visitor. In winter that is when Gemini's quota resets. In summer it is an hour later.

### The visitor

- `ip_hash` is the HMAC-SHA256 of the IP address, keyed with `RATE_LIMIT_SECRET`, as 64 hex characters.
- The IP address is the first value of `x-forwarded-for`. A request without one shares a single count with every other request without one.
- The IP address and the secret are never stored, logged or sent back.

**Known limits,** which the global cap covers:

- People behind one IP address, such as an office or a mobile network, share its 5 questions.
- Someone who changes network, or whose IPv6 address changes, starts a new count.

### Chat page

- The `429` text shows where errors show today, above the question box, in an Alert with the `warning` variant instead of `destructive`. Screen readers announce it at once.
- The conversation stays, and the asker can still type and send. The next send clears the message, as for any error.
- Other errors keep their red look.

## Data changes

- **New migration `db/migrations/0005_count_question.sql`**, in one transaction and safe to run again. It creates `public.count_question(p_ip_hash text, p_window_start timestamptz) returns integer`, which:
  - deletes the rows of earlier windows, so a hash is kept only until the first question of a later day;
  - adds 1 to the visitor's row for this window, or creates it, and returns the new count. It is one upsert, so two questions sent at once are both counted.
- **Privileges,** following `0002`: `security invoker` and an empty `search_path`. `service_role` gets `execute` on the function, and `select`, `insert`, `update` and `delete` on `rate_limits`. `execute` is revoked from `public`, `anon` and `authenticated`.
- **Applied by the developer** to staging with `psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f db/migrations/0005_count_question.sql`. The database production uses gets it at the M3 release (#19).
- **Order:** the migration and both variables go in before the new route runs. Without them, every question gets a `500`.
- **New env variables,** server only, both required:

| Variable | Value | If missing or wrong |
| --- | --- | --- |
| `RATE_LIMIT_SECRET` | a random value, made with `openssl rand -hex 32`, different in each environment | `500`, and the log names the variable |
| `RATE_LIMIT_PER_DAY` | a whole number, 1 or more | `500`, and the log names the variable |

- **No new** table, column, setting or package.

## Acceptance criteria

- **AC1:** Given a limit of 5 and a visitor with 4 questions counted today, when they ask a valid question, then it is counted and answered as before. When they ask one more, then it gets `429`. Given another visitor, then their count isn't affected.
- **AC2:** Given a visitor over the limit, when the next day starts at 08:00 UTC, then their questions are answered again. Given 07:59:59 UTC, then the previous day still applies (added).
- **AC3:** Given a request, then the visitor is identified by the HMAC-SHA256 of their IP address: the same address gives the same 64 hex characters, and another address or another secret gives different ones. The IP address and the secret are in no database call, reply or log. Given a request without `x-forwarded-for`, then it shares one count with the others like it (added).
- **AC4:** Given a visitor over the limit, when they ask, then the response is `429` with `{ "error": … }` naming the limit and the hours left, and `Retry-After` holding the seconds until the next day. Nothing is embedded or searched, the model isn't called and no `questions` row is saved.
- **AC5:** Given a `429`, then the chat page shows its text in the `warning` Alert, announced to screen readers, and the conversation stays. When the asker sends again and it works, then the message is gone. Given any other error, then it keeps the `destructive` look (added).
- **AC6 (added):** Given a body that breaks the rules, then `400` and nothing is counted. Given a count that fails, then `500`, Gemini isn't called, and neither the body nor the log holds a secret, the IP address or the database's own text. Given either variable missing, or `RATE_LIMIT_PER_DAY` not a whole number of 1 or more, then `500`, and the log names the variable without its value.
- **AC7 (added, specs 007 and 008):** Given `0005_count_question.sql` run twice on a throwaway database that has `0001` to `0004`, then both runs exit 0. As `service_role`, 20 calls at once for one visitor and window return 1 to 20 with no repeat, and a call for a later window deletes the earlier rows. `anon` and `authenticated` can neither call the function nor read `rate_limits`. The same privileges hold on staging once the developer applies it.
- **AC8 (added):** Given `web/` running locally against staging with `RATE_LIMIT_PER_DAY=2`, when a visitor with no question counted that day asks 3, then the first two are answered and the third shows the warning. `rate_limits` then holds one row for the visitor, with a count of 3 and a 64-character hash, and `questions` has two new rows.

## Test plan

Route and `lib/` tests use Vitest with fake edges and a fixed clock, or a fake `fetch` under the real Supabase client. Page tests use Testing Library and jsdom with `fetch` stubbed. No test calls Gemini or Supabase. Evidence is recorded in Verification.

| Criterion | Test |
| --- | --- |
| AC1 | `answers the last question within the limit and refuses the next`; `counts each visitor on their own`; `counts a question through count_question` |
| AC2 | `the day starts at 08:00 UTC` (just before, at and just after the start) |
| AC3 | `identifies a visitor by a keyed hash of their IP address`; `uses the first address in x-forwarded-for`; `requests without an IP address share one count` |
| AC4 | `returns 429 over the limit and calls nothing else`; `says how many hours are left` (one hour, several hours) |
| AC5 | `chat page shows the limit as a warning`; `chat page shows other errors in red` |
| AC6 | `a rejected body is not counted`; `returns 500 when the count fails` (also checks the body and the log); `refuses a missing or malformed limit setting by name` |
| AC7 | Evidence: `migration_0005_twice`. A throwaway `pgvector/pgvector:0.8.2-pg17` container with Supabase's three roles, as in spec 014. The privilege queries are run again on staging. |
| AC8 | Evidence: `limit_on_staging`. 2 question embeddings and at most 2 Gemini answers, before that day's ingest run. |

## Plan

About half a day to a day, in one PR into `develop` with `Closes #18`. No split is needed.

**Checked on 2026-12-16,** in a scratch copy of `web/` (without its env files) and throwaway containers. Nothing from it is committed.

- **It works with fakes.** With every step below applied, 118 tests pass (103 today, 15 new), and lint, type check and `next build` are clean. The steps were applied in order, and each one turned exactly the tests it names green.
- **The tests can fail.** 17 deliberate breaks, such as refusing the 5th question, storing the raw IP address, starting the day at midnight UTC or showing every error in amber, each made at least one test fail.
- **The migration counts correctly.** After `0001` to `0004`, two runs both exit 0. 20 calls at once returned 1 to 20 with no repeat, and 5,000 rows of the day before were deleted. It also runs on a plain Postgres, without Supabase's roles.
- **The real client works.** The built app ran against PostgREST, which is Supabase's API, as `service_role`. A visitor already at 5 got `429`, the text and `Retry-After`, their row went to 6, and no `questions` row was saved. A bad body got `400` and wasn't counted.
- **The page can tell a `429` from other errors.** The AI SDK's error carries the HTTP status, so the contract needs no extra field.
- **It looks right in Chrome** at 1024px and 320px: `rgb(146, 64, 14)` on `rgb(254, 243, 199)`, the design system's warning pair. Nothing scrolls sideways.

**Files.**

```text
db/migrations/0005_count_question.sql    the counting function and its privileges       step 2
web/lib/limit.ts                         the day, the IP address, the hash, the text    steps 1, 3
web/lib/answer.ts                        the check, before the embedding                steps 1, 3
web/lib/edges.ts                         count_question and the two settings            steps 1, 3
web/.env.example                         the two variables                              step 3
docs/architecture.md                     the window, what counts, the 429 body          step 3
web/lib/chat.ts                          tells the limit from other errors              step 4
web/app/page.tsx                         shows it as a warning                          step 4
docs/design-system.md                    Alert's warning for the limit                  step 4
web/lib/limit.test.ts (new), web/lib/answer.test.ts, web/lib/edges.test.ts, web/app/page.test.tsx    step 1
```

**New dependencies:** none. The hash uses Node's own `node:crypto`.

**New env variables,** in `web/.env.example` (step 3):

```text
# The limit on questions per visitor and day. Server only.
# The secret hides visitors' IP addresses: make one per environment with `openssl rand -hex 32`. A new one restarts every count.
RATE_LIMIT_SECRET=
# Raise it for local work or the eval.
RATE_LIMIT_PER_DAY=5
```

### Steps

0. **Commit this plan.** No code. The spec and its page are committed already. The Status becomes `Plan approved (<date>)`.
   - Commit: `docs(specs): add the plan for spec 018` / `Refs #18`

1. **Failing tests** (AC1 to AC6). Stop for approval.
   - Typed stubs that throw `not implemented`: `dayOf`, `clientIp`, `hashIp` and `limitText` in `lib/limit.ts`, and `count` in `edgesFromEnv`. `Edges` gets `limit` and `count`. Nothing calls them yet, so the app behaves as today and needs no new variable.
   - **14 tests marked `test.fails`:**
     - `limit.test.ts`, 4 tests: AC2 `the day starts at 08:00 UTC`; AC3 `identifies a visitor by a keyed hash of their IP address` (against a value made with `openssl`) and `uses the first address in x-forwarded-for`; AC4 `says how many hours are left`.
     - `answer.test.ts`, 7 tests: AC1 `answers the last question within the limit and refuses the next` and `counts each visitor on their own`; AC2 `a refused visitor is answered again once the next day starts`; AC3 `requests without an IP address share one count`; AC4 `returns 429 over the limit and calls nothing else`; AC6 `a rejected body is not counted` and `returns 500 when the count fails`.
     - `edges.test.ts`, 2 tests: AC1 and AC3 `counts a question through count_question` (the request holds the hash and never the IP address); AC6 `refuses a missing or malformed limit setting by name` (also through the route: `500`, and the log names the variable).
     - `page.test.tsx`, 1 test: AC5 `chat page shows the limit as a warning`.
   - **1 test unmarked, because it passes already:** AC5 `chat page shows other errors in red`. It keeps step 4 from turning every error amber.
   - **One test beyond the test plan:** `a refused visitor is answered again once the next day starts`. It checks AC2 through the route, not only the date calculation.
   - No existing test changes. Two helpers do: `fakeEdges` gets a limit and a count, and the fake settings get the two variables.
   - Expected: `pnpm test` gives 104 passed and 14 expected fails. Lint and type check are clean.
   - Result (2026-12-16): as expected, 104 passed and 14 expected fails. Lint and type check are clean. With the scratch copy's implementation, all 118 tests pass.
   - The spec's Status becomes `Tests approved (<date>)` in this commit.
   - Commit: `test(web): add failing tests for the question limit` / `Refs #18`

2. **The migration** (AC7). File: `db/migrations/0005_count_question.sql`.
   - `count_question` deletes the rows of earlier windows, then adds 1 with one upsert and returns the new count. The grants and revokes follow `0002`.
   - Claude runs `migration_0005_twice` in a throwaway container and records the result here: two runs, 20 calls at once, the cleanup, and what each role can and can't do.
   - The developer applies it to staging, then runs the privilege query Claude gives.
   - Result in the throwaway container (2026-12-16, Claude), with spec 012's `roles_012.sql` and `0001` to `0004` first:
     - Two runs, both exit 0.
     - With 5,000 rows of the day before in the table, 20 calls at once as `service_role` returned 1 to 20 with no repeat. One row was left, with a count of 20.
     - Another visitor started at 1. The first call of the next day returned 1 and deleted both rows of the earlier day.
     - `service_role` can call the function, and select, insert, update and delete on `rate_limits`. `anon` and `authenticated` can do none of it: `permission denied` for the function and for the table.
     - It also runs on a plain Postgres, without Supabase's roles.
   - Result on staging (2026-12-16, the developer): applied. The privilege query printed `anon|f|f|f|f|f`, `authenticated|f|f|f|f|f` and `service_role|t|t|t|t|t` (call the function, then select, insert, update and delete on `rate_limits`), the same as in the throwaway run.
   - Commit: `feat(db): count questions per visitor and day` / `Refs #18`

3. **The limit in the route** (AC1 to AC4, AC6). Files: `web/lib/limit.ts`, `web/lib/edges.ts`, `web/lib/answer.ts`, `web/.env.example`, `docs/architecture.md`.
   - **Before running the app,** the developer applies step 2 to staging and adds both variables to `web/.env.local`. Without them, every question gets a `500`. A value such as `RATE_LIMIT_PER_DAY=1000` keeps local work going.
   - `limit.ts` is the pure part. The secret and the hashing stay in `edges.ts`, so `answer.ts` never sees the secret and the database never sees the IP address.
   - `handleAsk` counts after the body check and before the embedding. Ratings don't need the new variables.
   - Architecture §4 says what a window is and when old rows go. §5 gets the `429` body, what counts and when the day starts, and the revision history gets a line.
   - Removes 13 markers: 4 in `limit.test.ts`, 7 in `answer.test.ts`, 2 in `edges.test.ts`. Expected: 117 passed and 1 expected fail.
   - Result (2026-12-16): as expected, 117 passed and 1 expected fail. Lint and type check are clean. The code is the scratch copy's, so the plan's HTTP check against PostgREST applies to it.
   - Commit: `feat(web): limit questions per visitor and day` / `Refs #18`

4. **The warning on the chat page** (AC5). Files: `web/lib/chat.ts`, `web/app/page.tsx`, `docs/design-system.md`.
   - `isOverLimit(error)` is true for a `429`. The page's Alert then takes the `warning` variant, and keeps its `alert` role.
   - The guide's Alert row says that the limit uses `warning`.
   - Removes the last marker. Expected: 118 passed, and CI's marker search finds nothing.
   - Result (2026-12-16): as expected, 118 passed, and the marker search finds nothing. Lint and type check are clean.
   - Commit: `feat(web): show the question limit as a warning` / `Refs #18`

5. **Check on staging** (AC8). No commit: results go into Verification at step 6.
   - `limit_on_staging` (the developer, before that day's ingest run), with `pnpm dev` and `RATE_LIMIT_PER_DAY=2`:
     1. if a question was already asked that day, set a new `RATE_LIMIT_SECRET` first: it starts a new count, with nothing to delete;
     2. ask 3 questions, and expect two answers and then the amber message;
     3. run the `select` Claude gives, and expect one row with a count of 3 and a 64-character hash, and two new `questions` rows.
   - Claude checks the page again in Chrome at 1024px and 320px, on the final code.
   - Result of the Chrome check (2026-12-16, Claude), on step 4's files. The built app ran with a throwaway database whose count was already at 5, so nothing called Gemini:
     - **The limit,** at 1024x700 and 320x568: the `429` text in `rgb(146, 64, 14)` on `rgb(254, 243, 199)`, in an element with the `alert` role. The question box stays usable, and nothing scrolls sideways.
     - **Another failure,** with the database's API stopped: "Something went wrong. Please try again." in `rgb(220, 38, 38)` on white, in place of the amber message. The focus stays in the question box. The log says `ask: count failed (HTTP 0)`, with no secret and no IP address.
     - The two refused questions were counted too, from 5 to 7, and no `questions` row was saved.
   - Result of `limit_on_staging` (2026-12-16, the developer), on step 4's code with `RATE_LIMIT_PER_DAY=2`:
     - `rate_limits` holds one row, with a 64-character hash, a count of 3 and the window `2026-12-16 08:00:00+00`.
     - `questions` has two new rows, and none for the third question:

       | Question | `model` | Saved at (UTC) |
       | --- | --- | --- |
       | How do I copy a workflow from one n8n to another? | `gemini-3.1-flash-lite` | 10:42:25 |
       | What is the capital of Australia? | null | 10:42:32 |

     - The third question showed the amber message, "You've reached the limit of 2 questions a day. Please try again in 22 hours." (confirmed by the developer).

6. **Verify and open the PR** (all criteria).
   - `/verify-spec 18` fills Verification, then `/spec-page 18` updates the page. Both are committed and pushed before the merge.
   - Commit: `docs(specs): record verification for spec 018` / `Refs #18`
   - PR into `develop`: title `feat(web): limit questions per visitor`, description with `Closes #18`.

| Criterion | Steps |
| --- | --- |
| AC1 | 1, 3 |
| AC2 | 1, 3 |
| AC3 | 1, 3 |
| AC4 | 1, 3 |
| AC5 | 1, 4, 5 |
| AC6 | 1, 3 |
| AC7 | 2 |
| AC8 | 5 |

## Open questions

None open. The developer decided the following on 2026-12-16, and the spec above uses each decision.

1. **5 questions per visitor per day.**
2. **The global daily cap stays out of this ticket.** It gets its own ticket with the fallback model, before #19.
3. **The IP address is hashed with a secret** (HMAC), in a new server-only env variable.
4. **The limit's value is the env variable `RATE_LIMIT_PER_DAY`,** so a local run or the eval can raise it while the public site stays at 5. A constant in the code would block the 40-question eval. A column in `settings` would apply to staging and production alike while they share a database.
5. **The day starts at 08:00 UTC,** so a visitor's count and Gemini's quota restart together in winter, and an hour apart in summer. With midnight UTC, a visitor could ask 10 questions within one Gemini day.
6. **A question that fails on our side counts.** Giving it back needs a second database write, and the failed call may have used quota. The cost: a visitor can lose one of their 5 to an outage.
7. **The wording:** "You've reached the limit of 5 questions a day. Please try again in 7 hours."

## Notes for other tickets

Not part of this ticket. Raise them when drafting these specs.

- **The fallback and global cap ticket (not created yet):** count answers across all visitors, since this limit doesn't cap the total.
- **#19:** set `RATE_LIMIT_SECRET` (a different one per environment) and `RATE_LIMIT_PER_DAY` in Vercel, and apply `0005_count_question.sql` to the database production uses before the new route is deployed. Check there that two different networks get two different hashes.
- **M4 eval:** run it against a server whose `RATE_LIMIT_PER_DAY` is above 40.
- **v2:** keep this check in Next.js, before the question is forwarded. FastAPI would only see the address of Vercel's servers.

## Verification

Checked on 2026-12-16 by /verify-spec, on `7622b72`. Claude ran the tests, the lint, the type check, the marker search, the migration in a throwaway container, the built app against a throwaway database (with `curl` and in a browser) and 18 deliberate breaks in a scratch copy. The developer ran what needs staging: applying `0005` with its privilege query (step 2) and `limit_on_staging` (step 5). Those results are taken from the plan's notes and weren't rerun.

- **PR:** not opened yet, and the branch isn't on GitHub yet, so there is no CI run.
- **Files:** `git diff --stat develop...HEAD` lists 15 files: the 13 the Plan names, this spec and its page. No package changed.
- **Tests:** `vitest run --reporter=verbose` in `web/` gives 118 passed: 4 in `limit.test.ts`, 8 in `ask.test.ts`, 10 in `edges.test.ts`, 16 in `feedback.test.ts`, 44 in `answer.test.ts`, 30 in `page.test.tsx` and 6 in `design-system.test.ts`. No `fails`, `skip`, `only` or `todo` is left. `pnpm lint` and `pnpm typecheck` are clean, and `next build` passes in a copy without an env file. `api/` and `ingest/` aren't touched.
- **No real I/O in tests:** they use fake edges, a fake `fetch` under the real Supabase client, and a stubbed `fetch` on the page. All 118 also pass with outbound network blocked.
- **The tests catch breakage:** each of the 18 breaks made at least one test fail. Among them: the 5th question refused, the 6th allowed, the raw IP address sent to the database, a hash without the secret, a day starting at midnight UTC, the embedding before the count, no `Retry-After`, a failed count ignored, the setting's value in the log, and every error in amber.
- **Built app against a real database:** `next start` with the real Supabase client, PostgREST 16.8 and Postgres with `0001` to `0005`, all local, with `RATE_LIMIT_PER_DAY=2`. Gemini's embedding was faked and no chunk was stored, so every answer was "I don't know" and no quota was used. Results are under AC1 and AC3 to AC6.
- **Real run:** `limit_on_staging`, by the developer. Results are under AC8.

| Criterion | Result | Evidence |
| --- | --- | --- |
| AC1 | ✅ | `answers the last question within the limit and refuses the next` (from 4: `200` and a saved row, then `429` and no new row), `counts each visitor on their own` and `counts a question through count_question` (the exact request, and the count it returns) pass. **Over HTTP,** with a limit of 2: `200`, `200`, `429`, and another address still got `200`. |
| AC2 | ✅ | `the day starts at 08:00 UTC` (07:59:59, 08:00:00, 08:00:01, midnight, and part of a second before the start) and `a refused visitor is answered again once the next day starts` (through the route: `429` at 07:59:59, `200` at 08:00:00) pass. |
| AC3 | ✅ | `identifies a visitor by a keyed hash of their IP address` (against a value made with `openssl`, then another address and another secret), `uses the first address in x-forwarded-for`, `requests without an IP address share one count` and `counts a question through count_question` (the request holds the hash, and its error doesn't hold the address) pass. **Over HTTP:** the stored hash has 64 characters and starts with the same 23 as `openssl`'s. Neither the address nor the secret was in the replies, the app's log or the logged database calls. |
| AC4 | ✅ | `returns 429 over the limit and calls nothing else` (the exact body, `Retry-After` of 77,400 at 10:30 UTC, and no embedding, search, threshold, model or save) and `says how many hours are left` (7 hours, 1 hour, rounded up) pass. **Over HTTP:** `429`, `Retry-After: 76118` and "in 22 hours". The database got only the `count_question` call, Gemini got none, and no `questions` row was saved. |
| AC5 | ✅ | `chat page shows the limit as a warning` (the text in the `warning` Alert with `role="alert"`, the earlier answer still there, and the message gone after a send that works) and `chat page shows other errors in red` (a `502`, and an answer that stopped early) pass. **In Chromium, rerun today** at 1024x700 and 320x568: 2 answers, then the limit's text in `rgb(146, 64, 14)` on `rgb(254, 243, 199)`. Both answers stay, the question box keeps the focus and stays usable, and nothing scrolls sideways. With the database's API stopped, "Something went wrong. Please try again." shows in `rgb(220, 38, 38)` on white. |
| AC6 | ✅ | `a rejected body is not counted` (6 bad bodies), `returns 500 when the count fails` (the exact body and log line, no embedding, no model call) and `refuses a missing or malformed limit setting by name` (each variable missing, 6 malformed limits, and the route's `500` and log line) pass. **Over HTTP:** a blank question got `400` with no database call. With the database's API stopped: `500`, and the log says only `ask: count failed (HTTP 502)`. Each variable missing, and a limit of `0` or `2.5`, gave `500` and a log line with the variable's name and no value. |
| AC7 | ✅ | **`migration_0005_twice`, rerun today** in `pgvector/pgvector:0.8.2-pg17` with Supabase's three roles, after `0001` to `0004`: two runs, both exit 0. With 5,000 rows of the day before, 20 calls at once as `service_role` returned 1 to 20 with no repeat, and left one row. Another visitor started at 1, and the next day's first call returned 1 and deleted the earlier rows. `anon` and `authenticated` get `permission denied` for the function and the table. It also runs on a Postgres without these roles. **Staging** (the developer, step 2): the same privileges. |
| AC8 | ✅ | **`limit_on_staging`** (the developer, step 5, 2026-12-16): one `rate_limits` row with a count of 3 and a 64-character hash, and two new `questions` rows, none for the third question. The third question showed the amber message, as the developer confirmed the same day. The same three questions on the local database showed it too (AC5). |

**Gaps:** none. The first check left AC8 open, because what the page showed on staging wasn't recorded yet. The developer confirmed it on 2026-12-16.

**Deviations from the plan:**

- **One test beyond the test plan:** `a refused visitor is answered again once the next day starts` (listed in step 1).
- **The results of step 5 were written under that step,** not kept for this section. They aren't committed yet, and go in with this section.
- **The first commit (`a5d6573`) has no `Refs #18` line.** The squash commit takes the PR description, so `develop` still gets `Closes #18`.

## Done when

- [x] All criteria have passing tests
- [x] Lint passes
- [x] `/verify-spec` shows no gaps
- [ ] PR into `develop` with `Closes #18`
