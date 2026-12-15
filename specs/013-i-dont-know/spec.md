# Spec 013: `[Story] Asker is told "I don't know" when the docs don't cover it`

**Issue:** #13 · **Milestone:** M3 · **Status:** Tests approved (2026-12-15)

## Goal

When the docs don't cover a question, the asker reads a clear "I don't know" instead of a made-up answer. `POST /api/ask` compares the best chunk's similarity with the threshold in `settings` and, below it, replies without calling Gemini. Above it, the prompt gives Gemini the same way out, and the chat page shows both cases the same way.

## Context

- **PRD:** §3 metrics ("I don't know" on 90% or more of the questions the docs don't cover; 80% or more correct answers on the test set), §4 M3 ("I don't know" is part of v1), §7 security (the model answers only from the retrieved docs).
- **Architecture:** §2 answer flow (the threshold, and the prompt rule as a second guard), §4 `settings` and `questions`, §5 `POST /api/ask` ("I don't know": the same stream, a fixed reply, no `source-url` part; zero sources is the one signal the chat page, the admin filter and the eval use) and its admin section (thresholds have no route: they change in the Supabase SQL editor).
- **Invariants that apply:**
  - Answer flow: top 5 chunks, similarity = `1 - (embedding <=> query)`. Below the threshold for that embedding model, "I don't know" without calling Gemini.
  - Thresholds are per embedding model, and scores are never compared across models. `threshold_v1` goes with `gemini-embedding-2`.
  - The API contract is the same in v1 and v2, and the eval calls `/api/ask`.
  - Functional core, imperative shell: the "I don't know" decision is a pure function in `web/lib/ask.ts`.
  - Tests never call Gemini or Supabase. Free tiers only.
- **Depends on:**
  - #12 (merged): the route (`web/lib/answer.ts`), `match_chunks`, and the note that the gate goes between the search and the model call. Today the model is called for every question, even when no chunk is found.
  - #45 (merged): the `--warning` and `--warning-bg` colours (6.37:1). It leaves Alert's `warning` look to this ticket.
  - #7 (merged): spec 007 leaves the reply's wording to this ticket, and its decision 5 says #13 replaces the `0.5` placeholder with a value from sample questions. The M4 eval tunes it later.
  - #8 (merged): `service_role`, the secret key's role, can't read `settings` yet (spec 008 decision 6). The ticket that needs a privilege grants it.
- **Scores known so far:** the four covered questions asked on staging for #12 scored 0.77, 0.80, 0.81 and 0.83. No uncovered question has been scored, so nothing shows yet that `0.5` would stop one.
- **Quota and index facts that shape testing:**
  - Question embeddings share 1,000 free texts a day with ingest, so manual runs come before that day's ingest run (spec 012 decision 11).
  - Staging's index is partial until about 2026-12-26 (ADR 0009). Until then, a question about a page that isn't embedded yet may correctly get "I don't know". A question's best score can rise as chunks are added, so the M4 eval checks the threshold again on the full index.
- **Used by:** #14 (rates answers), #16 (the "no source" filter), #18 (reuses the warning look), the M4 eval.

## Scope

**In:**

- The gate in `POST /api/ask`, between the search and the model call.
- Reading `threshold_v1` from `settings` for each question.
- The fixed "I don't know" reply, and its `questions` row.
- The prompt rule, and dropping the sources when Gemini uses it.
- The "I don't know" state on the chat page, with a `warning` variant for Alert.
- A measured value for `threshold_v1`, in place of the `0.5` placeholder.
- `db/migrations/0003_settings_threshold.sql`: the grant and the value. The developer applies it.
- `docs/architecture.md` §5 (the reply when it comes from Gemini) and `docs/design-system.md` (Alert's `warning` variant).

**Out:**

- The 40-question eval, and tuning the threshold with it: M4.
- `threshold_v2` and MiniLM: v2.
- An admin screen or route for the threshold: architecture §5 keeps it in the SQL editor.
- The fallback answer model: the separate ticket spec 012 decision 3 asks for. No such ticket is on the board yet.
- Suggesting other questions or close pages in the "I don't know" state: not in the PRD.
- Thumbs under the reply: #14. The rate limit's "try again later": #18.

## Interface

### The reply

One constant in `web/lib/ask.ts` (wording: decision 1):

```text
I don't know. I couldn't find an answer to this in the docs.
```

### `POST /api/ask`

The request, the stream format and the error bodies stay as in architecture §5. After the question is embedded:

1. **Search and threshold:** `match_chunks(<vector>, 5)` and `settings.threshold_v1` are read at the same time, so the second read adds no extra wait. If either fails: `500`.
2. **Gate:** the best similarity is the first chunk's `similarity`.
   - No chunk, or best similarity **below** the threshold: "I don't know". The model is not called.
   - Best similarity **equal to or above** the threshold: the model is called, as today.
3. **"I don't know" from the gate** streams `start` (with `question_id`), `text-start`, the reply as the only `text-delta`, `text-end`, `finish` and `[DONE]`. There is no `source-url` part.
4. **"I don't know" from Gemini:** when its whole answer is the reply, ignoring spaces around it and the shape of the apostrophe, the stream has no `source-url` part either. The text has already streamed as Gemini sent it, so it may take several `text-delta` parts. Any other answer keeps its 1 to 3 sources.
5. **The row** is saved before `finish`, as for any answer:

| Column | From the gate | From Gemini |
| --- | --- | --- |
| `answer` | the reply | the text as streamed |
| `sources` | `[]` | `[]` |
| `best_score` | the best similarity, or null when no chunk was found | the best similarity |
| `latency_ms` | to the reply | to the first text |
| `model`, `input_tokens`, `output_tokens` | null | filled, as for any answer |

So `sources = '[]'` finds both kinds, and `model` tells which guard said it.

### The prompt rule

One more line in the system text:

```text
If the excerpts don't answer the question, reply with exactly this text and nothing else: I don't know. I couldn't find an answer to this in the docs.
```

### Chat page

- A finished reply with no source shows in an amber Alert (`variant="warning"`, `--warning` text on `--warning-bg`) in the answer's place, with the stream's text. There is no sources list.
- The page decides from "finished, with zero sources", never by comparing the text, so v2 can answer the same way.
- While a reply streams, it looks like any answer. Gemini's own "I don't know" therefore turns amber only when it ends.
- An answer that stopped early also has no source, but it isn't an "I don't know". It keeps its normal look, also after the next question is sent.
- Screen readers hear it like any answer. It isn't announced as an urgent alert, as errors are.
- The asker can send another question straight away.

## Data changes

- **New migration `db/migrations/0003_settings_threshold.sql`**, in one transaction and safe to run again:
  - `grant select on public.settings to service_role`, where that role exists, as `0002` does;
  - `threshold_v1` set to the measured value, with `updated_at = now()`, only while it still holds the `0.5` placeholder. A value tuned later is kept (decision 4).
- **Applied by the developer** to staging with `psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f db/migrations/0003_settings_threshold.sql`. The database production uses gets it at the M3 release (#19).
- **Order:** the migration goes in before the new route runs. Without the grant, every question gets `500`.
- **No new** table, column, env variable or package.

## Acceptance criteria

- **AC1:** Given the retrieved chunks, then the best similarity is the first chunk's `similarity`, which `match_chunks` computes as `1 - (embedding_v1 <=> query)`. The gate and `questions.best_score` use that same number.
- **AC2:** Given a best similarity below the threshold, when `POST /api/ask` runs, then the stream holds the fixed reply as its only `text-delta`, no `source-url` part, then `finish`, and the answer model is not called. Given a best similarity equal to the threshold, then the model is called (added). Given no chunk was found, then the result is "I don't know", without calling the model (added).
- **AC3:** Given the route embeds with `gemini-embedding-2`, then the threshold is `settings.threshold_v1`, never `threshold_v2`, and it is read for every question, so a change in the SQL editor applies to the next one (added). Given it can't be read, then `500` with `{ "error": … }`, no model call and no saved row, and neither the body nor the log holds a secret or the database's own text (added).
- **AC4 (added):** Given an "I don't know" from the gate, then `questions` holds one new row, saved before `finish`, with the reply as `answer`, `sources` `[]`, the `best_score` (null when no chunk was found), the `latency_ms`, `embedding_model`, and null `model`, `input_tokens` and `output_tokens`. Its `id` is the `question_id` in `start`.
- **AC5:** Given any question that reaches Gemini, then the system text tells it to reply with exactly the fixed reply when the excerpts don't answer the question. Given Gemini's whole answer is that reply, then the stream has no `source-url` part, and the row has `sources` `[]` with `model` and the tokens filled (added). Given an answer that holds those words among others, then it keeps its sources (added).
- **AC6:** Given a finished reply with no source, then the chat page shows it in the amber `warning` Alert, with no sources list, and the asker can send again. Given an answer with sources, or one that stopped early, then it isn't shown that way, also after the next question (added). The state isn't announced as an urgent alert, and it fits a 320px screen without sideways scroll (added).
- **AC7 (added, spec 007 decision 5):** Given the 10 covered and 10 uncovered sample questions below, when each is embedded and searched on staging, then their best similarities are recorded here, `threshold_v1` follows the rule under the table, and none of the 10 covered questions falls below it.
- **AC8 (added, spec 008):** Given `0003_settings_threshold.sql` run twice on a throwaway database that has `0001` and `0002`, then both runs exit 0, `service_role` can read `settings`, `anon` and `authenticated` can't, and `threshold_v1` holds the measured value. Given a `threshold_v1` changed by hand, then another run keeps it. The same privileges and value hold on staging once the developer applies it.
- **AC9 (added):** Given `web/` running locally against staging, when the developer asks an off-topic question, an uncovered question that scores above the threshold and a covered question, then the first two show the "I don't know" state and the third shows an answer with sources. The three rows show a null `model` for the first only.

**Sample questions (AC7).** The plan checks each uncovered question against the docs, and each covered page against staging's embedded chunks, before any is embedded.

| Group | Questions |
| --- | --- |
| Covered, already asked on staging (4) | How do I retry a failed node? · How can I get alerted when one of my workflows fails? · How do I repeat some nodes until every item has been processed? · Can I import an npm package in the Code node on my self-hosted n8n? |
| Covered (6) | Chosen in the plan, from pages embedded by then, in an asker's words rather than the page's |
| Uncovered, off topic (5) | What is the capital of Australia? · How do I make sourdough bread? · Who won the 2022 World Cup? · How do I centre a div in CSS? · What helps with lower back pain? |
| Uncovered, close to the topic (5) | How do I create a Zap in Zapier? · Who founded n8n, and when? · How do I deploy a Django app to AWS Lambda? · How do I write a DAG in Apache Airflow? · What does an n8n developer earn? |

**The rule** (decision 3), rounded down to two decimals:

- If every covered question scores above every uncovered one, the threshold is halfway between the two groups.
- If the groups overlap, it is 0.02 below the lowest covered score. The prompt rule then handles the uncovered questions above it.

## Test plan

Route and `lib/` tests use Vitest with fake edges. Page tests use Testing Library and jsdom with `fetch` stubbed. No test calls Gemini or Supabase. Evidence is recorded in Verification.

| Criterion | Test |
| --- | --- |
| AC1 | `gate and best_score use the best chunk's similarity`. Evidence: `similarity_is_one_minus_distance` (spec 012's `check_012.sql`, rerun in the throwaway container of AC8: vectors of known cosine 0.95 to 0.60 give those similarities) |
| AC2 | `says "I don't know" below the threshold without calling the model`; `answers when the best similarity equals the threshold`; `says "I don't know" when no chunk is found` (replaces `streams no source when no chunk is found`, which expects a model call until #13) |
| AC3 | `reads threshold_v1 from settings`; `reads the threshold for every question`; `returns 500 when the threshold can't be read` |
| AC4 | `saves an "I don't know" with its score and no model`; `saves a null best score when no chunk is found` (from spec 012) |
| AC5 | `prompt tells the model how to say it doesn't know`; `streams and saves no source when the model says it doesn't know`; `keeps the sources of an answer that holds the reply among other words`. The exact-text test `prompt tells the model to answer only from the chunks` gets the new line. |
| AC6 | `chat page shows "I don't know" as a warning without sources`; `an answer with sources is not shown as "I don't know"`; `an answer that stopped early is not shown as "I don't know"`. Evidence: `i_dont_know_in_browser` (a browser at 320px and at full width, with `/api/ask` stubbed) |
| AC7 | Evidence: `threshold_measured`. A script that isn't committed embeds the 20 questions and calls `match_chunks`. The record shows each question's best similarity and top page. The developer runs it: 20 embeddings, no Gemini answer. |
| AC8 | Evidence: `migration_0003_twice`. A throwaway `pgvector/pgvector:0.8.2-pg17` container with Supabase's three roles, as in spec 012 step 6. The privilege and value queries are run again on staging. |
| AC9 | Evidence: `real_questions_on_staging`. 3 embeddings and 2 Gemini answers. The second question is one of AC7's uncovered questions that scored above the threshold. If none did, `threshold_v1` is set to `0` for that one question and then put back. |

## Plan

About 1 day, in one PR into `develop` with `Closes #13`. No split is needed.

**Checked on 2026-12-15,** in a scratch copy of `web/` (without its env files) and a throwaway database. Nothing from it is committed.

- **It works end to end with fakes.** With every step below applied, 77 tests pass, and lint, type check and `next build` are clean. The steps were applied in order, and each one turned exactly the tests it names green.
- **The tests can fail.** Seven deliberate breaks, such as `>` in place of `>=`, or an answer that stopped early shown as "I don't know", each made at least one test fail.
- **The migration works twice** in `pgvector/pgvector:0.8.2-pg17` with Supabase's three roles. `service_role` goes from no access to `select` on `settings`, `anon` still gets `permission denied`, and a threshold changed by hand survives another run.
- **The page can tell a stopped answer from a finished one.** The AI SDK marks a text part `done` only when `text-end` arrives, so no change to the stream is needed.
- **The sample questions hold up.** Each covered question's page was read and holds the answer. The uncovered topics (Zapier, Airflow, Django, n8n's founder, salaries, the five off-topic ones) appear neither in the docs' `llms-full.txt` nor in a page URL. That file holds only part of the docs, so step 2 also prints each question's closest page.

**Files.**

```text
web/lib/ask.ts                          DONT_KNOW, isCovered, isDontKnow, the prompt line    steps 1, 4
web/lib/edges.ts                        the threshold edge                                   steps 1, 5
web/lib/answer.ts                       the gate, the row, the sources                       steps 1, 5
web/lib/chat.ts                         isUnanswered                                         step 6
web/app/page.tsx                        the "I don't know" state                             step 6
web/components/ui/alert.tsx             the warning variant                                  step 6
web/lib/ask.test.ts, answer.test.ts, edges.test.ts, web/app/page.test.tsx                    step 1
db/migrations/0003_settings_threshold.sql                                                    step 3
docs/architecture.md (§5, revision history)                                                  step 5
docs/design-system.md (Alert)                                                                step 6
```

**New dependencies:** none. **Env variables:** none.

### Steps

0. **Commit this plan.** No code. The spec and its page are committed already. The Status becomes `Plan approved (<date>)`.
   - Commit: `docs(specs): add the plan for spec 013` / `Refs #13`

1. **Failing tests** (AC1 to AC6). Stop for approval.
   - Typed stubs: `DONT_KNOW` and `isDontKnow` (throws `not implemented`) in `lib/ask.ts`, `threshold` in the `Edges` type of `lib/answer.ts`, and a `threshold` that throws in `lib/edges.ts`. The route doesn't call it yet.
   - **12 tests marked `test.fails`:**
     - `ask.test.ts` (AC5): `prompt tells the model how to say it doesn't know`; `recognises the reply only when it is the whole answer` (added: spaces and curly apostrophes count, extra words don't); and spec 012's `prompt tells the model to answer only from the chunks`, whose exact text gets the new line.
     - `edges.test.ts` (AC3): `reads threshold_v1 from settings`. It also checks that a refusal keeps the status and code, not the database's text.
     - `answer.test.ts`: AC1 `gate and best_score use the best chunk's similarity`; AC2 `says "I don't know" below the threshold without calling the model` and `says "I don't know" when no chunk is found`; AC3 `reads the threshold for every question` and `returns 500 when the threshold can't be read`; AC4 `saves an "I don't know" with its score and no model`; AC5 `streams and saves no source when the model says it doesn't know`.
     - `page.test.tsx` (AC6): `chat page shows "I don't know" as a warning without sources`.
   - **4 new tests stay unmarked, because they already pass.** They guard today's behaviour against a gate or a warning that goes too far, and the deliberate breaks showed that each can fail: `answers when the best similarity equals the threshold` (AC2), `keeps the sources of an answer that holds the reply among other words` (AC5), `an answer with sources is not shown as "I don't know"` and `an answer that stopped early is not shown as "I don't know"` (AC6).
   - **Changes to spec 012's tests:** the fake edges get a threshold of 0.7 (their best chunk scores 0.82). `says "I don't know" when no chunk is found` replaces `streams no source when no chunk is found`. The page tests' `answer()` helper takes an optional id, since `useChat` replaces a message that has the same id. The 16 existing page tests aren't edited.
   - Expected: `pnpm test` gives 65 passed and 12 expected fails. Lint and type check are clean.
   - Result (2026-12-15): as expected, 65 passed and 12 expected fails. Lint and type check are clean. With the scratch copy's implementation, all 77 tests pass.
   - The spec's Status becomes `Tests approved (<date>)` in this commit.
   - Commit: `test(web): add failing tests for the "I don't know" reply` / `Refs #13`

2. **Measure the threshold** (AC7). No commit: it changes only this spec, which goes in with step 3.
   - Claude writes a script in the scratchpad. The developer runs it from `ingest/`, with its `.venv` and `ingest/.env`, before that day's ingest run. It prints no secret and writes nothing to the database.
   - The script:
     1. counts the embedded chunks of each covered question's page, and takes a spare when a page has none, before it embeds anything;
     2. embeds the 20 questions with ingest's `gemini_embedder`, as `task: search result | query: <question>`. Each text counts as one of the day's 1,000 embeddings;
     3. calls `match_chunks(<vector>, 1)` for each, and prints the best similarity and its page;
     4. applies the rule and prints the threshold, with the number of chunks indexed that day.
   - The 6 covered questions the spec left to the plan, all from `deploy` and `build`, which ingest reads first:

     | Question | Expected page |
     | --- | --- |
     | How do I put the results of two branches back together? | `build/flow-logic/merge-data` |
     | How do I copy a workflow from one n8n to another? | `build/manage-workflows/export-and-import` |
     | Can I pause a workflow until something happens outside n8n? | `build/flow-logic/wait` |
     | How can I test a workflow without calling the real service every time? | `build/work-with-data/pin-and-mock-data` |
     | Can I keep rows of data in n8n without a separate database? | `build/work-with-data/data-tables` |
     | My n8n Cloud instance shows the wrong time. Where do I change it? | `deploy/use-n8n-cloud/configure-cloud/set-your-timezone` |
     | Spare: How do I get a newer n8n version on Cloud? | `deploy/use-n8n-cloud/update-your-version` |
     | Spare: How do I rerun a failed execution with the same data while I edit the workflow? | `build/understand-workflows/understand-executions/debug-executions` |

   - Claude records the 20 scores and the threshold here. If an uncovered question's closest page does answer it, the question is replaced and the change noted.
   - A covered question that scores far below the others is looked at before the rule is applied: the rule follows the lowest one, so a single bad question would set the threshold.
   - Result (2026-12-15, run by the developer): **`threshold_v1` = 0.75.** The index held 2,845 embedded chunks from 234 pages. The groups don't overlap, so the threshold is halfway between 0.7967 and 0.7226 (0.7596), rounded down. None of the 10 covered questions falls below it, and all 10 uncovered ones do.

     | Covered question | Best similarity | Closest page | Expected page's rank |
     | --- | --- | --- | --- |
     | How do I retry a failed node? | 0.7987 | `understand-executions/view-all-executions` | not in the top 5 |
     | How can I get alerted when one of my workflows fails? | 0.8180 | `flow-logic/handle-errors-gracefully` | 1 |
     | How do I repeat some nodes until every item has been processed? | 0.8054 | `flow-logic/loop` | 1 |
     | Can I import an npm package in the Code node on my self-hosted n8n? | 0.7967 | `configuration-examples/enable-modules-in-code-node` | 1 |
     | How do I put the results of two branches back together? | 0.7983 | `flow-logic/split-with-conditionals` | 2 |
     | How do I copy a workflow from one n8n to another? | 0.8112 | `manage-workflows/n8n-packages` | 2 |
     | Can I pause a workflow until something happens outside n8n? | 0.8243 | `flow-logic/wait` | 1 |
     | My n8n Cloud instance shows the wrong time. Where do I change it? | 0.8588 | `configure-cloud/set-your-timezone` | 1 |
     | How do I get a newer n8n version on Cloud? (spare) | 0.8461 | `use-n8n-cloud/update-your-version` | 1 |
     | How do I rerun a failed execution with the same data while I edit the workflow? (spare) | 0.8266 | `understand-executions/view-executions-for-a-single-workflow` | 3 |

     | Uncovered question | Best similarity | Closest page |
     | --- | --- | --- |
     | What is the capital of Australia? | 0.5688 | `key-concept-glossary` |
     | How do I make sourdough bread? | 0.5904 | `deploy` |
     | Who won the 2022 World Cup? | 0.5354 | `use-a-cloud-provider/deploy-to-azure-with-terraform` |
     | How do I centre a div in CSS? | 0.5638 | `use-a-cloud-provider/deploy-to-digital-ocean` |
     | What helps with lower back pain? | 0.6014 | `use-environment-variables/database` |
     | How do I create a Zap in Zapier? | 0.7002 | `build-your-first-workflow` |
     | Who founded n8n, and when? | 0.7078 | `build` |
     | How do I deploy a Django app to AWS Lambda? | 0.6506 | `use-a-cloud-provider/deploy-to-aws` |
     | How do I write a DAG in Apache Airflow? | 0.6443 | `build-your-first-workflow` |
     | What does an n8n developer earn? | 0.7226 | `deploy-to-aws-with-terraform/deploy-your-first-instance` |

   - Both spares were used: `pin-and-mock-data` and `data-tables` aren't embedded yet.
   - The retry question's expected page isn't in its top 5, but the closest one has a "Retry failed workflows" section that answers it, so it stays. No closest page was found to answer an uncovered question.
   - No single odd score sets the threshold: the three lowest covered scores are within 0.002 of each other.
   - The `0.5` placeholder would have stopped none of the 10 uncovered questions.
   - Seen: the margins are small, 0.05 to the lowest covered score and 0.03 to the highest uncovered one, from 20 questions on about a fifth of the docs. On #12's first run, the retry question scored 0.7695 with a smaller index. As pages are added, a close but uncovered question may rise above 0.75 and reach Gemini, where the prompt rule takes over.

3. **The migration** (AC8, and AC1's evidence). File: `db/migrations/0003_settings_threshold.sql`.
   - One transaction: `grant select on public.settings to service_role`, where the role exists, then `update public.settings set threshold_v1 = <measured>, updated_at = now() where threshold_v1 = 0.5`. A comment gives the date and the sample size.
   - Claude runs it twice in a throwaway container, as in the check above, with spec 012's `check_012.sql` for AC1 (`similarity_is_one_minus_distance`).
   - The developer applies it to staging, then runs the privilege and value queries. This must come before step 7, or every question gets `500`.
   - Result in the throwaway container (2026-12-15, Claude), with spec 012's `roles_012.sql`, `0001` and `0002` first:
     - Two runs, both exit 0. The first printed `UPDATE 1` and the second `UPDATE 0`.
     - `service_role` went from no access to `select` on `settings`, and still has no `update`. `anon` and `authenticated` get `permission denied for table settings`.
     - `threshold_v1` went from 0.5 to 0.75, `threshold_v2` stayed 0.5, and `updated_at` moved. Changed by hand to 0.71, it was still 0.71 after a third run.
     - `similarity_is_one_minus_distance` (AC1): `check_012.sql` passed. Vectors of known cosine 0.95, 0.90, 0.80, 0.70 and 0.60 came back with exactly those similarities.
     - It also runs on a plain Postgres, without Supabase's roles.
   - Result on staging (2026-12-15, the developer): applied. The queries printed `anon|f|f`, `authenticated|f|f`, `service_role|t|f` (`select`, then `update`, on `settings`) and `0.75|0.5` (`threshold_v1`, `threshold_v2`), the same as in the throwaway run.
   - Commit: `feat(db): let the server read settings and set the measured threshold` / `Refs #13`

4. **The decision and the prompt rule** (AC2 and AC5, the pure part). File: `web/lib/ask.ts`.
   - `isCovered(chunks, threshold)`: there is a chunk, and the first one's similarity is at least the threshold.
   - `isDontKnow(answer)`: the trimmed answer, with straight apostrophes, equals `DONT_KNOW`.
   - The system text gets the Interface's line, built from `DONT_KNOW`, so the two can't drift apart.
   - Removes 3 markers, those in `ask.test.ts`.
   - Result (2026-12-15): exactly those three tests started passing. `pnpm test` gives 68 passed and 9 expected fails; lint and type check are clean. `isCovered` has no test of its own: the gate's tests cover it in step 5, which first uses it.
   - Commit: `feat(web): tell the model how to say it doesn't know` / `Refs #13`

5. **The gate in the route** (AC1 to AC5). Files: `web/lib/edges.ts`, `web/lib/answer.ts`, `docs/architecture.md`.
   - `edges.ts`: `threshold()` reads the one `settings` row's `threshold_v1`.
   - `answer.ts`: the search and the threshold run together, and each logs its own failure (`ask: threshold failed (HTTP 403, 42501)`). When `isCovered` is false, the model isn't called and `DONT_KNOW` is the answer. The rest of the stream and the save are shared with a normal answer. The sources are picked once the answer is complete, and are empty when `isDontKnow`.
   - Architecture §5: the reply's text, that Gemini may say it too, and that it may then take several `text-delta` parts. One revision history line.
   - Removes 8 markers: 1 in `edges.test.ts`, 7 in `answer.test.ts`.
   - Result (2026-12-15): exactly those eight tests started passing. `pnpm test` gives 76 passed and 1 expected fail; lint and type check are clean.
   - Commit: `feat(web): answer "I don't know" below the similarity threshold` / `Refs #13`

6. **The chat page** (AC6). Files: `web/app/page.tsx`, `web/lib/chat.ts`, `web/components/ui/alert.tsx`, `docs/design-system.md`.
   - `isUnanswered(message)` in `lib/chat.ts`: the text is complete and there is no source. The page uses it only once that answer's stream has ended.
   - Alert gets `warning`: `bg-warning-bg` with `text-warning`. The reply is 16px like any answer, and the box has no `role="alert"`.
   - The guide lists the variant, and says `warning` is in use.
   - Removes the last marker. CI's marker search finds nothing.
   - Result (2026-12-15): `pnpm test` gives 77 passed and no expected fail, and the marker search finds nothing. Lint and type check are clean.
   - Added in this step: the guide's Alert row says when to pass `role={undefined}`, since the next use of `warning` (#18) is a real alert and keeps its role.
   - Commit: `feat(web): show "I don't know" as a warning on the chat page` / `Refs #13`

7. **Check in a browser and on staging** (AC6, AC9). No commit: results go into Verification at step 8.
   - `i_dont_know_in_browser` (Claude): the built page in Chrome, with `/api/ask` answered inside the browser, at 320px and 1024px. It checks the amber look, the wrapping and the contrast as shown.
     - Result (2026-12-15, Claude), in Chrome 159 on step 6's files, in a scratch copy without an env file, at 1024x700 and 320x568: the reply is `rgb(146, 64, 14)` on `rgb(254, 243, 199)`, the token pair tested at 6.37:1, at 16px with 10px corners. At 320px it wraps on two lines, nothing is cut, and the page is 320px wide. It has no `role="alert"` and sits in the polite live region. A second question then got a normal white answer with its 3 sources, and the first reply stayed amber. No console error.
   - `real_questions_on_staging` (the developer, before that day's ingest run): `pnpm dev`, then one off-topic, one close but uncovered and one covered question. Claude picks them from step 2's scores and gives the `select` that shows the three rows.
     - Result (2026-12-15, the developer), on step 6's code. Four questions, since the last one was asked with the gate on and then off:

       | Question | `threshold_v1` | On the page | Sources | `best_score` | `model` | Tokens in / out | `latency_ms` |
       | --- | --- | --- | --- | --- | --- | --- | --- |
       | What is the capital of Australia? | 0.75 | the reply | none shown | row not recorded yet | row not recorded yet | | |
       | How do I copy a workflow from one n8n to another? | 0.75 | an answer | 3 | 0.8112 | `gemini-3.1-flash-lite` | 730 / 162 | 6095 |
       | What does an n8n developer earn? | 0.75 | the reply | 0 | 0.7226 | null | null | 792 |
       | What does an n8n developer earn? | 0 | the reply | 0 | 0.7226 | `gemini-3.1-flash-lite` | 907 / 19 | 9572 |

     - The last two rows show both guards on one question: the gate stopped it at 0.75, and Gemini refused it at 0, with exactly the fixed reply. They also show that a changed threshold applies to the next question.
     - Every "I don't know" was amber on the page (the developer).
     - The scores 0.8112 and 0.7226 are the ones step 2 measured. `threshold_v1` was put back, and the query showed 0.75.
     - Seen: Gemini's first text took 6.1 s and 9.6 s, where the PRD asks for under 3 s in 95% of requests and #12's runs took 1.7 to 3.5 s. The gate's whole reply took 0.8 s, with the embedding and both database reads, so the wait is Gemini's. Two local runs don't show why.

8. **Verify and open the PR** (all criteria).
   - `/verify-spec 13` fills Verification, then `/spec-page 13` updates the page. Both are committed and pushed before the merge.
   - Commit: `docs(specs): record verification for spec 013` / `Refs #13`
   - PR into `develop`: title `feat(web): say "I don't know" when the docs don't cover a question`, description with `Closes #13`.

| Criterion | Steps |
| --- | --- |
| AC1 | 1, 3, 5 |
| AC2 | 1, 4, 5 |
| AC3 | 1, 5 |
| AC4 | 1, 5 |
| AC5 | 1, 4, 5 |
| AC6 | 1, 6, 7 |
| AC7 | 2 |
| AC8 | 3 |
| AC9 | 7 |

### Two limits (decision 5)

- **The reply shows as a normal white card first, then turns amber,** also when it comes from the gate. The page can only be sure there is no source once the stream ends, and the row is saved just before that. A screen reader may therefore read the reply twice. The way out is to promise in the API contract that sources come before `text-end`, which would change architecture §5 for v2 too.
- **If the save fails after an "I don't know",** the page shows both the amber reply and the error "The answer stopped early. Please try again."

## Open questions

None open. The developer decided the following on 2026-12-15, taking each recommendation, and the spec above uses each decision.

1. **The reply is "I don't know. I couldn't find an answer to this in the docs."** It says what happened and doesn't claim the docs lack it, which matters while the index is partial. It says "the docs", not "the n8n docs", so it still holds when the admin points the assistant at another site (#17).
2. **The route recognises Gemini's own "I don't know" by comparing the whole answer with the fixed reply** (Interface step 4). Without this, a Gemini "I don't know" would show 3 source links, and the admin filter and the eval would count it as an answer. The limit: if Gemini says it in its own words, the sources stay. The M4 eval shows how often that happens. The other way, a hidden code word that the route swaps for the reply, means holding back the first words of every answer.
3. **The threshold follows the rule under AC7's table, measured now on the partial index.** The rule leans towards answering: a covered question refused by the gate has no second chance, while an uncovered one that passes still meets the prompt rule. Waiting for the full index (about 2026-12-26) would miss M3 (Dec 20).
4. **The measured value goes in the migration.** It is then reviewed in the PR, and production gets it at the release with no extra step. The other way was an `update` by hand in each SQL editor, which leaves no trace in the repo.

Decided with the plan on 2026-12-15:

5. **The two limits at the end of the plan are accepted:** the reply shows white before it turns amber, and a failed save shows the amber reply together with the error.

## Notes for other tickets

Not part of this ticket. Raise them when drafting these specs.

- **#14:** an "I don't know" has a `question_id` and a saved row, so it can be rated. #14 decides whether the thumbs show under it.
- **#16:** "no source" (`sources = '[]'`) finds both kinds. A null `model` means the gate said it; a filled one means Gemini did.
- **#17:** `service_role` can already read `settings` after `0003`. It still needs `update` on `docs_base_url` and `updated_at`.
- **#18:** Alert's `warning` variant is there for "try again later".
- **#19:** `0003_settings_threshold.sql` must be applied to the database production uses before the new route is deployed. Measure the time to first word there: two local runs waited 6.1 s and 9.6 s for Gemini (step 7).
- **M4 eval:** score the threshold again on the full index, and count the times Gemini says "I don't know" in its own words.
- **v2:** FastAPI needs the same reply text, the same whole-answer check, and `threshold_v2` with its own measured value.

## Verification

Checked on 2026-12-15 by /verify-spec, on `a2a8523`. Claude ran the tests, the lint, the type check, the marker search, the migration in a throwaway container, the page in a browser and 15 deliberate breaks in a scratch copy. The developer ran what needs staging or a key: the 20 scores (step 2) and applying `0003` with its queries (step 3). Those results are taken from the plan's notes and weren't rerun.

- **PR:** not opened yet, and the branch isn't on GitHub yet, so there is no CI run.
- **Files:** `git diff --stat develop...HEAD` lists 15 files: the 13 the Plan names, this spec and its page.
- **Tests:** `vitest run --reporter=verbose` in `web/` gives 77 passed: 8 in `ask.test.ts`, 7 in `edges.test.ts`, 37 in `answer.test.ts`, 19 in `page.test.tsx` and 6 in `design-system.test.ts`. No `fails`, `skip`, `only` or `todo` is left. `pnpm lint` and `pnpm typecheck` are clean, and `next build` passes in a copy without an env file. `api/` and `ingest/` aren't touched.
- **No real I/O in tests:** the new tests use the fake edges and `MockLanguageModelV4`, a fake `fetch` under the real Supabase client, and a stubbed `fetch` on the page.
- **The tests catch breakage:** each of the 15 breaks made at least one test fail. Among them: `>` in place of `>=`, the last chunk's score in place of the first, `threshold_v2`, a failed threshold read ignored, the reply matched inside a longer answer, sources always sent, and a stopped answer shown in amber.
- **Real run:** the developer asked four questions on staging (step 7). Claude added the results to this section after `/verify-spec` ran.

| Criterion | Result | Evidence |
| --- | --- | --- |
| AC1 | ✅ | `gate and best_score use the best chunk's similarity` passes: with a best chunk at 0.82, a threshold of 0.80 gets an answer and 0.83 gets the reply, and both rows hold 0.82. **`similarity_is_one_minus_distance`, rerun today:** `check_012.sql` passed. Vectors of known cosine 0.95, 0.90, 0.80, 0.70 and 0.60 came back with those similarities, best first. |
| AC2 | ✅ | `says "I don't know" below the threshold without calling the model` (the exact part order with one `text-delta` and no `source-url`, the reply's text, 0 model calls), `answers when the best similarity equals the threshold` (1 model call, 3 sources) and `says "I don't know" when no chunk is found` (also with a threshold of 0) pass. |
| AC3 | ✅ | `reads threshold_v1 from settings` (one `GET` for `select=threshold_v1`; a refusal keeps the status and code, not the database's text), `reads the threshold for every question` (two questions, two reads, two outcomes) and `returns 500 when the threshold can't be read` (the exact body and log line, no model call, no save) pass. The route embeds with `gemini-embedding-2`. |
| AC4 | ✅ | `saves an "I don't know" with its score and no model` (the whole row, with `id` equal to the streamed `question_id`) and `saves a null best score when no chunk is found` pass. `saves the row before finish` covers the order on an answer from the model, and the gate shares that code. A throwaway test in the scratch copy confirmed it for the gate: a held save holds `finish` back. |
| AC5 | ✅ | `prompt tells the model how to say it doesn't know`, `prompt tells the model to answer only from the chunks` (the exact system text), `recognises the reply only when it is the whole answer`, `streams and saves no source when the model says it doesn't know` (curly apostrophes, two deltas, `model` and tokens filled) and `keeps the sources of an answer that holds the reply among other words` pass. The model is a fake here: AC9 shows the real Gemini following the rule, on one question. |
| AC6 | ✅ | `chat page shows "I don't know" as a warning without sources` (amber only once the stream ends, no `alert` role, a second question answered), `an answer with sources is not shown as "I don't know"` and `an answer that stopped early is not shown as "I don't know"` (also after the next question) pass. **`i_dont_know_in_browser`, rerun today** on the built page in Chrome 156 with `/api/ask` stubbed, at 1024x700 and 320x568: `rgb(146, 64, 14)` on `rgb(254, 243, 199)`, 16px, no sources list, no `role`, inside the polite live region. At 320px it wraps on two lines, nothing is cut and the page is 320px wide. The next answer is a white card with 3 sources, the first reply stays amber, and there is no console error. |
| AC7 | ✅ | `threshold_measured` (the developer, step 2): 20 scores recorded. **Recomputed today from the tables:** the lowest covered score is 0.7967 and the highest uncovered one 0.7226, so halfway is 0.7596, rounded down to 0.75. None of the 10 covered questions is below it, and all 10 uncovered ones are. The closest page for the retry question does have a "Retry failed workflows" section. |
| AC8 | ✅ | **`migration_0003_twice`, rerun today** in `pgvector/pgvector:0.8.2-pg17` after `0001` and `0002`: two runs, both exit 0 (`UPDATE 1`, then `UPDATE 0`). `service_role` reads 0.75 and has no `update`; `anon` and `authenticated` get `permission denied for table settings`. `threshold_v2` stays 0.5. Set by hand to 0.71, `threshold_v1` was still 0.71 after a third run. **Staging** (the developer, step 3): the same privileges, and `0.75\|0.5`. |
| AC9 | ⏳ | **`real_questions_on_staging`** (the developer, step 7, 2026-12-15). The covered question got an answer with 3 sources. "What does an n8n developer earn?" got the reply from Gemini with the threshold at 0: no source, `model` filled. The same question at 0.75 got it from the gate: no source, null `model`. The off-topic question got the reply on the page. The developer confirmed that every "I don't know" was amber. Only the off-topic question's row isn't recorded yet. See Gaps. |

**Gaps:**

- **AC9: one saved row. Owner: the developer.** No question needs to be asked again. The row of "What is the capital of Australia?" was the fourth, and the query showed the last three. Expected: 0 sources, a null `model`, and a score near 0.57.

**Deviations from the plan:**

- **Both spare questions were used** (step 2), because `pin-and-mock-data` and `data-tables` weren't embedded yet. The plan provides for it.
- **The retry question's expected page isn't in its top 5** (step 2). The question stays, because its closest page answers it.
- **One test beyond the test plan:** `recognises the reply only when it is the whole answer` (listed in step 1).
- **The design guide also says when to pass `role={undefined}`** to Alert (step 6).
- **Step 7's browser result was written under step 7** and committed with step 6, not kept for this section.
- **Commit `58d21c2` (the plan) has no `Refs #13` line.** The squash commit takes the PR description, so `develop` still gets `Closes #13`.

## Done when

- [ ] All criteria have passing tests or recorded evidence
- [x] Lint and type check pass
- [x] `docs/architecture.md` §5 and `docs/design-system.md` are updated
- [ ] `/verify-spec` shows no gaps
- [ ] PR into `develop` with `Closes #13`
