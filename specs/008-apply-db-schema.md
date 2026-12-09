# Spec 008: `Apply the database schema in Supabase`

**Issue:** #8 · **Milestone:** M2 · **Status:** Spec approved (2026-12-09)

## Goal

Put the #7 schema into the staging Supabase project, with the HNSW index that the top-5 cosine search needs and row level security on every table, so ingest (#10, #11) and the ask route (#12) have a real database to write to and search. The migration can be run again without errors or data loss, so the same file sets up production and any future clean database.

## Context

- **PRD:** §4 M2 ("docs loaded, split and embedded in Supabase; a search returns the right pages"), §7 privacy (no personal data) and security.
- **Architecture:** §2 answer flow (top 5 chunks, similarity = 1 − `<=>`), §4 data model, §6 models (`embedding_v1` at 768), §7 two environments with their own Supabase projects.
- **Invariants that apply:** the six tables, each with `created_at timestamptz not null default now()`; `embedding_v1` is `gemini-embedding-2` at 768 and `embedding_v2` is MiniLM at 384; similarity = `1 - (embedding <=> query)`; tests never call Supabase; never print secret values.
- **Depends on:**
  - #7 (merged): `db/migrations/0001_init.sql`. Spec 007 leaves "applying the migration to Supabase, the HNSW index on `embedding_v1`, RLS on every table and making the file re-runnable" to this ticket. Nothing has been applied yet, so this ticket edits that file instead of adding `0002`.
  - #4 (merged): the staging and production projects, pgvector 0.8.2 in schema `extensions`, `SUPABASE_DB_URL` (session pooler) per environment. Spec 004, open question 5, decided that #8 enables RLS on every table and adds no policies.
  - #3: gemini-embedding-2 returns 3072 values by default, and pgvector's HNSW index takes at most 2,000 dimensions.
- **Used by:** #10, #11 (ingest writes `documents`, `chunks` and `index_runs`) and #12 (the top-5 cosine query).

## Scope

**In:**

- Edit `db/migrations/0001_init.sql` so it can run more than once, add the HNSW cosine index on `chunks.embedding_v1`, and enable RLS on the six tables.
- Apply the file to the **staging** project with `psql` and the staging `SUPABASE_DB_URL`.
- Check the file in a throwaway local container (clean database, run twice, the spec 007 check script) and on staging (read-only catalog queries, plus the RLS check through the REST API).
- `docs/architecture.md` §4: one line on the index and RLS, and one revision history line (decision 3).

**Out:**

- Production: set up at the M2 release, not in this ticket (decision 1, and "At the M2 release" below).
- A CI job that applies the migrations: the board's "Later" column (decision 2).
- An index on `embedding_v2`: added by the v2 ticket that queries it.
- Any other index: each ticket whose query needs one adds it (spec 007).
- RLS policies. No table gets one (spec 004, open question 5). Server code (secret key) and ingest (database URL) bypass RLS.
- A migration runner, a migrations table or the Supabase CLI. With one file that can run more than once, none is needed.
- The search query and the `match_chunks` function or SQL that runs it: #12.

## Interface

The developer applies the migration and handles the database URL. The value is read with `read -rs` and never printed, as in #4:

```bash
read -rs SUPABASE_DB_URL   # the staging session pooler URI
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f db/migrations/0001_init.sql
```

The same command, with that environment's URL, sets up any other project. A comment at the top of the migration file gives the command.

## Data changes

`db/migrations/0001_init.sql`, still one transaction (`begin` … `commit`):

- `create table if not exists` for the six tables. Columns, types, defaults and checks stay exactly as in spec 007.
- The `settings` seed becomes `insert … on conflict (id) do nothing`, so a re-run keeps the edited URL and thresholds.
- `create index if not exists chunks_embedding_v1_idx on chunks using hnsw (embedding_v1 extensions.vector_cosine_ops);` with pgvector's default build settings. `vector_cosine_ops` is the operator class for `<=>`, so the answer flow's similarity query can use the index. The name is qualified with `extensions` because that schema holds the operator class.
- `alter table … enable row level security;` for each of the six tables. Running it again changes nothing.

Staging: the six tables, the index and RLS exist. Production is unchanged until the M2 release. No env variable changes: `SUPABASE_DB_URL` exists since #4.

`docs/architecture.md` §4 gets the line "`chunks.embedding_v1` has an HNSW cosine index. Every table has RLS on with no policies: the publishable key can't read or write them, while server code and ingest bypass RLS." The revision history gets "Dec 9, 2026: HNSW index on `embedding_v1` and RLS on every table (#8)." The date is the day the line is written.

## Acceptance criteria

- **AC1:** Given the staging project with no tables in schema `public` (checked first, added), when the developer runs the Interface command, then it exits 0, and `public` holds exactly `documents`, `chunks`, `index_runs`, `questions`, `settings` and `rate_limits`. Their column names, types, nullability and defaults on staging match the throwaway database's line for line.
- **AC2:** Given the migrated staging database, then every table has `created_at` of type `timestamp with time zone`, not null, default `now()`, and `documents` and `settings` also have `updated_at` with the same definition.
- **AC3:** Given the migrated staging database, then `chunks` has an index `chunks_embedding_v1_idx` that uses `hnsw` on `embedding_v1` with operator class `vector_cosine_ops`.
- **AC4 (added):** Given the migrated staging database, when the top-5 query `select id from chunks order by embedding_v1 <=> <768-value vector> limit 5` is explained with `enable_seqscan = off`, then the plan scans `chunks_embedding_v1_idx`. This proves that the index serves cosine distance and that `<=>` resolves on Supabase's default `search_path`. `explain` without `analyze` runs nothing.
- **AC5:** Given gemini-embedding-2's default of 3,072 values, then on staging `chunks.embedding_v1` is `vector(768)`, under the 2,000-dimension HNSW limit, with no `halfvec` needed. In the throwaway database, inserting a 3,072-value `embedding_v1` is refused (spec 007 check script).
- **AC6:** Given a clean throwaway database (`pgvector/pgvector:0.8.2-pg17`), when the migration runs twice in a row, then both runs exit 0, and the spec 007 check script passes after the second run. On staging, a second run of the Interface command also exits 0.
- **AC7 (added):** Given a migrated throwaway database with one document, one chunk and `threshold_v1` set to `0.7`, when the migration runs again, then the document and chunk are still there, `settings` still has one row, and `threshold_v1` is still `0.7`.
- **AC8 (added, from spec 004, open question 5):** Given the migrated staging database, then all six tables have RLS enabled, and `pg_policies` has no row for them. A REST request with the publishable key to `GET /rest/v1/settings` returns `[]`, although the table holds one row, and a `POST /rest/v1/questions` is refused.
- **AC9 (added, decision 3):** Given `docs/architecture.md`, then §4 states the HNSW cosine index on `chunks.embedding_v1` and RLS on every table with no policies, and the revision history has a line for #8.

## Test plan

This ticket adds SQL and applies it, and the testing rules keep pytest away from Supabase. So, as in #4, #5 and #7, each criterion is checked with evidence, recorded in the Verification section. The checks that write rows run only in the throwaway container. Staging gets the migration itself, read-only catalog queries, `explain` and the two REST requests.

| Criterion | Test |
| --- | --- |
| AC1 | Evidence: `staging_has_the_six_tables`. Before the run: `select count(*) from pg_tables where schemaname = 'public'` returns 0. The `psql` exit code is 0. One `information_schema.columns` query (table, column, type, nullable, default; ordered) runs on staging and on the throwaway database, and `diff` of the two outputs is empty. |
| AC2 | Evidence: `every_staging_table_has_created_at`. The spec 007 AC2 query on staging returns 8 rows, all `timestamp with time zone`, `NO`, `now()`. |
| AC3 | Evidence: `embedding_v1_has_hnsw_cosine_index`. `select indexdef from pg_indexes where indexname = 'chunks_embedding_v1_idx'` shows `USING hnsw (embedding_v1 extensions.vector_cosine_ops)`. |
| AC4 | Evidence: `top5_cosine_query_uses_index`. `explain` output on staging names `Index Scan using chunks_embedding_v1_idx`. |
| AC5 | Evidence: `embedding_v1_fits_hnsw_limit`. `format_type` on staging shows `extensions.vector(768)`. The spec 007 script's AC3 notice `expected 768 dimensions, not 3072` appears in the throwaway run. |
| AC6 | Evidence: `migration_reruns_cleanly`. Exit codes of both throwaway runs and of the second staging run. The spec 007 script ends with `== all checks passed`. |
| AC7 | Evidence: `rerun_keeps_data_and_settings`. Counts and `threshold_v1` from before and after the re-run in the throwaway container. |
| AC8 | Evidence: `rls_blocks_publishable_key`. `select relname, relrowsecurity from pg_class` for the six tables shows `t`; `select count(*) from pg_policies where schemaname = 'public'` returns 0; the `curl` for `settings` prints `[]`; the `curl` `POST` prints a 401 or 403 status. |
| AC9 | Evidence: `architecture_states_index_and_rls`. The PR diff of `docs/architecture.md` shows the §4 line and the revision line, and the index name and operator class in it match the migration. |

## Plan

<Filled by /plan-from-spec once the spec is approved: numbered steps, each with the files it touches and the criteria it covers.>

## Open questions

None open. The developer decided the following on 2026-12-09, and the spec above uses each decision.

1. **Production at the M2 release, not in this ticket.** `main` = production, so a feature branch never sets up production. #11 can only reach production from `main`, so nothing needs the schema there before the release.
2. **No CI job for migrations in this ticket.** A job that applies `db/migrations/*.sql` twice to a pgvector service container on PRs that touch `db/` goes to the board's "Later" column. M2 needs only one migration.
3. **`docs/architecture.md` §4 gets one line on the index and RLS, plus a revision history line,** so §4 stays a true summary of the migration, as #7 did (AC9).

## At the M2 release

Not part of this ticket's PR. After the release PR into `main` is merged, the developer runs the Interface command with the production `SUPABASE_DB_URL`. They check AC1 (with production's clean baseline first), AC2, AC3, AC4 and AC8 on production with the same queries, and record the results on the release PR.

## Done when

- [ ] All criteria have evidence in the Verification section
- [ ] `/verify-spec` shows no gaps
- [ ] PR into `develop` with `Closes #8`
