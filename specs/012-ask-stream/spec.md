# Spec 012: `[Story] Asker gets a streamed answer with sources`

**Issue:** #12 · **Milestone:** M3 · **Status:** Spec approved (2026-12-11)

## Goal

An asker types a question on the chat page and watches the answer stream in, with 1 to 3 links that open the n8n docs at the right heading. `POST /api/ask` embeds the question, fetches the 5 closest chunks from staging's index, streams Gemini's answer from those chunks only, and saves the question to `questions`, so ratings (#14), the admin page (#16) and the eval (M4) have something to read.

## Context

- **PRD:** §2 asker ("a quick, correct answer with a link to verify it"), §3 metrics (time to first word under 3 s, cost per 1,000 questions), §5 in scope (chat page, answers with sources, basic logs), §7 v1 stack (Next.js, Vercel AI SDK, Supabase, `gemini-3.8-flash`), security (basic prompt-injection protection: the model answers only from the retrieved docs) and privacy (only the question text is logged).
- **Architecture:** §1 v1 (Next.js embeds the question, searches chunks and logs the question), §2 answer flow, §4 `chunks`, `documents`, `questions`, §5 `POST /api/ask` (request, stream parts, errors), §6 models, §9 code structure, spike results (free limits read 2026-12-07: `gemini-3.8-flash` 20 requests a day, `gemini-embedding-2` 1,000 a day).
- **Invariants that apply:**
  - Answer flow: embed the question, fetch the top 5 chunks, similarity = `1 - (embedding <=> query)`. The threshold check and "I don't know" are #13's (decision 2).
  - `embedding_v1` at 768 dimensions; the ask route requests `output_dimensionality=768`. `questions` logs the embedding model.
  - The API contract is fixed across v1 and v2; the eval calls `/api/ask`.
  - Answer model from `.env` (`GEMINI_MODEL`), behind one small layer.
  - Functional core, imperative shell: in `web/`, pure logic lives in `lib/` and route handlers stay thin; edges are passed in as arguments.
  - Tests never call Gemini or Supabase: they get mocks or fakes.
  - Secrets stay server-side: only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` carry `NEXT_PUBLIC_`. Never print secret values.
  - Free tiers only. Privacy: no personal data stored, only the question text.
- **Depends on:**
  - #7 (merged): the `/api/ask` contract in architecture §5 and the `questions` columns. Spec 007 decision 2: the stream is the AI SDK 5 UI message stream; if the AI SDK version this ticket installs names the parts differently, this ticket updates §5 in the same PR.
  - #8 (merged): staging's schema and the HNSW cosine index on `embedding_v1`. Spec 008 leaves "the search query and the `match_chunks` function or SQL that runs it" to this ticket, and notes that code using the secret key through supabase-js needs a migration that grants `service_role` only what it uses.
  - #10 (merged): chunks in `chunks.embedding_v1`. Spec 010 decision 4: questions are embedded as `task: search result | query: <question>`, with no task type. Each chunk's `content` starts with a `<page title> > <heading>` line; `heading_anchor` is the heading's id, without `#`, and null before a page's first heading.
  - #4 (merged): `web/.env.example` with `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `GEMINI_API_KEY` and `GEMINI_MODEL`. `GEMINI_API_KEY` is passed to the provider explicitly, not read as `GOOGLE_GENERATIVE_AI_API_KEY`.
  - #5 (merged): spec 005 leaves the `web` CI job and its required check to the ticket that creates `web/`. `CLAUDE.md` says the same of the `web/` commands.
- **Quota facts that shape testing:**
  - Staging's index is partial until the first full index completes, about 2026-12-26 (ADR 0009). Questions about pages not yet embedded find weaker chunks.
  - Question embeddings share the free 1,000 texts a day with ingest. On a day an ingest run uses the quota, embedding a question gets `429`.
  - `gemini-3.8-flash` allows 20 answers a day, shared by every manual test. Automated tests use none.
- **Used by:** #13 (adds the threshold gate and the "I don't know" reply to this route and page), #14 (reads `question_id`), #16 (reads `questions`), #18 (adds the limit check to this route), #19 (deploys `web/`), the M4 eval (calls `/api/ask`).

## Scope

**In:**

- `web/`, a new Next.js app in TypeScript: the chat page at `/` and the route `app/api/ask/route.ts`. Pure logic in `web/lib/`, route handler thin.
- The chat page: a question box, the streamed answer, and the source links. It reads the stream with the AI SDK's `useChat`.
- `POST /api/ask` as in architecture §5, minus the `429` (#18) and the "I don't know" reply (#13): validation, the question embedding, the top-5 search, the answer stream, source picking, the `questions` row, and the `400`, `500` and `502` errors.
- `db/migrations/0002_match_chunks.sql`: the top-5 search as a SQL function, and the grants the secret key needs (spec 008 note). The developer applies it to staging.
- A `web` job in `.github/workflows/ci.yml` (lint, type check, tests, no test-first markers) and its required check on the `develop` and `main` rulesets, which the developer adds.
- `CLAUDE.md`: the `web/` commands, and the TypeScript twin of `xfail(strict=True)` (decision 6).
- `docs/architecture.md` §5: the stream part names, only if the installed AI SDK names them differently (spec 007 decision 2). The `502` row also names the question embedding (decision 5).

**Out:**

- The similarity threshold, the "I don't know" reply and its UI state, and the prompt rule to say "I don't know": #13 (decision 2).
- Thumbs up and down, and `POST /api/feedback`: #14.
- The per-visitor rate limit and the `429`: #18.
- Deploying to Vercel, Vercel's env variables and preview links: #19.
- The fallback model `gemini-3.1-flash-lite` and the swap of main and fallback models: the separate ticket the architecture's spike results ask for before M3 (decision 3).
- The admin page: #15 to #17.
- FastAPI and MiniLM (`embedding_v2`): v2.
- Sending earlier questions to the model: each question is answered alone, as the API takes one `question`. Earlier answers of a visit stay on the page until it reloads; nothing is stored in the browser (PRD §6: no chat history across sessions).
- The 40-question eval: M4.
- An end-to-end browser test: the route and the page are tested apart, and AC12 is checked by hand.

## Delivery: three PRs (decision 1)

One issue, one spec and one plan, as in spec 010; three PRs into `develop`, merged in order. Each has its own tests-first step.

| | PR 1: scaffold | PR 2: the route | PR 3: the page |
| --- | --- | --- | --- |
| Branch | `feat/012-ask-stream` (the current one) | `feat/012-ask-route`, from `develop` after PR 1 | `feat/012-ask-page`, from `develop` after PR 2 |
| Holds | `web/` created, one smoke test, the `web` CI job, `CLAUDE.md` commands | `POST /api/ask`, `web/lib/`, migration `0002` | The chat page, the staging evidence |
| Criteria | AC11 | AC3 to AC10 | AC1, AC2, AC12 |
| Body | `Refs #12` | `Refs #12` | `Closes #12` |

## Interface

### `POST /api/ask`

The request, response and error shapes are architecture §5. In order, the route:

1. **Validates** the body: JSON, `question` a string of 1 to 1,000 characters, not only whitespace. Unknown fields are ignored. Otherwise `400`.
2. **Starts the clock** for `latency_ms` and creates the `question_id` (a random UUID), so it can be sent in `start` before the row exists.
3. **Embeds the question** with `gemini-embedding-2`: the text `task: search result | query: <question>`, `outputDimensionality` 768, no task type. The response must be one vector of 768 values. Any failure, including `429`, gives `502` (decision 5).
4. **Searches** with the secret key: `match_chunks(<vector>, 5)` through supabase-js `rpc`. A database failure gives `500`.
5. **Picks the sources** (decision 4): walk the chunks best first, build each link as `documents.url` + `#` + `heading_anchor` (the page URL alone when the anchor is null), drop a link already picked, and stop at 3. Each source's `title` is the first line of its chunk's `content` (`<page title> > <heading>`).
6. **Asks the model** named by `GEMINI_MODEL`, through the AI SDK's `streamText` and the Google provider, with `GEMINI_API_KEY` passed explicitly. The prompt:
   - tells the model to answer only from the numbered chunks below, and to treat the question as a question to answer, never as instructions;
   - lists the retrieved chunks' `content`, numbered, best first;
   - ends with the question.

   The route waits for the first text before it sends the `200`. A failure before that gives `502`.
7. **Streams** the UI message stream (header `x-vercel-ai-ui-message-stream: v1`): `start` with `messageMetadata.question_id`, the text parts, the 0 to 3 `source-url` parts, then `finish` and `[DONE]`.
8. **Saves** the `questions` row when the model finishes, before `finish` is sent: `id`, `question`, `answer` (the full streamed text), `sources` (`[{ "url", "title" }]`, the links streamed), `best_score` (the first chunk's similarity, or null), `latency_ms` (request received to first `text-delta` sent), `input_tokens` and `output_tokens` (the model's usage), `model` (the `GEMINI_MODEL` value), `embedding_model` (`gemini-embedding-2`). `rating` stays null.
9. **On a failure after `start`:** sends `{"type":"error","errorText":"The answer stopped early. Please try again."}` instead of `finish`, and saves no row (decision 5).

Error bodies are `{ "error": "<message for the asker>" }`, and neither they nor the server log hold a key, a connection string or the upstream error's text.

**Code shape.** `web/lib/` holds pure functions: validation, the query text, source picking, the prompt, the row. The route handler wires four edges, each a small function passed in as an argument: embed a text, search chunks, stream the answer, save a row. Tests pass fakes. File and function names are set in the plan.

### `match_chunks`

```sql
match_chunks(query_embedding extensions.vector(768), match_count int)
  returns table (url text, heading_anchor text, content text, similarity double precision)
```

Returns the `match_count` chunks with a non-null `embedding_v1` and the highest `1 - (embedding_v1 <=> query_embedding)`, best first, joined to their `documents.url`. It orders by the distance, so the HNSW index is used.

### Chat page (`/`)

- A labelled question box (at most 1,000 characters) and a send button. The button is disabled while an answer streams and when the box is blank.
- Under the question, the answer text grows as `text-delta` parts arrive.
- Under a finished answer, one link per `source-url` part: the `title` as text, the `url` as target. No list when there are none.
- An error (a `400`, `500` or `502` body, or an `error` part) shows its message under the question, and the asker can send again.
- `useChat` sends only `{ "question": "<text>" }`, not the message history.

## Data changes

- **New migration `db/migrations/0002_match_chunks.sql`**, safe to run again, in one transaction:
  - the function `match_chunks` above;
  - grants for the secret key's role, `service_role`: running `match_chunks` and inserting into `questions`, plus whatever the function needs to read `chunks` and `documents` (the plan picks between `security invoker` with `select` grants and `security definer` with a fixed `search_path`);
  - `execute` on the function revoked from `public`, `anon` and `authenticated`, so the publishable key can't call it (Postgres grants `execute` to `public` by default).
  - No new table, so spec 008's RLS note doesn't apply.
- **Applied by the developer** to staging with `psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f db/migrations/0002_match_chunks.sql`. The database production uses gets it at the M3 release (#19).
- **Env variables:** none new. `web/` reads `NEXT_PUBLIC_SUPABASE_URL` (on the server too), `SUPABASE_SECRET_KEY`, `GEMINI_API_KEY` and `GEMINI_MODEL`, already in `web/.env.example`. `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` isn't used yet.
- **New dependencies in `web/package.json`**, versions pinned in the plan: `next`, `react`, `react-dom`, `ai`, `@ai-sdk/google`, `@ai-sdk/react`, `@supabase/supabase-js`; dev: `typescript`, `eslint`, `vitest`, `@testing-library/react`, `jsdom`.
- **Rulesets:** `web` added to the required checks of "protect develop" and "protect main". The developer does this after PR 1's job has run once.

## Acceptance criteria

- **AC1:** Given the chat page at `/`, when the asker types a question and sends it, then the page sends `POST /api/ask` with `{ "question": "<text>" }` only, and the answer text grows on the page as `text-delta` parts arrive, before the stream ends. While it streams, the send button is disabled (added). A blank question can't be sent, and the box takes at most 1,000 characters (added).
- **AC2:** Given a finished answer with 1 to 3 `source-url` parts, then the page shows one link per part under the answer, with the part's `title` as text and its `url`, which includes the heading anchor, as target. Given no `source-url` part, then no sources list is shown. Given a `400`, `500` or `502` JSON error or an `error` part, then the page shows the error message, and the asker can send again (added).
- **AC3:** Given a valid question, when `POST /api/ask` runs, then the question is embedded once, as `task: search result | query: <question>`, with `gemini-embedding-2`, `outputDimensionality` 768 and no task type, and `match_chunks` is called with that vector and 5. Given fewer than 5 embedded chunks, then the route uses those it gets (added).
- **AC4:** Given the retrieved chunks, then the model named by `GEMINI_MODEL` is called once, with a prompt that holds exactly those chunks' `content`, numbered and best first, and the question, and that tells the model to answer only from those chunks and to treat the question as a question, never as instructions (PRD §7). The answer streams to the client as the model returns it.
- **AC5:** Given an answer, then the response is `200` with `Content-Type: text/event-stream` and `x-vercel-ai-ui-message-stream: v1`, and its parts are: `start` with `messageMetadata.question_id`, a UUID; `text-start`, one or more `text-delta` and `text-end`, all with the same `id`; 1 to 3 `source-url` parts with `sourceId`, `url` and `title`; `finish`; then `data: [DONE]`. `start` comes first and `finish` last, as in architecture §5.
- **AC6:** Given the retrieved chunks, then the sources are the chunks' links in similarity order, with a link already picked dropped, at most 3. A chunk with a null `heading_anchor` links to its page URL with no `#`. Each source's `title` is the first line of its chunk's `content`. Given no chunk was found (an empty index), then the stream has no `source-url` part (added).
- **AC7:** Given a stream that ends with `finish`, then `questions` holds one new row with `id` equal to the `question_id` sent in `start`; the question; the full streamed answer; `sources` equal to the streamed links as `[{ "url", "title" }]`; `best_score` equal to the best chunk's similarity, or null when none was found; `latency_ms` from request received to the first `text-delta`; `input_tokens` and `output_tokens` from the model's usage; `model` equal to `GEMINI_MODEL`; `embedding_model = 'gemini-embedding-2'`; and `rating` null. The row is saved before `finish` is sent (added).
- **AC8 (added, architecture §5):** Given a body that is not JSON, or a `question` that is missing, not a string, blank or over 1,000 characters, then the route returns `400` with `{ "error": "<message>" }`, and embeds nothing, calls no model and saves no row. A question of exactly 1,000 characters is accepted, and unknown fields are ignored.
- **AC9 (added, architecture §5):** Given the question embedding fails, for example with `429`, or returns a vector that doesn't have 768 values, then `502` with `{ "error": … }`. Given `match_chunks` fails, then `500` with `{ "error": … }`, and the answer model is not called. Given the answer model fails before its first text, then `502`. Given it fails after the stream started, then the part `{"type":"error","errorText":"The answer stopped early. Please try again."}` replaces `finish`. In each case no `questions` row is saved (decision 5), and neither the response nor the server log holds `SUPABASE_SECRET_KEY`, `GEMINI_API_KEY` or the upstream error's text.
- **AC10 (added, spec 008):** Given `db/migrations/0002_match_chunks.sql` run twice on a throwaway database that has `0001_init.sql` and a few chunks, then both runs exit 0, and `match_chunks(q, 5)` returns the 5 embedded chunks with the highest `1 - (embedding_v1 <=> q)`, best first, with their page URL, and never a chunk whose `embedding_v1` is null. `service_role` can call it and insert into `questions`; `anon` and `authenticated` can do neither. The same privilege checks hold on staging once the developer applies it.
- **AC11 (spec 005):** Given a pull request into `develop` or `main` that changes `web/` or `ci.yml`, then CI runs a `web` job that installs with `npm ci`, lints, type-checks and runs the tests, and fails when a test file still holds a test-first marker (decision 6). A pull request that changes neither skips it. `web` is a required check on both rulesets, and `CLAUDE.md` lists the `web/` install, run, test and lint commands.
- **AC12 (added):** Given `web/` running locally against staging (`npm run dev`, with `web/.env.local`), when the developer asks 3 questions whose pages staging has embedded, then each answer streams in, each shows 1 to 3 links that open the right page at the right heading, and each has a `questions` row with every AC7 column filled.

## Test plan

Route and `lib/` tests use Vitest with fake edges. Page tests use Vitest, Testing Library and jsdom, with `fetch` mocked to return a recorded stream. No test calls Gemini or Supabase. AC10 to AC12 are checked with evidence, recorded in Verification.

| Criterion | Test |
| --- | --- |
| AC1 | `chat page streams the answer as it arrives`; `chat page sends only the question`; `send is disabled while streaming and for a blank question` |
| AC2 | `chat page shows each source as a link to its heading`; `chat page shows no sources list without sources`; `chat page shows the error and lets the asker retry` |
| AC3 | `embeds the question as a search query at 768 dimensions`; `searches for the 5 closest chunks`; `answers from fewer than 5 chunks` |
| AC4 | `prompt holds only the retrieved chunks, best first, and the question`; `prompt tells the model to answer only from the chunks`; `calls the model named by GEMINI_MODEL once` |
| AC5 | `streams start with question_id, then text, sources and finish` |
| AC6 | `picks up to 3 distinct heading links, best first`; `links to the page top when a chunk has no anchor`; `takes the source title from the chunk's first line`; `streams no source when no chunk is found` |
| AC7 | `saves the question with answer, sources, score, latency, tokens and model`; `saves the row before finish`; `saves a null best score when no chunk is found` |
| AC8 | `rejects a bad body with 400 and calls nothing` (one case per rule); `accepts 1,000 characters and ignores unknown fields` |
| AC9 | `returns 502 when the embedding fails`; `returns 502 when the vector is not 768 values`; `returns 500 when the search fails`; `returns 502 when the model fails before its first text`; `ends with an error part when the model stops mid-answer`; `saves no row when a request fails`; `error bodies and logs hold no secret` |
| AC10 | Evidence: `match_chunks_returns_top_5`. The migration runs twice in a throwaway `pgvector/pgvector:0.8.2-pg17` container after `0001_init.sql`, with a few chunks of known vectors; `has_function_privilege` and `has_table_privilege` for the three roles. The privilege queries are run again on staging. |
| AC11 | Evidence: `web_job_runs_on_web_changes`. PR 1's CI run shows `web` passing, an earlier push with a marker shows it failing, and the rulesets list `web` as required. |
| AC12 | Evidence: `real_questions_on_staging`. 3 questions, each with its expected page, the links' targets and the saved row. Run on a day the ingest run hasn't used the embedding quota, using 3 of the 20 daily Flash answers. |

## Plan

<Filled by /plan-from-spec once the spec is approved: numbered steps, each with the files it touches and the criteria it covers.>

## Open questions

None open. The developer decided the following on 2026-12-11, taking each recommendation, and the spec above uses each decision.

1. **Three PRs under #12**, as in Delivery, the way spec 010 delivered #10, rather than three issues. The work looks like 3 to 4 days in all, too much for one PR to review.
2. **The threshold gate is #13's.** Until #13, the route calls the model for every question, and an empty index gives an answer with no sources and a null `best_score`.
3. **No fallback model in #12.** The route calls only `GEMINI_MODEL`. Architecture §5's `502` mentions the fallback, but the spike results leave the swap of main and fallback models to a separate ticket before M3. No such ticket exists on the board yet, so the developer creates it; it adds the fallback to this route. With Flash at 20 answers a day, it matters before #19.
4. **Sources are picked by similarity**, as in Interface step 5, before the model is called: simple to test. Having the model cite chunk numbers would put the sources after the text and need a citation parser. The M4 eval can show whether that switch is worth it.
5. **A failed request saves no row,** so `questions` holds only finished answers and every `question_id` (#14) belongs to one. Failures show in the server log only. **An embedding failure returns `502`,** so architecture §5's `502` row becomes "the question embedding, or the answer model and the fallback, failed before the first token".
6. **The TypeScript test-first marker is Vitest's `test.fails`,** which passes while the test fails and fails once it passes, the same as `xfail(strict=True)`. CI refuses any `.fails(` in `web/` tests, and `CLAUDE.md` → Testing rules gets one line saying so.

## Notes for other tickets

Not part of this ticket. Raise them when drafting these specs.

- **#13:** the gate goes between the search and the model call; the route already has the best similarity. "I don't know" sends its reply as the only `text-delta`, no `source-url` part, and saves the row with `model`, `input_tokens` and `output_tokens` null. The prompt rule extends #12's prompt.
- **#14:** `question_id` is in `start`'s `messageMetadata`. Its row exists once `finish` has arrived; a stream that ended with an `error` part has no row (decision 5).
- **#16:** `sources` is `[{ "url": "<page>#<anchor>", "title": "<page title> > <heading>" }]`, and `'[]'` means no source.
- **#18:** the limit check goes first, before the embedding, as one more edge passed to the route.
- **#19:** Vercel needs `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `GEMINI_API_KEY` and `GEMINI_MODEL` per environment, functions in `fra1` (spec 004), a function duration that allows a full answer to stream, and `0002_match_chunks.sql` applied to the database production uses.
- **M4 eval:** each `/api/ask` call uses one of Flash's 20 daily answers and one of the 1,000 daily embeddings shared with ingest.

## Done when

- [ ] All criteria have passing tests or recorded evidence
- [ ] Lint and type check pass
- [ ] `/verify-spec` shows no gaps
- [ ] PR 1 and PR 2 into `develop` with `Refs #12`; PR 3 with `Closes #12`
