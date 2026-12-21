# Architecture: n8n Docs Assistant

Project 1, milestone M1. Status: approved Dec 3, 2026. Companion to the [PRD](prd.md) and the [decision records](adr/).

## 1. System

**v1 (Dec 20):** Next.js answers questions itself.

```mermaid
flowchart LR
  U["Browser"] --> W["Next.js on Vercel<br/>chat, admin page, /api routes"]
  W -->|"search chunks, log question"| DB[("Supabase<br/>Postgres + pgvector + Auth")]
  W -->|"embed question, answer"| G["Gemini"]
  W -->|"admin Re-index<br/>(workflow_dispatch)"| GH["GitHub Action: ingest<br/>(Python)"]
  GH -->|"sitemap, pages"| D["n8n docs"]
  GH -->|"embed chunks"| G
  GH -->|"chunks, index_runs"| DB
```

**v2 (Dec 31):** the answer path moves to FastAPI. Next.js keeps the same routes and forwards to it.

```mermaid
flowchart LR
  U["Browser"] --> W["Next.js on Vercel<br/>chat, admin page, /api routes"]
  W -->|"/v1/ask, /v1/feedback<br/>(shared API key)"| API["FastAPI on Cloud Run"]
  W -->|"Auth, admin reads"| DB[("Supabase<br/>Postgres + pgvector + Auth")]
  API -->|"embed question"| M["MiniLM on ONNX Runtime<br/>(one .onnx file for API and ingest)"]
  API -->|"search chunks, log question"| DB
  API -->|"answer"| G["Gemini"]
  W -->|"admin Re-index<br/>(workflow_dispatch)"| GH["GitHub Action: ingest<br/>(Python)"]
  GH -->|"sitemap, pages"| D["n8n docs"]
  GH -->|"embed chunks"| M
  GH -->|"chunks, index_runs"| DB
```

## 2. Answer flow

Embed the question and fetch the 5 closest chunks. If the best similarity is below that embedding model's threshold, reply "I don't know" without calling Gemini. Otherwise Gemini answers only from those chunks and cites 1 to 3 links. Similarity = 1 − pgvector's `<=>` distance. The prompt rule is a second guard.

## 3. Loading the docs

Read `sitemap.xml`, keep each page's main text, split by headings into chunks of about 200 tokens (MiniLM reads at most 256), and keep the heading anchor for links. Embeddings are made in batches with retries on Gemini's free tier, which counts each text as a request and allows 1,000 a day. A first full index fills over many daily runs, each continuing where the last one stopped ([ADR 0009](adr/0009-free-gemini-key-for-ingest.md)). Written in Python from v1 and run as a GitHub Action, started from the admin page. In v2 only the answer path moves to Python.

## 4. Data model

Every table has `created_at timestamptz not null default now()`. Exact columns, types and constraints: `db/migrations/0001_init.sql`.

`chunks.embedding_v1` has an HNSW cosine index (`chunks_embedding_v1_idx`, `vector_cosine_ops`). Every table has RLS on with no policies, and `anon` and `authenticated` hold no table privileges: the publishable key can't read or write them, while server code and ingest bypass RLS.

| Table | Holds |
| --- | --- |
| `documents` | `url` (unique), `title`, `content_hash`, `fetched_at`, `updated_at` |
| `chunks` | `document_id` (deleting a document deletes its chunks), `content`, `heading_anchor`, `token_count`, `embedding_v1` (Gemini, 768), `embedding_v2` (MiniLM, 384) |
| `index_runs` | `base_url`, `finished_at`, `pages`, `chunks`, `status` (`running`, `succeeded`, `failed`), `error`; `created_at` is the start time |
| `questions` | `id` (UUID), `question`, `answer`, `sources`, `best_score`, `rating` (`1` or `-1`), `latency_ms`, `input_tokens`, `output_tokens`, `model`, `embedding_model` |
| `settings` | one row: `docs_base_url`, `threshold_v1`, `threshold_v2`, `updated_at` |
| `rate_limits` | `ip_hash`, `window_start`, `request_count`; one row per hashed IP per window, a day that starts at 08:00 UTC. `count_question()` (`0005_count_question.sql`) adds to it, and deletes the rows of earlier windows. One more row per window, with `all` in place of a hash, counts all visitors together |

## 5. API contract (same in v1 and v2)

- `POST /api/ask`, `POST /api/feedback` and the admin routes stay in Next.js.
- In v2, `/api/ask` and `/api/feedback` forward to FastAPI's `/v1/ask` and `/v1/feedback`, protected by a shared API key, and keep the shapes below: Next.js passes FastAPI's response through or maps it to this format. FastAPI also has `/health`.
- The admin Re-index button starts the GitHub Action in both versions.

Our own JSON fields use snake_case. Parts of the AI SDK stream keep the SDK's own camelCase field names. Errors outside a stream are JSON: `{ "error": "<message for the user>" }`.

### `POST /api/ask` (public, rate limited per visitor)

Request, `Content-Type: application/json`:

```json
{ "question": "How do I retry a failed node?" }
```

- `question`: string, 1 to 1,000 characters, not only whitespace. Unknown fields are ignored.

Response `200`: `text/event-stream` in the Vercel AI SDK UI message stream format (header `x-vercel-ai-ui-message-stream: v1`). Each event is `data: <json>`, and the stream ends with `data: [DONE]`.

| Part | Example | Notes |
| --- | --- | --- |
| `start` | `{"type":"start","messageId":"8f1c…","messageMetadata":{"question_id":"8f1c…"}}` | First part. `question_id` is the `questions.id` of this question, sent to `/api/feedback`. `messageId` is the same id; `useChat` uses it as the message's id. |
| `text-start`, `text-delta` (repeated), `text-end` | `{"type":"text-delta","id":"answer","delta":"Open the node's"}` | The answer text. |
| `source-url` (0 to 3) | `{"type":"source-url","sourceId":"1","url":"https://docs.n8n.io/flow-logic/error-handling/#retry","title":"Error handling > Retry"}` | The page URL plus the heading anchor. The title is the chunk's `<page title> > <heading>` line. May arrive anywhere before `finish`. |
| `finish` | `{"type":"finish"}` | Last part before `[DONE]`. |

An answer, byte for byte as the client receives it (each event is one `data:` line followed by a blank line):

```text
data: {"type":"start","messageId":"8f1c2a4e-5b6d-4c3e-9f10-2a3b4c5d6e7f","messageMetadata":{"question_id":"8f1c2a4e-5b6d-4c3e-9f10-2a3b4c5d6e7f"}}

data: {"type":"text-start","id":"answer"}

data: {"type":"text-delta","id":"answer","delta":"Open the node's settings "}

data: {"type":"text-delta","id":"answer","delta":"and turn on Retry On Fail."}

data: {"type":"text-end","id":"answer"}

data: {"type":"source-url","sourceId":"1","url":"https://docs.n8n.io/flow-logic/error-handling/#retry","title":"Error handling > Retry"}

data: {"type":"finish"}

data: [DONE]

```

- **Answer:** 1 to 3 `source-url` parts.
- **"I don't know":** the same stream, with the fixed reply "I don't know. I couldn't find an answer to this in the docs." as its text and **no** `source-url` part. Zero sources is the one signal the chat page, the admin "no source" filter and the eval use. It comes from one of two guards:
  - **The threshold:** when the best similarity is below it, or no chunk is found, the answer model is not called. The reply is the only `text-delta`, and the `questions` row has a null `model`.
  - **The prompt rule:** the model is told to give the same reply when the chunks don't answer the question. The reply may then take several `text-delta` parts. It counts only when it is the whole answer: an answer in other words keeps its sources.
- **The fallback:** when the answer model fails before its first text, with an error, with no text at all or with none within 15 seconds, the fallback model gets the same prompt at once. The client sees the same stream, and the `questions` row has the fallback's name and token counts. Each model is called once: the AI SDK may wait up to 60 seconds before a retry. The limit is on the first text only, so an answer that has started is never cut off.
- **Failure after the stream started:** an error part, such as `data: {"type":"error","errorText":"The answer stopped early. Please try again."}`, replaces `finish`, and the stream ends. The other model isn't called, because part of the answer has already been read.

This is the AI SDK 5 UI message stream, unchanged in AI SDK 7 (checked with 7.1.4), the format `useChat` reads. It replaced AI SDK 4's data stream lines (`0:"Hello "`, `d:{…}`, `e:{…}`). Token usage is not sent to the browser; it is logged in `questions.input_tokens` and `output_tokens`.

Errors before the stream starts:

| Status | When |
| --- | --- |
| `400` | Body is not JSON, or `question` is missing, blank or over 1,000 characters. |
| `429` | The visitor is over their rate limit, or all visitors together have reached the day's total. `Retry-After` header in seconds. Gemini is not called, and no `questions` row is saved. |
| `502` | The question embedding, or the answer model and the fallback, failed before the first token. Each has 15 seconds. |
| `500` | Any other server error, for example the database is unreachable. |

The rate limit:

- **How many:** `RATE_LIMIT_PER_DAY` questions per visitor and day, 5 on the public site. The eval needs a server with a higher value.
- **The total:** `RATE_LIMIT_TOTAL_PER_DAY` questions for all visitors together, 400. That leaves 100 of Flash-Lite's 500 free answers a day for calls made outside the route. Every environment that uses the same database shares the count, as they share the Gemini quota. A question refused by the visitor's own limit isn't added to it.
- **The day** starts at 08:00 UTC, when Gemini's daily quotas reset in winter. In summer they reset an hour earlier.
- **What counts:** every valid question, before it is embedded. "I don't know" counts, and so does a question that then fails. A `400` doesn't.
- **The visitor** is the HMAC-SHA256 of the IP address, keyed with `RATE_LIMIT_SECRET`. The address itself is never stored.
- **The body** says when to come back: `{ "error": "You've reached the limit of 5 questions a day. Please try again in 7 hours." }`. Over the total, it is `{ "error": "The assistant has reached its limit of questions for today. Please try again in 7 hours." }`

### `POST /api/feedback` (public)

Request:

```json
{ "question_id": "8f1c2a4e-5b6d-4c3e-9f10-2a3b4c5d6e7f", "rating": 1 }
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

Every `/api/admin/*` route checks the Supabase Auth session on the server. Without a valid admin session it returns `401` and changes nothing.

**`POST /api/admin/reindex`.** No body. The server calls GitHub's `workflow_dispatch` for the ingest workflow, with the environment and branch taken from its own environment variables. The Action reads `settings.docs_base_url` and writes the `index_runs` row.

| Status | When |
| --- | --- |
| `202` | GitHub accepted the dispatch. No body. The run appears on the dashboard once the Action writes its row. |
| `502` | GitHub refused the dispatch or did not answer. |

**`PUT /api/admin/settings`.**

```json
{ "docs_base_url": "https://docs.n8n.io" }
```

| Status | When |
| --- | --- |
| `204` | Saved, and `updated_at` set. The next re-index uses it. |
| `400` | Body is not JSON, or `docs_base_url` is missing or not an absolute `https://` URL. |

**Admin page reads (no route).** The admin page is rendered on the server and reads with the server-only Supabase key: the latest `index_runs` row; the newest `questions`, with the filters "no source" (`sources = '[]'`) and "thumbs down" (`rating = -1`); and `settings`. Thresholds have no route: they change in the Supabase SQL editor.

## 6. Models

- Answers: `gemini-3.1-flash-lite`, fallback `gemini-3.5-flash-lite`, read from `.env` (`GEMINI_MODEL` and `GEMINI_FALLBACK_MODEL`). Each allows 500 free answers a day and starts within seconds. Flash allows 20 and took 18 seconds or more to start ([ADR 0015](adr/0015-flash-lite-models-for-answers.md)).
- v1 embeddings: `gemini-embedding-2` at 768 dimensions. Its default is 3072, which pgvector can't index, so both ingest and the ask route request `output_dimensionality=768`.
- v2 embeddings: all-MiniLM-L6-v2, exported once from sentence-transformers to ONNX. The ingest job and the API use the same file, so vectors match.

## 7. Hosting and deploy

- Vercel (Next.js), Supabase (database and admin login), Cloud Run (FastAPI) in a European region on Google's free-tier list.
- Cloud Run: 0 to 1 instances, 512 MB memory, budget alert on the billing account.
- Docker image: slim Python, ONNX Runtime and the model file, no PyTorch. A cleanup rule keeps only recent images, to stay under Artifact Registry's free 0.5 GB.
- Two environments, each a GitHub Environment with its own Supabase project and secrets: `staging` and `production`. Merging to `develop` deploys to staging; merging the release PR from `develop` to `main` deploys to production, and that merge is the approval (no required reviewer on the environment). `.env` is local only and never committed.
- Vercel, on the free Hobby plan: one project, `docs-support-assistant`, builds `web/` on Node.js 24 and runs its functions in Frankfurt (`fra1`), next to both databases. Its settings live in the Vercel dashboard, not in a file (#19).
  - **Production** builds `main`, at <https://docs-support-assistant.vercel.app>, with production's variables.
  - **Preview** builds `develop`, which is staging, and every other branch, with staging's variables. So a pull request's preview writes to staging's database and counts in its limits. Preview URLs need a Vercel login, and a pull request from a fork waits for approval before it builds.
  - The daily total of 400 questions is split, because each database counts its own while the Gemini quota is shared: 300 for production, 100 for staging.
- GitHub Actions: lint and tests on every PR. On deploy, Vercel deploys the frontend and an Action builds and deploys the API image. GitHub signs in to Google Cloud with Workload Identity Federation (no stored key file).
- A daily Action checks the live demo and keeps Supabase awake.

## 8. Quality and monitoring

`eval/questions.jsonl`: 40 questions, 30 from real n8n forum questions with expected sources and 10 the docs don't cover. `eval/run_eval.py` scores each version through `/api/ask`; results are saved per version so v1 and v2 can be compared. The `questions` table and Cloud Run logs are the monitoring.

## 9. Repo layout

`web/`, `api/` (with `Dockerfile`), `eval/`, `ingest/`, `docs/`, `.github/workflows/`.

Code structure: in each app, the logic lives in pure functions over plain data, and the I/O lives at the edges (routes, the Gemini client, pgvector, the ONNX session), which are injected. Edges depend on the core, never the reverse. The reasons are in [ADR 0007](adr/0007-functional-core-imperative-shell.md).

## 10. Decisions

Each decision has a record in [`adr/`](adr/), with its context, the alternatives considered and its consequences.

1. [Supabase instead of Neon](adr/0001-supabase-instead-of-neon.md)
2. [TypeScript first, then the answer path in Python](adr/0002-typescript-first-then-python-answer-path.md)
3. [Ingest job in Python from the start](adr/0003-python-ingest-from-the-start.md)
4. [Cloud Run instead of Render](adr/0004-cloud-run-instead-of-render.md)
5. [ONNX Runtime instead of PyTorch for MiniLM](adr/0005-onnx-runtime-instead-of-pytorch.md)
6. [Gemini as the model provider](adr/0006-gemini-as-model-provider.md)
7. [Functional core, imperative shell](adr/0007-functional-core-imperative-shell.md)
8. [Paid Gemini key for ingest embeddings](adr/0008-paid-gemini-key-for-ingest.md) (superseded by 0009)
9. [Free Gemini key for ingest, filled over daily runs](adr/0009-free-gemini-key-for-ingest.md)
10. [`develop` and `main` for staging and production](adr/0010-develop-and-main-for-staging-and-production.md)
11. [One repo with `api/`, `ingest/` and `web/`, without Turborepo or Nx](adr/0011-one-repo-without-monorepo-tooling.md)
12. [`embedding_v1` at 768 dimensions](adr/0012-embedding-v1-at-768-dimensions.md)
13. [Answer model required in `GEMINI_MODEL`, with no default](adr/0013-answer-model-required-with-no-default.md)
14. [Tailwind CSS and shadcn/ui for the web app](adr/0014-tailwind-and-shadcn-ui.md)
15. [Flash-Lite models for answers: 3.1 first, 3.5 as the fallback](adr/0015-flash-lite-models-for-answers.md)

## Spike results (#3, 2026-12-07)

Every number in this section comes from the [issue #3 comment](https://github.com/chedli-marzo/docs-support-assistant/issues/3#issuecomment-7478485933) of 2026-12-07. The spike ran on 2026-12-05 and 2026-12-07 with `google-genai` 3.7.0.

- **Answer model:** `gemini-3.8-flash` works on the free tier, both plain and streamed. The fallback `gemini-3.1-flash-lite` works too. One streamed call failed before the first chunk and a retry worked, so the rate limit and the fallback should expect occasional failures.
- **Embedding size:** `gemini-embedding-2` returns 3072 values by default, and `output_dimensionality=768` returns 768. pgvector's HNSW and IVFFlat indexes take at most 2,000 dimensions, so #7 chose 768 for `embedding_v1` (§6).
- **Free-tier limits,** read on 2026-12-07 from aistudio.google.com/rate-limit. Free-tier numbers change, so check them again before relying on them.

| Model | Requests per minute | Tokens per minute | Requests per day |
| --- | --- | --- | --- |
| `gemini-3.8-flash` | 5 | 250,000 | 20 |
| `gemini-3.1-flash-lite` | 15 | 250,000 | 500 |
| `gemini-embedding-2` | 100 | 30,000 | 1,000 |

What follows:

- Flash allows 20 answers a day, shared by every visitor, the eval and testing. One eval run makes up to 30 Gemini calls, so it cannot finish in a day on Flash. Flash Lite's 500 a day can.
- The eval must space its calls: 12 s apart on Flash, 4 s on Flash Lite.
- Embeddings allow 30,000 tokens a minute, about 150 chunks of 200 tokens, which caps the ingest rate. In v1 the 1,000 requests a day are shared by ingest and every question asked.
- **Measured on 2026-12-10 (#10):** each embedded text counts as one request, even inside a batch call. So the free tier embeds at most 100 texts a minute and 1,000 a day, and a full index (about 15,700 chunks) would take about 16 days. ADR 0008 moved ingest to a paid key; [ADR 0009](adr/0009-free-gemini-key-for-ingest.md) went back to the free key on 2026-12-11, so a first full index fills over daily runs, and while it fills, questions share the same 1,000 a day.
- **Settled on 2026-12-16 (#50):** `gemini-3.1-flash-lite` is the answer model and `gemini-3.5-flash-lite` the fallback ([ADR 0015](adr/0015-flash-lite-models-for-answers.md)), and a daily total for all visitors stands next to the per-visitor limit (§5).

## Revision history

- Dec 3, 2026: review changes. Cloud Run and ONNX Runtime, exact model names, `created_at` on every table, threshold per embedding model, chunks of about 200 tokens.
- Dec 3, 2026: ingest job written in Python from v1 (from the ticket review).
- Dec 4, 2026: staging and production environments (two Supabase projects); `develop` deploys to staging, `main` to production when the release PR is merged.
- Dec 9, 2026: data model columns, `embedding_v1` at 768 dimensions, and the API request and response shapes (#7).
- Dec 9, 2026: Mermaid system diagram, spike results and decision records 0001 to 0007 (#6).
- Dec 9, 2026: HNSW index on `embedding_v1` and RLS on every table (#8).
- Dec 10, 2026: ingest embeds with a paid Gemini key, since the free tier counts each text as a request (ADR 0008, #10).
- Dec 11, 2026: ingest stays on the free key and fills a first full index over daily runs, since billing needed a minimum payment of 90 € (ADR 0009, superseding 0008, #10).
- Dec 13, 2026: `/api/ask` as built (#12): `start` carries `messageId`, the source title is the chunk's `<page title> > <heading>` line, a failed question embedding is a `502`, and the stream format is unchanged in AI SDK 7.
- Dec 15, 2026: "I don't know" as built (#13): the reply's text, and the two guards that give it.
- Dec 16, 2026: the rate limit as built (#18): 5 questions per visitor and day, what counts, and the `429` body.
- Dec 16, 2026: a daily total of 400 questions for all visitors together (#50).
- Dec 16, 2026: the fallback answer model as built, with 3.1 Flash-Lite first and 3.5 Flash-Lite as the fallback (ADR 0015, #50). Gemini gets 15 seconds for the embedding and for each model's first text.
- Dec 21, 2026: the web app's deploy on Vercel as built (#19): one project, production from `main`, previews from every other branch, and the daily total split between the two databases.
