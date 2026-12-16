import { getSupabase } from '@/lib/supabase';
import type { Memory } from '@/lib/types';
import { MemoriesView } from './memories-view';

export const dynamic = 'force-dynamic';

async function getMemories(): Promise<Memory[]> {
  const { data: allMemories, error } = await getSupabase()
    .from('trace_memories')
    .select('id, created_at, type, content, reason, tags, project, scope_globs, source_ref, owner, supersedes')
    .order('created_at', { ascending: false });

  if (error) throw new Error(`Failed to fetch memories: ${error.message}`);

  const supersededIds = new Set(
    (allMemories ?? []).filter(m => m.supersedes).map(m => m.supersedes)
  );

  return (allMemories ?? []).map(m => ({
    id: m.id,
    created_at: m.created_at,
    type: m.type,
    content: m.content,
    reason: m.reason ?? '',
    tags: m.tags ?? [],
    project: m.project ?? 'default',
    layer1_refs: m.source_ref ? [m.source_ref] : [],
    files_touched: m.scope_globs ?? [],
    supersedes: m.supersedes,
    created_by: m.source_ref ?? 'trace',
    stored_by: m.owner ?? 'local',
    agent_type: 'trace',
    is_superseded: supersededIds.has(m.id),
  }));
}

export default async function MemoriesPage() {
  const memories = await getMemories();
  return <MemoriesView memories={memories} />;
}
