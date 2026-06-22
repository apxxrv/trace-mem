-- trace v2 — rules engine schema
-- Run in the Supabase SQL editor. Additive to existing tables.
-- All user-facing queries use parameterized RPCs — never interpolate input into SQL.

create extension if not exists vector;

-- ============================================================================
-- 1. MEMORIES
-- ============================================================================
create table if not exists trace_memories (
  id              text primary key,
  content         text not null,
  reason          text not null default '',
  type            text not null check (type in ('decision', 'dead_end', 'pattern', 'know_how')),
  project         text not null,
  team            text not null,
  owner           text not null,
  rank_score      float not null default extract(epoch from now()),
  supersedes      text references trace_memories(id),
  active          boolean not null default true,
  confidence      float,
  scope_globs     text[] not null default '{}',
  tags            text[] not null default '{}',
  feedback_useful int not null default 0,
  feedback_stale  int not null default 0,
  feedback_wrong  int not null default 0,
  embedding       vector(1024),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists idx_trace_memories_project    on trace_memories(project);
create index if not exists idx_trace_memories_team       on trace_memories(team, project);
create index if not exists idx_trace_memories_supersedes on trace_memories(supersedes) where supersedes is not null;
create index if not exists idx_trace_memories_active     on trace_memories(active, project) where active = true;
create index if not exists idx_trace_memories_scope      on trace_memories using gin(scope_globs);

-- FTS on content for keyword recall
alter table trace_memories
  add column if not exists fts tsvector
  generated always as (to_tsvector('english', content || ' ' || reason)) stored;
create index if not exists idx_trace_memories_fts on trace_memories using gin(fts);

-- ============================================================================
-- 2. SOURCES
-- ============================================================================
create table if not exists trace_sources (
  id           text primary key,
  memory_id    text not null references trace_memories(id),
  type         text not null check (type in ('session', 'git_commit', 'pr_comment', 'manual', 'incident')),
  ref          text not null,
  context      text not null default '',
  captured_at  timestamptz not null default now()
);

create index if not exists idx_trace_sources_memory on trace_sources(memory_id);

-- ============================================================================
-- 3. RULES
-- ============================================================================
create table if not exists trace_rules (
  id                     text primary key,
  memory_id              text references trace_memories(id),
  title                  text not null,
  statement              text not null,
  category               text not null check (category in ('security', 'architecture', 'maintainability', 'correctness', 'institutional_knowledge', 'agent_behavior', 'deployment', 'handoff')),
  severity               text not null check (severity in ('info', 'warn', 'block', 'require_approval', 'audit_only')),
  scope_globs            text[] not null default '{}',
  check_type             text not null check (check_type in ('deterministic', 'semantic', 'hybrid')),
  deterministic_pattern  text,
  good_example           text not null default '',
  bad_example            text not null default '',
  project                text not null,
  team                   text not null,
  owner                  text not null,
  rank_score             float not null default extract(epoch from now()),
  active                 boolean not null default true,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create index if not exists idx_trace_rules_project on trace_rules(project);
create index if not exists idx_trace_rules_team    on trace_rules(team, project);
create index if not exists idx_trace_rules_active  on trace_rules(active, project) where active = true;
create index if not exists idx_trace_rules_scope   on trace_rules using gin(scope_globs);

-- ============================================================================
-- 4. FEEDBACK
-- ============================================================================
create table if not exists trace_feedback (
  id           text primary key,
  target_type  text not null check (target_type in ('memory', 'rule', 'violation', 'repair_attempt')),
  target_id    text not null,
  signal       text not null check (signal in ('useful', 'stale', 'wrong', 'ignored', 'overridden', 'fixed', 'false_positive', 'not_useful')),
  context      text not null default '',
  given_by     text not null,
  project      text not null,
  created_at   timestamptz not null default now()
);

-- Partial indexes enforce referential integrity per target_type
-- (can't use a single FK since target_id points to two tables)
create index if not exists idx_trace_feedback_memory
  on trace_feedback(target_id) where target_type = 'memory';
create index if not exists idx_trace_feedback_rule
  on trace_feedback(target_id) where target_type = 'rule';
create index if not exists idx_trace_feedback_violation
  on trace_feedback(target_id) where target_type = 'violation';
create index if not exists idx_trace_feedback_repair_attempt
  on trace_feedback(target_id) where target_type = 'repair_attempt';
create index if not exists idx_trace_feedback_project on trace_feedback(project);

-- Trigger to reject feedback pointing at nonexistent memory/rule/violation/repair attempt
create or replace function trace_feedback_check_target()
returns trigger language plpgsql as $$
begin
  if NEW.target_type = 'memory' then
    if not exists (select 1 from trace_memories where id = NEW.target_id) then
      raise exception 'feedback target_id % does not exist in trace_memories', NEW.target_id;
    end if;
  elsif NEW.target_type = 'rule' then
    if not exists (select 1 from trace_rules where id = NEW.target_id) then
      raise exception 'feedback target_id % does not exist in trace_rules', NEW.target_id;
    end if;
  elsif NEW.target_type = 'violation' then
    if not exists (select 1 from trace_violations where id = NEW.target_id) then
      raise exception 'feedback target_id % does not exist in trace_violations', NEW.target_id;
    end if;
  elsif NEW.target_type = 'repair_attempt' then
    if not exists (select 1 from trace_repair_attempts where id = NEW.target_id) then
      raise exception 'feedback target_id % does not exist in trace_repair_attempts', NEW.target_id;
    end if;
  end if;
  return NEW;
end;
$$;

drop trigger if exists trace_feedback_target_check on trace_feedback;
create trigger trace_feedback_target_check
  before insert or update on trace_feedback
  for each row execute function trace_feedback_check_target();

-- ============================================================================
-- 5. REVIEW / REPAIR RUNS
-- ============================================================================
create table if not exists trace_check_runs (
  id                       text primary key,
  project                  text not null,
  team                     text not null,
  repo_path                text not null default '',
  diff_hash                text not null,
  base_ref                 text not null,
  head_ref                 text not null,
  model_used               text,
  ruleset_version          int not null,
  total_rules_considered   int not null default 0,
  total_rules_run          int not null default 0,
  total_violations         int not null default 0,
  total_false_positives    int not null default 0,
  started_at               timestamptz not null,
  completed_at             timestamptz
);

create index if not exists idx_trace_check_runs_project on trace_check_runs(project);
create index if not exists idx_trace_check_runs_team on trace_check_runs(team, project);
create index if not exists idx_trace_check_runs_completed on trace_check_runs(completed_at desc);

create table if not exists trace_violations (
  id             text primary key,
  check_run_id   text not null references trace_check_runs(id),
  rule_id        text not null,
  file_path      text not null,
  line_start     int,
  line_end       int,
  severity       text not null check (severity in ('info', 'warn', 'block', 'require_approval', 'audit_only')),
  explanation    text not null,
  suggested_fix  text,
  confidence     float not null,
  status         text not null default 'open' check (status in ('open', 'fixed', 'ignored', 'overridden', 'false_positive', 'useful', 'not_useful', 'stale')),
  created_at     timestamptz not null
);

create index if not exists idx_trace_violations_run on trace_violations(check_run_id);
create index if not exists idx_trace_violations_rule on trace_violations(rule_id);
create index if not exists idx_trace_violations_status on trace_violations(status);

create table if not exists trace_repair_attempts (
  id             text primary key,
  violation_id   text not null references trace_violations(id),
  model          text not null,
  prompt_hash    text not null,
  patch          text not null,
  success        boolean not null default false,
  created_at     timestamptz not null
);

create index if not exists idx_trace_repair_attempts_violation on trace_repair_attempts(violation_id);
create index if not exists idx_trace_repair_attempts_success on trace_repair_attempts(success);

-- ============================================================================
-- 6. RANKING SEAM
-- ============================================================================
-- FUTURE: replace this function body with a real ranking formula.
-- Signature is stable — callers pass memory fields, get back a score.
-- For now: returns epoch seconds (newest wins).
create or replace function trace_rank(
  p_created_at  timestamptz,
  p_type        text,
  p_confidence  float,
  p_feedback_useful int,
  p_feedback_stale  int
)
returns float language sql stable as $$
  select extract(epoch from p_created_at);
$$;

-- ============================================================================
-- 7. RECALL RPC — parameterized, SQLi-safe
-- ============================================================================
-- Returns active, non-superseded memories for a project+team that match
-- the given scope (file paths). Sorted by rank_score DESC.
--
-- Scope filtering: a memory matches if ANY of its scope_globs overlaps with
-- ANY of the provided p_files paths. A memory with empty scope_globs is
-- treated as "applies everywhere" and always matches.
--
-- Supersede filtering: any memory whose ID appears in another active memory's
-- `supersedes` column is hidden (the newer version wins).
create or replace function trace_recall_memories(
  p_project text,
  p_team    text,
  p_files   text[],
  p_limit   int default 20
)
returns table (
  id          text,
  content     text,
  reason      text,
  type        text,
  rank_score  float,
  scope_globs text[],
  tags        text[],
  owner       text,
  supersedes  text,
  confidence  float,
  created_at  timestamptz
)
language sql stable as $$
  select
    m.id, m.content, m.reason, m.type, m.rank_score,
    m.scope_globs, m.tags, m.owner, m.supersedes, m.confidence, m.created_at
  from trace_memories m
  where m.project = p_project
    and m.team = p_team
    and m.active = true
    -- Hide memories that have been superseded by another active memory
    and m.id not in (
      select s.supersedes from trace_memories s
      where s.supersedes is not null
        and s.active = true
        and s.project = p_project
    )
    -- Scope filter: match if memory applies everywhere (empty globs)
    -- OR any of p_files matches any of the memory's scope_globs
    and (
      m.scope_globs = '{}'
      or m.scope_globs && p_files
    )
  order by m.rank_score desc
  limit p_limit;
$$;

-- Same for rules
create or replace function trace_recall_rules(
  p_project text,
  p_team    text,
  p_files   text[],
  p_limit   int default 20
)
returns table (
  id          text,
  title       text,
  statement   text,
  category    text,
  severity    text,
  scope_globs text[],
  check_type  text,
  deterministic_pattern text,
  rank_score  float,
  owner       text,
  created_at  timestamptz
)
language sql stable as $$
  select
    r.id, r.title, r.statement, r.category, r.severity,
    r.scope_globs, r.check_type, r.deterministic_pattern,
    r.rank_score, r.owner, r.created_at
  from trace_rules r
  where r.project = p_project
    and r.team = p_team
    and r.active = true
    and (
      r.scope_globs = '{}'
      or r.scope_globs && p_files
    )
  order by r.rank_score desc
  limit p_limit;
$$;

-- ============================================================================
-- 8. SUPERSEDE HELPER
-- ============================================================================
-- Links new memory to old. Both stay active — recall hides the old one via
-- the supersedes-exclusion filter.
create or replace function trace_supersede(
  p_new_id text,
  p_old_id text
)
returns void language plpgsql as $$
begin
  update trace_memories set supersedes = p_old_id, updated_at = now()
    where id = p_new_id;
end;
$$;

-- ============================================================================
-- 9. RLS (project + team isolation for future user-scoped JWTs)
-- ============================================================================
alter table trace_memories enable row level security;
alter table trace_rules    enable row level security;
alter table trace_sources  enable row level security;
alter table trace_feedback enable row level security;
alter table trace_check_runs enable row level security;
alter table trace_violations enable row level security;
alter table trace_repair_attempts enable row level security;

-- Service role bypasses; these policies apply to anon/authenticated roles later.
create policy if not exists "trace_memories: team isolation"
  on trace_memories for all
  using (team = current_setting('app.team', true));

create policy if not exists "trace_rules: team isolation"
  on trace_rules for all
  using (team = current_setting('app.team', true));

create policy if not exists "trace_sources: via memory"
  on trace_sources for all
  using (memory_id in (select id from trace_memories where team = current_setting('app.team', true)));

create policy if not exists "trace_feedback: team isolation"
  on trace_feedback for all
  using (project in (select project from trace_memories where team = current_setting('app.team', true)));

create policy if not exists "trace_check_runs: team isolation"
  on trace_check_runs for all
  using (team = current_setting('app.team', true));

create policy if not exists "trace_violations: via run"
  on trace_violations for all
  using (check_run_id in (select id from trace_check_runs where team = current_setting('app.team', true)));

create policy if not exists "trace_repair_attempts: via violation"
  on trace_repair_attempts for all
  using (
    violation_id in (
      select v.id
      from trace_violations v
      join trace_check_runs r on r.id = v.check_run_id
      where r.team = current_setting('app.team', true)
    )
  );
