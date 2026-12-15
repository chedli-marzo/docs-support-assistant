-- settings for the ask route: the secret key may read it, and threshold_v1 gets a measured value (spec 013).
-- One transaction. Safe to run again: a threshold changed since is kept.
-- Apply: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f db/migrations/0003_settings_threshold.sql

begin;

-- The secret key's role (spec 008 note): it reads the threshold for every question.
-- A plain Postgres doesn't have this role.
do $$
begin
  if exists (select from pg_roles where rolname = 'service_role') then
    grant select on public.settings to service_role;
  end if;
end $$;

-- Measured on staging on 2026-12-15: 10 questions the docs cover scored 0.797 or more,
-- and 10 they don't cover scored 0.723 or less. The M4 eval tunes it on the full index.
-- 0.5 is 0001's placeholder: any other value was set on purpose.
update public.settings
set threshold_v1 = 0.75, updated_at = now()
where threshold_v1 = 0.5;

commit;
