import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'crypto';
import type { CheckpointEntry, MemoryEntry, StoreMemoryInput } from './schema.js';

let supabase: SupabaseClient;

// Call once at server startup. Throws immediately if env vars are missing
// so misconfiguration is caught at boot, not on first query.
export function initDB(): void {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_KEY must be set in environment');
  }
  supabase = createClient(url, key);
}

// Insert a new memory row. Embedding is passed as a number[] and serialised to
// a JSON string — the format pgvector expects via the Supabase JS client.
// Returns the generated memory ID.
export async function saveMemory(
  input: StoreMemoryInput,
  embedding: number[]
): Promise<string> {
  const id = 'mem_' + randomUUID().slice(0, 8);

  const { error } = await supabase.from('memories').insert({
    id,
    type:          input.type,
    content:       input.content,
    reason:        input.reason ?? '',
    embedding:     JSON.stringify(embedding),
    tags:          input.tags ?? [],
    project:       input.project,
    layer1_refs:   input.layer1_refs ?? [],
    files_touched: input.files_touched ?? [],
    supersedes:    input.supersedes ?? null,
    created_by:    input.created_by ?? 'auto',
    stored_by:     input.stored_by ?? process.env.TRACE_USER ?? 'unknown',
  });

  if (error) throw new Error(`saveMemory failed: ${error.message}`);
  return id;
}

// Returns active memories of a supersedable type (state/next_step/blocker)
// so the caller can check if a new memory should supersede an existing one.
export async function getSupersedesCandidates(
  project: string,
  type: string
): Promise<{ id: string; embedding: string }[]> {
  const supersedableTypes = ['state', 'next_step', 'blocker'];
  if (!supersedableTypes.includes(type)) return [];

  const { data, error } = await supabase
    .from('memories')
    .select('id, embedding')
    .eq('project', project)
    .eq('type', type)
    .not('id', 'in', `(select supersedes from memories where supersedes is not null and project = '${project}')`);

  if (error) throw new Error(`getSupersedesCandidates failed: ${error.message}`);
  return (data ?? []) as { id: string; embedding: string }[];
}

// Fetch full memory rows by ID list — used after vector + FTS search return IDs.
export async function getMemoriesByIds(ids: string[]): Promise<MemoryEntry[]> {
  if (!ids.length) return [];

  const { data, error } = await supabase
    .from('memories')
    .select('id, created_at, type, content, reason, tags, project, layer1_refs, files_touched, supersedes, created_by, stored_by')
    .in('id', ids);

  if (error) throw new Error(`getMemoriesByIds failed: ${error.message}`);
  return (data ?? []) as MemoryEntry[];
}

// Full-text search using the generated `fts` tsvector column.
// websearch_to_tsquery handles multi-word queries with natural OR/AND semantics.
// Excludes superseded entries.
export async function ftsSearch(
  query: string,
  project: string,
  limit = 5
): Promise<MemoryEntry[]> {
  const { data, error } = await supabase
    .from('memories')
    .select('id, created_at, type, content, reason, tags, project, layer1_refs, files_touched, supersedes, created_by, stored_by')
    .textSearch('fts', query, { type: 'websearch', config: 'english' })
    .eq('project', project)
    .not('id', 'in', `(select supersedes from memories where supersedes is not null and project = '${project}')`)
    .limit(limit);

  if (error) throw new Error(`ftsSearch failed: ${error.message}`);
  return (data ?? []) as MemoryEntry[];
}

// Retrieve checkpoint for a session — the UUID of the last processed message.
// Returns null if this session has never been processed.
export async function getCheckpoint(sessionId: string): Promise<CheckpointEntry | null> {
  const { data, error } = await supabase
    .from('checkpoints')
    .select('*')
    .eq('session_id', sessionId)
    .maybeSingle();

  if (error) throw new Error(`getCheckpoint failed: ${error.message}`);
  return data as CheckpointEntry | null;
}

// Upsert checkpoint after extraction completes.
// Next run will start from this UUID — never re-processes old messages.
export async function setCheckpoint(
  sessionId: string,
  project: string,
  lastUuid: string
): Promise<void> {
  const { error } = await supabase
    .from('checkpoints')
    .upsert({
      session_id: sessionId,
      project,
      last_uuid:  lastUuid,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'session_id' });

  if (error) throw new Error(`setCheckpoint failed: ${error.message}`);
}

// Returns memory counts, per-user and per-type breakdowns, and 5 most recent active entries.
export async function getStatus(project: string): Promise<{
  count: number;
  active: number;
  superseded: number;
  by_user: Record<string, number>;
  by_type: Record<string, number>;
  recent: Pick<MemoryEntry, 'type' | 'content' | 'reason' | 'stored_by' | 'created_at'>[];
}> {
  const activeFilter = `(select supersedes from memories where supersedes is not null and project = '${project}')`;

  const [totalRes, activeRes, breakdownRes, recentRes] = await Promise.all([
    supabase
      .from('memories')
      .select('id', { count: 'exact', head: true })
      .eq('project', project),

    supabase
      .from('memories')
      .select('id', { count: 'exact', head: true })
      .eq('project', project)
      .not('id', 'in', activeFilter),

    supabase
      .from('memories')
      .select('type, stored_by')
      .eq('project', project)
      .not('id', 'in', activeFilter),

    supabase
      .from('memories')
      .select('type, content, reason, stored_by, created_at')
      .eq('project', project)
      .not('id', 'in', activeFilter)
      .order('created_at', { ascending: false })
      .limit(5),
  ]);

  if (totalRes.error)     throw new Error(`getStatus (total) failed: ${totalRes.error.message}`);
  if (activeRes.error)    throw new Error(`getStatus (active) failed: ${activeRes.error.message}`);
  if (breakdownRes.error) throw new Error(`getStatus (breakdown) failed: ${breakdownRes.error.message}`);
  if (recentRes.error)    throw new Error(`getStatus (recent) failed: ${recentRes.error.message}`);

  const total  = totalRes.count ?? 0;
  const active = activeRes.count ?? 0;

  const by_user: Record<string, number> = {};
  const by_type: Record<string, number> = {};
  for (const row of (breakdownRes.data ?? []) as { type: string; stored_by: string }[]) {
    by_user[row.stored_by] = (by_user[row.stored_by] ?? 0) + 1;
    by_type[row.type]      = (by_type[row.type]      ?? 0) + 1;
  }

  return {
    count:      total,
    active,
    superseded: total - active,
    by_user,
    by_type,
    recent:     (recentRes.data ?? []) as Pick<MemoryEntry, 'type' | 'content' | 'reason' | 'stored_by' | 'created_at'>[],
  };
}
