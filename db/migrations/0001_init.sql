-- Initial schema: the six tables of docs/architecture.md §4 (spec 007).
-- One transaction, so a failure halfway leaves nothing behind.
-- Applied to Supabase by #8, which also adds the HNSW index, RLS and re-runs.

begin;

-- Supabase keeps extensions in their own schema; a plain Postgres needs it created.
create schema if not exists extensions;
create extension if not exists vector with schema extensions;

-- One row per docs page.
create table documents (
  id bigint generated always as identity primary key,
  url text not null unique, -- no anchor; ingest upserts on it
  title text not null,
  content_hash text not null,
  fetched_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now() -- set by the writer, no trigger
);

-- About 200 tokens of one page. Deleting a document deletes its chunks.
create table chunks (
  id bigint generated always as identity primary key,
  document_id bigint not null references documents (id) on delete cascade,
  content text not null,
  heading_anchor text, -- null before the page's first heading
  token_count integer not null check (token_count > 0),
  embedding_v1 extensions.vector(768), -- gemini-embedding-2, output_dimensionality=768
  embedding_v2 extensions.vector(384), -- all-MiniLM-L6-v2
  created_at timestamptz not null default now()
);

-- One row per ingest run, inserted by the Action when it starts:
-- created_at is the start time.
create table index_runs (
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
create table questions (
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
create table settings (
  id boolean primary key default true check (id),
  docs_base_url text not null,
  threshold_v1 double precision not null check (threshold_v1 between 0 and 1),
  threshold_v2 double precision not null check (threshold_v2 between 0 and 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now() -- set by the writer, no trigger
);

-- Thresholds are placeholders until #13 and the eval tune them.
insert into settings (docs_base_url, threshold_v1, threshold_v2)
values ('https://docs.n8n.io', 0.5, 0.5);

-- One row per hashed IP per window.
create table rate_limits (
  ip_hash text not null,
  window_start timestamptz not null,
  request_count integer not null default 0,
  created_at timestamptz not null default now(),
  primary key (ip_hash, window_start)
);

commit;
