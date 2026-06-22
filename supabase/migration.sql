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
  id               text,
  created_at       timestamptz,
  type             text,
  content          text,
  reason           text,
  tags             text[],
  files_touched    text[],
  supersedes       text,
  created_by       text,
  stored_by        text,
  agent_type       text,
  conflict_group_id text,
  similarity       float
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
    m.agent_type,
    m.conflict_group_id,
    1 - (m.embedding <=> query_embedding) as similarity
  from memories m
  where m.project = match_project
    and m.t_invalid is null
    and m.id not in (
      select supersedes from memories
      where supersedes is not null and project = match_project
    )
    and 1 - (m.embedding <=> query_embedding) > match_threshold
  order by m.embedding <=> query_embedding
  limit match_count;
$$;

-- 8. Codex integration — agent_type column
-- Existing rows default to 'claude-code'. New Codex sessions insert 'codex'.
alter table memories
  add column if not exists agent_type text not null default 'claude-code'
  check (agent_type in ('claude-code', 'codex'));

-- 9. Embedding retry — marks memories whose embedding failed at store time.
-- Background job can query WHERE needs_embedding = true to retry.
alter table memories
  add column if not exists needs_embedding boolean not null default false;

create index if not exists idx_memories_needs_embedding
  on memories(needs_embedding) where needs_embedding = true;

-- 11. P1.1 — Contradiction detection schema
-- t_valid:           when the memory became true (backfilled = created_at)
-- t_invalid:         when the memory stopped being current (NULL = still valid)
-- conflict_group_id: links memories that contradict each other (same ID = same conflict)
-- confidence:        classifier confidence (0.0–1.0) on the contradiction/supersedes call

alter table memories
  add column if not exists t_valid           timestamptz,
  add column if not exists t_invalid         timestamptz,
  add column if not exists conflict_group_id text,
  add column if not exists confidence        float;

-- Backfill: every existing row gets t_valid = created_at
update memories set t_valid = created_at where t_valid is null;

-- Make t_valid NOT NULL going forward (after backfill)
alter table memories alter column t_valid set default now();
alter table memories alter column t_valid set not null;

-- Index for conflict group lookups
create index if not exists idx_memories_conflict_group on memories(conflict_group_id)
  where conflict_group_id is not null;

-- Index for finding invalid memories efficiently
create index if not exists idx_memories_t_invalid on memories(t_invalid)
  where t_invalid is not null;

-- 10. FTS ranked search RPC — returns memories ranked by ts_rank_cd for RRF fusion.
-- Accepts a websearch-style query string, returns rank alongside memory fields.
create or replace function match_memories_fts(
  query_text    text,
  match_project text,
  match_count   int
)
returns table (
  id               text,
  created_at       timestamptz,
  type             text,
  content          text,
  reason           text,
  tags             text[],
  files_touched    text[],
  supersedes       text,
  created_by       text,
  stored_by        text,
  agent_type       text,
  conflict_group_id text,
  rank             float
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
    m.agent_type,
    m.conflict_group_id,
    ts_rank_cd(m.fts, websearch_to_tsquery('english', query_text)) as rank
  from memories m
  where m.project = match_project
    and m.t_invalid is null
    and m.fts @@ websearch_to_tsquery('english', query_text)
    and m.id not in (
      select supersedes from memories
      where supersedes is not null and project = match_project
    )
  order by rank desc
  limit match_count;
$$;

-- 12. Parameterized active-memories filter — prevents SQL injection via project string.
-- Returns IDs of memories that are NOT superseded and NOT invalidated for a given project.
create or replace function active_memory_ids(p_project text)
returns setof text
language sql stable as $$
  select m.id
  from memories m
  where m.project = p_project
    and m.t_invalid is null
    and m.id not in (
      select supersedes from memories
      where supersedes is not null and project = p_project
    );
$$;

-- Returns IDs of superseded memories for a given project (inverse of active).
create or replace function superseded_memory_ids(p_project text)
returns setof text
language sql stable as $$
  select supersedes
  from memories
  where supersedes is not null and project = p_project;
$$;

