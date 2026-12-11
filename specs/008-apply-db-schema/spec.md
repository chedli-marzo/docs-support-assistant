# Spec 008: `Apply the database schema in Supabase`

**Issue:** #8 · **Milestone:** M2 · **Status:** Tests approved (2026-12-09)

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

- Edit `db/migrations/0001_init.sql` so it can run more than once, add the HNSW cosine index on `chunks.embedding_v1`, enable RLS on the six tables, and take every table privilege away from `anon` and `authenticated` (decision 5).
- Apply the file to the **staging** project with `psql` and the staging `SUPABASE_DB_URL`.
- Check the file in a throwaway local container (clean database, run twice, the spec 007 check script) and on staging (read-only catalog queries, an RLS check as `anon` in a transaction that is rolled back, and two REST requests with the publishable key).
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
- `revoke all on table <the six tables> from anon, authenticated` (decision 5), in a `do` block that skips a role that does not exist, so the file still runs on a plain Postgres. Supabase gives both roles `TRUNCATE`, `TRIGGER` and `REFERENCES` on new tables, and `TRUNCATE` skips RLS. `service_role` keeps its grants (decision 6).

Staging: the six tables, the index and RLS exist. Production is unchanged until the M2 release. No env variable changes: `SUPABASE_DB_URL` exists since #4.

`docs/architecture.md` §4 gets the line "`chunks.embedding_v1` has an HNSW cosine index. Every table has RLS on with no policies, and `anon` and `authenticated` hold no table privileges: the publishable key can't read or write them, while server code and ingest bypass RLS." The revision history gets "Dec 9, 2026: HNSW index on `embedding_v1` and RLS on every table (#8)." The date is the day the line is written.

## Acceptance criteria

- **AC1:** Given the staging project with no tables in schema `public` (checked first, added), when the developer runs the Interface command, then it exits 0, and `public` holds exactly `documents`, `chunks`, `index_runs`, `questions`, `settings` and `rate_limits`. Their column names, types, nullability and defaults on staging match the throwaway database's line for line.
- **AC2:** Given the migrated staging database, then every table has `created_at` of type `timestamp with time zone`, not null, default `now()`, and `documents` and `settings` also have `updated_at` with the same definition.
- **AC3:** Given the migrated staging database, then `chunks` has an index `chunks_embedding_v1_idx` that uses `hnsw` on `embedding_v1` with operator class `vector_cosine_ops`.
- **AC4 (added):** Given the migrated staging database, when the top-5 query `select id from chunks order by embedding_v1 <=> <768-value vector> limit 5` is explained with `enable_seqscan = off`, then the plan scans `chunks_embedding_v1_idx`. This proves that the index serves cosine distance and that `<=>` resolves on Supabase's default `search_path`. `explain` without `analyze` runs nothing.
- **AC5:** Given gemini-embedding-2's default of 3,072 values, then on staging `chunks.embedding_v1` is `vector(768)`, under the 2,000-dimension HNSW limit, with no `halfvec` needed. In the throwaway database, inserting a 3,072-value `embedding_v1` is refused (spec 007 check script).
- **AC6:** Given a clean throwaway database (`pgvector/pgvector:0.8.2-pg17`), when the migration runs twice in a row, then both runs exit 0, and the spec 007 check script passes after the second run. On staging, a second run of the Interface command also exits 0.
- **AC7 (added):** Given a migrated throwaway database with one document, one chunk and `threshold_v1` set to `0.7`, when the migration runs again, then the document and chunk are still there, `settings` still has one row, and `threshold_v1` is still `0.7`.
- **AC8 (added, from spec 004, open question 5; revised 2026-12-09, decision 4):** Given the migrated staging database, then all six tables have RLS enabled and `pg_policies` has no row for them. In a transaction that is rolled back, with `anon` given `SELECT` on `settings` and `INSERT` on `questions`: the owner sees 1 `settings` row and `anon` sees 0, and `anon`'s insert into `questions` fails with `new row violates row-level security policy`. With RLS disabled in the same transaction, `anon` sees 1 row and its insert succeeds. After the rollback, RLS is still on, and `anon` and `authenticated` have no table grants, not even the `TRUNCATE`, `TRIGGER` and `REFERENCES` that Supabase gives new tables (decision 5). Outside the transaction, the publishable key's REST `GET` and `POST` are refused with `42501 permission denied` (401): a second layer, because `anon` has no grants.
- **AC9 (added, decision 3):** Given `docs/architecture.md`, then §4 states the HNSW cosine index on `chunks.embedding_v1` and RLS on every table with no policies, and the revision history has a line for #8.

## Test plan

This ticket adds SQL and applies it, and the testing rules keep pytest away from Supabase. So, as in #4, #5 and #7, each criterion is checked with evidence, recorded in the Verification section. The checks that write rows run only in the throwaway container. Staging gets the migration itself, read-only catalog queries, `explain`, the AC8 RLS check in a transaction that is rolled back, and the two REST requests.

| Criterion | Test |
| --- | --- |
| AC1 | Evidence: `staging_has_the_six_tables`. Before the run: `select count(*) from pg_tables where schemaname = 'public'` returns 0. The `psql` exit code is 0. One `information_schema.columns` query (table, column, type, nullable, default; ordered) runs on staging and on the throwaway database, and `diff` of the two outputs is empty. |
| AC2 | Evidence: `every_staging_table_has_created_at`. The spec 007 AC2 query on staging returns 8 rows, all `timestamp with time zone`, `NO`, `now()`. |
| AC3 | Evidence: `embedding_v1_has_hnsw_cosine_index`. `select indexdef from pg_indexes where indexname = 'chunks_embedding_v1_idx'` shows `USING hnsw (embedding_v1 extensions.vector_cosine_ops)`. |
| AC4 | Evidence: `top5_cosine_query_uses_index`. `explain` output on staging names `Index Scan using chunks_embedding_v1_idx`. |
| AC5 | Evidence: `embedding_v1_fits_hnsw_limit`. `format_type` on staging shows `extensions.vector(768)`. The spec 007 script's AC3 notice `expected 768 dimensions, not 3072` appears in the throwaway run. |
| AC6 | Evidence: `migration_reruns_cleanly`. Exit codes of both throwaway runs and of the second staging run. The spec 007 script ends with `== all checks passed`. |
| AC7 | Evidence: `rerun_keeps_data_and_settings`. Counts and `threshold_v1` from before and after the re-run in the throwaway container. |
| AC8 | Evidence: `rls_blocks_anon_not_just_grants`. `relrowsecurity` is `t` on the six tables and the `pg_policies` count is 0 (`staging_008.sql`). `rls_008.sql` prints `owner_sees` 1, `anon_sees` 0, `ok AC8: anon insert refused by RLS (new row violates row-level security policy …)`, then with RLS off `anon_sees_without_rls` 1 and `INSERT 0 1`, then `ROLLBACK`, RLS still `t`, 0 `rls check` rows and 0 `anon` grants. Its first query lists no `anon` or `authenticated` row. The two `curl` requests print `42501` `permission denied for table`, the `POST` with status 401. |
| AC9 | Evidence: `architecture_states_index_and_rls`. The PR diff of `docs/architecture.md` shows the §4 line and the revision line, and the index name and operator class in it match the migration. |

## Plan

This should take about half a day, so the ticket does not need splitting. As in #4, #5 and #7, no pytest tests are written: the ticket changes SQL and docs and applies them to Supabase, and every criterion is checked with evidence (see the test plan). Step 1 records that the criteria fail today, which takes the place of the failing-tests step. Approving this plan also counts as `Tests approved`.

No new dependencies and no env variables. Docker Desktop runs the throwaway database. The host's `psql` 14 is enough for staging: it only sends SQL, and the checks use catalog queries, not `\d`. The publishable key for AC8 is read from the Supabase dashboard and is not stored. The CI `api` job skips this PR, because nothing under `api/` changes.

The check queries live in the scratchpad, are not committed, and are copied into the Verification section in step 5, so they can be run again on production at the M2 release:

- `check_007.sql`: the spec 007 script, taken from its Verification section unchanged.
- `schema_008.sql`: one read-only dump of the `public` schema, ordered, starting with `set search_path = public` so that types print the same way on both databases (`extensions.vector(768)`): columns (name, `format_type`, not null, default, identity), constraints (`pg_get_constraintdef`), indexes (`indexdef`) and each table's `relrowsecurity`.
- `staging_008.sql`: AC2 (the spec 007 AC2 query), AC3 (`pg_indexes`), AC4 (`set enable_seqscan = off`, then `explain` of the top-5 query with `array_fill(0.1::real, array[768])::extensions.vector`), AC5 (`format_type` of both embedding columns) and AC8 (`relrowsecurity` and the `pg_policies` count).
- `rls_008.sql` (added with decision 4): the table grants of `anon`, `authenticated` and `service_role`, then one transaction that is rolled back. It grants `anon` usage on `public`, `SELECT` on `settings` and `INSERT` on `questions`, so only RLS stands in the way, and switches with `set local role anon`, as PostgREST does. It checks the reads and the insert with RLS on, then the same with RLS off as a control. The insert check matches the RLS message, because a missing grant has the same code `42501`. After the rollback it checks that nothing changed.

0. **Commit the plan.** The spec was committed in `10c0b92`.
   - File: `specs/008-apply-db-schema/spec.md`, with the Status line set to `Tests approved (2026-12-09)`.
   - Commit: `docs(specs): add plan for applying the database schema` / `Refs #8`

1. **Baseline: the criteria fail today** (AC1 to AC9). No commit: these are read-only checks.
   - Already confirmed on 2026-12-09 while writing this plan: `grep -i -E "hnsw|row level|on conflict"` finds nothing in `db/migrations/0001_init.sql`, and its tables have no `if not exists` (AC3, AC6 to AC8). `docs/architecture.md` §4 does not mention HNSW or RLS (AC9). Docker 27.4 is running, and `pgvector/pgvector:0.8.2-pg17` is pulled.
   - **The developer** checks staging, with the URL read by `read -rs SUPABASE_DB_URL`:
     - `psql "$SUPABASE_DB_URL" -Atc "select count(*) from pg_tables where schemaname = 'public'"` returns `0` (AC1's clean start).
     - `psql "$SUPABASE_DB_URL" -Atc "show search_path"` includes `extensions`. AC4 relies on it. If it does not, stop: the spec needs a change, and #12 needs a note.

2. **Make the migration re-runnable, add the index and RLS, and check it in a throwaway database** (AC5, AC6 throwaway part, AC7; dry runs of AC3, AC4, AC8). File: `db/migrations/0001_init.sql`.
   - **Changes, nothing else:**
     - Line 3's comment becomes how to apply the file: the Interface `psql` command, and the fact that it can run again.
     - `create table if not exists` for the six tables.
     - The `settings` seed ends with `on conflict (id) do nothing`.
     - After `chunks`: `create index if not exists chunks_embedding_v1_idx on chunks using hnsw (embedding_v1 extensions.vector_cosine_ops);`
     - Before `commit`: `alter table <name> enable row level security;` for each of the six tables.
     - Limit of `if not exists`: a table that already exists with another shape is skipped without an error. The AC1 diff against the throwaway database is what catches that.
   - **Throwaway database.** Claude runs this and shows the output, as in #7: `docker run -d --rm --name pg008 -e POSTGRES_HOST_AUTH_METHOD=trust pgvector/pgvector:0.8.2-pg17`, wait for `pg_isready -h 127.0.0.1`, then:
     - Run the migration twice with `docker exec -i pg008 psql -U postgres -v ON_ERROR_STOP=1 < db/migrations/0001_init.sql`. Both runs exit 0 (AC6).
     - `schema_008.sql` → `schema_throwaway.txt`, kept for the AC1 diff in step 4.
     - `check_007.sql` ends with `== all checks passed`, including `expected 768 dimensions, not 3072` (AC5, AC6).
     - AC7: insert a document and a chunk and set `threshold_v1 = 0.7`, then record the document, chunk and settings counts and `threshold_v1`. Run the migration a third time, and the same query returns the same values.
     - Dry runs before touching staging, not evidence: the `pg_indexes` line (AC3); `relrowsecurity` is `t` on all six (AC8); the AC4 `explain`, with `set search_path = public, extensions` to stand in for Supabase's, shows `Index Scan using chunks_embedding_v1_idx`.
     - `docker stop pg008` removes the container.
   - Commit: `feat(db): make the migration re-runnable, add HNSW index and RLS` / `Refs #8`

3. **Bring §4 in line** (AC9). File: `docs/architecture.md`.
   - §4: the line from Data changes, after "Exact columns, types and constraints…".
   - Revision history: the line from Data changes.
   - Check: the index name and `vector_cosine_ops` in the §4 line match the migration (`grep` both files).
   - Commit: `docs(architecture): note the HNSW index and RLS in the data model` / `Refs #8`

4. **Apply to staging and check it** (AC1 to AC6, AC8). No commit: this changes Supabase, not the repo. First, `git status` is clean, so the file applied is the committed one. **The developer** runs everything below in one terminal and pastes the output. No command prints the URL or the key. Close the terminal at the end.
   - `read -rs SUPABASE_DB_URL` (staging session pooler URI). The table count is still `0` (AC1).
   - `psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f db/migrations/0001_init.sql; echo "exit $?"` prints `exit 0` (AC1).
   - The same command again prints `exit 0` (AC6). The "already exists, skipping" notices are expected.
   - `psql "$SUPABASE_DB_URL" -X -A -f <scratchpad>/schema_008.sql > <scratchpad>/schema_staging.txt`, then `diff` against `schema_throwaway.txt` prints nothing (AC1, AC5).
   - `psql "$SUPABASE_DB_URL" -X -f <scratchpad>/staging_008.sql`: 8 `created_at`/`updated_at` rows (AC2), the `hnsw … vector_cosine_ops` index (AC3), `Index Scan using chunks_embedding_v1_idx` (AC4), `extensions.vector(768)` (AC5), and RLS `t` on six tables with 0 policies (AC8).
   - `psql "$SUPABASE_DB_URL" -X -f <scratchpad>/rls_008.sql` prints the results listed in the AC8 test plan row (AC8). If `postgres` may not switch to `anon`, the script stops, the transaction rolls back, and nothing changes. The `alter table` locks `settings` and `questions` for under a second.
   - Only once RLS shows `t`, the REST check (AC8). `read -rs PUB` holds the publishable key, from Project Settings → API Keys:
     - `curl -s "https://<staging-ref>.supabase.co/rest/v1/settings?select=docs_base_url" -H "apikey: $PUB"` prints `42501` `permission denied for table settings`.
     - `curl -s -w '\n%{http_code}\n' -X POST "https://<staging-ref>.supabase.co/rest/v1/questions" -H "apikey: $PUB" -H "Content-Type: application/json" -d '{"question":"rls check","answer":"x","latency_ms":1,"embedding_model":"gemini-embedding-2"}'` prints `42501` `permission denied for table questions` and `401`.
     - If it prints `201` instead, the insert got through: delete the row (`delete from questions where question = 'rls check'`) and stop.

4a. **Revoke Supabase's default table privileges** (AC8, AC9; added with decision 5). The first `rls_008.sql` run on staging found `TRUNCATE`, `TRIGGER` and `REFERENCES` for `anon`, `authenticated` and `service_role` on all six tables.
   - Files: `db/migrations/0001_init.sql` (the `revoke` in Data changes), `docs/architecture.md` (§4 line as in Data changes) and this spec (decisions 5 and 6, Notes for other tickets).
   - Throwaway checks, run by Claude: on a plain container, both runs exit 0, the schema dump is unchanged and `check_007.sql` passes; on a container with `anon`, `authenticated` and `service_role` given those three privileges by default, `anon` and `authenticated` end with 0 grants, `service_role` keeps 18, `has_table_privilege('anon', 'public.questions', 'TRUNCATE')` is false, and `rls_008.sql` passes with 0 `anon` grants.
   - Commit: `fix(db): revoke table privileges from anon and authenticated` / `Refs #8`
   - **The developer** applies the migration to staging again (`exit 0`) and re-runs `rls_008.sql`: no `anon` or `authenticated` row in the first query, and 0 `anon` grants at the end.

5. **Open the PR and verify** (all criteria).
   - The developer pushes and opens the PR: `gh pr create --base develop --title "feat(db): apply the schema with HNSW index and RLS" --body "Closes #8"`. The `api` job shows as skipped, and the PR is mergeable.
   - `/verify-spec 8` fills the Verification section: the step 2 and step 4 outputs, the four check scripts folded for the M2 release, and the diff check for AC9.
   - Commit: `docs(specs): record verification for spec 008` / `Refs #8`
   - Push it **before** merging. `git status -sb` shows nothing ahead of origin, and the squash dialog keeps the PR title.

## Open questions

None open. The developer decided the following on 2026-12-09, and the spec above uses each decision.

1. **Production at the M2 release, not in this ticket.** `main` = production, so a feature branch never sets up production. #11 can only reach production from `main`, so nothing needs the schema there before the release.
2. **No CI job for migrations in this ticket.** A job that applies `db/migrations/*.sql` twice to a pgvector service container on PRs that touch `db/` goes to the board's "Later" column. M2 needs only one migration.
3. **`docs/architecture.md` §4 gets one line on the index and RLS, plus a revision history line,** so §4 stays a true summary of the migration, as #7 did (AC9).
4. **AC8 revised after review (2026-12-09).** On staging, the publishable key's REST requests were refused with `42501 permission denied for table`, because this project gives `anon` no `SELECT`, `INSERT`, `UPDATE` or `DELETE` grant. That proves the grants layer, not RLS, and the catalog flag only shows RLS is on. AC8 now isolates RLS: in a transaction that is rolled back, `anon` gets the grants, RLS must still hide the row and refuse the insert, and a control with RLS off must let both through. `anon` gets no lasting grant just to make a REST request reach RLS: that would remove the grants layer. The REST requests stay as evidence for the grants layer.
5. **Revoke every table privilege from `anon` and `authenticated` (2026-12-09).** The first `rls_008.sql` run on staging showed that Supabase gives both roles `TRUNCATE`, `TRIGGER` and `REFERENCES` on new tables. `TRUNCATE` empties a table and skips RLS. Supabase's REST API cannot send it, but it is a write that skips the guard, so the migration revokes all of them (step 4a). The other choice, narrowing AC8 to `SELECT`, `INSERT`, `UPDATE` and `DELETE`, was rejected.
6. **`service_role` grants are left to the tickets that use the secret key (2026-12-09).** `service_role` holds only `TRUNCATE`, `TRIGGER` and `REFERENCES` on the six tables. It skips RLS but not grants, so code that uses the secret key through Supabase's API gets `permission denied` today. Granting it full access here would be broader than any one ticket needs (see Notes for other tickets).

## Notes for other tickets

Not part of this ticket. Raise them when drafting these specs.

- **#12, #14 to #18:** if the route or page uses the secret key through Supabase's API (supabase-js), the ticket's migration grants `service_role` only the privileges it needs, for example `select` on `index_runs`, `questions` and `settings` for the admin page. Ingest connects with the database URL as the table owner and needs no grant.
- **Every later migration that creates a table:** `enable row level security` and the same `revoke` from `anon` and `authenticated`, because Supabase gives new tables the three privileges again. The CI migration job in the "Later" column (decision 2) could check both.

## At the M2 release

Not part of this ticket's PR. After the release PR into `main` is merged, the developer runs the Interface command with the production `SUPABASE_DB_URL`. They check AC1 (with production's clean baseline first), AC2, AC3, AC4 and AC8 (including `rls_008.sql`) on production with the same queries, and record the results on the release PR.

## Verification

Checked by hand on 2026-12-09, because the `/verify-spec` skill does not exist yet. Claude ran the throwaway checks. The developer ran every staging command, because they need the database URL, and pasted the output.

- **Throwaway checks:** `pgvector/pgvector:0.8.2-pg17` (Postgres 17.10, pgvector 0.8.2), with no published port, removed after each run.
- **Staging:** project `tsyudrjgiusswnucbukf`, Postgres 17, pgvector 0.8.2, `search_path` `"$user", public, extensions`.
- **What was applied:** `git status` was clean before each staging run. The step 4 run used the migration as committed in `fb31849`. The step 4a re-run used `2c577d4`, which adds only the `revoke`.

| Criterion | Result | Evidence |
| --- | --- | --- |
| AC1 | ✅ | Before the first run, `select count(*) from pg_tables where schemaname = 'public'` returned `0` on staging (step 1, and again in step 4). The run printed `BEGIN`, six `CREATE TABLE`, `CREATE INDEX`, `INSERT 0 1`, six `ALTER TABLE` and `COMMIT`, then `exit 0`. `schema_008.sql` on staging and on the throwaway database gave the same output: `diff` printed nothing ("schemas match"). The output covers columns, types, nullability, defaults, identity, constraints, indexes and RLS flags. Step 4a changed only grants, which the dump does not include. |
| AC2 | ✅ | `staging_008.sql` on staging: 8 rows. `created_at` is on all six tables, and `updated_at` on `documents` and `settings`. All are `timestamp with time zone`, `NO` nullable, default `now()`. |
| AC3 | ✅ | `CREATE INDEX chunks_embedding_v1_idx ON public.chunks USING hnsw (embedding_v1 extensions.vector_cosine_ops)` on staging. |
| AC4 | ✅ | On staging, with `enable_seqscan = off`, the generic plan of the prepared top-5 query is `Limit` → `Index Scan using chunks_embedding_v1_idx on chunks`, `Order By: (embedding_v1 <=> $1)`. `<=>` resolved without a schema prefix. |
| AC5 | ✅ | On staging, `embedding_v1` is `extensions.vector(768)` and `embedding_v2` is `extensions.vector(384)`, both nullable. The index built, which pgvector refuses above 2,000 dimensions. In the throwaway run of `check_007.sql`, a 3,072-value `embedding_v1` was refused: `expected 768 dimensions, not 3072`. |
| AC6 | ✅ | **Throwaway, clean container (steps 2 and 4a):** two runs in a row, both `exit 0`. The second run printed only "already exists, skipping" notices and `INSERT 0 0`, and `check_007.sql` then ended with `== all checks passed`. **Staging:** second run `exit 0` (step 4), and a third run with the `revoke` also `exit 0` (step 4a). |
| AC7 | ✅ | Throwaway: after inserting a document and a chunk and setting `threshold_v1 = 0.7`, the query showed 2 documents, 1 chunk, 1 `settings` row, `0.7` and `https://docs.n8n.io`. The 2 documents are the new one plus one left by `check_007.sql`. After another run, `exit 0`, the same query returned the same values. |
| AC8 | ✅ | **RLS on, no rules:** `staging_008.sql` shows `relrowsecurity` `t` on all six tables and `0` policies. **RLS blocks** (`rls_008.sql` on staging, after step 4a): `owner_sees` 1, `anon_sees` 0, and `ok AC8: anon insert refused by RLS (new row violates row-level security policy for table "questions")`. **Control, RLS off:** `anon_sees_without_rls` 1 and `INSERT 0 1`. **After `ROLLBACK`:** `questions` and `settings` RLS `t`, `rls_check_rows` 0, `anon_grants` 0, and the grants list shows only `service_role`. **Grants layer:** the publishable key's `GET /rest/v1/settings` and `POST /rest/v1/questions` returned `42501` `permission denied for table …`, the `POST` with `401`. These ran before step 4a, which removed only `TRUNCATE`, `TRIGGER` and `REFERENCES`, so `GET` and `POST` stay refused. |
| AC9 | ✅ | At `2c577d4`, `docs/architecture.md` line 48 states the HNSW cosine index (`chunks_embedding_v1_idx`, `vector_cosine_ops`), RLS with no policies, and no table privileges for `anon` and `authenticated`. Line 229 is the revision line for #8. The index name and operator class appear in the migration (`grep`: 2 matches). |

Also checked:

- PR #32 into `develop`: the `changes` check passed, `api` was skipped (nothing under `api/` changed), and `mergeStateStatus` is `CLEAN`.
- The branch is pushed: `git status -sb` shows nothing ahead of origin.

<details>
<summary>The check scripts, for the M2 release to run against production</summary>

`check_007.sql` is in spec 007's Verification section, unchanged. It writes test rows, so run it only on a throwaway database. The three scripts below write nothing that lasts: `rls_008.sql` runs in a transaction that is rolled back. Run them from the repo root with `psql "$SUPABASE_DB_URL" -X -f <file>`. For `schema_008.sql`, add `-A`, save the output, and `diff` it with a throwaway database's output.

`schema_008.sql`:

```sql
-- Read-only dump of the public schema, spec 008 AC1. Same output on any database with the same schema.
set search_path = public;
\pset pager off
\pset footer off
select 'column' as kind, c.relname as tbl, a.attnum::text as n, a.attname as name,
       format_type(a.atttypid, a.atttypmod) as type, a.attnotnull::text as not_null,
       coalesce(pg_get_expr(d.adbin, d.adrelid), '') as default_expr, a.attidentity::text as ident
from pg_attribute a
join pg_class c on c.oid = a.attrelid
left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
order by c.relname, a.attnum;
select 'constraint' as kind, conrelid::regclass::text as tbl, conname as name, pg_get_constraintdef(oid) as def
from pg_constraint
where connamespace = 'public'::regnamespace
order by 2, 3;
select 'index' as kind, tablename as tbl, indexname as name, indexdef as def
from pg_indexes
where schemaname = 'public'
order by 2, 3;
select 'rls' as kind, relname as tbl, relrowsecurity::text as rls
from pg_class
where relnamespace = 'public'::regnamespace and relkind = 'r'
order by 2;
```

`staging_008.sql`:

```sql
-- Spec 008 checks on a migrated Supabase project. Read-only: catalog queries and explain without analyze.
\pset pager off
\echo '== AC2: created_at and updated_at'
select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and column_name in ('created_at', 'updated_at')
order by table_name, column_name;
\echo '== AC4: the top-5 cosine query uses the index'
-- A generic plan prints $1 instead of the 768 values, and is how the app sends the query.
set enable_seqscan = off;
set plan_cache_mode = force_generic_plan;
prepare top5(extensions.vector) as
  select id from chunks order by embedding_v1 <=> $1 limit 5;
explain execute top5(array_fill(0.1::real, array[768])::extensions.vector);
deallocate top5;
reset plan_cache_mode;
reset enable_seqscan;
set search_path = public; -- from here, names print schema-qualified, as in the schema dump
\echo '== AC3: HNSW cosine index'
select indexdef from pg_indexes where schemaname = 'public' and indexname = 'chunks_embedding_v1_idx';
\echo '== AC5: embedding column types'
select attname, format_type(atttypid, atttypmod) as type, not attnotnull as nullable
from pg_attribute
where attrelid = 'public.chunks'::regclass and attname like 'embedding%'
order by attname;
\echo '== AC8: RLS on, no policies'
select relname, relrowsecurity from pg_class
where relnamespace = 'public'::regnamespace and relkind = 'r'
order by relname;
select count(*) as policies from pg_policies where schemaname = 'public';
```

`rls_008.sql`:

```sql
-- Spec 008 AC8: RLS, not missing grants, is what stops anon. Everything runs in one
-- transaction that is rolled back, so the database is left exactly as it was.
\set ON_ERROR_STOP 1
\pset pager off
\echo '== table grants today (expect none for anon; service_role matters to #15)'
select grantee, table_name, string_agg(privilege_type, ',' order by privilege_type) as privileges
from information_schema.role_table_grants
where table_schema = 'public' and grantee in ('anon', 'authenticated', 'service_role')
group by 1, 2 order by 1, 2;

begin;
-- Give anon what PostgREST would need, so that only RLS stands in the way.
grant usage on schema public to anon;
grant select on settings to anon;
grant insert on questions to anon;

\echo '== with RLS on'
select count(*) as owner_sees from settings;          -- 1: the owner bypasses RLS
set local role anon;
select count(*) as anon_sees from settings;           -- 0: RLS hides the row
do $$ begin
  insert into questions (question, answer, latency_ms, embedding_model)
  values ('rls check', 'x', 1, 'gemini-embedding-2');
  raise exception 'FAIL AC8: anon insert accepted with RLS on';
exception when insufficient_privilege then
  if sqlerrm not like 'new row violates row-level security policy%' then
    raise exception 'FAIL AC8: refused, but not by RLS: %', sqlerrm;
  end if;
  raise notice 'ok AC8: anon insert refused by RLS (%)', sqlerrm;
end $$;
reset role;

\echo '== control: RLS off, same grants'
alter table settings disable row level security;
alter table questions disable row level security;
set local role anon;
select count(*) as anon_sees_without_rls from settings; -- 1: so RLS was what hid it
insert into questions (question, answer, latency_ms, embedding_model)
values ('rls check', 'x', 1, 'gemini-embedding-2');     -- succeeds: so RLS was what refused it
\echo 'ok AC8: without RLS, anon reads the row and inserts'
reset role;
rollback;

\echo '== after rollback: unchanged'
select relname, relrowsecurity from pg_class
where relnamespace = 'public'::regnamespace and relname in ('settings', 'questions') order by 1;
select count(*) as rls_check_rows from questions where question = 'rls check';
select count(*) as anon_grants from information_schema.role_table_grants
where table_schema = 'public' and grantee = 'anon';
```

</details>

**Gaps:**

- None open. At first PR #32 had the title `Chore/008 apply db schema`, which is not a Conventional Commit, and an empty description, so it did not close #8. The developer fixed both on 2026-12-09: the title is now `feat(db): apply the schema with HNSW index and RLS`, and `closingIssuesReferences` lists #8.

**Deviations from the plan:**

- **AC8 was revised after review (decision 4).** The first REST check only reached the grants layer. AC8 now tests RLS as `anon` in a transaction that is rolled back, with a control, and `rls_008.sql` was added.
- **Step 4a was added (decision 5).** The first `rls_008.sql` run found `TRUNCATE`, `TRIGGER` and `REFERENCES` for `anon` and `authenticated`. Commit `2c577d4` revokes them, and staging was re-applied.
- **`staging_008.sql` changed from the plan.** AC4 runs a prepared statement with a generic plan, so the output shows `$1` instead of 768 values. AC3 and AC5 run with `search_path = public`, so names print schema-qualified, as in the dump.
- **The §4 line adds the index name and operator class in brackets.** The Data changes wording did not have them, but step 3's check compares them with the migration.
- **The throwaway checks ran more times than planned:** after the script changes, and in step 4a on a plain container and on one with Supabase-like grants.
- **`check_007.sql` is referenced, not copied.** It is already in spec 007, unchanged.

## Done when

- [x] All criteria have evidence in the Verification section
- [x] `/verify-spec` shows no gaps (checked by hand on 2026-12-09)
- [x] PR into `develop` with `Closes #8` (#32)
