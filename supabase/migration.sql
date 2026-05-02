-- trace — Supabase migration
-- Run this once in the Supabase SQL editor before starting the server.

-- 1. Enable pgvector extension
create extension if not exists vector;

-- 2. Main memories table
create table if not exists memories (
  id            text primary key,
  created_at    timestamptz not null default now(),
  type          text not null check (type in ('decision','dead_end','state','next_step','blocker','implementation')),
  content       text not null,
  reason        text not null default '',
  embedding     vector(1024) not null,
  tags          text[] not null default '{}',
  project       text not null,
  layer1_refs   text[] not null default '{}',
  files_touched text[] not null default '{}',
  supersedes    text references memories(id),
  created_by    text not null default 'auto',
  stored_by     text not null default 'unknown'
);

-- 3. Indexes
create index if not exists idx_memories_project    on memories(project);
create index if not exists idx_memories_supersedes on memories(supersedes);

-- 4. FTS column — generated, always in sync with content
alter table memories
  add column if not exists fts tsvector
  generated always as (to_tsvector('english', content)) stored;

create index if not exists idx_memories_fts on memories using gin(fts);

-- 5. Checkpoints table — tracks last processed message per session
create table if not exists checkpoints (
  session_id  text primary key,
  project     text not null,
  last_uuid   text not null,
  updated_at  timestamptz not null default now()
);

-- 6. Row Level Security — project isolation
-- Enable RLS on both tables. The service role key bypasses RLS by default,
-- so these policies only matter when using the anon/user JWT in future.
-- They are added now so RLS is enforced if we ever issue user-scoped JWTs.
alter table memories     enable row level security;
alter table checkpoints  enable row level security;

-- Service role bypasses RLS entirely — these policies apply to anon/user roles.
create policy if not exists "memories: project isolation"
  on memories for all
  using (project = current_setting('app.project', true));

create policy if not exists "checkpoints: project isolation"
  on checkpoints for all
  using (project = current_setting('app.project', true));

-- 7. pgvector cosine similarity RPC
-- Returns memories sorted by cosine similarity to a query embedding.
-- Excludes superseded entries. Filters by project and similarity threshold.
create or replace function match_memories(
  query_embedding vector(1024),
  match_project   text,
  match_threshold float,
  match_count     int
)
returns table (
  id            text,
  created_at    timestamptz,
  type          text,
  content       text,
  reason        text,
  tags          text[],
  files_touched text[],
  supersedes    text,
  created_by    text,
  stored_by     text,
  similarity    float
)
language sql stable as $$
  select
    m.id,
    m.created_at,
    m.type,
    m.content,
    m.reason,
    m.tags,
    m.files_touched,
    m.supersedes,
    m.created_by,
    m.stored_by,
    1 - (m.embedding <=> query_embedding) as similarity
  from memories m
  where m.project = match_project
    and m.id not in (
      select supersedes from memories
      where supersedes is not null and project = match_project
    )
    and 1 - (m.embedding <=> query_embedding) > match_threshold
  order by m.embedding <=> query_embedding
  limit match_count;
$$;
