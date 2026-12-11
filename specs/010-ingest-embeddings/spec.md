# Spec 010: `Python ingest: create embeddings and save chunks`

**Issue:** #10 · **Milestone:** M2 · **Status:** Tests approved (PR 1 2026-12-10, PR 2 2026-12-10); plan change approved (decision 13, 2026-12-11)

## Goal

Finish the ingest job. It embeds the chunks of new and changed pages with `gemini-embedding-2` at 768 dimensions, in batches that back off when Gemini's free limits are hit, and saves them with their page to `documents` and `chunks`. Every run records its start, finish, counts, status and error in `index_runs`, so the admin page (#15) can show the last run. After the first full run on staging, a vector search returns the right n8n page for 5 sample questions (PRD M2: "a search returns the right pages").

## Context

- **PRD:** §4 M2 ("n8n docs loaded, split and embedded in Supabase; a search returns the right pages"), §5 in scope ("docs loading and indexing"), §7 free tiers only, §8 risks "Gemini free-tier limits change or run out" and "Docs change after indexing".
- **Architecture:** §3 Loading the docs ("embeddings are made in batches with retries to stay inside Gemini's free limits"), §4 data model (`documents`, `chunks`, `index_runs`; `created_at` is the run's start), §6 (`gemini-embedding-2`, `output_dimensionality=768`), spike results (`gemini-embedding-2` free limits, read 2026-12-07: 100 requests a minute, 30,000 tokens a minute, 1,000 requests a day), §9. ADR 0003 (pipeline sitemap → pages → chunks → embeddings → upsert; this ticket adds the last two), ADR 0006 (Gemini behind one small layer, replaced by a fake in tests), ADR 0007.
- **Invariants that apply:** two embedding columns (this ticket fills `embedding_v1` only; `embedding_v2` stays null); similarity = `1 - (embedding <=> query)`; tests never call Gemini or Supabase; never print secret values; functional core, imperative shell.
- **Depends on:**
  - #9 (merged): `python -m ingest` reads `settings.docs_base_url` and `documents (url, content_hash)`, lists the sitemap's pages, and returns a `RunResult` with `urls`, `unchanged`, `chunked` (each `Page` with its chunks) and `failed`. Spec 009 hands this ticket two decisions: decision 5 (#10 deletes pages that left the sitemap) and decision 6 (#10 sets the failure threshold that marks a run `failed`).
  - #8 (merged): staging has the tables and the HNSW cosine index on `embedding_v1`.
  - #4 (merged): `GEMINI_API_KEY` is in `ingest/.env.example` and in both GitHub Environments. The staging and production keys share one free quota.
  - Spec 007: `documents.fetched_at` is "last time ingest read the page"; `updated_at` is set by the writer; `index_runs.error` is set when `status = 'failed'`.
- **Used by:** #11 (runs this job in an Action), #12 (embeds questions the same way and searches `embedding_v1`), #13 (sets `threshold_v1`), #15 (shows the latest `index_runs` row).
- **Size today:** the #9 real run (2026-12-09) gave 1,443 pages and 15,663 chunks of at most 200 MiniLM tokens; the sitemap lists 1,445 pages on 2026-12-10. A first full run embeds every chunk: at most about 3.1 M tokens. The free tier allows only 1,000 texts a day, so a first full index fills over about 16 daily runs (decision 13). Later runs embed only changed pages.

## Scope

**In:**

- The Gemini edge: a small function or class that holds the `google-genai` client and embeds a list of texts with `gemini-embedding-2` and `output_dimensionality=768`. It is injected, so tests use a fake.
- Core: batching, the retry rule, the response check (one vector per text, 768 values each), the failure threshold, and the run's status and error.
- Shell: per-page writes to `documents` and `chunks` in one transaction, `fetched_at` for unchanged pages, deleting pages that left the sitemap, opening and closing the `index_runs` row, and reading `GEMINI_API_KEY`. The database writes are injected, so tests use a fake that records them.
- The summary gains the lines in Interface, and the exit code follows the run's status.
- New dependency `google-genai`, at the version `api/` pins.
- Evidence on staging: a full run, a second run with no change, and the 5 sample questions.
- The ingest key: ADR 0008 (a paid key, decision 11), then ADR 0009 (back to the free key, decision 13), each with one line in PRD §7, architecture §3, §10, the spike results and the revision history, `CLAUDE.md` → Constraints, and the `ingest/.env.example` comment.

**Out:**

- MiniLM and `embedding_v2`: v2 tickets.
- The GitHub Action, its `workflow_dispatch`, `concurrency` group and timeout: #11.
- Embedding questions in the ask route, and tuning `threshold_v1`: #12, #13.
- The 40-question eval set: M4.
- Re-embedding unchanged pages after a change of embedding model or splitter: spec 009's Runbook (`delete from documents;`, then run again).
- Waiting ahead of time to stay under the per-minute limits, a Postgres in CI, and closing runs left `running` by a killed job: decisions 3, 9 and 8.

## Delivery: two PRs (decision 1)

One issue, one spec and one plan; two PRs into `develop`, merged in order.

| | PR 1: embed | PR 2: save and record |
| --- | --- | --- |
| Branch | `feat/010-ingest-embeddings` (the current one) | `feat/010-ingest-save`, created from `develop` after PR 1 is merged |
| Holds | The Gemini edge, batching, retries and the response check, with `google-genai`. Not wired into `main` yet, and no database writes. | The writes, the deletions, `index_runs`, the wiring into `main`, the summary lines, the exit code, the staging runs and the sample questions |
| Criteria | AC1 to AC3 at the embedder level: the batches, the retries and the error that stops the run | AC4 to AC10, and the run-level half of AC1 to AC3: unchanged pages are never sent, a stop marks the run `failed`, and no page of a bad batch is saved |
| Dependencies | `google-genai` | None new |
| Body | `Refs #10` | `Refs #10` (decision 12) |

- Each PR has its own tests-first step and its own commits, as in "How we work". `/verify-spec 10` runs on PR 2 and checks all ten criteria.
- A third, docs-only PR records the return to the free key, with `Refs #10` (decision 13, plan step 9b). A fourth, docs-only PR closes #10 once a daily run ends `succeeded` and gives the full-run evidence (plan step 10).
- PR 2 starts from `develop` after PR 1's squash merge, not from PR 1's branch.

## Interface

**Run** (from `ingest/`, with `SUPABASE_DB_URL` and `GEMINI_API_KEY` in `ingest/.env` or the environment):

```bash
python -m ingest
```

1. Checks that both variables are set, then reads `settings.docs_base_url` and every `documents (url, content_hash)` row, as in #9.
2. Inserts one `index_runs` row (`base_url`, status `running`) and keeps its id.
3. Reads the sitemap as in #9, then deletes every `documents` row whose `url` is not in the page list. Their chunks go with them (`on delete cascade`).
4. Fetches, extracts and chunks the pages as in #9.
5. Embeds the chunks of new and changed pages in batches. Once all of a page's chunks have vectors, one transaction:
   - upserts its `documents` row on `url` (`title`, `content_hash`, `fetched_at` = when the page was fetched, `updated_at = now()`),
   - deletes that document's old chunks,
   - inserts the new ones (`content`, `heading_anchor`, `token_count`, `embedding_v1`).

   Unchanged pages get only `fetched_at` set. Their chunks and `updated_at` stay as they are.
6. Closes the row (`finished_at`, `pages`, `chunks`, `status`, `error`), prints the summary, and exits `0` when the run succeeded or `1` when it failed.

Summary (the format, not real numbers):

```text
sitemap https://docs.n8n.io/sitemap.xml: 1445 pages
processed 1444 (unchanged 0, chunked 1444), failed 1, chunks 15690, max tokens 200
failed https://docs.n8n.io/connect/n8n-api/models: no main text
deleted 0 pages, saved 1444 pages, embedded 15690 chunks in 157 requests (12 retried)
index run 3: succeeded, 1444 pages, 15690 chunks
```

Exits `1` with a one-line message and writes nothing, not even an `index_runs` row, when `SUPABASE_DB_URL` or `GEMINI_API_KEY` is unset, the database can't be reached, or `settings` has no row. The first, third and fourth cases come from #9.

**Embedding:**

- Model `gemini-embedding-2`, a constant in code (decision 5), with `output_dimensionality=768` and no task type. Each chunk is sent as `title: <page title> | text: <content>` (decision 4), and its `content` keeps its `<page title> > <heading>` first line (spec 009, decision 3). Only the vector is stored; `chunks.content` holds the content without the `title: … | text:` wrapper.
- Batches of at most B chunks. B fits the API's per-request limit, and B × 200 tokens stays under 30,000, so one batch always fits in a minute's token budget. The plan sets B; 100 is expected.
- Retries: a 429, 500, 502, 503 or 504 answer, or a timeout, is retried with an exponential backoff. The waits add up to more than a minute, so the per-minute window has reset before the last attempt. The plan sets the attempts and the waits, and whether Gemini's suggested retry delay is used. Any other error, such as 400, 401, 403 or 404, is not retried.
- Response check: exactly one vector per text, each with 768 values. Anything else stops the run.
- No normalization. Cosine distance ignores vector length, so 768-value vectors need none.

**Run status:**

- `succeeded`: the sitemap was read, every batch was embedded, every write worked, and at most 10% of the listed pages failed.
- `failed`: anything else. `error` holds one line, for example:
  - `sitemap: can't read https://docs.n8n.io/sitemap.xml: HTTP 503`
  - `embedding: HTTP 429 after 6 attempts`
  - `database: OperationalError`
  - `152 of 1445 pages failed (over 10%)`
  - `interrupted`

  It never holds any part of the database URL or the API key. Database errors show only the error's class name, as in #9.
- A stop on embedding or on a write keeps every page saved before it. Pages not yet saved keep their old rows and hash, so the next run embeds them and skips the saved ones (Runbook).
- `pages` and `chunks` are `count(*)` of `documents` and `chunks` when the run ends: the size of the index the admin sees.

Names, modules and the database edge's shape are set in the plan.

## Data changes

- Schema: none. The job now writes `documents`, `chunks` (`embedding_v1` only) and `index_runs`.
- Env variables: none new. `GEMINI_API_KEY` is already in `ingest/.env.example`, and the ingest `Settings` now reads it. Its value is the free-tier key (decision 13), locally and in both GitHub Environments; `.env.example` gets a comment saying so.
- New dependency in `ingest/requirements.txt`: `google-genai==3.7.0`, as in `api/`.

## Runbook

- **A run failed on Gemini** (`embedding: HTTP 429 …` or another refusal): check the `gemini-embedding-2` limits in AI Studio. If the day's 1,000 texts are used up, run it again after midnight Pacific time. Pages saved before the stop are skipped as unchanged, so the run continues where it stopped. A first full index stops this way every day until it is complete (decision 13).
- **Force a full rebuild:** spec 009's Runbook, unchanged.

## Acceptance criteria

- **AC1:** Given 250 chunks from new or changed pages and a batch size of 100, when the job embeds them, then the embedder is called 3 times, with 100, 100 and 50 texts, each call with model `gemini-embedding-2` and `output_dimensionality=768`, and each chunk gets the vector at its own position in the response. Chunks of unchanged pages are never sent.
- **AC2:** Given Gemini answers a batch with 429, 5xx or a timeout, when the batch is retried, then each wait is longer than the one before, and a batch that succeeds on a later attempt is saved like any other. Given every attempt fails, then the run stops and is marked `failed`, with an error naming the last error and the number of attempts. Given a 400, 401 or 403, then the batch is not retried and the run stops (added).
- **AC3 (added):** Given a response with a different number of vectors than texts, or a vector that doesn't have 768 values, then the run stops and is marked `failed`, and no page in that batch is saved.
- **AC4:** Given a new or changed page whose chunks all have vectors, when it is saved, then `documents` has one row for its `url` with this run's `title`, `content_hash`, `fetched_at` and `updated_at`. `chunks` holds exactly the page's new chunks, each with `content`, `heading_anchor`, `token_count` and a 768-value `embedding_v1`, and `embedding_v2` null. Its earlier chunks are gone. The `documents` row and its chunks are written in one transaction.
- **AC5 (added):** Given the run stops partway, on embedding or on a write, then pages saved before stay saved, and pages not yet saved keep their earlier `documents` row, `content_hash` and chunks, so the next run embeds only them. Given a page whose fetch failed, then its stored rows don't change (spec 009, decision 5). Given an unchanged page, then only its `fetched_at` changes, and Gemini is not called for it.
- **AC6 (spec 009, decision 5):** Given stored documents whose `url` is not in the sitemap's page list, when the sitemap has been read, then those documents and their chunks are deleted, and the summary counts them. A run that can't read the sitemap deletes nothing.
- **AC7:** Given `settings` has been read, when the job runs, then it inserts one `index_runs` row with `base_url` and status `running` before reading the sitemap. At the end, it sets that row's `finished_at`, `pages` (documents stored), `chunks` (chunks stored), status `succeeded` and a null `error`, and exits `0`.
- **AC8 (spec 009, decision 6):** Given the sitemap can't be read, more than 10% of the listed pages failed, embedding stopped (AC2, AC3), or a database write failed, then the row gets `finished_at`, status `failed` and a one-line `error`, and the job exits `1`. A run in which 10% of pages or fewer failed still succeeds. Neither `error` nor the output holds any part of `SUPABASE_DB_URL` or `GEMINI_API_KEY` (added). Given `GEMINI_API_KEY` is unset, then the job exits `1` with `GEMINI_API_KEY is not set`, inserts no row and writes nothing (added). Given the job gets SIGINT after its row was inserted, then the page being written is rolled back, the row gets `finished_at`, status `failed` and `error = 'interrupted'`, and the job exits `1`. GitHub sends SIGINT first when it cancels a job, including on a timeout, and SIGTERM about 7.5 s later (added after review, decision 8).
- **AC9:** Given staging was indexed by this job, when each sample question below is embedded with `gemini-embedding-2` at 768 dimensions, in the query format of decision 4, and the 5 chunks with the highest `1 - (embedding_v1 <=> query)` are fetched, then for every question the expected page is the page of at least one of those 5 chunks. The rank and best similarity of each question are recorded for #13.
- **AC10 (added):** Given a second run right after a successful full run, with no docs change, when it runs, then every processed page is unchanged, Gemini is called 0 times, no chunk changes, and the new `index_runs` row ends `succeeded` with the same `pages` and `chunks` counts.

**Sample questions (AC9, decision 10).** Each expected page was checked against the sitemap and its headings on 2026-12-10. The questions avoid the pages' own heading words where possible, so a match means more than a keyword hit.

| # | Question | Expected page |
| --- | --- | --- |
| 1 | How do I make a node try again when it fails? | `https://docs.n8n.io/integrations/builtin/handle-rate-limits` |
| 2 | How can I get alerted when one of my workflows fails? | `https://docs.n8n.io/build/flow-logic/handle-errors-gracefully` |
| 3 | My scheduled workflow runs an hour off. How do I fix it? | `https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.scheduletrigger/common-issues` |
| 4 | How do I repeat some nodes until every item has been processed? | `https://docs.n8n.io/build/flow-logic/loop` |
| 5 | Can I import an npm package in the Code node on my self-hosted n8n? | `https://docs.n8n.io/deploy/host-n8n/configure-n8n/basic-configuration/configuration-examples/enable-modules-in-code-node` |

## Test plan

Unit tests replace Gemini with a fake embedder that returns made-up vectors or raises errors, and replace the database with a fake that records each write. `sleep` is injected, so retries take no real time. No test touches the network, Gemini or Supabase. The SQL is checked on staging (Evidence), since the testing rules keep a database out of the tests.

| Criterion | Test |
| --- | --- |
| AC1 | `test_chunks_are_embedded_in_batches_at_768_dimensions`, `test_each_chunk_gets_its_own_vector`, `test_unchanged_pages_are_not_embedded` |
| AC2 | `test_rate_limited_batch_is_retried_with_growing_waits`, `test_run_fails_after_the_last_attempt`, `test_bad_request_is_not_retried` |
| AC3 | `test_wrong_vector_count_stops_the_run`, `test_wrong_vector_size_stops_the_run` |
| AC4 | `test_page_is_saved_once_all_its_chunks_have_vectors`. Evidence `staging_rows_match_summary`: after the full run, `count(*)` of `documents` and `chunks` equals the summary's counts, no chunk has a null `embedding_v1`, and `vector_dims(embedding_v1)` is 768 for every chunk. Evidence `changed_page_replaces_its_chunks`: set one page's `content_hash` to `'x'` on staging and run again; that page alone is re-embedded, its chunk ids are new, and its chunk count matches the summary. |
| AC5 | `test_stop_keeps_pages_saved_before`, `test_pages_not_saved_are_left_as_stored`, `test_failed_page_keeps_its_rows`, `test_unchanged_page_only_gets_fetched_at` |
| AC6 | `test_pages_that_left_the_sitemap_are_deleted`, `test_sitemap_error_deletes_nothing`. Evidence `stale_page_is_deleted`: a `documents` row inserted by hand for `https://docs.n8n.io/not-a-page`, with one chunk, is gone after a run. |
| AC7 | `test_run_row_is_opened_before_the_sitemap_and_closed_with_counts`. Evidence `staging_index_run_row`: the full run's row has `status = 'succeeded'`, `finished_at > created_at`, a null `error`, and the summary's counts. |
| AC8 | `test_too_many_failed_pages_fail_the_run`, `test_failures_at_the_threshold_still_succeed`, `test_sitemap_error_fails_the_run`, `test_database_write_error_fails_the_run`, `test_unset_gemini_key_stops_before_writing`, `test_errors_never_show_secrets`, `test_interrupt_closes_the_run_as_failed`. Evidence `interrupted_run_is_closed`: a staging run stopped with Ctrl+C during embedding leaves its row `failed` with `error = 'interrupted'`, and the next run skips the pages saved before the stop. |
| AC9 | Evidence `sample_questions_find_their_pages`: a script that is not committed embeds each question and runs the top-5 cosine query on staging. The record shows each question's top 5 page URLs, the expected page's rank, and the best similarity. |
| AC10 | Evidence `second_run_embeds_nothing`: the second run's summary shows `unchanged` equal to `processed`, `embedded 0 chunks in 0 requests`, and its `index_runs` row has the same counts as the first. |

## Plan

About 1.5 days: PR 1 about half a day (steps 0 to 4), PR 2 about a day, of which about 1.5 hours are real runs on staging (steps 5 to 9). The spec already splits the ticket, so no further split is needed.

**Checked on 2026-12-10**, with `google-genai==3.7.0` in a throwaway venv in the scratchpad, an `httpx.MockTransport` instead of the network, and Google's embeddings and rate-limits docs (now at `aistudio.google.com/docs/embeddings` and `/docs/rate-limits`). Nothing from it is committed.

- **Batching trap.** `embed_content(contents=["a", "b"])` sends one request whose single `Content` holds both texts as parts, and gets back **one** aggregated embedding. The docs confirm it: "Gemini Embedding 2 produces a single aggregated embedding for multiple inputs." Wrapping each text in its own `types.Content(parts=[types.Part(text=t)])` sends one `batchEmbedContents` call with one request per text, and gets one embedding per text. A test pins this (AC1). AC3's count check would also catch it.
- **No task type.** The docs say: "You cannot use the `task_type` field for the `gemini-embedding-2` model." Instead they ask for text prefixes: `title: {title} | text: {content}` for documents (`title: none` when there is none), and `task: search result | query: {content}` for queries. Decision 4 was rewritten with this plan (step 0).
- **Other limits.** The docs recommend 768 dimensions and say the model renormalizes non-default sizes, so no normalization is needed. A text may be up to 8,192 tokens; chunks are about 200. The docs state neither the most texts per call nor whether a batch counts as one request: step 1 checked both (below).
- **Retries.** With no `retry_options`, the SDK makes one attempt (`tenacity.stop_after_attempt(1)`), so the job's own retry loop is the only one, and its waits and its count of retried requests are under test.
- **Errors.** A 429 raises `google.genai.errors.ClientError` and a 5xx raises `ServerError`, both with `.code`. Neither message contains the API key (checked with a fake key).
- **HTTP backend.** `google-genai` 3.7.0 brings `httpx2` and uses it by default. Passing `HttpOptions(httpx_client=httpx.Client(timeout=60))` makes it use `httpx`, already an ingest dependency. Timeouts are then `httpx.TimeoutException`, and the edge's tests can run the real SDK against an `httpx.MockTransport` without touching the network.
- **Step 1 result** (real calls with the free key, 2026-12-10):
  - A call with 100 texts, one `Content` each, gave 100 different 768-value vectors, every norm 1.0000, in 2.1 s. So `BATCH_SIZE = 100` is accepted.
  - It counted as **100 requests**. After 2 calls, AI Studio showed 200 of 1,000 for the day. After 10 calls, the next was refused: `embed_content_free_tier_requests, limit: 1000, model: gemini-embedding-2`.
  - `gemini-embedding-001` has the same free limits (100 a minute, 30K tokens a minute, 1,000 a day).
  - So a free-tier full index would take about 16 days, and ingest moved to a paid key (decision 11). The code doesn't change. Decision 13 later went back to the free key.

**Layout.** New modules follow the pipeline in `CLAUDE.md` (embeddings → upsert):

```text
ingest/ingest/embed.py    MODEL, DIMENSIONS, BATCH_SIZE, WAITS, EmbedCallError, EmbeddingError,
                          document_text, embed_batches (core: no google.genai import)        PR 1
ingest/ingest/gemini.py   gemini_client, gemini_embedder (edge: the SDK and its errors)       PR 1
ingest/ingest/save.py     SaveStats, save_pages, run_status (core)                            PR 2
ingest/ingest/store.py    Store: open_run, delete_missing, touch, save_page, close_run, close  PR 2
ingest/ingest/run.py      RunResult.fetched_at, Settings.gemini_api_key, main wiring           PR 2
ingest/tests/test_embed.py                                                                    PR 1
ingest/tests/test_save.py, additions to ingest/tests/test_run.py                              PR 2
```

**New dependencies:** `google-genai==3.7.0` (PR 1), as in `api/`. **Env variables:** none new; `GEMINI_API_KEY=` is already in `ingest/.env.example`.

**Constants** (in `embed.py`, with a comment pointing to the spike's limits): `BATCH_SIZE = 100` (unless step 1 says otherwise), and `WAITS = (2, 4, 8, 16, 32)` seconds. That is 6 attempts in all, and the 62 s of waits cover more than one per-minute window (spec Interface). Gemini's suggested retry delay is not used: the fixed waits already cover the window, and reading it would mean parsing the error body.

### PR 1: embed (branch `feat/010-ingest-embeddings`, the current one)

0. **Commit the approved spec and plan.**
   - File: `specs/010-ingest-embeddings.md`, with Status `Plan approved (<date>)`. Decision 4 and the parts that depend on it are rewritten after the "no task type" finding:
     - Decision 4: documents are sent as `title: <page title> | text: <chunk content>`, and #12 sends `task: search result | query: <question>`.
     - Interface → Embedding, first bullet: the same format, instead of "sent as it is".
     - Notes → #12: the query format.
   - Commit: `docs(specs): add plan for ingest embeddings` / `Refs #10`

1. **Check the request count and the batch size** (decision 2). Done on 2026-12-10: each text counts as a request ("Checked"), so this step ends with the paid-key decision (decision 11) and a docs commit.
   - Claude writes a scratchpad script that sends one `batchEmbedContents` call with 100 short texts, one `Content` each, and prints the number of vectors and their length, never the key.
   - The developer notes the `gemini-embedding-2` requests-per-day count on AI Studio's rate-limit page, runs the script with `GEMINI_API_KEY` from `ingest/.env`, and reads the count again.
   - A rise of 1: a batch is one request, and `BATCH_SIZE = 100` stays. A rise of 100: stop here. A first full run would then need about 16 days of quota, and the approach needs another look before the tests. A refused call (too many texts): lower `BATCH_SIZE` to what the error names, and run again.
   - Result: a rise of 100. The developer chose a paid key for ingest. Files: `docs/adr/0008-paid-gemini-key-for-ingest.md` (new), `docs/prd.md` §7, `docs/architecture.md` (§3, the spike results, §10, revision history), `CLAUDE.md` → Constraints, `ingest/.env.example` (comment), and this spec ("Checked", decision 11, Context, Scope, Data changes, Runbook, step 8, Notes).
   - The developer, outside the repo: creates a Google Cloud project for ingest, links it to a billing account, prepays at least $5, adds a budget alert, and creates two API keys (staging and production). They go in the `GEMINI_API_KEY` secret of both GitHub Environments and in `ingest/.env`. This is needed before step 8, not before the tests. Not done: billing needed a minimum payment of 90 €, so decision 13 kept the free key.
   - Commit: `docs(adr): use a paid Gemini key for ingest embeddings` / `Refs #10`

2. **Failing tests for PR 1** (AC1 to AC3 at the embedder level). Stop for approval.
   - File: `ingest/tests/test_embed.py`. Every test is marked `@pytest.mark.xfail(strict=True, reason="ACn: not implemented")` and imports app code (and `google.genai`, not installed until step 3) inside fixtures.
   - The fakes:
     - `embed_batch` is a callable that returns vectors or raises `EmbedCallError`, from a script of answers.
     - `sleep` records its waits.
     - The SDK tests build a real `genai.Client` on an `httpx.MockTransport` that records each request body and answers with made-up vectors, a 429, a 503, a 400, a 401, a 403, or an `httpx.ReadTimeout`.
   - The tests:
     - AC1:
       - `test_chunks_are_embedded_in_batches_at_768_dimensions`: 250 texts through `embed_batches` and the real SDK; 3 POSTs to `models/gemini-embedding-2:batchEmbedContents` with 100, 100 and 50 requests, each with `outputDimensionality: 768` and no `taskType`.
       - `test_each_chunk_gets_its_own_vector`: one `Content` per text, which pins the batching trap, and vectors come back in input order.
       - `test_document_text_has_the_documented_format` (added): `document_text("Google Sheets", "Google Sheets > Operations\n…")` gives `title: Google Sheets | text: Google Sheets > Operations\n…`.
     - AC2:
       - `test_rate_limited_batch_is_retried_with_growing_waits`: two 429s, then success; waits `[2, 4]`, and the vectors are returned.
       - `test_run_fails_after_the_last_attempt`: 429 every time; `EmbeddingError("HTTP 429 after 6 attempts")`, waits `[2, 4, 8, 16, 32]`, summing to more than 60.
       - `test_bad_request_is_not_retried`: 400, 401 and 403, one attempt each, no wait.
       - `test_gemini_errors_are_sorted_into_retried_or_not` (added): through the SDK, 429, 503 and a timeout become retried `EmbedCallError`s; 400, 401 and 403 don't; no message holds the fake key.
     - AC3: `test_wrong_vector_count_stops_the_run`, `test_wrong_vector_size_stops_the_run`. `embed_batches` raises `EmbeddingError` and yields nothing for that batch.
   - Run from `ingest/`: `pytest && ruff check . && ruff format --check .`. The 9 new tests show as xfailed, the 33 from #9 pass, and lint is clean.
   - The spec's Status becomes `Tests approved (PR 1, <date>)` in this commit.
   - Commit: `test(ingest): add failing tests for embedding in batches` / `Refs #10`

3. **Embed in batches with retries** (AC1, AC2, AC3).
   - Files: `ingest/requirements.txt` (adds `google-genai==3.7.0`), `ingest/ingest/embed.py`, `ingest/ingest/gemini.py`.
   - `embed.py` (core):
     - `document_text(title, content)` returns the documented document format.
     - `embed_batches(texts, embed_batch, sleep=time.sleep)` yields one list of vectors per `itertools.batched(texts, BATCH_SIZE)`.
     - A retried `EmbedCallError` sleeps the next wait in `WAITS`; after the last attempt it raises `EmbeddingError(f"{error} after 6 attempts")`. Any other `EmbedCallError` raises `EmbeddingError` at once.
     - The count and size check raises `EmbeddingError("100 texts gave 99 vectors")` or `EmbeddingError("vector of 3072 values, not 768")`.
   - `gemini.py` (edge):
     - `gemini_client(api_key)` builds the client on `httpx.Client(timeout=60)`.
     - `gemini_embedder(client)` returns `embed_batch(texts)`, which sends one `Content` per text with `output_dimensionality=768` and returns `[e.values for e in response.embeddings]`.
     - It turns `errors.APIError` into `EmbedCallError(f"HTTP {code}", retry=code in (429, 500, 502, 503, 504))`, and `httpx.TimeoutException` into `EmbedCallError("timed out", retry=True)`. Neither message uses the error's own text.
   - Nothing calls these from `main` yet.
   - Remove the markers in `test_embed.py`. `grep -rn xfail ingest/tests` prints nothing.
   - Added in this step: the SDK sends `timeout=None` on every request unless `HttpOptions.timeout` is set, which turns off the httpx client's own timeout, so a stuck call would wait forever. `gemini_client` sets `timeout=60_000` (60 s), and the new test `test_calls_time_out_after_60_seconds` (AC2) pins it. To make that testable, `gemini_client` takes an optional `transport`, and the `embedder` fixture now builds its client with `gemini_client`, so every SDK test runs on the job's own client settings. It failed before the code existed, as the marked tests did.
   - The `Tests approved (PR 1, …)` Status line was missed in step 2's commit and lands in this one.
   - Commit: `feat(ingest): embed texts with Gemini in batches with retries` / `Refs #10`

4. **Open PR 1** (AC1 to AC3, embedder level). No commit: GitHub only.
   - The developer pushes and opens the PR: `gh pr create --base develop --title "feat(ingest): embed chunks with Gemini in batches" --body "Refs #10"`. The `ingest` check runs and passes; `api` is skipped.
   - Before the squash merge: `gh pr view --json title` shows the Conventional Commits title, and `git status -sb` shows nothing ahead of origin.
   - No verification commit after PR 1: `/verify-spec 10` runs in PR 2 and records PR 1's CI run.

### PR 2: save and record (branch `feat/010-ingest-save`, from `develop` after PR 1's merge)

5. **Failing tests for PR 2** (AC4 to AC8, and the run-level half of AC1 to AC3). Stop for approval.
   - The developer runs `git switch develop && git pull && git switch -c feat/010-ingest-save`.
   - Files: `ingest/tests/test_save.py` (new) and `ingest/tests/test_run.py` (new tests and one new fixture), marked and importing inside fixtures as in step 2.
   - The fakes:
     - `FakeStore` records every call (`open_run`, `delete_missing`, `touch`, `save_page`, `close_run`, `close`) into an event list it shares with `FakeWeb`, so tests can check order. It raises `psycopg.OperationalError` or `KeyboardInterrupt` on a chosen call.
     - The fake `embed_batch` returns one made-up 768-value vector per text and counts its calls.
     - A new `ingest_main` fixture sets `SUPABASE_DB_URL` and a fake `GEMINI_API_KEY`, and calls `main` with these fakes and a recording `sleep`. The existing `main` fixture is left alone until step 7, so #9's tests keep passing.
   - `test_save.py` (core):
     - AC4: `test_page_is_saved_once_all_its_chunks_have_vectors`. A page whose chunks span two batches is saved after the second, once, with its chunks and vectors in order and its `fetched_at`.
     - AC5: `test_stop_keeps_pages_saved_before`, `test_pages_not_saved_are_left_as_stored`.
     - AC2, AC3 run-level: `test_embedding_error_saves_no_page_of_that_batch` (added; a stop in the second batch leaves the first batch's pages saved and none of the second's).
     - AC8: `test_too_many_failed_pages_fail_the_run`, `test_failures_at_the_threshold_still_succeed`. These use `run_status`, which gives `failed` with `"2 of 11 pages failed (over 10%)"` for 2 of 11, and `succeeded` for 1 of 10.
   - `test_run.py` (through `main`):
     - AC1 run-level: `test_unchanged_pages_are_not_embedded`.
     - AC5: `test_failed_page_keeps_its_rows`, `test_unchanged_page_only_gets_fetched_at`.
     - AC6: `test_pages_that_left_the_sitemap_are_deleted`, `test_sitemap_error_deletes_nothing`.
     - AC7: `test_run_row_is_opened_before_the_sitemap_and_closed_with_counts`.
     - AC8: `test_sitemap_error_fails_the_run`, `test_database_write_error_fails_the_run`, `test_unset_gemini_key_stops_before_writing`, `test_errors_never_show_secrets` (a fake key and the fake DB URL, with a store error whose message quotes both), `test_interrupt_closes_the_run_as_failed`.
   - Run: the 17 new tests xfail, the 42 existing ones pass, and lint is clean.
   - Added while writing the tests: `test_embedding_error_fails_the_run` (AC8, through `main`), because nothing else checked that an embedding stop marks the run `failed` (AC2, AC3). So 18 tests xfailed, and the 49 existing ones (step 3 added one) passed.
   - The spec's Status becomes `Tests approved (PR 1 <date>, PR 2 <date>)` in this commit.
   - Commit: `test(ingest): add failing tests for saving chunks and recording runs` / `Refs #10`

6. **Save pages as their vectors arrive** (AC4 and AC5 in the core, the run-level half of AC2 and AC3, and AC8's threshold).
   - Files: `ingest/ingest/save.py`, `ingest/ingest/run.py`.
   - `save_pages(chunked, fetched_at, embed_batch, save_page, sleep) -> SaveStats`:
     - Lays every chunk of `chunked` out in one list of `document_text(page.title, chunk.content)` texts.
     - Feeds them to `embed_batches`, through a wrapper that counts requests.
     - After each batch, calls `save_page(page, fetched_at[page.url], chunks, vectors)` for every page whose last chunk now has a vector.
     - `SaveStats` holds the pages saved, the chunks embedded, the requests, and the retried requests (requests minus batches). An `EmbeddingError` passes through after the pages already saved, so AC5 holds.
   - `run_status(listed, failed) -> tuple[str, str | None]` applies the 10% rule.
   - `run.py`: `run` records `datetime.now(UTC)` when each page is fetched, in a new `RunResult.fetched_at: dict[str, datetime]` field. It has a default, so #9's tests are unchanged.
   - Remove the markers in `test_save.py`.
   - Also in this step: a page with no chunk is saved without waiting for a vector, so it can't block the pages after it. PR 2's `Tests approved` Status line was missed in step 5's commit and lands in this one.
   - Commit: `feat(ingest): save each page once its chunks are embedded` / `Refs #10`

7. **Write to Supabase and record the run** (AC1 run-level, AC4, AC5, AC6, AC7, AC8).
   - Files: `ingest/ingest/store.py`, `ingest/ingest/run.py`, `ingest/tests/test_run.py` (existing fixture and two existing tests), `CLAUDE.md`.
   - `Store(db_url)`, the database edge:
     - `open_run(base_url) -> int` and `close_run(run_id, status, error) -> (pages, chunks)` each open their own short connection. So a broken work connection can still close the row. `close_run` sets `pages` and `chunks` from `count(*)` subqueries in the same `update … returning`.
     - The other methods share one work connection, opened at the first of them, which is after the fetch phase. It never sits idle for the 12 minutes of fetching.
     - `delete_missing(urls)`: `delete from documents where not (url = any(%s))`, and returns the row count.
     - `touch(fetched)`: `executemany` of `update documents set fetched_at = %s where url = %s`.
     - `save_page(...)`: `with conn.transaction():` an upsert on `url` (`returning id`, with `updated_at = now()` on update), `delete from chunks where document_id = %s`, and an `executemany` insert with `%s::extensions.vector` and the vector as `'[v1,v2,…]'` text. No `pgvector` package is needed.
   - `run.py`:
     - `Settings` gains `gemini_api_key: SecretStr | None = None`; empty counts as unset (`GEMINI_API_KEY is not set`).
     - `main(read_db, fetch, count_tokens, embed_batch=None, store=None, sleep=time.sleep)` follows the Interface:
       - Check both variables, read the database, `open_run`.
       - Then in one `try`: `run`, `delete_missing`, `touch` the unchanged pages, `save_pages`, `run_status`.
       - Each stop maps to an `error`: `SitemapError` to `sitemap: …`, `EmbeddingError` to `embedding: …`, `psycopg.Error` to `database: <class name>`, and `KeyboardInterrupt` to `interrupted`.
       - Then `close_run`, `store.close()`, the summary, and the exit code.
     - `summary(result)` is unchanged. `main` prints two more lines (`deleted … saved … embedded … in … requests (… retried)` and `index run <id>: <status>, <pages> pages, <chunks> chunks`), and on failure the one-line error on stderr.
   - `test_run.py`, existing tests that the new rules change:
     - The `main` fixture now also sets a fake `GEMINI_API_KEY` and passes a `FakeStore` and a fake `embed_batch`.
     - `test_database_url_is_read_from_dotenv` puts a fake key in its `.env`, since both variables are now checked before the database read.
     - `test_failed_page_is_reported_and_run_continues` lists 10 pages with 1 failed. Its 1 of 3 is now over the 10% threshold (decision 7).
   - `CLAUDE.md` → Commands → `ingest/` Run: "reads `SUPABASE_DB_URL` and `GEMINI_API_KEY` from `ingest/.env`; embeds new and changed pages and writes `documents`, `chunks` and `index_runs`".
   - Remove the last markers. `grep -rn xfail ingest/tests` prints nothing.
   - As done:
     - `test_database_url_is_read_from_dotenv` is unchanged. The `main` fixture sets `GEMINI_API_KEY` in the environment, which takes priority over the empty line in the test's `.env`, so the test still checks what it was written for.
     - `main` maps an error while opening or closing the run's row to `database: <class name>` and exits `1`. An error while opening it leaves no row. The other stops are mapped in `_index`, between the two.
     - `Settings` defaults both variables to an empty `SecretStr`, so a missing one is reported by name, and `ValidationError` is no longer caught.
     - Before the staging runs, Claude ran `Store` against a throwaway `pgvector/pgvector:0.8.2-pg17` container with `db/migrations/0001_init.sql` applied. Every method behaved as specified, including a save with a bad vector being refused and rolled back, and step 8's top-5 query ran. On Supabase, `extensions` is on the default search path, so `vector_dims` and `<=>` work unqualified; `Store` casts to `extensions.vector` explicitly and doesn't depend on it.
   - Commit: `feat(ingest): save chunks to Supabase and record each run` / `Refs #10`

8. **Runs on staging, in two parts** (decision 12). No commit: results go into the Verification section. The developer runs each command from `ingest/` with the staging values in `ingest/.env`, and pastes the output. Claude writes the SQL and the scratchpad script, and reads the results.

   **8a. On the free key, after the daily reset** (midnight Pacific time). One day's quota is 1,000 texts, so these three runs come in this order:
   1. **Interrupted run** (AC8 interrupt, AC5): `python -m ingest`, then Ctrl+C once embedding has started: after the fetch phase (about 12 minutes), when `select count(*) from documents` in another terminal shows a rising count. Expected: exit `1`, and the latest `index_runs` row is `failed`, `interrupted`, with a `finished_at`.
   2. **A changed and a stale page** (AC4, AC6), in SQL: set the first saved page's `content_hash` to `'x'` and note its chunk ids. Insert a `documents` row for `https://docs.n8n.io/not-a-page` with one chunk.
   3. **Run until the daily limit** (AC2, AC4, AC5, AC6, AC7, AC8): `time python -m ingest`. Expected:
      - The summary's `unchanged` count equals the pages run 1 saved, less the changed one.
      - The run stops at the daily limit: exit `1`, and stderr shows `embedding: HTTP 429 after 6 attempts`.
      - The row is closed `failed` with that error and its counts.
      - The changed page has new chunk ids, and the stale row and its chunk are gone.
      - SQL checks: `count(*)` of `documents` and `chunks` equal the row's `pages` and `chunks`, no `embedding_v1` is null, and `vector_dims` is 768 for every chunk.

   **8b. On the free key, one run a day until the index is complete** (decision 13):
   1. **Daily runs** (AC4, AC7): after each daily reset, `time python -m ingest`. Each run but the last stops at the daily limit, as 8a's run 3 did, and saves about 1,000 more chunks. The run that completes the index shows `unchanged` equal to the pages already saved, and its row is `succeeded`, with a null `error`, the summary's counts, and the same SQL checks as 8a.
   2. **Sample questions** (AC9): a scratchpad script embeds each question as `task: search result | query: <question>` at 768 dimensions and runs `select d.url, 1 - (c.embedding_v1 <=> %s::extensions.vector) as similarity from chunks c join documents d on d.id = c.document_id order by c.embedding_v1 <=> %s::extensions.vector limit 5`. It prints the 5 URLs, the expected page's rank and the best similarity per question. It uses 5 requests, on the same day if the last run left them, otherwise the next day.
   3. **Second run** (AC10): `python -m ingest` right after. Expected: `unchanged` equals `processed`, `embedded 0 chunks in 0 requests`, and the same counts on its row.

9. **Open PR 2 and verify what 8a proves** (decision 12).
   - The developer pushes and opens the PR: `gh pr create --base develop --title "feat(ingest): save embedded chunks and record index runs" --body "Refs #10"`. `ingest` runs and passes.
   - `/verify-spec 10` fills the Verification section with PR 1's CI run, the test runs and 8a's evidence, and lists 8b's checks (AC4 and AC7 on a full run, AC9, AC10) as open gaps.
   - Commit: `docs(specs): record verification for spec 010` / `Refs #10`
   - Push it **before** merging. `gh pr view --json title` shows the Conventional Commits title, `git status -sb` shows nothing ahead of origin, and the squash dialog keeps the PR title.

   **9b. Go back to the free key** (decision 13). No code changes:
   - The developer creates `docs/010-free-key` from `develop`.
   - Files: `docs/adr/0009-free-gemini-key-for-ingest.md` (new), ADR 0008's Status, `docs/prd.md` §7, `docs/architecture.md` (§3, §10, the spike results, revision history), `CLAUDE.md` → Constraints, `ingest/.env.example` (comment), this spec (Context, Scope, Delivery, Data changes, Runbook, the step 1 notes, steps 8b, 9b and 10, decisions 11 to 13, Notes, the AC9 and AC10 rows and Gaps, Done when) and `page.html`.
   - Commit: `docs(adr): keep ingest on the free Gemini key` / `Refs #10`
   - PR into `develop` with the body `Refs #10`.

10. **Close the gaps once the index is complete** (AC4, AC7, AC9, AC10).
    - After 8b, the developer creates `docs/010-ingest-full-run` from `develop`.
    - `/verify-spec 10` records 8b's evidence and closes the gaps.
    - Commit: `docs(specs): record full-run verification for spec 010` / `Refs #10`
    - PR into `develop` with the body `Closes #10`.

## Decisions

The developer approved the spec on 2026-12-10 and took every proposal in the draft's open questions.

1. **Two PRs for this issue**, as in spec 009 (decision 7): ten criteria are more than one PR should carry (Delivery).
2. **A batch's request count is checked in the plan**, before the tests: one real call with 2 texts, then the AI Studio usage page. If each text counts against the 1,000 a day, a first full run needs about 16 days of quota. AC5 lets a run that hits the daily limit continue on the next run either way.
3. **Backoff only, no waiting ahead of time**, as architecture §3 describes ("batches with retries"). The cost is some 429 answers: a batch of 100 chunks holds up to 20,000 tokens, so the second or third batch in a minute goes over 30,000. If the check in decision 2 shows that rejected requests count against the daily 1,000, a pacer becomes worth adding.
4. **Text prefixes, not a task type** (rewritten with the plan on 2026-12-10). Google's docs say `gemini-embedding-2` doesn't accept `task_type`, and ask for text prefixes instead. Chunks are sent as `title: <page title> | text: <content>`, and #12 sends questions as `task: search result | query: <question>`. Changing either later means embedding everything again.
5. **The embedding model name is a constant in code**, not an env variable. `embedding_v1`, `threshold_v1` and #12's query are all tied to this one model, and an env variable would only let ingest and the ask route drift apart. ADR 0006's "model names come from `.env`" is about the answer models.
6. **`index_runs.pages` and `chunks` are the size of the stored index** after the run, which is what the admin page shows. This run's own counts are in the summary.
7. **A run fails when more than 10% of the listed pages failed.** This is spec 009's example. Its real run had 1 failed page out of 1,443.
8. **An interrupted run closes its own row; #11 handles rows left by a hard kill.** Changed after review on 2026-12-10. On SIGINT, which GitHub sends first when it cancels a job or the job times out, the job rolls back the page it is writing, closes its row as `failed` with `error = 'interrupted'`, and exits `1` (AC8). Only a SIGKILL or a lost runner can still leave a row `running`. That row is no longer shown once the next run starts, because the admin page shows the latest row, but it stays `running` in the table. Marking such rows `failed` at the start of a run is left to #11, because only #11's `concurrency` group guarantees that no other run is going (Notes for other tickets).
9. **The SQL is checked on staging, not in CI.** The testing rules keep the database out of tests, so the writes are unit-tested through a fake, and the staging evidence checks the SQL. A Postgres service container in CI would need its own ticket in "Later".
10. **The five sample questions are approved** as listed under the acceptance criteria.
11. **Ingest embeds with a paid Gemini key** (2026-12-10, after plan step 1). The free tier counts each text as a request, and allows 100 a minute and 1,000 a day for both `gemini-embedding-2` and `gemini-embedding-001`, so a full index would take about 16 days. Ingest's key comes from its own Google Cloud project, linked to billing with a prepaid balance and a budget alert. A full run costs at most about $0.65. Answers and question embeddings keep free keys, and the free embedding quota is left to questions. The reasons and other options are in ADR 0008, which also amends PRD §7's "free tiers only". Superseded by decision 13.
12. **Staging evidence on the free key first** (2026-12-10). The paid key comes later, so plan step 8 is split. 8a runs on the free key and proves what one day's quota can: AC2, AC5, AC6, the failed paths of AC7 and AC8, and AC4 on the pages saved. PR 2 opens with `Refs #10`, and its verification lists the rest as gaps. 8b runs on the paid key: a full run that ends `succeeded` (AC4, AC7), the sample questions (AC9) and a second run (AC10). A docs-only PR then records it and closes #10. Until then, M2's "a search returns the right pages" stays open. Decision 13 moves 8b to the free key.
13. **Ingest stays on the free key** (2026-12-11, after PR 2's merge). Billing for the ingest project needed a minimum payment of 90 €, against about $0.65 for a full index. Since each run continues where the last one stopped (AC5), the first full index fills with one run a day: about 15 more runs from 2026-12-12, so it completes around 2026-12-26. While it fills, question embeddings share the day's quota, and production will need its own first index. ADR 0009 supersedes ADR 0008, and PRD §7's "free tiers only" holds with no exception.

## Open questions

- None.

## Notes for other tickets

Not part of this ticket. Raise them when drafting these specs.

- **#11:**
  - A run fetches for about 20 minutes (8a), then embeds at most 1,000 texts a day on the free key. Step 8 measures a full run, which the job's timeout must allow for. GitHub's default of 6 hours leaves plenty of room.
  - The Action reads the `GEMINI_API_KEY` secret, the free key (decision 13). Until the first full index is complete, each run stops at the daily limit and shows red.
  - Production's first full index needs about 16 more days on the shared quota, unless staging's `documents` and `chunks` rows are copied over; the vectors don't depend on the database (ADR 0009). Decide here or at the M2 release.
  - The job exits `1` when the run is `failed`, so the Action shows red.
  - A cancel or a timeout closes the run's row through SIGINT (decision 8). A SIGKILL or a lost runner leaves the row `running`. The admin page shows it as running until the next run starts, and the table keeps it as `running` for good. With the `concurrency` group, any `running` row at the start of an Action run is from a dead run, so the job could mark such rows `failed` with `error = 'did not finish'` when it starts. A local `python -m ingest` is outside that group, so the cleanup must not run there, or it could mark a live Action run as failed.
- **#12:** embed the question as `task: search result | query: <question>` with `gemini-embedding-2` and `output_dimensionality=768`, and no task type (decision 4). Any other format gives vectors that don't match the stored chunks as well. While a first full index fills, ingest uses the whole day's free quota, so question embeddings get a 429 on those days (decision 13).
- **#13:** AC9's best similarities are a first data point for `threshold_v1`.
- **#15:** the latest `index_runs` row has a null `finished_at` while the run is going.
- **#19:** the GitHub Environments' `GEMINI_API_KEY` stays a free key (ADR 0009), and answers, question embeddings and ingest share its quota.

## Verification

Checked on 2026-12-11 by /verify-spec, on PR 2 (decision 12). Claude ran the tests, the lint, the marker check, the file list and the `gh` checks. The developer ran plan step 8a on staging with the free key, because it needs the database URL and the key, and pasted the output of each run and SQL check. Claude wrote the SQL and read the results. Step 8b (paid key) hasn't run: it belongs to the docs PR.

- **PR 1:** #36, `feat(ingest): embed chunks with Gemini in batches`, body `Refs #10`, merged on 2026-12-10 as `de0fe68`. CI run [48530186264](https://github.com/chedli-marzo/docs-support-assistant/actions/runs/48530186264) on `1d249b6`: `changes` and `ingest` passed, `api` skipped.
- **PR 2:** #38, open, `feat(ingest): save embedded chunks and record index runs`. The body starts with `Refs #10` (decision 12). Its head `4a7dafc` is the local `HEAD`, so nothing is unpushed. CI run [48762392032](https://github.com/chedli-marzo/docs-support-assistant/actions/runs/48762392032): `changes` and `ingest` passed, `api` skipped. PR title run [48762392000](https://github.com/chedli-marzo/docs-support-assistant/actions/runs/48762392000): `pr-title` passed. The verification commit runs them again, and they must pass on the last push before the squash merge.
- **Files:** `git diff --stat develop...HEAD` lists `CLAUDE.md`, `ingest/ingest/run.py`, `save.py`, `store.py`, `ingest/tests/test_run.py`, `test_save.py` and this spec, which are the files plan steps 5 to 7 name. No new dependency.
- **Tests:** `pytest -v` in `ingest/` gives 67 passed: 16 in `test_embed.py` (PR 1, 10 functions, one with 7 cases), 6 in `test_save.py` and 12 new in `test_run.py` (PR 2, the 18 that step 5 marked), and #9's 33. `grep -rnE 'xfail|test\.fails' ingest/tests` prints nothing. `ruff check .` passes and `ruff format --check .` reports 17 files already formatted.
- **No real I/O in tests:** Gemini is a `FakeEmbed`, or the real SDK on an `httpx.MockTransport` (`test_embed.py`). The database is a `FakeStore` and a fake `read_db`, and pages come from a `FakeWeb`. No test builds a `Store`, a `psycopg` connection or a real HTTP transport.
- **SQL before staging:** Claude ran `Store` against a throwaway `pgvector/pgvector:0.8.2-pg17` container with `0001_init.sql` applied (step 7, as done). That isn't rerun here.
- **Real runs (step 8a, free key, 2026-12-11)**, by the developer from `ingest/` on `feat/010-ingest-save`, with the staging `SUPABASE_DB_URL` and the free key in `ingest/.env`, after the daily reset. The SQL was in the scratchpad, not committed. Staging was empty before: 0 rows in `documents`, `chunks` and `index_runs`.
  1. **Interrupted run:** `python -m ingest; echo "exit $?"`, stopped with Ctrl+C at 09:26 UTC, once 7 documents were saved:

     ```text
     ^Csitemap https://docs.n8n.io/sitemap.xml: 1444 pages
     processed 1443 (unchanged 0, chunked 1443), failed 1, chunks 15829, max tokens 200
     failed https://docs.n8n.io/connect/n8n-api/models: no main text
     index run 1: failed, 7 pages, 100 chunks
     interrupted
     exit 1
     ```

     `index_runs` row 1 is `failed` with `interrupted`. Its `created_at` is 09:06:07, which is when the job started, before the sitemap was read. Its `finished_at` is 09:26:06, and it holds 7 pages and 100 chunks. The fetch phase took about 19.5 minutes.
  2. **A changed page and a stale page**, set up in one SQL transaction:
     - `https://docs.n8n.io` (id 1, chunks `{1,2,3}`) got `content_hash = 'x'`.
     - `https://docs.n8n.io/not-a-page` (id 8) was inserted with one chunk (id 101).
  3. **A run until the daily free limit:** `time python -m ingest; echo "exit $?"`:

     ```text
     sitemap https://docs.n8n.io/sitemap.xml: 1444 pages
     processed 1443 (unchanged 6, chunked 1437), failed 1, chunks 15748, max tokens 200
     failed https://docs.n8n.io/connect/n8n-api/models: no main text
     index run 2: failed, 76 pages, 995 chunks
     embedding: HTTP 429 after 6 attempts
     python3 -m ingest  90.92s user 2.00s system 4% cpu 33:20.62 total
     exit 1
     ```

     The SQL checks after the run:
     - Row 2 is `failed` with `embedding: HTTP 429 after 6 attempts`, `finished_at > created_at`, 76 pages and 995 chunks.
     - `count(*)` gives 76 `documents` and 995 `chunks`, equal to the row.
     - No `embedding_v1` is null, and `vector_dims` is 768 for every chunk.
     - `https://docs.n8n.io` no longer has `'x'` as its hash. Its `updated_at` is 09:56:25, during this run, and its chunks are now `{102,103,104}`.
     - `not-a-page` has 0 rows, and no chunk is left without its document.

     Why the run stopped where it did:
     - **The daily limit stopped it.** Run 1 sent 100 texts and this run 9 batches of 100, which is the free tier's 1,000 a day.
     - **995 chunks** are the 97 kept from run 1's 6 unchanged pages plus 898 saved in this run. The last 2 vectors belonged to a page that wasn't complete yet, so it wasn't saved.
     - **Per-minute limits were retried.** Nine batches went through in about 13 minutes, at 100 texts a minute, so the per-minute 429s were retried and succeeded.

| Criterion | Result | Evidence |
| --- | --- | --- |
| AC1 | ✅ | `test_chunks_are_embedded_in_batches_at_768_dimensions`: 250 texts through `embed_batches` and the real SDK make 3 `batchEmbedContents` POSTs with 100, 100 and 50 requests. Each one is `models/gemini-embedding-2` with `outputDimensionality: 768` and no `taskType`. `test_each_chunk_gets_its_own_vector`: one `Content` per text, and the vectors come back in input order. `test_page_is_saved_once_all_its_chunks_have_vectors`: a page that spans two batches gets vectors 60 to 119, in order. Run level: in `test_unchanged_pages_are_not_embedded`, page `a` is unchanged and the embedder gets exactly the chunks of page `b`. |
| AC2 | ✅ | `test_rate_limited_batch_is_retried_with_growing_waits`: two 429s, then waits `[2, 4]` and the vectors are returned. `test_page_is_saved_once_all_its_chunks_have_vectors`: after a 429 and a retry, the batch's pages are saved, and `retried=1`. `test_run_fails_after_the_last_attempt`: 6 calls, strictly growing waits that add up to more than 60 s, and `HTTP 429 after 6 attempts`. `test_bad_request_is_not_retried`: 400 makes one call. `test_gemini_errors_are_sorted_into_retried_or_not`: through the SDK, 429, 500, 503 and a timeout are retried, 400, 401 and 403 are not, and no message holds the key. `test_embedding_error_fails_the_run`: the row is closed `failed` with `embedding: HTTP 400`, and the exit code is `1`. **Staging 8a:** run 3 stopped with `embedding: HTTP 429 after 6 attempts` and exit `1`. |
| AC3 | ✅ | `test_wrong_vector_count_stops_the_run`: `50 texts gave 1 vectors`, and nothing is yielded for that batch. `test_wrong_vector_size_stops_the_run`: `vector of 3072 values, not 768`. `test_embedding_error_saves_no_page_of_that_batch`: a short second batch leaves only page A saved, not B, although 40 of B's vectors came in the first batch. The run's `failed` row follows the same `EmbeddingError` branch that `test_embedding_error_fails_the_run` checks. |
| AC4 | ✅ | `test_page_is_saved_once_all_its_chunks_have_vectors`: each page is saved once, after its last vector, with its `fetched_at`, its chunk contents and their vectors in order. `Store.save_page` runs the upsert (`updated_at = now()`), the chunk delete and the inserts inside one `conn.transaction()`. `INSERT_CHUNK` leaves out `embedding_v2`, so it stays null. **Staging 8a:** the counts match the row, no vector is null, every vector has 768 values, and the changed page got new chunk ids. The full-index check is in the later PR (Gaps). |
| AC5 | ✅ | `test_stop_keeps_pages_saved_before`: a 400 on batch 2 leaves A saved, and B and C are never written. `test_pages_not_saved_are_left_as_stored`: a write error on B leaves A saved, and C is never written. `test_failed_page_keeps_its_rows`: a page whose fetch failed isn't saved, touched or deleted. `test_unchanged_page_only_gets_fetched_at`: `touch([a])`, and only `b` is saved. With `test_unchanged_pages_are_not_embedded`, Gemini is never called for the unchanged page. **Staging 8a:** run 3's `unchanged 6` is the 7 pages that the interrupted run saved, less the changed home page, which got new chunk ids. The 76 pages saved before the daily limit stayed saved. |
| AC6 | ✅ | `test_pages_that_left_the_sitemap_are_deleted`: `delete_missing([a])` runs after the sitemap fetch, the stored `old` is deleted, and the summary has `deleted 1 pages, …`. `test_sitemap_error_deletes_nothing`: no `delete_missing`. **Staging 8a:** the `not-a-page` row and its chunk are gone. |
| AC7 | ✅ | `test_run_row_is_opened_before_the_sitemap_and_closed_with_counts`: `open_run(base_url)` is the first event and the sitemap fetch the second. The run ends with `close_run(7, "succeeded", None)` then `close`, prints `index run 7: succeeded, 5 pages, 40 chunks` and exits `0`. The schema defaults `status` to `running`, and `CLOSE_RUN` sets `finished_at = now()` and the `count(*)` counts. **Staging 8a:** row 1's `created_at` is the job's start, 19 minutes before its first save. Both rows have `finished_at > created_at`, and row 2's counts match `count(*)`, but on `failed` rows. The `succeeded` row on staging is in the later PR (Gaps). |
| AC8 | ✅ | `test_too_many_failed_pages_fail_the_run`: 2 of 11 gives `failed` with `2 of 11 pages failed (over 10%)`. `test_failures_at_the_threshold_still_succeed`: 1 of 10 succeeds, and so does `test_failed_page_keeps_its_rows` through `main`, with exit `0`. `test_sitemap_error_fails_the_run`: one stderr line, `sitemap: can't read …: HTTP 503`. `test_embedding_error_fails_the_run` and `test_database_write_error_fails_the_run`: `database: OperationalError`. `test_unset_gemini_key_stops_before_writing`: `GEMINI_API_KEY is not set`, and the store gets no call at all. `test_errors_never_show_secrets`: a store error that quotes the DB URL and the key, and none of their parts in stdout, stderr or the row's `error`. `test_interrupt_closes_the_run_as_failed`: `KeyboardInterrupt` during a save closes the row `failed` with `interrupted` and exits `1`. Each of these exits `1` with `close_run(…, "failed", …)`. **Staging 8a:** the interrupted run and the run stopped by the daily limit were each closed `failed`, with a `finished_at` and exit `1`. Neither output holds any part of the database URL or the key. |
| AC9 | ⏳ later PR | Step 8b.2, the sample questions, needs the complete index: daily runs on the free key (decision 13). |
| AC10 | ⏳ later PR | Step 8b.3, a second run right after the run that completes the index (decision 13). |

**Gaps:**

- **Step 8b, planned for the docs PR (decision 12, plan step 10).** It covers AC4 and AC7 on a full run that ends `succeeded`, AC9 and AC10. Owner: the developer, with one run a day on the free key (decision 13): from `ingest/`, `time python -m ingest` until a run ends `succeeded`. Then the sample-question script (Claude writes it in the scratchpad), then `python -m ingest` again. Then `/verify-spec 10` on `docs/010-ingest-full-run`.

**Deviations from the plan:**

- **Stale pages are deleted after the fetch phase**, not straight after the sitemap as Interface step 3 lists it. Plan step 7 chose this so the work connection opens only after the 12-minute fetch phase, and never sits idle. AC6 still holds: the delete follows the sitemap read, and a run that stops before it deletes nothing.
- **Tests added beyond the test plan:** `test_document_text_has_the_documented_format`, `test_gemini_errors_are_sorted_into_retried_or_not` and `test_embedding_error_saves_no_page_of_that_batch` (in the plan), `test_calls_time_out_after_60_seconds` (step 3) and `test_embedding_error_fails_the_run` (step 5).
- **Narrower than the plan:** `test_bad_request_is_not_retried` checks only 400. The plan said 400, 401 and 403. 401 and 403 rest on `test_gemini_errors_are_sorted_into_retried_or_not`, which maps them to `retry=False`, the same branch. 502 and 504 are in `RETRY_CODES` but no test case uses them. The over-10% rule is tested on `run_status` alone, not through `main`, as step 5 planned.
- **Behaviour added:** a page with no chunk is saved without waiting for a vector (step 6). `Settings` defaults both variables to an empty `SecretStr`, and errors while opening or closing the run's row become `database: <class name>` in `main` (step 7, as done).
- **Commits:** each PR's `Tests approved` Status line landed one step late, in steps 3 and 6. `4a7dafc` merges `develop` into the branch to bring in #37, and the squash merge folds it.
- **Found on staging:**
  - The `deleted … saved … embedded … in … requests (… retried)` line prints only when `save_pages` returns, so both 8a runs, which stopped, skipped it. The spec shows the line only on a successful run. Printing it on a stop as well would need a change outside this spec, which is the developer's call.
  - The fetch phase took about 20 minutes, not the 12 of #9's run, and run 3 took 33:20 in all. The Notes for #11 assume about 12 minutes.
- **No `page.html`:** the page template came with #37, after this spec was drafted, so `specs/010-ingest-embeddings/` holds only `spec.md`. Spec 009 has no page either.

## Done when

- [x] PR 1: AC1 to AC3 have passing tests at the embedder level, lint passes, PR into `develop` with `Refs #10` (#36)
- [x] PR 2: AC4 to AC10 and the run-level half of AC1 to AC3 have passing tests, 8a's evidence is recorded, lint passes, PR into `develop` with `Refs #10` (#38)
- [ ] The return to the free key recorded (ADR 0009), PR into `develop` with `Refs #10`
- [ ] 8b's evidence (daily runs on the free key) recorded, and `/verify-spec` shows no gaps
- [ ] The docs PR into `develop` with `Closes #10`
