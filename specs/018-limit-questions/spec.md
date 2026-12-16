# Spec 018: `Limit questions per visitor`

**Issue:** #18 · **Milestone:** M3 · **Status:** Spec approved (2026-12-16)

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

<Filled by /plan-from-spec once the spec is approved: numbered steps, each with the files it touches and the criteria it covers.>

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

## Done when

- [ ] All criteria have passing tests
- [ ] Lint passes
- [ ] `/verify-spec` shows no gaps
- [ ] PR into `develop` with `Closes #18`
