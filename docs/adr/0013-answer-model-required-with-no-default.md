# 0013. Answer model required in `GEMINI_MODEL`, with no default

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

The answer model is named in configuration, so switching it is a change in `.env`, not in code ([architecture §6](../architecture.md#6-models), [ADR 0006](0006-gemini-as-model-provider.md)). Gemini model names change often, and the ones this project uses were picked in the spike (#3). A model name written into the code as a fallback would keep pointing to whichever model was current when it was written.

## Decision

The answer model's name comes only from the `GEMINI_MODEL` environment variable, with no default in code. If it is missing, loading the settings fails with an error that names the variable. The API loads them on each request, so a question returns 500 and the log names `gemini_model`. The API reads it in [`api/app/settings.py`](../../api/app/settings.py), where `hide_input_in_errors` keeps that error from printing the API key. The web app's ask route, which #12 adds, is to follow the same rule. `api/.env.example` and `web/.env.example` show the current value.

The embedding model is the exception, on purpose: it is a constant in code (`MODEL` in [`ingest/ingest/embed.py`](../../ingest/ingest/embed.py)), because `chunks.embedding_v1` holds that model's vectors, and a different model means re-embedding every chunk ([ADR 0012](0012-embedding-v1-at-768-dimensions.md)).

## Alternatives considered

- **A default in code**, such as `gemini_model: str = "gemini-3.8-flash"`. More convenient: a missing variable would not make questions fail. But when model names change, a forgotten default quietly keeps an old model, and nothing says so.

## Consequences

- A deploy without the variable fails on its first question, with an error that names it, instead of running a model nobody chose.
- Switching the answer model stays a config change ([ADR 0006](0006-gemini-as-model-provider.md)).
- Every environment that answers questions must set it: local `.env` files, and later Vercel (#19) and Cloud Run (v2). A missing value makes every question fail instead of falling back to a working model.
