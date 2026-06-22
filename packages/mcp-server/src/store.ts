import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'crypto';
import type { CheckpointEntry, MemoryEntry, StoreMemoryInput } from './schema.js';
import { classifyNewMemory, screenForInjection, type ClassifyAction } from './classify.js';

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

// Insert a new memory row. Runs P1.1 contradiction classification before insert.
// Returns the generated memory ID, or null if rejected as duplicate.
export async function saveMemory(
  input: StoreMemoryInput,
  embedding: number[] | null
): Promise<string> {
  const id = 'mem_' + randomUUID().slice(0, 8);
  const needsEmbedding = embedding === null;

  // Write-time injection screen (indirect prompt injection defense, see
  // classify.ts / format.ts). Stored memories are later injected into other
  // teammates' agents, so we reject any memory whose text tries to redirect an
  // agent before it can enter the shared store. Reject (not silent-store) so the
  // human sees it and can rephrase — mirrors the duplicate-rejection contract.
  if (await screenForInjection(input.content)) {
    console.error('[trace] injection screen: rejected memory — content resembles agent-directed instructions.');
    return 'REJECTED_INJECTION';
  }

  // P1.1: classify against existing neighbors (skip if no embedding)
  let classification: ClassifyAction = { action: 'store', classifications: [] };
  if (embedding && !input.supersedes) {
    classification = await classifyNewMemory(input.content, input.type, embedding, input.project);
  }

  // Reject duplicates
  if (classification.action === 'reject') {
    console.error(`[trace] P1.1: rejected duplicate — not storing.`);
    return `REJECTED_DUP:${classification.classifications[0]?.neighbor_id ?? 'unknown'}`;
  }

  // Determine supersedes from classification or caller
  const supersedes = classification.action === 'store_with_supersedes'
    ? classification.supersedes_id!
    : input.supersedes ?? null;

  const { error } = await supabase.from('memories').insert({
    id,
    type:              input.type,
    content:           input.content,
    reason:            input.reason ?? '',
    embedding:         JSON.stringify(needsEmbedding ? new Array(1024).fill(0) : embedding),
    tags:              input.tags ?? [],
    project:           input.project,
    layer1_refs:       input.layer1_refs ?? [],
    files_touched:     input.files_touched ?? [],
    supersedes,
    created_by:        input.created_by ?? 'auto',
    stored_by:         input.stored_by ?? process.env.TRACE_USER ?? 'unknown',
    agent_type:        input.agent_type ?? 'claude-code',
    needs_embedding:   needsEmbedding,
    t_valid:           new Date().toISOString(),
    conflict_group_id: classification.conflict_group_id ?? null,
    confidence:        classification.confidence ?? null,
  });

  if (error) throw new Error(`saveMemory failed: ${error.message}`);
  if (needsEmbedding) console.error(`[trace] stored ${id} with zero embedding — marked for retry`);

  // If supersedes detected, mark the old memory as invalid
  if (classification.action === 'store_with_supersedes' && classification.supersedes_id) {
    await markInvalid(classification.supersedes_id);
  }

  // If contradiction detected, flag the neighbor too
  if (classification.action === 'store_with_conflict' && classification.conflict_group_id) {
    const neighborId = classification.classifications.find(c => c.verdict === 'contradicts')?.neighbor_id;
    if (neighborId) {
      await flagConflict(neighborId, classification.conflict_group_id);
    }
  }

  return id;
}

// Mark a memory as no longer current (superseded or resolved)
async function markInvalid(memoryId: string): Promise<void> {
  const { error } = await supabase
    .from('memories')
    .update({ t_invalid: new Date().toISOString() })
    .eq('id', memoryId);
  if (error) console.error(`[trace] failed to mark ${memoryId} as invalid:`, error.message);
  else console.error(`[trace] P1.1: marked ${memoryId} t_invalid (superseded)`);
}

// Flag an existing memory as part of a conflict group
async function flagConflict(memoryId: string, groupId: string): Promise<void> {
  const { error } = await supabase
    .from('memories')
    .update({ conflict_group_id: groupId })
    .eq('id', memoryId);
  if (error) console.error(`[trace] failed to flag ${memoryId} as conflicted:`, error.message);
  else console.error(`[trace] P1.1: flagged ${memoryId} in conflict group ${groupId}`);
}

// Returns active memories of a supersedable type (state/next_step/blocker)
// so the caller can check if a new memory should supersede an existing one.
// Fetch IDs of superseded memories for a project via parameterized RPC.
// This replaces raw string interpolation of `project` into subqueries.
async function getSupersededIds(project: string): Promise<string[]> {
  const { data, error } = await supabase.rpc('superseded_memory_ids', { p_project: project });
  if (error) throw new Error(`superseded_memory_ids RPC failed: ${error.message}`);
  return (data ?? []) as string[];
}

export async function getSupersedesCandidates(
  project: string,
  type: string
): Promise<{ id: string; embedding: string }[]> {
  const supersedableTypes = ['state', 'next_step', 'blocker'];
  if (!supersedableTypes.includes(type)) return [];

  // Get active memory IDs via parameterized RPC (no string interpolation of project)
  const activeIds = await getActiveIds(project);
  if (!activeIds.length) return [];

  const { data, error } = await supabase
    .from('memories')
    .select('id, embedding')
    .in('id', activeIds)
    .eq('type', type);

  if (error) throw new Error(`getSupersedesCandidates failed: ${error.message}`);
  return (data ?? []) as { id: string; embedding: string }[];
}

// Fetch IDs of active (non-superseded, non-invalidated) memories via parameterized RPC.
async function getActiveIds(project: string): Promise<string[]> {
  const { data, error } = await supabase.rpc('active_memory_ids', { p_project: project });
  if (error) throw new Error(`active_memory_ids RPC failed: ${error.message}`);
  return (data ?? []) as string[];
}

// Fetch full memory rows by ID list — used after vector + FTS search return IDs.
export async function getMemoriesByIds(ids: string[]): Promise<MemoryEntry[]> {
  if (!ids.length) return [];

  const { data, error } = await supabase
    .from('memories')
    .select('id, created_at, type, content, reason, tags, project, layer1_refs, files_touched, supersedes, created_by, stored_by, agent_type')
    .in('id', ids);

  if (error) throw new Error(`getMemoriesByIds failed: ${error.message}`);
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
  // Use parameterized RPC to get active IDs — never interpolate `project` into SQL
  const activeIds = await getActiveIds(project);

  const [totalRes, breakdownRes, recentRes] = await Promise.all([
    supabase
      .from('memories')
      .select('id', { count: 'exact', head: true })
      .eq('project', project),

    activeIds.length > 0
      ? supabase
          .from('memories')
          .select('type, stored_by')
          .in('id', activeIds)
      : Promise.resolve({ data: [], error: null }),

    activeIds.length > 0
      ? supabase
          .from('memories')
          .select('type, content, reason, stored_by, created_at')
          .in('id', activeIds)
          .order('created_at', { ascending: false })
          .limit(5)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (totalRes.error)     throw new Error(`getStatus (total) failed: ${totalRes.error.message}`);
  if (breakdownRes.error) throw new Error(`getStatus (breakdown) failed: ${breakdownRes.error.message}`);
  if (recentRes.error)    throw new Error(`getStatus (recent) failed: ${recentRes.error.message}`);

  const total  = totalRes.count ?? 0;
  const active = activeIds.length;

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
