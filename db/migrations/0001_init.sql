-- Initial schema: the six tables of docs/architecture.md §4 (spec 007).
-- One transaction, so a failure halfway leaves nothing behind.
-- Safe to run again: it creates only what is missing and keeps existing rows (#8).
-- Apply: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f db/migrations/0001_init.sql

begin;

-- Supabase keeps extensions in their own schema; a plain Postgres needs it created.
create schema if not exists extensions;
create extension if not exists vector with schema extensions;

-- One row per docs page.
create table if not exists documents (
  id bigint generated always as identity primary key,
  url text not null unique, -- no anchor; ingest upserts on it
  title text not null,
  content_hash text not null,
  fetched_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now() -- set by the writer, no trigger
);

-- About 200 tokens of one page. Deleting a document deletes its chunks.
create table if not exists chunks (
  id bigint generated always as identity primary key,
  document_id bigint not null references documents (id) on delete cascade,
  content text not null,
  heading_anchor text, -- null before the page's first heading
  token_count integer not null check (token_count > 0),
  embedding_v1 extensions.vector(768), -- gemini-embedding-2, output_dimensionality=768
  embedding_v2 extensions.vector(384), -- all-MiniLM-L6-v2
  created_at timestamptz not null default now()
);

-- Cosine distance (<=>), the answer flow's similarity. Default HNSW build settings.
create index if not exists chunks_embedding_v1_idx
  on chunks using hnsw (embedding_v1 extensions.vector_cosine_ops);

-- One row per ingest run, inserted by the Action when it starts:
-- created_at is the start time.
create table if not exists index_runs (
  id bigint generated always as identity primary key,
  base_url text not null,
  finished_at timestamptz,
  pages integer not null default 0,
  chunks integer not null default 0,
  status text not null default 'running'
    check (status in ('running', 'succeeded', 'failed')),
  error text,
  created_at timestamptz not null default now()
);

-- One row per question asked. A UUID, so ids can't be guessed for /api/feedback.
-- Gemini columns (input_tokens, output_tokens, model) are null when it wasn't called.
create table if not exists questions (
  id uuid primary key default gen_random_uuid(),
  question text not null,
  answer text not null,
  sources jsonb not null default '[]', -- [{"url": "...#anchor", "title": "..."}]
  best_score double precision, -- null when retrieval found no chunk
  rating smallint check (rating in (-1, 1)),
  latency_ms integer not null, -- to the first answer text
  input_tokens integer,
  output_tokens integer,
  model text,
  embedding_model text not null,
  created_at timestamptz not null default now()
);

-- Exactly one row: the primary key can only be true.
create table if not exists settings (
  id boolean primary key default true check (id),
  docs_base_url text not null,
  threshold_v1 double precision not null check (threshold_v1 between 0 and 1),
  threshold_v2 double precision not null check (threshold_v2 between 0 and 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now() -- set by the writer, no trigger
);

-- Thresholds are placeholders until #13 and the eval tune them.
insert into settings (docs_base_url, threshold_v1, threshold_v2)
values ('https://docs.n8n.io', 0.5, 0.5)
on conflict (id) do nothing; -- a re-run keeps edited settings

-- One row per hashed IP per window.
create table if not exists rate_limits (
  ip_hash text not null,
  window_start timestamptz not null,
  request_count integer not null default 0,
  created_at timestamptz not null default now(),
  primary key (ip_hash, window_start)
);

-- RLS on, no policies: the publishable key can't read or write these tables.
-- Server code (secret key) and ingest (database URL) bypass RLS.
alter table documents enable row level security;
alter table chunks enable row level security;
alter table index_runs enable row level security;
alter table questions enable row level security;
alter table settings enable row level security;
alter table rate_limits enable row level security;

-- Supabase gives anon and authenticated TRUNCATE, TRIGGER and REFERENCES on new tables.
-- TRUNCATE skips RLS, so take every table privilege back. A plain Postgres has neither role.
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select from pg_roles where rolname = r) then
      execute format('revoke all on table documents, chunks, index_runs, questions, settings, rate_limits from %I', r);
    end if;
  end loop;
end $$;

commit;
