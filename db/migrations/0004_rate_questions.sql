-- Ratings: the secret key may set a question's rating, and nothing else on the row (spec 014).
-- One transaction. Safe to run again: a grant that is already there stays as it is.
-- Apply: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f db/migrations/0004_rate_questions.sql

begin;

-- The secret key's role (spec 008 note). A plain Postgres doesn't have it.
-- select (id) finds the row and tells whether there was one.
do $$
begin
  if exists (select from pg_roles where rolname = 'service_role') then
    grant select (id), update (rating) on public.questions to service_role;
  end if;
end $$;

commit;
