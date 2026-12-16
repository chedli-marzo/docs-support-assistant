# Spec 050: `Add a fallback answer model and a daily cap for all visitors`

**Issue:** #50 · **Milestone:** M3 · **Status:** Tests approved (2026-12-16)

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
- **Used by:** #19 (puts the site in public), the M4 eval.

## Scope

**In:**

- Choosing the main and the fallback model, and recording it: architecture §6, PRD §7, `README.md`, `CLAUDE.md` and a new decision record, `docs/adr/0015-*.md`, since ADR 0006 names the models the other way round.
- The fallback in `POST /api/ask`, when the main model fails before its first word.
- The daily total for all visitors, and its `429` reply.
- Two server-only env variables in `web/.env.example`: `GEMINI_FALLBACK_MODEL` and `RATE_LIMIT_TOTAL_PER_DAY`.
- `docs/architecture.md` §4, §5 and "Spike results" (the total, the two `429` messages, the open point closed).

**Out:**

- A fallback for the question embedding: another embedding model gives vectors that can't be compared with the index (ADR 0012). A failed embedding stays a `502`.
- Keeping embeddings for questions while the first full index fills (until about 2026-12-26): each daily ingest run uses up the 1,000 a day, and a fallback answer model doesn't change that. #19 decides what to do about it.
- Switching when the main model is slow but hasn't failed (decision 4).
- Comparing the two models' answers: the M4 eval.
- `api/` and its `.env.example`: v2.
- Setting the new variables in Vercel: #19.

## Interface

### The two models

| Variable | Value in `.env.example` | Role |
| --- | --- | --- |
| `GEMINI_MODEL` | `gemini-3.1-flash-lite` | Tried first, for every question the docs cover |
| `GEMINI_FALLBACK_MODEL` | `gemini-3.8-flash` | Tried only when the first one fails before its first word |

Both are required, with no default in code.

### `POST /api/ask`

The request, the stream format and the error bodies stay as in architecture §5. The order becomes:

1. **Validate the body.** A `400` isn't counted.
2. **Count the question for this visitor** (#18). Over their limit: `429`, as today.
3. **Count it in the day's total.** Over the total: `429` with the message below. Nothing is embedded or searched, no model is called and no row is saved. A question refused at step 2 never reaches this step, so one visitor can't use up the total by insisting.
4. **Embed, search and apply the gate,** as today.
5. **Call the main model,** once, without the SDK's retries. If it fails before its first text, the fallback gets the same prompt at once, with the SDK's usual retries.
   - A failure is any error, such as a used-up quota (`429`), or an answer that ends with no text.
   - The asker sees nothing of it: the stream is the same as for any answer.
   - Each failure is logged with its stage and HTTP status, as today.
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

- The fallback has 20 answers a day. If the main model is down for a whole day, the 21st covered question gets a `502`.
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
- **AC3:** Given a covered question and a main model that fails before its first text, with a used-up quota, another error or an empty answer (added), when the asker sends it, then the fallback gets the same prompt and its answer streams with its sources, like any answer. The main model is called once, with no wait for retries (added). Given a main model that works, then the fallback isn't called (added).
- **AC4:** Given both models failing before their first text, then `502`, no row is saved, and the log has one line per failed model without a secret or the upstream's own text. Given a model that fails after its first word, then the stream ends with the `error` part and the other model isn't called.
- **AC5:** Given an answer from the fallback, then its `questions` row has the fallback's name and token counts, and a `latency_ms` that includes the failed try (added).
- **AC6:** Given a total of 400 and 399 questions counted today from all visitors, when a visitor within their own limit asks, then the question is answered, and the next one, from anyone, is refused. Given a visitor over their own limit, then their questions aren't added to the total (added). Given the next day at 08:00 UTC, then questions are answered again (added). Given a total that can't be counted, then `500` and Gemini isn't called (added).
- **AC7:** Given the total reached, then the response is `429` with the message above, the hours left and `Retry-After`. Nothing is embedded or searched, no model is called and no row is saved. The chat page shows the text in amber.
- **AC8 (added):** Given `web/` running locally against staging with a `GEMINI_MODEL` that doesn't exist and a total one above the day's count, when the developer asks a covered question and then another one, then the first is answered and its row holds the fallback's name, and the second shows the total's message. `rate_limits` holds the `all` row.

## Test plan

Route and `lib/` tests use Vitest with fake edges, the SDK's mock models and a fixed clock, or a fake `fetch` under the real clients. No test calls Gemini or Supabase. Evidence is recorded in Verification.

| Criterion | Test |
| --- | --- |
| AC1 | Evidence: `models_in_docs` (a search for both model names across the repo) |
| AC2 | `calls the fallback named by GEMINI_FALLBACK_MODEL`; `refuses a missing fallback or a malformed total by name` |
| AC3 | `the fallback answers when the main model fails before its first text` (one case per failure); `the main model is tried once, without waiting`; `the fallback is not called when the main model answers` |
| AC4 | `returns 502 when both models fail` (also checks the log and the body); `a model that stops mid-answer is not replaced` |
| AC5 | `saves the model that answered, with its tokens and latency` |
| AC6 | `answers the last question within the total and refuses the next`; `a visitor over their own limit does not add to the total`; `the total starts again the next day`; `counts every visitor in one row`; `returns 500 when the total can't be counted` |
| AC7 | `returns 429 over the total and calls nothing else`; `chat page shows the limit as a warning` (from spec 018, for any `429`) |
| AC8 | Evidence: `fallback_on_staging`. 1 question embedding and 1 Flash answer, before that day's ingest run. |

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
docs/adr/0015-flash-lite-first-flash-as-fallback.md (new), docs/adr/0006-*.md        step 4
docs/prd.md, README.md, CLAUDE.md                                                    step 4
web/lib/answer.test.ts, web/lib/edges.test.ts                                        step 1
```

**New dependencies:** none. **Migrations:** none.

**Env variables,** in `web/.env.example`:

```text
# The answer models: the first one answers, and the fallback takes over when it fails before its first word.
GEMINI_MODEL=gemini-3.1-flash-lite
GEMINI_FALLBACK_MODEL=gemini-3.8-flash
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

4. **Record the choice of models** (AC1). Files: `docs/adr/0015-flash-lite-first-flash-as-fallback.md`, `docs/adr/0006-gemini-as-model-provider.md`, `docs/architecture.md`, `docs/prd.md`, `README.md`, `CLAUDE.md`.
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
   - Result of `fallback_on_staging`: not run yet.

6. **Verify and open the PR** (all criteria).
   - `/verify-spec 50` fills Verification, then `/spec-page 50` updates the page. Both are committed and pushed before the merge.
   - Commit: `docs(specs): record verification for spec 050` / `Refs #50`
   - PR into `develop`: title `feat(web): add a fallback answer model and a daily total`, description with `Closes #50`.

| Criterion | Steps |
| --- | --- |
| AC1 | 4 |
| AC2 | 1, 2, 3 |
| AC3 | 1, 3 |
| AC4 | 1, 3 |
| AC5 | 1, 3 |
| AC6 | 1, 2 |
| AC7 | 1, 2, 5 |
| AC8 | 5 |

## Open questions

None open. The developer decided the following on 2026-12-16, taking each recommendation, and the spec above uses each decision.

1. **The models are swapped:** `gemini-3.1-flash-lite` first, and `gemini-3.8-flash` as the fallback. With Flash first, every question after the 20th of the day would start with a call that fails. Flash-Lite allows 500 a day, and every recorded answer came from it. The risk: nobody has compared their answers yet. The M4 eval will, and swapping back is a change of two variables.
2. **The daily total is 400,** for the reasons under "The daily total". The eval and local runs count too, because they use the same quota.
3. **The main model gets no retries before the fallback.** The fallback is the retry, and it starts at once instead of after 6 s.
4. **A slow main model isn't a failure:** only an error or an empty answer is. First words have taken up to 9.6 s, so a time limit would often switch models and use both quotas. #19 measures the real times once deployed.
5. **The wording:** "The assistant has reached its limit of questions for today. Please try again in 7 hours."

## Notes for other tickets

Not part of this ticket. Raise them when drafting these specs.

- **#19:** set `GEMINI_FALLBACK_MODEL` and `RATE_LIMIT_TOTAL_PER_DAY` in Vercel. If staging and production get separate databases, each has its own total while the Gemini quota stays shared, so split the 400 between them. Until the first full index is complete, every question after the daily ingest run gets a `502`, because the embedding quota is used up: decide how to handle it before going public.
- **M4 eval:** its 40 questions count in the total. `questions.model` says which model gave each answer, so check that one run used only one.
- **#16:** `questions.model` shows when the fallback answered. Failures of the main model appear only in the server log.
- **v2:** FastAPI needs the same order (main once, then the fallback), and `api/.env.example` needs the same two model names.

## Done when

- [ ] All criteria have passing tests
- [ ] Lint passes
- [ ] `/verify-spec` shows no gaps
- [ ] PR into `develop` with `Closes #50`
