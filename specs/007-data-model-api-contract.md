# Spec 007: `Define the data model and API contract`

**Issue:** #7 · **Milestone:** M1 · **Status:** Tests approved (2026-12-09)

## Goal

Fix the database schema and the HTTP contract before any feature code. The SQL migration and the request and response shapes in `docs/architecture.md` §5 give the ingest, chat and admin tickets one shared definition, so they can't drift apart, and the v1 and v2 answer paths can be swapped without the UI or the eval changing.

## Context

- **PRD:** §2 users (asker, admin), §3 metrics (time to first word, cost per 1,000 questions, "I don't know" rate), §5 in scope (answers with sources, ratings, basic logs, re-index, configurable docs base URL), §7 privacy (no personal data, only the question text logged).
- **Architecture:** §2 answer flow, §4 data model, §5 API contract, §6 models.
- **Invariants that apply:** every table has `created_at timestamptz not null default now()`; the six table names; two embedding columns with per-model thresholds, never compared across models; `questions` logs the embedding model; the `/api/*` contract is fixed across v1 and v2 and the eval calls `/api/ask`; no personal data (hashed IP only).
- **Depends on:** #3 (spike: `gemini-embedding-2` returns 3072 values by default and accepts `output_dimensionality` 768 or 1536; pgvector's HNSW and IVFFlat indexes take at most 2,000 dimensions). #4 (pgvector 0.8.2 in schema `extensions` on both Supabase projects; RLS is left to #8). Used by #8, #10, #12 to #18.

## Scope

**In:**

- `db/migrations/0001_init.sql`: the `vector` extension, the six tables with their keys and checks, and one seeded `settings` row.
- `docs/architecture.md`: §5 gets the request and response shapes; §4 and §6 are brought in line with the migration; one revision history line.
- `CLAUDE.md`: the "Two embedding columns" invariant states 768 dimensions for `embedding_v1`.

**Out:**

- Applying the migration to Supabase, the HNSW index on `embedding_v1`, RLS on every table and making the file re-runnable: #8. Nothing is applied before #8, so #8 edits this file instead of adding a second one.
- Any other index. Each one is added by the ticket whose query needs it.
- Route, ingest and UI code: #10, #12 to #18.
- FastAPI `/v1/ask` and `/v1/feedback` shapes: v2 tickets. They may choose any shape as long as `/api/*` stays as defined here.
- The rate-limit window, the IP hash key and cleanup of old `rate_limits` rows: #18.
- Admin login flow and who counts as admin: #15.
- Removing the old site's documents after the base URL changes: #10 and #17. Chunks cascade, so this is one delete on `documents`.
- The spike results and "Open items for the spike" sections of `architecture.md`: #6. Both tickets edit `architecture.md`, so the second one to merge rebases.

## Interface

The text below goes into `docs/architecture.md` §5, adjusted only for wording.

Our own JSON fields use snake_case (#14 already names `question_id`). Parts of the AI SDK stream keep the SDK's own camelCase field names.

### `POST /api/ask` (public, rate limited per visitor)

Request, `Content-Type: application/json`:

```json
{ "question": "How do I retry a failed node?" }
```

- `question`: string, 1 to 1,000 characters, not only whitespace. Same rule as the spike's `/v1/ask`. Unknown fields are ignored.

Response `200`: `text/event-stream` in the Vercel AI SDK UI message stream format (header `x-vercel-ai-ui-message-stream: v1`). Each event is `data: <json>`, and the stream ends with `data: [DONE]`.

| Part | Example | Notes |
| --- | --- | --- |
| `start` | `{"type":"start","messageMetadata":{"question_id":"8f1c…"}}` | First part. The `questions.id` of this question, sent to `/api/feedback`. |
| `text-start`, `text-delta` (repeated), `text-end` | `{"type":"text-delta","id":"answer","delta":"Open the node's"}` | The answer text. |
| `source-url` (0 to 3) | `{"type":"source-url","sourceId":"1","url":"https://docs.n8n.io/flow-logic/error-handling/#retry","title":"Error handling"}` | The page URL plus the heading anchor. Read anywhere before `finish`; #12 picks where they go. |
| `finish` | `{"type":"finish"}` | Last part before `[DONE]`. |

An answer, byte for byte as the client receives it (each event is one `data:` line followed by a blank line):

```text
data: {"type":"start","messageMetadata":{"question_id":"8f1c2a4e-5b6d-4c3e-9f10-2a3b4c5d6e7f"}}

data: {"type":"text-start","id":"answer"}

data: {"type":"text-delta","id":"answer","delta":"Open the node's settings "}

data: {"type":"text-delta","id":"answer","delta":"and turn on Retry On Fail."}

data: {"type":"text-end","id":"answer"}

data: {"type":"source-url","sourceId":"1","url":"https://docs.n8n.io/flow-logic/error-handling/#retry","title":"Error handling"}

data: {"type":"finish"}

data: [DONE]

```

"I don't know" is the same stream with the #13 reply as the only `text-delta` and no `source-url` event. A failure mid-answer replaces `finish` with `data: {"type":"error","errorText":"The answer stopped early. Please try again."}`.

This is the AI SDK 5 UI message stream, the format `useChat` reads. It replaced AI SDK 4's data stream lines (`0:"Hello "`, `d:{…}`, `e:{…}`), which `useChat` no longer reads. Token usage is not sent to the browser; it is logged in `questions.input_tokens` and `output_tokens`.

- **Answer:** 1 to 3 `source-url` parts.
- **"I don't know":** the same shape, with the fixed reply text (wording set by #13) and **no** `source-url` part. Zero sources is the one signal the UI (#13), the admin "no source" filter (#16) and the eval use. Below the threshold, Gemini is not called.
- **Failure after the stream started:** an `{"type":"error","errorText":"<message>"}` part, then the stream ends with no `finish`.

Errors before the stream starts return JSON `{ "error": "<message for the asker>" }`:

| Status | When |
| --- | --- |
| `400` | Body is not JSON, or `question` is missing, blank or over 1,000 characters. |
| `429` | The visitor is over the rate limit (#18). `Retry-After` header in seconds. Gemini is not called. |
| `502` | The answer model and the fallback both failed before the first token. |
| `500` | Any other server error, for example the database is unreachable. |

### `POST /api/feedback` (public)

Request:

```json
{ "question_id": "8f1c…", "rating": 1 }
```

- `question_id`: the UUID from the `start` part of `/api/ask`.
- `rating`: `1` (thumbs up) or `-1` (thumbs down).

| Status | When |
| --- | --- |
| `204` | Saved on the `questions` row. Rating the same answer again overwrites the earlier rating. |
| `400` | Body is not JSON, `question_id` is not a UUID, or `rating` is not `1` or `-1`. |
| `404` | No question has that id. |
| `500` | Any other server error. |

### Admin routes

Every `/api/admin/*` route checks the Supabase Auth session on the server (#15). Without a valid admin session it returns `401 { "error": "<message>" }` and changes nothing.

**`POST /api/admin/reindex`.** No body. The server calls GitHub's `workflow_dispatch` for the ingest workflow, with the environment and ref taken from its own environment variables (#15). The Action reads `settings.docs_base_url` and writes the `index_runs` row (#10, #17).

| Status | When |
| --- | --- |
| `202` | GitHub accepted the dispatch. No body. The run appears on the dashboard once the Action writes its row. |
| `502` | GitHub refused the dispatch or did not answer. |

**`PUT /api/admin/settings`.**

```json
{ "docs_base_url": "https://docs.n8n.io" }
```

- `docs_base_url`: an absolute `https://` URL (#17).

| Status | When |
| --- | --- |
| `204` | Saved, and `updated_at` set. The next re-index uses it. |
| `400` | Body is not JSON, or `docs_base_url` is missing or not an absolute `https://` URL. |

**Admin page reads (no route).** The admin page is rendered on the server and reads with the server-only Supabase key: the latest `index_runs` row (#15); the newest `questions`, with the filters "no source" (`sources = '[]'`) and "thumbs down" (`rating = -1`) (#16); and `settings` (#17). Thresholds have no route, because no story asks to edit them in the UI. They change in the Supabase SQL editor.

### v2

`/api/ask` and `/api/feedback` keep these shapes. Next.js forwards them to FastAPI `/v1/ask` and `/v1/feedback` with the shared API key and passes the response through or maps it to this format.

## Data changes

New file `db/migrations/0001_init.sql`. It runs `create schema if not exists extensions` and `create extension if not exists vector with schema extensions` first, so a clean database works without #4's manual step. Every table also has `created_at timestamptz not null default now()`; it is left out of the tables below.

**`documents`**: one row per docs page.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `bigint` identity, primary key | |
| `url` | `text not null unique` | Page URL, no anchor. Ingest upserts on it. |
| `title` | `text not null` | |
| `content_hash` | `text not null` | Ingest skips unchanged pages. |
| `fetched_at` | `timestamptz not null` | Last time ingest read the page. |
| `updated_at` | `timestamptz not null default now()` | Last time the row changed. |

**`chunks`**: about 200 tokens of one page.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `bigint` identity, primary key | |
| `document_id` | `bigint not null references documents (id) on delete cascade` | The cascade runs from parent to child: deleting a `documents` row deletes its `chunks`. Deleting a chunk leaves its document. |
| `content` | `text not null` | |
| `heading_anchor` | `text` | Null for text before the page's first heading (added); the link then points to the page top. |
| `token_count` | `integer not null`, `> 0` | |
| `embedding_v1` | `extensions.vector(768)` | `gemini-embedding-2` with `output_dimensionality=768`. Null until embedded. |
| `embedding_v2` | `extensions.vector(384)` | all-MiniLM-L6-v2. Null until v2 fills it. |

**`index_runs`**: one row per ingest run, written by the Action.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `bigint` identity, primary key | |
| `base_url` | `text not null` | The `docs_base_url` this run loaded. |
| `finished_at` | `timestamptz` | Null while running. |
| `pages` | `integer not null default 0` | |
| `chunks` | `integer not null default 0` | |
| `status` | `text not null default 'running'`, one of `running`, `succeeded`, `failed` | |
| `error` | `text` | Set when `status = 'failed'`. |

`created_at` is the run's start time: the Action inserts the row when it starts. There is no separate `started_at` column.

**`questions`**: one row per question asked.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid primary key default gen_random_uuid()` | A UUID, not a counter (added): a visitor can't rate other people's answers by guessing ids, and the route can create the id before the row exists, to send it in the `start` part. `gen_random_uuid()` is built into Postgres 13 and later, so no `uuid-ossp` extension is needed. |
| `question` | `text not null` | The only visitor text stored. |
| `answer` | `text not null` | The streamed answer, or the "I don't know" reply. |
| `sources` | `jsonb not null default '[]'` | `[{ "url": "…#anchor", "title": "…" }]`, the same 0 to 3 links that were streamed. |
| `best_score` | `double precision` | Best similarity. Null when retrieval returned no chunk, for example an empty index (added). |
| `rating` | `smallint`, null, `1` or `-1` | Null until rated. |
| `latency_ms` | `integer not null` | Request received to first answer text sent (PRD §3 metric). |
| `input_tokens` | `integer` | Null when Gemini was not called. |
| `output_tokens` | `integer` | Null when Gemini was not called. |
| `model` | `text` | The model that answered (main or fallback). Null when Gemini was not called. |
| `embedding_model` | `text not null` | `gemini-embedding-2` or `all-MiniLM-L6-v2`. |

**`settings`**: exactly one row.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `boolean primary key default true`, `check (id)` | Allows only one row (added). |
| `docs_base_url` | `text not null` | Seeded `https://docs.n8n.io`. |
| `threshold_v1` | `double precision not null`, between 0 and 1 | For `embedding_v1`. Seeded `0.5`, a placeholder (decision 5). |
| `threshold_v2` | `double precision not null`, between 0 and 1 | For `embedding_v2`. Seeded `0.5`, a placeholder (decision 5). |
| `updated_at` | `timestamptz not null default now()` | |

**`rate_limits`**: one row per visitor per window.

| Column | Type | Notes |
| --- | --- | --- |
| `ip_hash` | `text not null` | Never the raw IP. |
| `window_start` | `timestamptz not null` | |
| `request_count` | `integer not null default 0` | Named `request_count` rather than `count`, which is also a SQL function name. |
| | `primary key (ip_hash, window_start)` | |

"One row per visitor per window" in SQL terms: `primary key (ip_hash, window_start)`, so a second row with the same hashed IP and the same window start is refused. A primary key is already unique and not null, so there is no separate `unique` constraint. #18 counts a request with an upsert, for example `insert … on conflict (ip_hash, window_start) do update set request_count = rate_limits.request_count + 1`.

No env variable changes.

## Acceptance criteria

- **AC1:** Given a clean Postgres with pgvector 0.8.2, at the Postgres major version the Supabase projects run, when `db/migrations/0001_init.sql` runs with `psql -v ON_ERROR_STOP=1`, then it exits 0, `vector` is installed in schema `extensions`, and schema `public` holds exactly the tables `documents`, `chunks`, `index_runs`, `questions`, `settings` and `rate_limits`, with the columns and types in Data changes.
- **AC2:** Given the migrated database, when the columns are listed, then every table has `created_at` of type `timestamp with time zone`, not null, default `now()`, and `documents` and `settings` also have `updated_at` with the same definition.
- **AC3:** Given the migrated database, then `chunks.embedding_v1` is `vector(768)` and `chunks.embedding_v2` is `vector(384)`, both nullable. Inserting a chunk with a 3,072-value `embedding_v1` or a 768-value `embedding_v2` is refused with a dimension error (added).
- **AC4 (added):** Given the migrated database, then: a second `documents` row with the same `url` is refused; a chunk whose `document_id` doesn't exist is refused; deleting a document deletes its chunks; `questions.rating` accepts null, `1` and `-1` and refuses `0` and `2`; `index_runs.status` refuses a value outside `running`, `succeeded`, `failed`; a second `rate_limits` row with the same `ip_hash` and `window_start` is refused; a `questions` row inserted without an `id` gets a UUID.
- **AC5 (added):** Given the migrated database, then `settings` holds exactly one row, with `docs_base_url = 'https://docs.n8n.io'` and both thresholds set. Inserting a second row is refused, and setting a threshold below 0 or above 1 is refused.
- **AC6:** Given `docs/architecture.md` §5, then it defines `POST /api/ask` as in Interface: the request, the stream parts with `question_id` and 1 to 3 sources, a raw stream example, "I don't know" as zero sources, the in-stream error part, and the `400`, `429`, `502` and `500` errors with their JSON body.
- **AC7:** Given `docs/architecture.md` §5, then it defines `POST /api/feedback` as in Interface: the request, `204`, `400`, `404`, `500`, and that rating again overwrites the earlier rating.
- **AC8:** Given `docs/architecture.md` §5, then it defines the admin routes as in Interface: `POST /api/admin/reindex` and `PUT /api/admin/settings` with their bodies and status codes, the `401` on every admin route without an admin session, and which data the admin page reads without a route. Each of the stories #12 to #18 finds there the route and fields it needs.
- **AC9 (added):** Given the docs, then `architecture.md` §4 uses the migration's column names and points to `db/migrations/0001_init.sql` for exact types, §6 states that `gemini-embedding-2` is used at 768 dimensions, requested by both ingest and the ask route, the `CLAUDE.md` invariant "Two embedding columns" states the same, and the revision history has a line for this change.

## Test plan

This ticket adds SQL and documentation, and the testing rules keep pytest away from Supabase, so each criterion is checked with evidence. The migration runs in a throwaway local container (`pgvector/pgvector`, tag pinned to pgvector 0.8.2 and Supabase's Postgres major version), not in Supabase, which is #8's job. The Verification section records each query and its result.

| Criterion | Test |
| --- | --- |
| AC1 | Evidence: `migration_applies_on_clean_database`. `psql -v ON_ERROR_STOP=1 -f db/migrations/0001_init.sql` exits 0; `\dx vector` shows schema `extensions`; `\dt public.*` lists the six tables; `\d <table>` for each matches Data changes. |
| AC2 | Evidence: `every_table_has_created_at`. One `information_schema.columns` query for `created_at` and `updated_at` returns six `created_at` rows and two `updated_at` rows (`documents`, `settings`), all `timestamp with time zone`, `NO` nullable, default `now()`. |
| AC3 | Evidence: `embedding_columns_have_fixed_sizes`. `format_type(atttypid, atttypmod)` shows `vector(768)` and `vector(384)`; two inserts with the wrong size each fail with `expected 768 dimensions` / `expected 384 dimensions`. |
| AC4 | Evidence: `constraints_refuse_bad_rows`. One statement per rule, each run alone and expected to fail (or, for the cascade and the UUID default, expected to succeed with the stated result). |
| AC5 | Evidence: `settings_has_one_seeded_row`. `select * from settings` returns one row; a second insert and an update to `threshold_v1 = 1.5` both fail. |
| AC6 | Evidence: `ask_contract_documented`. The PR diff of `architecture.md` §5 checked against Interface and against #12, #13 and #18. |
| AC7 | Evidence: `feedback_contract_documented`. The PR diff checked against Interface and #14. |
| AC8 | Evidence: `admin_contract_documented`. The PR diff checked against Interface and #15, #16 and #17. |
| AC9 | Evidence: `docs_match_migration`. The PR diff of `architecture.md` §4 and §6 and of `CLAUDE.md`, with each §4 column name found in the migration. |

## Plan

This should take about half a day to a day, so the ticket does not need splitting. As in #4 and #5, no pytest tests are written: the ticket adds SQL and documentation, and every criterion is checked with evidence (see the test plan). Step 1 records that the criteria fail today, which takes the place of the failing-tests step. Approving this plan also counts as `Tests approved`.

No new dependencies and no env variables. Docker Desktop, already installed, runs the throwaway database. No SQL linter exists in the repo, and the CI `api` job skips this PR because nothing under `api/` changes.

0. **Commit the plan.** The spec itself was committed in `0daadb8`.
   - File: `specs/007-data-model-api-contract.md`, with the Status line set to `Tests approved (2026-12-09)`.
   - Commit: `docs(specs): add plan for data model and API contract` / `Refs #7`

1. **Baseline: the criteria fail today** (AC1 to AC9). No commit: these are read-only checks. Already confirmed on 2026-12-09 while writing this plan:
   - `ls db` fails, so there is no migration (AC1 to AC5).
   - `grep -c -E "question_id|text/event-stream|/api/admin" docs/architecture.md` returns `0` (AC6 to AC8).
   - `grep -n 768 CLAUDE.md docs/architecture.md` finds nothing (AC9).
   - The image `pgvector/pgvector:0.8.2-pg17` exists on Docker Hub (`docker manifest inspect`).
   - **The developer** reads the Postgres version of the staging project in Supabase (Project Settings → Infrastructure). If it is not 17, step 2 uses the `0.8.2-pg<major>` tag instead. This read needs no secret.
   - **The developer** starts Docker Desktop. The daemon was not running on 2026-12-09.

2. **Write the migration and check it in a throwaway database** (AC1, AC2, AC3, AC4, AC5). File: `db/migrations/0001_init.sql`.
   - **Contents, in this order:**
     - `begin;`
     - `create schema if not exists extensions;` then `create extension if not exists vector with schema extensions;`
     - `documents`, `chunks`, `index_runs`, `questions`, `settings`, `rate_limits`, with exactly the columns, types, defaults and checks in Data changes. Parents come before children, so `documents` comes before `chunks`.
       - `bigint generated always as identity primary key` for the `id` columns.
       - `rating smallint check (rating in (-1, 1))`, which lets null through.
       - `settings.id boolean primary key default true check (id)`.
     - `insert into settings (docs_base_url, threshold_v1, threshold_v2) values ('https://docs.n8n.io', 0.5, 0.5);`
     - `commit;`
     - `begin` and `commit` are in the file, so a failure halfway leaves nothing behind, whether it runs through `psql` or the Supabase SQL editor (#8).
     - No `if not exists` on the tables, no indexes and no RLS: these belong to #8 (spec Out).
   - **Throwaway database.** Claude runs this and shows the output. The container uses `--rm`, has no published port and uses `trust` auth, so no password is involved:
     - `docker run -d --rm --name pg007 -e POSTGRES_HOST_AUTH_METHOD=trust pgvector/pgvector:0.8.2-pg17`
     - Wait until `docker exec pg007 pg_isready -h 127.0.0.1 -U postgres` succeeds. Checking over TCP, not the socket, skips the brief window while the image initialises and restarts.
     - `docker exec -i pg007 psql -U postgres -v ON_ERROR_STOP=1 < db/migrations/0001_init.sql` exits 0 (AC1). The container's own `psql` runs it; the host's is version 14.
   - **Checks.** These are queries in a script in the scratchpad, which is not committed. Step 5 copies the queries and their results into the Verification section.
     - AC1: `\dx vector` (schema `extensions`), `\dt public.*` (exactly six tables), and `\d <table>` for each table, compared with Data changes.
     - AC2: one `information_schema.columns` query for `created_at` and `updated_at`.
     - AC3: `format_type(atttypid, atttypmod)` for both embedding columns.
     - AC3 to AC5 negative rules: one `do` block per rule. Each block runs the bad statement and catches only the expected error: `data_exception` for a wrong vector size, `unique_violation`, `foreign_key_violation` or `check_violation`. It then raises `ok: <rule>`. If the statement succeeds, the block raises an exception, so a missing rule shows as an error, not as silence.
     - AC4 positive rules: delete a document and count its chunks (0); insert a `questions` row without an `id` and check the `id` is not null; set `rating` to null, `1` and `-1`.
     - AC5: `select count(*) from settings` returns 1 with the seeded values.
     - `docker stop pg007` removes the container.
   - Commit: `feat(db): add initial schema migration` / `Refs #7`

3. **Bring the data-model docs in line with the migration** (AC9, except the revision line). Files: `docs/architecture.md` (§4, §6), `CLAUDE.md`.
   - §4: column names as in the migration (`latency_ms`, `input_tokens` and `output_tokens`, `created_at` as the run start, `request_count`), plus one line: "Exact columns and types: `db/migrations/0001_init.sql`."
   - §6: `gemini-embedding-2` at 768 dimensions (`output_dimensionality=768`), requested by both ingest and the ask route.
   - `CLAUDE.md` → Invariants → "Two embedding columns": `chunks.embedding_v1` (`gemini-embedding-2`, 768, ingest and query both request `output_dimensionality=768`).
   - Check: every column name §4 mentions appears in `db/migrations/0001_init.sql` (`grep`).
   - Commit: `docs(architecture): align data model with the migration` / `Refs #7`

4. **Write the API contract into §5** (AC6, AC7, AC8, and the AC9 revision line). File: `docs/architecture.md`.
   - §5 keeps its three existing bullets, then adds the spec's Interface: the casing rule, `POST /api/ask` with the raw stream example, `POST /api/feedback`, the admin routes, the admin page reads and v2 forwarding.
   - Revision history: "Dec 9, 2026: data model columns and API request and response shapes (#7)."
   - Check: each story finds its route and fields in §5: #12 and #13 (`/api/ask`, `question_id`, zero sources for "I don't know"), #14 (`question_id`, `rating`), #15 (`POST /api/admin/reindex`, latest `index_runs` row), #16 (filters), #17 (`PUT /api/admin/settings`) and #18 (`429`, `Retry-After`).
   - Commit: `docs(architecture): add API request and response shapes` / `Refs #7`

5. **Open the PR and verify** (all criteria). The PR itself needs no commit; the Verification section does.
   - The developer pushes and opens a draft PR into `develop` with `Closes #7`. The `api` job shows as skipped, and the PR is mergeable, as in #5 AC4.
   - `/verify-spec 7` fills the Verification section with the step 2 query results and the diff checks for AC6 to AC9.
   - Commit: `docs(specs): record verification for spec 007` / `Refs #7`

## Open questions

None open. The developer decided the following on 2026-12-09, and the spec above uses each decision.

1. **One ticket**, not split into migration and contract: the two are coupled, and the work is about a day.
2. **Stream format for `/api/ask`: the AI SDK UI message stream.** The chat page (#12) reads it with `useChat` and needs no parser of its own; the eval reads `data:` lines in about ten lines of Python; in v2, FastAPI emits the same few part types or Next.js maps its stream. Interface shows the raw stream. The part names come from AI SDK 5's protocol. If the version #12 installs names them differently, #12 updates §5 in the same PR.
3. **`embedding_v1` size: 768.** Google recommends it, and it fits under pgvector's 2,000-dimension index limit. The vectors and the HNSW index take half the space of 1536, on a 500 MB free database. Ingest (#10) and the ask route (#12) must both request 768.
4. **Admin reads without routes:** the admin page's server components read `index_runs`, `questions` and `settings` directly, so neither server actions nor routes are needed for reads. Only the two writes, `POST /api/admin/reindex` and `PUT /api/admin/settings`, have routes.
5. **Threshold seed values: `0.5` for both models**, as placeholders. #13 sets a real value from sample questions, and the eval (M4) tunes it.
6. **`updated_at` is set by the code that writes** (`updated_at = now()`), not by a trigger. Ingest's upsert on `documents` and `PUT /api/admin/settings` are the only two writers.
7. **`input_tokens` and `output_tokens`** instead of one `tokens` column, because input and output tokens are priced differently. `latency_ms` measures the time to the first answer text, the PRD §3 metric.
8. **`created_at` is the `index_runs` start time**, with no `started_at` column.

## Notes for other tickets

Not part of this ticket. Raise them when drafting these specs.

- **#18:** a plain SHA-256 of an IPv4 address can be reversed by trying all 4 billion addresses, so `ip_hash` should be a keyed hash (HMAC with a server-side secret). That keeps PRD §7 ("no personal data stored") true.
- **#11:** a double click on Re-index dispatches two runs. A `concurrency` group per environment in the ingest workflow queues the second run, with no check needed in `POST /api/admin/reindex`.

## Verification

Checked by hand on 2026-12-09, because the `/verify-spec` skill does not exist yet. Claude ran every check; the developer opened the PR.

AC1 to AC5 ran in a throwaway container, `pgvector/pgvector:0.8.2-pg17` (Postgres 17.10, pgvector 0.8.2), matching staging (Postgres 17, pgvector 0.8.2). The container had no published port and was removed after each run. They ran twice: once on the file before the step 2 commit, and once on the committed file (`git show HEAD:db/migrations/0001_init.sql`, HEAD = `73724ce`) after step 4. Both runs printed the same lines; only the order in which psql printed results and notices differed. `db/` has one commit, `946f760`.

| Criterion | Result | Evidence |
| --- | --- | --- |
| AC1 | ✅ | `psql -v ON_ERROR_STOP=1` exits 0 and prints `BEGIN`, `CREATE SCHEMA`, `CREATE EXTENSION`, six `CREATE TABLE`, `INSERT 0 1` and `COMMIT`. `\dx vector` shows `0.8.2` in schema `extensions`. `\dt public.*` lists exactly `chunks`, `documents`, `index_runs`, `questions`, `rate_limits` and `settings`. `\d` for each table matches Data changes: types, nullability and defaults; `documents_url_key` (unique); `chunks_document_id_fkey … REFERENCES documents(id) ON DELETE CASCADE`; the `token_count`, `status`, `rating`, `settings.id` and both threshold checks; `rate_limits_pkey (ip_hash, window_start)`. |
| AC2 | ✅ | The `information_schema.columns` query returns 8 rows: `created_at` on all six tables, and `updated_at` on `documents` and `settings`. All are `timestamp with time zone`, `is_nullable = NO`, default `now()`. |
| AC3 | ✅ | `format_type` shows `extensions.vector(768)` for `embedding_v1` and `extensions.vector(384)` for `embedding_v2`, both nullable. A 3,072-value `embedding_v1` is refused with `expected 768 dimensions, not 3072`, and a 768-value `embedding_v2` with `expected 384 dimensions, not 768`. Vectors of the right size are accepted. |
| AC4 | ✅ | Each rule printed its `ok` notice. A duplicate `url` is refused (`unique_violation`). A chunk with `document_id` 999999 is refused (`foreign_key_violation`). Deleting a document with two chunks leaves 0 chunks. A `questions` row inserted without an `id` gets a UUID. `rating` accepts `1`, `-1` and null, and refuses `0` and `2` (`check_violation`). `status = 'queued'` is refused (`check_violation`). A second `rate_limits` row with the same `(ip_hash, window_start)` is refused (`unique_violation`). |
| AC5 | ✅ | `select * from settings` returns one row: `t`, `https://docs.n8n.io`, `0.5`, `0.5`. A second insert is refused (`unique_violation` on `settings_pkey`), and so are `threshold_v1 = 1.5` and `threshold_v2 = -0.1` (`check_violation`). |
| AC6 | ✅ | `architecture.md` §5 at `73724ce` defines `POST /api/ask`: the request and its 1,000-character rule; the parts table with `question_id` in `start` and 0 to 3 `source-url` parts; the byte-for-byte stream example; "I don't know" as zero sources; the in-stream `error` part; and `400`, `429` (with `Retry-After`), `502` and `500` with the `{ "error": … }` body. |
| AC7 | ✅ | §5 defines `POST /api/feedback`: the request, `204` (rating again overwrites), `400`, `404` and `500`. |
| AC8 | ✅ | §5 defines the `401` on every admin route, `POST /api/admin/reindex` (`202`, `502`), `PUT /api/admin/settings` (`204`, `400`) and what the admin page reads without a route. A `grep` of §5 found each story's route and fields: #12 and #13 (`POST /api/ask`, `question_id`, `source-url`, zero sources), #14 (`"rating": 1`, `404`), #15 (`POST /api/admin/reindex`, `401`, the latest `index_runs` row), #16 ("no source", "thumbs down"), #17 (`PUT /api/admin/settings`) and #18 (`429`, `Retry-After`). |
| AC9 | ✅ | All 44 names quoted in §4 appear in the migration. §4 line 27 points to `db/migrations/0001_init.sql`. §6 line 146 states 768 dimensions and `output_dimensionality=768` for both ingest and the ask route. `CLAUDE.md` line 70 states the same. The revision history has the Dec 9 line (line 177). |

Also checked:

- PR #27: the `changes` check passed, `api` was skipped (nothing under `api/` changed), and `mergeStateStatus` is `CLEAN`.
- `git status` was clean when the checks ran.

<details>
<summary>The check script, for #8 to rerun against Supabase</summary>

Run it after the migration with `psql -U postgres < check_007.sql`. It stops at the first rule that does not hold. It writes test rows, so run it only on a throwaway database, never on staging or production as they are.

```sql
-- Spec 007 checks, run after db/migrations/0001_init.sql on a throwaway database.
-- Negative rules: each block catches only the expected error and prints "ok: ...";
-- if the bad statement succeeds, the block raises, so a missing rule shows as an ERROR.
\set ON_ERROR_STOP 1
\pset pager off

\echo '== AC1: extension and tables'
\dx vector
\dt public.*
\d documents
\d chunks
\d index_runs
\d questions
\d settings
\d rate_limits

\echo '== AC2: created_at and updated_at'
select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and column_name in ('created_at', 'updated_at')
order by table_name, column_name;

\echo '== AC3: embedding column types'
select attname, format_type(atttypid, atttypmod) as type, not attnotnull as nullable
from pg_attribute
where attrelid = 'chunks'::regclass and attname like 'embedding%'
order by attname;

-- Fixtures for the rules below.
insert into documents (url, title, content_hash, fetched_at)
values ('https://docs.n8n.io/a/', 'A', 'h1', now());

do $$ begin
  insert into chunks (document_id, content, token_count, embedding_v1)
  select id, 'x', 1, array_fill(0.1::real, array[3072])::extensions.vector
  from documents where url = 'https://docs.n8n.io/a/';
  raise exception 'FAIL AC3: 3072-value embedding_v1 accepted';
exception when data_exception then
  raise notice 'ok AC3: embedding_v1 refuses 3072 values (%)', sqlerrm;
end $$;

do $$ begin
  insert into chunks (document_id, content, token_count, embedding_v2)
  select id, 'x', 1, array_fill(0.1::real, array[768])::extensions.vector
  from documents where url = 'https://docs.n8n.io/a/';
  raise exception 'FAIL AC3: 768-value embedding_v2 accepted';
exception when data_exception then
  raise notice 'ok AC3: embedding_v2 refuses 768 values (%)', sqlerrm;
end $$;

\echo '== AC4: integrity rules'
do $$ begin
  insert into documents (url, title, content_hash, fetched_at)
  values ('https://docs.n8n.io/a/', 'A again', 'h2', now());
  raise exception 'FAIL AC4: duplicate documents.url accepted';
exception when unique_violation then
  raise notice 'ok AC4: duplicate documents.url refused';
end $$;

do $$ begin
  insert into chunks (document_id, content, token_count) values (999999, 'x', 1);
  raise exception 'FAIL AC4: chunk with missing document accepted';
exception when foreign_key_violation then
  raise notice 'ok AC4: chunk with missing document refused';
end $$;

do $$
declare doc bigint; left_over int;
begin
  insert into documents (url, title, content_hash, fetched_at)
  values ('https://docs.n8n.io/b/', 'B', 'h3', now()) returning id into doc;
  insert into chunks (document_id, content, token_count, embedding_v1, embedding_v2)
  values (doc, 'x', 1,
          array_fill(0.1::real, array[768])::extensions.vector,
          array_fill(0.1::real, array[384])::extensions.vector),
         (doc, 'y', 2, null, null);
  delete from documents where id = doc;
  select count(*) into left_over from chunks where document_id = doc;
  if left_over <> 0 then raise exception 'FAIL AC4: % chunks left after delete', left_over; end if;
  raise notice 'ok AC4: deleting a document deleted its 2 chunks (right-size vectors accepted)';
end $$;

do $$
declare qid uuid;
begin
  insert into questions (question, answer, latency_ms, embedding_model)
  values ('q', 'a', 10, 'gemini-embedding-2') returning id into qid;
  if qid is null then raise exception 'FAIL AC4: no default id'; end if;
  update questions set rating = 1 where id = qid;
  update questions set rating = -1 where id = qid;
  update questions set rating = null where id = qid;
  raise notice 'ok AC4: questions.id defaults to a UUID (%); rating takes 1, -1, null', qid;
end $$;

do $$ begin
  update questions set rating = 0;
  raise exception 'FAIL AC4: rating 0 accepted';
exception when check_violation then
  raise notice 'ok AC4: rating 0 refused';
end $$;

do $$ begin
  update questions set rating = 2;
  raise exception 'FAIL AC4: rating 2 accepted';
exception when check_violation then
  raise notice 'ok AC4: rating 2 refused';
end $$;

do $$ begin
  insert into index_runs (base_url, status) values ('https://docs.n8n.io', 'queued');
  raise exception 'FAIL AC4: status queued accepted';
exception when check_violation then
  raise notice 'ok AC4: index_runs.status queued refused';
end $$;

do $$ begin
  insert into rate_limits (ip_hash, window_start) values ('h', '2026-12-09 10:00+00');
  insert into rate_limits (ip_hash, window_start) values ('h', '2026-12-09 10:00+00');
  raise exception 'FAIL AC4: duplicate rate_limits row accepted';
exception when unique_violation then
  raise notice 'ok AC4: duplicate (ip_hash, window_start) refused';
end $$;

\echo '== AC5: settings'
select * from settings;

do $$ begin
  insert into settings (docs_base_url, threshold_v1, threshold_v2)
  values ('https://example.com', 0.5, 0.5);
  raise exception 'FAIL AC5: second settings row accepted';
exception when unique_violation then
  raise notice 'ok AC5: second settings row refused';
end $$;

do $$ begin
  update settings set threshold_v1 = 1.5;
  raise exception 'FAIL AC5: threshold 1.5 accepted';
exception when check_violation then
  raise notice 'ok AC5: threshold_v1 = 1.5 refused';
end $$;

do $$ begin
  update settings set threshold_v2 = -0.1;
  raise exception 'FAIL AC5: threshold -0.1 accepted';
exception when check_violation then
  raise notice 'ok AC5: threshold_v2 = -0.1 refused';
end $$;

\echo '== all checks passed'
```

</details>

**Gaps:**

- PR #27 has an empty body, so it does not close #7 (`closingIssuesReferences` is empty). Its title, `Feat/007 data model api contract`, is not a Conventional Commit, and `CLAUDE.md` requires one because the title becomes the squash commit message. The developer fixes both on GitHub; no commit is needed.

**Deviations from the plan:**

- The PR was opened ready for review, not as a draft. This has no effect.
- The checks also ran a second time, on the committed file. The plan asked for one run.
- The full check script is kept here, folded, instead of a list of its queries.

## Done when

- [x] All criteria have evidence in the Verification section
- [x] `/verify-spec` shows no gaps in the criteria (checked by hand on 2026-12-09); one PR gap remains, see Verification
- [ ] PR into `develop` with `Closes #7`
