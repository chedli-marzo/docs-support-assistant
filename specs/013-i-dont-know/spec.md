# Spec 013: `[Story] Asker is told "I don't know" when the docs don't cover it`

**Issue:** #13 · **Milestone:** M3 · **Status:** Spec approved (2026-12-15)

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

<Filled by /plan-from-spec once the spec is approved: numbered steps, each with the files it touches and the criteria it covers.>

## Open questions

None open. The developer decided the following on 2026-12-15, taking each recommendation, and the spec above uses each decision.

1. **The reply is "I don't know. I couldn't find an answer to this in the docs."** It says what happened and doesn't claim the docs lack it, which matters while the index is partial. It says "the docs", not "the n8n docs", so it still holds when the admin points the assistant at another site (#17).
2. **The route recognises Gemini's own "I don't know" by comparing the whole answer with the fixed reply** (Interface step 4). Without this, a Gemini "I don't know" would show 3 source links, and the admin filter and the eval would count it as an answer. The limit: if Gemini says it in its own words, the sources stay. The M4 eval shows how often that happens. The other way, a hidden code word that the route swaps for the reply, means holding back the first words of every answer.
3. **The threshold follows the rule under AC7's table, measured now on the partial index.** The rule leans towards answering: a covered question refused by the gate has no second chance, while an uncovered one that passes still meets the prompt rule. Waiting for the full index (about 2026-12-26) would miss M3 (Dec 20).
4. **The measured value goes in the migration.** It is then reviewed in the PR, and production gets it at the release with no extra step. The other way was an `update` by hand in each SQL editor, which leaves no trace in the repo.

## Notes for other tickets

Not part of this ticket. Raise them when drafting these specs.

- **#14:** an "I don't know" has a `question_id` and a saved row, so it can be rated. #14 decides whether the thumbs show under it.
- **#16:** "no source" (`sources = '[]'`) finds both kinds. A null `model` means the gate said it; a filled one means Gemini did.
- **#17:** `service_role` can already read `settings` after `0003`. It still needs `update` on `docs_base_url` and `updated_at`.
- **#18:** Alert's `warning` variant is there for "try again later".
- **#19:** `0003_settings_threshold.sql` must be applied to the database production uses before the new route is deployed.
- **M4 eval:** score the threshold again on the full index, and count the times Gemini says "I don't know" in its own words.
- **v2:** FastAPI needs the same reply text, the same whole-answer check, and `threshold_v2` with its own measured value.

## Done when

- [ ] All criteria have passing tests or recorded evidence
- [ ] Lint and type check pass
- [ ] `docs/architecture.md` §5 and `docs/design-system.md` are updated
- [ ] `/verify-spec` shows no gaps
- [ ] PR into `develop` with `Closes #13`
