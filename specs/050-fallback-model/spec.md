# Spec 050: `Add a fallback answer model and a daily cap for all visitors`

**Issue:** #50 · **Milestone:** M3 · **Status:** Tests approved (2026-12-16); plan change approved (decisions 1, 3, 4 and 6, 2026-12-16)

## Goal

The asker still gets an answer when the main Gemini model fails or has no free quota left, because a second model takes over. All visitors together can't use up the day's quota either: past a daily total, `POST /api/ask` answers "try again later" without calling Gemini.

## Context

- **PRD:** §3 metrics (first word in under 3 s for 95% of requests, 80% correct answers), §7 tech stack (`gemini-3.8-flash`, fallback `gemini-3.1-flash-lite`, free tiers only), §8 risks (free-tier limits run out: strict rate limits).
- **Architecture:** §5 `POST /api/ask` (`502` when "the answer model and the fallback" failed before the first token, `429` and the rate limit), §6 models, and "Spike results": the free-tier limits, and the open point on swapping the models and adding a global daily cap. This ticket settles that point.
- **Decision records:** ADR 0006 (Gemini, with Flash for answers and Flash-Lite as the fallback), ADR 0013 (the answer model's name comes only from an env variable, with no default).
- **Invariants that apply:**
  - The API contract is the same in v1 and v2, and the eval calls `/api/ask`.
  - Below the threshold, "I don't know" without calling any answer model.
  - Functional core, imperative shell. Tests never call Gemini or Supabase. Free tiers only.
- **Depends on:**
  - #12 (merged): the route (`web/lib/answer.ts`). Nothing is sent before the model's first text, so a failure before it can still be replaced. Its decision 3 left the fallback to this ticket.
  - #13 (merged): the gate, which comes before any answer model.
  - #18 (merged): the count per visitor, `count_question`, the day that starts at 08:00 UTC, and the amber look of every `429` on the chat page.
- **Facts that shape the design:**
  - Free requests per day, read on 2026-12-07: `gemini-3.8-flash` 20, `gemini-3.1-flash-lite` 500, `gemini-embedding-2` 1,000. Per minute: 5, 15 and 100. They apply per Google Cloud project, so staging, production, local runs and the eval share them. The developer reads them again in AI Studio before the plan.
  - The AI SDK retries a failed call twice by default, after 2 s and then 4 s. A fallback that waited for those retries would start after 6 s or more.
  - Every answer recorded in specs 012 to 014 came from `gemini-3.1-flash-lite`. No run of this route with `gemini-3.8-flash` is recorded. The first word took between 1.7 s and 9.6 s, locally.
  - `rate_limits.request_count` also counts refused questions, so adding up the rows gives more than the number of questions answered.
  - **Added after the staging run (step 5):** `gemini-3.8-flash` took 18 to 125 s to send its first word. `gemini-3.1-flash-lite` took 0.6 to 3.7 s and `gemini-3.5-flash-lite` 3.9 to 5.7 s, with 500 free requests a day each. The SDK can wait up to 60 s before each retry, when Gemini sends `Retry-After`.
- **Used by:** #19 (puts the site in public), the M4 eval.

## Scope

**In:**

- Choosing the main and the fallback model, and recording it: architecture §6, PRD §7, `README.md`, `CLAUDE.md` and a new decision record, `docs/adr/0015-*.md`, since ADR 0006 names the models the other way round.
- The fallback in `POST /api/ask`, when the main model fails before its first word, or sends none within 15 seconds.
- The same 15 seconds as a limit on the question's embedding (decision 6).
- The daily total for all visitors, and its `429` reply.
- Two server-only env variables in `web/.env.example`: `GEMINI_FALLBACK_MODEL` and `RATE_LIMIT_TOTAL_PER_DAY`.
- `docs/architecture.md` §4, §5 and "Spike results" (the total, the two `429` messages, the open point closed).

**Out:**

- A fallback for the question embedding: another embedding model gives vectors that can't be compared with the index (ADR 0012). A failed embedding stays a `502`.
- Keeping embeddings for questions while the first full index fills (until about 2026-12-26): each daily ingest run uses up the 1,000 a day, and a fallback answer model doesn't change that. #19 decides what to do about it.
- Comparing the two models' answers: the M4 eval.
- `api/` and its `.env.example`: v2.
- Setting the new variables in Vercel: #19.

## Interface

### The two models

| Variable | Value in `.env.example` | Role |
| --- | --- | --- |
| `GEMINI_MODEL` | `gemini-3.1-flash-lite` | Tried first, for every question the docs cover |
| `GEMINI_FALLBACK_MODEL` | `gemini-3.5-flash-lite` | Tried only when the first one fails before its first word |

Both are required, with no default in code.

### `POST /api/ask`

The request, the stream format and the error bodies stay as in architecture §5. The order becomes:

1. **Validate the body.** A `400` isn't counted.
2. **Count the question for this visitor** (#18). Over their limit: `429`, as today.
3. **Count it in the day's total.** Over the total: `429` with the message below. Nothing is embedded or searched, no model is called and no row is saved. A question refused at step 2 never reaches this step, so one visitor can't use up the total by insisting.
4. **Embed, search and apply the gate,** as today. The embedding keeps the SDK's retries, but has 15 seconds in all: after that, `502`.
5. **Call the main model,** once, without the SDK's retries. If it fails before its first text, the fallback gets the same prompt at once, also once.
   - A failure is any error, such as a used-up quota (`429`), an answer that ends with no text, or no text within 15 seconds.
   - The limit is on the first text only. An answer that has started is never cut off.
   - The asker sees nothing of it: the stream is the same as for any answer.
   - Each failure is logged with its stage and HTTP status, as today. A model that was too slow is logged as `ask: model (no text in 15 s) failed`.
6. **Both fail before the first text:** `502`, as today.
7. **A model that fails after its first word** still ends the stream with the `error` part. The other model isn't called, because part of the answer has already been read.

If the total can't be counted: `500`, and Gemini isn't called.

### The daily total

- **Limit:** `RATE_LIMIT_TOTAL_PER_DAY`, `400` in `.env.example`. Flash-Lite allows 500 answers a day, so this leaves 100 for calls made outside the route, and 600 embeddings for ingest.
- **Day:** the same as the visitor's, from 08:00 UTC.
- **What counts:** every valid question from a visitor within their own limit, including "I don't know" and a question that then fails.
- **Where:** one more row in `rate_limits`, with `all` in place of a visitor's hash, through the same `count_question`. Every environment that uses the same database shares it, as they share the Gemini quota.

| Status | Header | Body |
| --- | --- | --- |
| `429` | `Retry-After: <seconds until the next day starts>` | `{ "error": "The assistant has reached its limit of questions for today. Please try again in 7 hours." }` |

The chat page already shows any `429` in amber (#18), so it doesn't change.

### The saved row

`model`, `input_tokens` and `output_tokens` are those of the model that answered. `latency_ms` runs to the first text the asker gets, so it includes a failed first try. An "I don't know" from the gate keeps all three null.

**Known limits:**

- When the main model is too slow rather than failing, the asker waits 15 seconds and then for the fallback. When both are too slow, the `502` comes after 30 seconds.
- 80 visitors who ask 5 questions each reach the total. After that, everyone waits for the next day.

## Data changes

- **No migration.** `count_question` and its privileges (`0005`) already cover the total's row. The next day's first question deletes it with the others.
- **New env variables,** server only, both required:

| Variable | Value | If missing or wrong |
| --- | --- | --- |
| `GEMINI_FALLBACK_MODEL` | a Gemini model name | `500`, and the log names the variable |
| `RATE_LIMIT_TOTAL_PER_DAY` | a whole number, 1 or more | `500`, and the log names the variable |

- **Changed value in `web/.env.example`:** `GEMINI_MODEL` becomes `gemini-3.1-flash-lite`.
- **Order:** both variables go into an environment before the new route runs there. Without them, every question gets a `500`.

## Acceptance criteria

- **AC1:** Given the repo, then architecture §6, PRD §7, `README.md`, `CLAUDE.md` and `web/.env.example` name the same main and fallback model, a decision record says why, and no file in `web/lib/` or `web/app/` outside the tests names an answer model.
- **AC2:** Given `GEMINI_FALLBACK_MODEL`, then the fallback is the model it names. Given either new variable missing, or `RATE_LIMIT_TOTAL_PER_DAY` not a whole number of 1 or more, then `500`, and the log names the variable without its value (added).
- **AC3:** Given a covered question and a main model that fails before its first text, with a used-up quota, another error, an empty answer (added) or no text within 15 seconds (decision 4), when the asker sends it, then the fallback gets the same prompt and its answer streams with its sources, like any answer. The main model is called once, with no wait for retries (added). Given a main model that works, then the fallback isn't called, and an answer that has started isn't cut off, however long it takes (added).
- **AC4:** Given both models failing before their first text, or sending none within 15 seconds each, then each was called once, `502`, no row is saved, and the log has one line per failed model without a secret or the upstream's own text. Given a model that fails after its first word, then the stream ends with the `error` part and the other model isn't called. Given a question whose embedding isn't back within 15 seconds, then `502` (decision 6).
- **AC5:** Given an answer from the fallback, then its `questions` row has the fallback's name and token counts, and a `latency_ms` that includes the failed try (added).
- **AC6:** Given a total of 400 and 399 questions counted today from all visitors, when a visitor within their own limit asks, then the question is answered, and the next one, from anyone, is refused. Given a visitor over their own limit, then their questions aren't added to the total (added). Given the next day at 08:00 UTC, then questions are answered again (added). Given a total that can't be counted, then `500` and Gemini isn't called (added).
- **AC7:** Given the total reached, then the response is `429` with the message above, the hours left and `Retry-After`. Nothing is embedded or searched, no model is called and no row is saved. The chat page shows the text in amber.
- **AC8 (added):** Given `web/` running locally against staging with a `GEMINI_MODEL` that doesn't exist and a total one above the day's count, when the developer asks a covered question and then another one, then the first is answered within seconds and its row holds the fallback's name, and the second shows the total's message. `rate_limits` holds the `all` row.

## Test plan

Route and `lib/` tests use Vitest with fake edges, the SDK's mock models and a fixed clock, or a fake `fetch` under the real clients. No test calls Gemini or Supabase. Evidence is recorded in Verification.

| Criterion | Test |
| --- | --- |
| AC1 | Evidence: `models_in_docs` (a search for both model names across the repo) |
| AC2 | `calls the fallback named by GEMINI_FALLBACK_MODEL`; `refuses a missing fallback or a malformed total by name` |
| AC3 | `the fallback answers when the main model fails before its first text` (one case per failure); `the main model is tried once, without waiting`; `the fallback is not called when the main model answers`; `the fallback answers when the main model sends no text in 15 seconds`; `an answer that has started is not cut off` |
| AC4 | `returns 502 when both models fail` (also checks the log and the body); `a model that stops mid-answer is not replaced`; `returns 502 when neither model sends text in time`; `gives up on the embedding after 15 seconds` |
| AC5 | `saves the model that answered, with its tokens and latency` |
| AC6 | `answers the last question within the total and refuses the next`; `a visitor over their own limit does not add to the total`; `the total starts again the next day`; `counts every visitor in one row`; `returns 500 when the total can't be counted` |
| AC7 | `returns 429 over the total and calls nothing else`; `chat page shows the limit as a warning` (from spec 018, for any `429`) |
| AC8 | Evidence: `fallback_on_staging`. 1 question embedding and 1 answer from the fallback, before that day's ingest run. |

## Plan

About a day, in one PR into `develop` with `Closes #50`. No split is needed.

**Checked on 2026-12-16,** in a scratch copy of `web/` (without its env files). Nothing from it is committed.

- **It works with fakes.** With every step below applied, 135 tests pass (118 today, 17 new), and lint, type check and `next build` are clean. The steps were applied in order, and each one turned exactly the tests it names green.
- **The tests can fail.** 17 deliberate breaks, such as refusing question 400, counting the total before the visitor's own limit, retrying the main model, or saving the main model's name for the fallback's answer, each made at least one test fail.
- **The real clients behave as expected,** on a fake network: with Gemini answering `429`, `404` or `503` for the main model, it was called once, the fallback's answer streamed with its source, and the row held the fallback's name and tokens. The first reply took under 50 ms, so nothing waited for a retry.
- **The chat page doesn't change.** It already shows any `429` in amber (#18).

**Files.**

```text
web/lib/limit.ts          the total's message                                        step 2
web/lib/answer.ts         the total, then the fallback                               steps 1, 2, 3
web/lib/edges.ts          the total's row, the fallback model, the two settings      steps 1, 2, 3
web/.env.example          the two new variables, and the new GEMINI_MODEL            steps 2, 3
docs/architecture.md      §4 and §5 (steps 2, 3), §6, §10 and "Spike results" (step 4)
docs/adr/0015-flash-lite-models-for-answers.md (new), docs/adr/0006-*.md             steps 4, 5a
docs/prd.md, README.md, CLAUDE.md                                                    step 4
web/lib/answer.test.ts, web/lib/edges.test.ts                                        step 1
```

**New dependencies:** none. **Migrations:** none.

**Env variables,** in `web/.env.example`:

```text
# The answer models: the first one answers, and the fallback takes over when it fails before its first word.
GEMINI_MODEL=gemini-3.1-flash-lite
GEMINI_FALLBACK_MODEL=gemini-3.5-flash-lite
# All visitors together, per day. Every environment that uses the same database shares this count.
RATE_LIMIT_TOTAL_PER_DAY=400
```

**Before step 2,** the developer:

- reads the two models' requests per day again in AI Studio. The total of 400 assumes 500 for Flash-Lite, as read on 2026-12-07. Another number changes the value in step 2 and the docs, not the code.
- adds `RATE_LIMIT_TOTAL_PER_DAY=400` and `GEMINI_FALLBACK_MODEL=gemini-3.8-flash` to `web/.env.local`. Without them, every local question gets a `500` after steps 2 and 3.

### Steps

0. **Commit this plan.** No code. The spec and its page are committed already. The Status becomes `Plan approved (<date>)`.
   - Commit: `docs(specs): add the plan for spec 050` / `Refs #50`

1. **Failing tests** (AC2 to AC7). Stop for approval.
   - Typed stubs: `Edges` gets `total`, `countAll`, `fallback` and `fallbackName`, and `edgesFromEnv` fills them with placeholders. Nothing uses them yet, so the app behaves as today and needs no new variable.
   - **15 tests marked `test.fails`:**
     - `edges.test.ts`, 4 tests: AC2 `calls the fallback named by GEMINI_FALLBACK_MODEL`, `refuses a missing fallback by name` and `refuses a missing or malformed total by name`; AC6 `counts every visitor in one row`.
     - `answer.test.ts`, 11 tests: AC6 `answers the last question within the total and refuses the next`, `a visitor over their own limit does not add to the total`, `the total starts again the next day` and `returns 500 when the total can't be counted`; AC7 `returns 429 over the total and calls nothing else`; AC3 `the fallback answers when the main model fails before its first text` (3 cases: a used-up quota, another error, no text) and `the main model is tried once, without waiting`; AC4 `returns 502 when both models fail`; AC5 `saves the model that answered, with its tokens and latency`.
   - **2 tests unmarked, because they pass already:** AC3 `the fallback is not called when the main model answers` and AC4 `a model that stops mid-answer is not replaced`. They keep step 3 from calling the fallback too often.
   - **One name in the test plan becomes two tests,** because its halves belong to steps 2 and 3: `refuses a missing fallback by name` and `refuses a missing or malformed total by name`.
   - **3 existing cases change,** all about a `502` before the first text (spec 012): both models now fail in them, since one failure is no longer enough. They pass before and after, and keep their names.
   - Expected: `pnpm test` gives 120 passed and 15 expected fails. Lint and type check are clean.
   - Result (2026-12-16): as expected, 120 passed and 15 expected fails. Lint and type check are clean. With the scratch copy's implementation, all 135 tests pass.
   - The spec's Status becomes `Tests approved (<date>)` in this commit.
   - Commit: `test(web): add failing tests for the daily total and the fallback` / `Refs #50`

2. **The daily total** (AC2, AC6, AC7). Files: `web/lib/limit.ts`, `web/lib/answer.ts`, `web/lib/edges.ts`, `web/.env.example`, `docs/architecture.md`.
   - `countAll` calls `count_question` with `all` in place of a hash. Both limits are read and checked by the same code.
   - `handleAsk` counts the total only after the visitor's own limit has let the question through.
   - Architecture §4 describes the `all` row, and §5 the total and its message. The revision history gets a line.
   - Removes 7 markers: 5 in `answer.test.ts`, 2 in `edges.test.ts`. Expected: 127 passed and 8 expected fails.
   - Result (2026-12-16): as expected, 127 passed and 8 expected fails. Lint and type check are clean.
   - Commit: `feat(web): limit the questions of all visitors per day` / `Refs #50`

3. **The fallback** (AC2, AC3, AC4, AC5). Files: `web/lib/answer.ts`, `web/lib/edges.ts`, `web/.env.example`, `docs/architecture.md`.
   - `startAnswer` calls a model and waits for its first text. `handleAsk` tries the main model with no retries, then the fallback with the SDK's two.
   - The rest of the stream, the token counts and the saved name come from the model that started the answer.
   - The log says `ask: model failed (…)` for the main model and `ask: fallback failed (…)` for the fallback.
   - `.env.example` gets `GEMINI_FALLBACK_MODEL`, and `GEMINI_MODEL` becomes Flash-Lite. Architecture §5 says when the fallback answers and when it doesn't.
   - Removes the last 8 markers: 6 in `answer.test.ts`, 2 in `edges.test.ts`. Expected: 135 passed, and CI's marker search finds nothing.
   - Result (2026-12-16): as expected, 135 passed, and the marker search finds nothing. Lint and type check are clean. The code is the scratch copy's, so the plan's check with the real clients applies to it.
   - Commit: `feat(web): answer with a fallback model when the main one fails` / `Refs #50`

4. **Record the choice of models** (AC1). Files: `docs/adr/0015-flash-lite-first-flash-as-fallback.md` (renamed in step 5a), `docs/adr/0006-gemini-as-model-provider.md`, `docs/architecture.md`, `docs/prd.md`, `README.md`, `CLAUDE.md`.
   - ADR 0015 gives the reason, the alternative (Flash first) and what would change the choice: the M4 eval. ADR 0006 keeps its text and gets a line that points to it.
   - Architecture §6, PRD §7, the README's stack table and `CLAUDE.md` name the models in the new order. Architecture §10 lists the new record, and the open point in "Spike results" is closed.
   - `models_in_docs` (Claude): a search for both names across the repo. Every file agrees, and no file in `web/lib/` or `web/app/` outside the tests names an answer model.
   - The numbers behind the choice (20 and 500 requests a day) are the ones read on 2026-12-07. The developer chose on 2026-12-16 to record them with that date rather than read them again first.
   - Result of `models_in_docs` (2026-12-16, Claude): architecture §6, PRD §7, `README.md`, `CLAUDE.md` and `web/.env.example` all name Flash-Lite first and Flash as the fallback, and ADR 0015 says why. The old order is left only in ADR 0006, which now points to 0015, and in the spike's results, which record what was tested. No file in `web/lib/`, `web/app/` or `web/components/` outside the tests names a Gemini answer model. `api/.env.example` still has Flash (v2, out of scope).
   - Commit: `docs(adr): use Flash-Lite first and Flash as the fallback` / `Refs #50`

5. **Check on staging and in a browser** (AC7, AC8). No commit: results go into Verification at step 6.
   - `fallback_on_staging` (the developer, before that day's ingest run), with `pnpm dev`:
     1. read the day's `all` row with the `select` Claude gives, and set `RATE_LIMIT_TOTAL_PER_DAY` to its count plus one (`1` if there is no row). Set `GEMINI_MODEL=gemini-does-not-exist`;
     2. ask "How do I copy a workflow from one n8n to another?", and expect a normal answer;
     3. ask any other question, and expect the total's message in amber;
     4. run the `select` again, and expect the first question's row with `gemini-3.8-flash`, no row for the second, and the `all` row two higher;
     5. put both variables back.
   - Claude checks the total's message in Chrome at 1024px and 320px, with a throwaway database.
   - Result of the Chrome check (2026-12-16, Claude), on step 3's code. The built app ran with a throwaway database whose `all` row was already at 400, so nothing called Gemini. Over HTTP: `429`, `Retry-After: 73368` and "in 21 hours". At 1024x700 and 320x568, the text shows in `rgb(146, 64, 14)` on `rgb(254, 243, 199)`, the question box stays usable and nothing scrolls sideways. The three refused questions took the `all` row to 403, and no `questions` row was saved.
   - Result of `fallback_on_staging` (2026-12-16, the developer), on step 4's code, with `GEMINI_MODEL=gemini-does-not-exist` and a total of 1:
     - **The switch and the total work.** The log said `ask: model failed (HTTP 404)`. The first question's row has `gemini-3.8-flash`. The second question got the total's message, has no row, and the `all` row holds 2.
     - **The wait doesn't.** That first row has a `latency_ms` of 124,889: the asker looked at the loading card for 125 s. It used 729 tokens in and 750 out.
     - **Flash itself is slow to start.** The developer then called it directly the same day, with a script that uses neither the SDK nor retries, and a prompt of about the same size. The first word took 39.4 s with its default thinking (492 thinking tokens) and 18.2 s at the "low" level (0 thinking tokens). So neither the retries nor the thinking explains most of the wait. Whether retries added to the 125 s isn't known: the log doesn't show a retry that works.
     - **Two other models, timed the same way** (3 calls each): `gemini-3.1-flash-lite` took 1.0 s, 0.6 s and 3.7 s, and `gemini-3.5-flash-lite` 5.1 s, 5.7 s and 3.9 s. AI Studio shows 500 requests a day for each on this key (the developer, 2026-12-16).
   - Two tries before it got `500` with `ask: GEMINI_FALLBACK_MODEL is not set` and `ask: RATE_LIMIT_TOTAL_PER_DAY is not set`: each missing variable was named in the log, and nothing was counted.

   **Added on 2026-12-16, after the staging run** (decisions 1, 3, 4 and 6):

   5a. **Change the fallback model** (AC1). Files: `docs/adr/0015-flash-lite-models-for-answers.md` (renamed), `docs/adr/0006-gemini-as-model-provider.md`, `docs/architecture.md`, `docs/prd.md`, `README.md`, `CLAUDE.md`, `web/.env.example`, this spec.
      - `GEMINI_FALLBACK_MODEL` becomes `gemini-3.5-flash-lite`. ADR 0015 holds the timings and the reasons.
      - Commit: `docs(adr): use 3.5 Flash-Lite as the fallback` / `Refs #50`

   5b. **Failing tests for the time limits** (AC3, AC4). Files: `web/lib/answer.test.ts`, `web/lib/edges.test.ts`. Stop for approval.
      - 4 tests marked `test.fails`: `the fallback answers when the main model sends no text in 15 seconds`, `returns 502 when neither model sends text in time`, `gives up on the embedding after 15 seconds`, and `returns 502 when both models fail`, which now expects one call to the fallback instead of three.
      - 1 test unmarked, because it passes already: `an answer that has started is not cut off`. It keeps step 5c from limiting the whole answer.
      - Expected: 135 passed and 4 expected fails.
      - Result (2026-12-16): as expected, 135 passed and 4 expected fails. Lint and type check are clean. With step 5c tried in the scratch copy, all 139 tests pass, and 6 deliberate breaks, such as limiting the whole answer or using the SDK's own limit, each made at least one test fail.
      - Commit: `test(web): add failing tests for the time limits on Gemini` / `Refs #50`

   5c. **The time limits** (AC3, AC4). Files: `web/lib/ask.ts`, `web/lib/answer.ts`, `web/lib/edges.ts`, `docs/architecture.md`.
      - `startAnswer` calls a model once and stops it when no text has come after 15 seconds. It has its own timer: the SDK's `firstChunkMs` starts only once the model has begun its reply, and Flash was slow before that.
      - The embedding call gets the same limit, over all its tries.
      - Architecture §5 says both. Expected: 139 passed, and CI's marker search finds nothing.
      - Result (2026-12-16): as expected, 139 passed, and the marker search finds nothing. Lint and type check are clean.
      - Commit: `feat(web): stop waiting for Gemini after 15 seconds` / `Refs #50`

   5d. **Run `fallback_on_staging` again** (AC8), as in step 5, with `GEMINI_FALLBACK_MODEL=gemini-3.5-flash-lite`. No commit: the result goes into Verification at step 6.
      - Result (2026-12-16, the developer), on step 5c's code with `GEMINI_MODEL=gemini-does-not-exist`:
        - **The fallback:** "How do I copy a workflow from one n8n to another?" got a normal answer with 3 links. Its row has `gemini-3.5-flash-lite` and a `latency_ms` of 2,247, which includes the failed call to the main model. It was 124,889 with Flash.
        - **The total:** the same question, asked again, got "The assistant has reached its limit of questions for today. Please try again in 20 hours." and has no row.
        - **The count:** the `all` row went from 2 to 5, one more than the two questions seen on the page. The developer's terminal lines weren't kept, so the third question isn't identified. The code counts each question once: a test checks it, Claude's local run took the row from 400 to 403 with 3 questions, and the Supabase client only resends reads, never this call.

6. **Verify and open the PR** (all criteria).
   - `/verify-spec 50` fills Verification, then `/spec-page 50` updates the page. Both are committed and pushed before the merge.
   - Commit: `docs(specs): record verification for spec 050` / `Refs #50`
   - PR into `develop`: title `feat(web): add a fallback answer model and a daily total`, description with `Closes #50`.

| Criterion | Steps |
| --- | --- |
| AC1 | 4, 5a |
| AC2 | 1, 2, 3 |
| AC3 | 1, 3, 5b, 5c |
| AC4 | 1, 3, 5b, 5c |
| AC5 | 1, 3 |
| AC6 | 1, 2 |
| AC7 | 1, 2, 5 |
| AC8 | 5, 5d |

## Open questions

None open. The developer decided the following on 2026-12-16, taking each recommendation, and the spec above uses each decision.

1. **The main model is `gemini-3.1-flash-lite`, and the fallback `gemini-3.5-flash-lite`.** Each allows 500 free requests a day and starts within seconds. Nobody has compared the models' answers yet: the M4 eval will. *Changed the same day, after the staging run:* the fallback was `gemini-3.8-flash`, which took 18 to 125 s to start and allows 20 requests a day.
2. **The daily total is 400,** for the reasons under "The daily total". The eval and local runs count too, because they use the same quota. AI Studio still shows 500 for `gemini-3.1-flash-lite` (the developer, 2026-12-16).
3. **Neither model gets retries.** The fallback is the main model's retry, and it starts at once. *Changed the same day:* the fallback kept the SDK's two retries, which can wait up to 60 s each.
4. **A model that sends no text within 15 seconds has failed.** The slowest first word recorded from the main model is 9.6 s, so normal answers stay within it. *Changed the same day:* a slow model was never a failure, and the asker waited 125 s. #19 measures the real times once deployed.
5. **The wording:** "The assistant has reached its limit of questions for today. Please try again in 7 hours."
6. **The question's embedding has 15 seconds too** (added the same day). It has no fallback, so it keeps the SDK's retries, but those can no longer hold an asker for minutes, such as after ingest has used up the day's quota.

## Notes for other tickets

Not part of this ticket. Raise them when drafting these specs.

- **#19:** set `GEMINI_FALLBACK_MODEL` and `RATE_LIMIT_TOTAL_PER_DAY` in Vercel. If staging and production get separate databases, each has its own total while the Gemini quota stays shared, so split the 400 between them. Until the first full index is complete, every question after the daily ingest run gets a `502`, because the embedding quota is used up: decide how to handle it before going public. With it, bring back the reason in the log: when the embedding runs into its 15 seconds, the line says only `ask: embed failed`, even after a `429` (see Deviations). Measure the first word's real times too (decision 4).
- **M4 eval:** its 40 questions count in the total. `questions.model` says which model gave each answer, so check that one run used only one.
- **#16:** `questions.model` shows when the fallback answered. Failures of the main model appear only in the server log.
- **v2:** FastAPI needs the same order (main once, then the fallback), the same time limits, and the same two model names in `api/.env.example`.

## Verification

Checked on 2026-12-16 by /verify-spec, on `123917c`. Claude ran the tests, the lint, the type check, the marker search, the search for model names, 19 deliberate breaks in a scratch copy, the real route and clients on a fake network, and the built app in a browser. The developer ran what needs staging and the Gemini key: `fallback_on_staging`, twice (steps 5 and 5d). Those results are the developer's, as recorded in the Plan; Claude didn't rerun them.

- **PR:** not opened yet, and the branch isn't on GitHub yet, so there is no CI run.
- **Files:** `git diff --stat develop...HEAD` lists 15 files: the 13 the Plan names, this spec and its page. No package, migration, page or component changed.
- **Tests:** `vitest run --reporter=verbose` in `web/` gives 139 passed: 60 in `answer.test.ts`, 15 in `edges.test.ts`, 8 in `ask.test.ts`, 4 in `limit.test.ts`, 16 in `feedback.test.ts`, 30 in `page.test.tsx` and 6 in `design-system.test.ts`. No `fails`, `skip`, `only` or `todo` is left. `pnpm lint` and `pnpm typecheck` are clean, and `next build` passes in a copy without an env file. `api/` and `ingest/` aren't touched, so their tests weren't run.
- **Tests came first:** rerun in scratch copies, `126db53` gives 120 passed and 15 expected fails, and `a25df85` gives 135 passed and 4 expected fails, as the Plan says.
- **No real I/O in tests:** they use fake edges, the SDK's mock models and a fake `fetch`. All 139 also pass with outbound network blocked.
- **The tests catch breakage:** 18 of the 19 breaks made at least one test fail. Among them: question 400 refused, the total counted before the visitor's own limit, the SDK's retries back on, the main model's name saved for the fallback's answer, a limit of 9 s or 20 s, the limit put on the whole answer, and no limit on the embedding. The one not caught is outside the criteria: the log line of a fallback that stops mid-answer could name the main model instead.
- **Real route and clients, fake network:** `POST` with the real Gemini and Supabase clients and a fake `fetch`, in 14 cases with the real clock. Results are under AC2 to AC7.
- **Real run:** `fallback_on_staging`, by the developer. Results are under AC8.

| Criterion | Result | Evidence |
| --- | --- | --- |
| AC1 | ✅ | **`models_in_docs`, rerun today:** architecture §6, PRD §7, `README.md`, `CLAUDE.md` and `web/.env.example` all name `gemini-3.1-flash-lite` first and `gemini-3.5-flash-lite` as the fallback. ADR 0015 says why, and ADR 0006 points to it. No file in `web/lib/`, `web/app/` or `web/components/` outside the tests names an answer model. |
| AC2 | ✅ | `calls the fallback named by GEMINI_FALLBACK_MODEL`, `refuses a missing fallback by name` and `refuses a missing or malformed total by name` (missing, `0`, `2.5`, `400 a day`, and the whole message, so no value) pass. They check the thrown error. The `500` and the log line are tested for `RATE_LIMIT_PER_DAY`, through the same code. **Through the real route:** each variable missing, and a total of `4e2`, gave `500`, one log line that names the variable without its value, and no call at all. The developer saw both "is not set" lines on a real run (step 5). |
| AC3 | ✅ | `the fallback answers when the main model fails before its first text` (3 cases: the same prompt, the whole answer, 3 sources, `finish`), `the main model is tried once, without waiting`, `the fallback is not called when the main model answers`, `the fallback answers when the main model sends no text in 15 seconds` (still waiting at 14.9 s, answered at 15.1 s) and `an answer that has started is not cut off` (first text at 9.6 s, 40 s more to finish) pass. **Through the real clients:** with `404`, `429` or `503` and `Retry-After: 57`, the main model was called once and the fallback's answer started in under 50 ms. With a main model that never replies, it started after 15.0 s. |
| AC4 | ✅ | `returns 502 when both models fail` (one call each, the exact body, the two log lines without the upstream's text, no row), `returns 502 when neither model sends text in time`, `a model that stops mid-answer is not replaced`, `gives up on the embedding after 15 seconds` (the call is dropped) and `returns 502 when the embedding fails` (that becomes a `502`) pass. **Through the real clients:** both models silent gave `502` after 30.0 s. An embedding that never came back, or got `429` with `Retry-After: 57`, gave `502` after 15.0 s. A fallback that stopped mid-answer ended with the `error` part, no row, and no second call to the main model. |
| AC5 | ✅ | `saves the model that answered, with its tokens and latency` passes: the fallback's name, 412 and 9 tokens, and 800 ms, of which 700 are the failed try. **Through the real clients:** the row had the fallback's name and tokens, and a `latency_ms` of 15,007 after a silent main model. |
| AC6 | ✅ | `answers the last question within the total and refuses the next` (from 399: `200`, then `429` for another visitor), `a visitor over their own limit does not add to the total`, `the total starts again the next day` (`429` at 07:59:59, `200` at 08:00:00), `counts every visitor in one row` (the exact request, with `all`) and `returns 500 when the total can't be counted` (no embedding, no model call) pass. |
| AC7 | ✅ | `returns 429 over the total and calls nothing else` (the exact body, `Retry-After` of 77,400 at 10:30 UTC, and no embedding, search, threshold, model or save) and `chat page shows the limit as a warning` (also with the total's text, in a scratch copy) pass. **Built app, rerun today** with a fake database whose total was already at 400: `429`, `Retry-After: 70789` and "in 20 hours", and only the two counts reached the database. In Chromium at 1024x700 and 320x568, the text shows in `rgb(146, 64, 14)` on `rgb(254, 243, 199)`, the question box stays usable and nothing scrolls sideways. |
| AC8 | ✅ | **`fallback_on_staging`** (the developer, step 5d, 2026-12-16), with a `GEMINI_MODEL` that doesn't exist: the first question got a normal answer with 3 links, and its row has `gemini-3.5-flash-lite` and a `latency_ms` of 2,247. The next one got the total's message and has no row. The `all` row holds 5. The first run (step 5) logged `ask: model failed (HTTP 404)` for the main model. |

**Gaps:** none.

**Deviations from the plan:**

- **One staging question is unexplained.** The `all` row went from 2 to 5, but only two questions were seen on the page, and the terminal lines weren't kept. It doesn't change AC8's result. Claude found no double count: in the real route and in the built app, each question made exactly one call for `all`, and the Supabase client resends only `GET`, `HEAD` and `OPTIONS`.
- **Step 5d ran before step 5c was committed.** The staging row is from 12:11 UTC and `123917c` from 12:14, so the run used the working copy. AC8 doesn't depend on the time limit, which was checked on the commit itself.
- **A slow embedding leaves no reason in the log** (not in the spec). When the 15 seconds run out, the line is `ask: embed failed`, even if Gemini had answered `429` and the SDK was waiting to retry. Before step 5c, that line ended with `(HTTP 429)`. #16 or #19 may want it back, since ingest uses up the embedding quota each day.

## Done when

- [x] All criteria have passing tests
- [x] Lint passes
- [x] `/verify-spec` shows no gaps
- [ ] PR into `develop` with `Closes #50`
