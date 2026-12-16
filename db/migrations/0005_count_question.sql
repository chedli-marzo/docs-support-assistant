-- count_question: the ask route's count of a visitor's questions per day (spec 018).
-- One transaction. Safe to run again: create or replace keeps the function's grants,
-- and the grants and revokes below give the same result each time.
-- Apply: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f db/migrations/0005_count_question.sql

begin;

-- Adds 1 to the visitor's count for the window and returns the new count. One upsert, so questions
-- sent at once are all counted. Rows of earlier windows are deleted first: a hash isn't kept longer than needed.
-- security invoker: the caller's own privileges apply. Empty search_path: every name is qualified.
create or replace function public.count_question(p_ip_hash text, p_window_start timestamptz)
returns integer
language sql
volatile
security invoker
set search_path = ''
as $$
  delete from public.rate_limits where window_start < p_window_start;
  insert into public.rate_limits as r (ip_hash, window_start, request_count)
  values (p_ip_hash, p_window_start, 1)
  on conflict (ip_hash, window_start) do update set request_count = r.request_count + 1
  returning r.request_count;
$$;

-- Postgres grants execute on every new function to public: take it back.
revoke execute on function public.count_question(text, timestamptz) from public;

-- Supabase's roles; a plain Postgres has none of them.
do $$
begin
  -- Supabase's default privileges grant execute on new functions to anon and authenticated:
  -- the publishable key must not count.
  if exists (select from pg_roles where rolname = 'anon') then
    revoke execute on function public.count_question(text, timestamptz) from anon;
  end if;
  if exists (select from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.count_question(text, timestamptz) from authenticated;
  end if;
  -- The secret key's role (spec 008 note).
  if exists (select from pg_roles where rolname = 'service_role') then
    grant execute on function public.count_question(text, timestamptz) to service_role;
    grant select, insert, update, delete on public.rate_limits to service_role;
  end if;
end $$;

commit;
