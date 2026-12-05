# Spec 003: `Spike: FastAPI /v1/ask calling Gemini, and free-tier limits`

**Issue:** #3 · **Milestone:** M0 · **Status:** Spec approved (2026-12-05)

## Goal

Prove that a small FastAPI service can call Gemini, both plain and streamed, with the key and model read from `.env`. Record the facts later tickets depend on: which answer model works on the free tier, the vector size of `gemini-embedding-2` (sizes the `embedding_v1` column) and the free-tier limits (set the visitor rate limit and the ingest batch size).

## Context

- **PRD:** §4 M0 ("Gemini /v1/ask spike merged"), §7 tech stack (`gemini-3.8-flash`, fallback `gemini-3.1-flash-lite`), §8 risk "model abstracted behind one small layer".
- **Architecture:** §5 API contract (FastAPI `/v1/ask`), §6 Models, "Open items for the spike".
- **Invariants that apply:** models come from `.env` and sit behind one small layer; tests never call Gemini (inject with `Depends`, fake with `app.dependency_overrides`); `.env` never committed, `api/.env.example` updated; secret values never printed. The answer flow (retrieval, threshold, "I don't know") does not apply yet.
- **Depends on:** nothing. This is the first code in the repo.

## Scope

**In:**

- `api/` FastAPI app (Python 3.12) with async `POST /v1/ask` and a streamed variant `POST /v1/ask/stream`.
- One small async model layer that calls Gemini, given to the routes through `Depends`.
- Settings `GEMINI_API_KEY` and `GEMINI_MODEL` from the environment or `api/.env`; `api/.env.example`.
- CORS that allows `http://localhost:3000`.
- `requirements.txt`, `requirements-dev.txt`, pytest tests with `TestClient` and a fake model, ruff clean.
- A comment on issue #3 with the recorded facts.

**Out:**

- Retrieval, similarity threshold, "I don't know", source links, answer prompt rules (M2, M3).
- Supabase, `questions` logging, visitor rate limit.
- Shared API key between Next.js and FastAPI, `/v1/feedback` (v2).
- `/health` (M4 skeleton ticket).
- Dockerfile, Cloud Run deploy.
- CI workflow (#5).
- Automatic switch to the fallback model on error.
- CORS for staging or production origins (in v2 Next.js forwards server-side, so the browser never calls FastAPI).
- Embedding calls inside the API: the vector size is a manual check only.

## Interface

```
POST /v1/ask
  Request:  {"question": "How do I retry a failed node?"}
  200:      {"answer": "<Gemini text>"}
  422:      question missing, not a string, empty, whitespace only,
            or longer than 1,000 characters
  502:      {"detail": "Model request failed"}

POST /v1/ask/stream
  Request:  same as /v1/ask
  200:      Content-Type: text/plain; charset=utf-8
            body streamed chunk by chunk as Gemini returns text
  422:      same as /v1/ask
  502:      same as /v1/ask, when Gemini fails before the first chunk
```

- The question is sent to Gemini unchanged, with no system prompt (spike only).
- Model layer: one async interface, `answer(question) -> str` and `stream(question) -> async iterator of str`, provided by a `get_llm` dependency. Tests replace it with a fake.
- CORS: origin `http://localhost:3000`, method `POST`, header `Content-Type`.

## Data changes

- No database changes.
- New env variables in `api/.env.example`:
  - `GEMINI_API_KEY=` (secret, empty placeholder)
  - `GEMINI_MODEL=gemini-3.8-flash`
- `.gitignore` already ignores `.env` at any depth: no change.

## Acceptance criteria

- **AC1:** Given the model layer returns "Use the Retry On Fail setting.", when a client sends `POST /v1/ask` with `{"question": "How do I retry a failed node?"}`, then the response is 200 with `{"answer": "Use the Retry On Fail setting."}` and the model layer received the question unchanged.
- **AC2:** Given the model layer yields the chunks "Use the ", "Retry On Fail ", "setting.", when a client sends `POST /v1/ask/stream` with the same body, then the response is 200 with `Content-Type: text/plain; charset=utf-8` and the streamed body reads "Use the Retry On Fail setting.".
- **AC3:** Given `GEMINI_API_KEY` and `GEMINI_MODEL` are set in `api/.env` or the environment, when the settings load, then they hold those values, and the key's value does not appear in the settings' string form.
- **AC4 (added):** Given `GEMINI_API_KEY` or `GEMINI_MODEL` is missing, when the settings load, then loading fails with an error that names the missing variable.
- **AC5:** Given a developer creates `api/.env`, when they run `git status`, then the file is not listed, and `api/.env.example` lists both variables with no real key.
- **AC6:** Given a browser page on `http://localhost:3000`, when it sends a CORS preflight for `POST /v1/ask` with header `content-type`, then the response allows that origin; and a `POST` from that origin carries `Access-Control-Allow-Origin: http://localhost:3000`.
- **AC7 (added):** Given a page on any other origin (for example `http://example.com`), when it sends the same preflight, then the response has no `Access-Control-Allow-Origin` header.
- **AC8 (added):** Given a body with no `question`, a non-string `question`, an empty string, only whitespace, or more than 1,000 characters, when a client posts it to `/v1/ask` or `/v1/ask/stream`, then the response is 422 and the model layer is not called. A question of exactly 1,000 characters is accepted.
- **AC9 (added):** Given the model layer raises an error (quota exceeded, bad key, network), when a client calls `/v1/ask`, or `/v1/ask/stream` and the error comes before the first chunk, then the response is 502 with `{"detail": "Model request failed"}` and no key or stack trace.
- **AC10:** Given the app runs locally with a real key, when the developer calls both endpoints, checks `gemini-embedding-2` and reads aistudio.google.com/rate-limit, then a comment on issue #3 records:
  - the working answer model: `gemini-3.8-flash`, or fallback `gemini-3.1-flash-lite`;
  - the default vector size of `gemini-embedding-2`, and whether a smaller size (for example 768) can be requested;
  - free-tier requests per minute, tokens per minute and requests per day for the answer model, and for the embedding model too (added: ingest batching needs them).

## Test plan

| Criterion | Test |
| --- | --- |
| AC1 | `test_ask_returns_model_answer` |
| AC2 | `test_ask_stream_returns_answer_as_text_stream` |
| AC3 | `test_settings_read_key_and_model_from_env_file`, `test_settings_string_hides_api_key` |
| AC4 | `test_settings_fail_naming_missing_variable` (parametrized: key, model) |
| AC5 | Evidence: `git check-ignore api/.env` prints the path; `api/.env.example` reviewed in the PR |
| AC6 | `test_cors_allows_localhost_3000` |
| AC7 | `test_cors_rejects_other_origins` |
| AC8 | `test_ask_rejects_invalid_question` (parametrized: both endpoints × missing, non-string, empty, whitespace, 1,001 characters), `test_ask_accepts_question_of_1000_characters` |
| AC9 | `test_ask_returns_502_when_model_fails`, `test_ask_stream_returns_502_when_model_fails_before_first_chunk` |
| AC10 | Evidence: link to the issue #3 comment |

## Plan

<Filled by /plan-from-spec once the spec is approved: numbered steps, each with the files it touches and the criteria it covers.>

## Open questions

None. Resolved with the developer on 2026-12-05:

1. **Stream path:** separate `POST /v1/ask/stream`, so each endpoint returns one response type.
2. **Stream format:** plain text chunks. The format is decided in the v2 forwarding ticket.
3. **Question length:** capped at 1,000 characters, returning 422 (AC8), to protect the free-tier quota.
4. **`/health`:** left for the M4 skeleton ticket.
5. **`GEMINI_MODEL`:** required, value in `.env.example`; a missing value fails loudly (AC4).
6. **CI:** covered by existing issue #5, not this PR.

## Done when

- [ ] All criteria have passing tests
- [ ] Lint passes
- [ ] `/verify-spec` shows no gaps
- [ ] Issue #3 comment with the recorded facts (AC10)
- [ ] PR into `develop` with `Closes #3`, reviewed and merged
