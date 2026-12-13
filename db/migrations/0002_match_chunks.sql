-- match_chunks: the ask route's top-5 search over embedding_v1 (spec 012).
-- One transaction. Safe to run again: create or replace keeps the function's grants,
-- and the grants and revokes below give the same result each time.
-- Apply: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f db/migrations/0002_match_chunks.sql

begin;

-- The match_count embedded chunks closest to query_embedding, best first, with their page URL.
-- Similarity = 1 - cosine distance. Ordering by the distance lets chunks_embedding_v1_idx serve it.
-- security invoker: the caller's own privileges apply. Empty search_path: every name is qualified.
create or replace function public.match_chunks(
  query_embedding extensions.vector(768),
  match_count integer
)
returns table (url text, heading_anchor text, content text, similarity double precision)
language sql
stable
security invoker
set search_path = ''
as $$
  select d.url,
         c.heading_anchor,
         c.content,
         1 - (c.embedding_v1 operator(extensions.<=>) query_embedding) as similarity
  from public.chunks c
  join public.documents d on d.id = c.document_id
  where c.embedding_v1 is not null
  order by c.embedding_v1 operator(extensions.<=>) query_embedding
  limit match_count;
$$;

-- Postgres grants execute on every new function to public: take it back.
revoke execute on function public.match_chunks(extensions.vector, integer) from public;

-- Supabase's roles; a plain Postgres has none of them.
do $$
begin
  -- Supabase's default privileges grant execute on new functions to anon and authenticated:
  -- the publishable key must not search.
  if exists (select from pg_roles where rolname = 'anon') then
    revoke execute on function public.match_chunks(extensions.vector, integer) from anon;
  end if;
  if exists (select from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.match_chunks(extensions.vector, integer) from authenticated;
  end if;
  -- The secret key's role (spec 008 note): search through match_chunks and save questions, nothing more.
  if exists (select from pg_roles where rolname = 'service_role') then
    grant execute on function public.match_chunks(extensions.vector, integer) to service_role;
    grant select on public.chunks, public.documents to service_role;
    grant insert on public.questions to service_role;
  end if;
end $$;

commit;
