# Spec 050: `Add a fallback answer model and a daily cap for all visitors`

**Issue:** #50 · **Milestone:** M3 · **Status:** Spec approved (2026-12-16)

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

<Filled by /plan-from-spec once the spec is approved: numbered steps, each with the files it touches and the criteria it covers.>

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
