import { createClient } from '@supabase/supabase-js';
import { embed } from './embedder.js';
import { rewriteQuery, isQueryRewriteAvailable } from './query-rewrite.js';
import type { MemoryChunk } from './schema.js';

const VECTOR_THRESHOLD = 0.20;
const TOP_K = 5;
const RRF_K = 60;
const CANDIDATE_COUNT = 10;

export interface RetrievalHealth {
  arm1_vector: 'ok' | 'degraded';
  arm2_rewrite: 'ok' | 'disabled' | 'degraded';
  arm3_fts: 'ok' | 'degraded';
}

let lastHealth: RetrievalHealth = { arm1_vector: 'ok', arm2_rewrite: 'ok', arm3_fts: 'ok' };

export function getRetrievalHealth(): RetrievalHealth {
  return lastHealth;
}

interface RankedRow {
  id: string;
  created_at: string;
  type: string;
  content: string;
  reason: string;
  tags: string[];
  files_touched: string[];
  stored_by: string;
  conflict_group_id: string | null;
}

function getSupabase() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_KEY must be set');
  return createClient(url, key);
}

export async function retrieve(query: string, project: string): Promise<MemoryChunk[]> {
  const supabase = getSupabase();

  const [originalEmbedding, rewritten] = await Promise.all([
    embed(query),
    rewriteQuery(query),
  ]);

  if (!originalEmbedding) throw new Error('Failed to embed query — Voyage API unavailable');

  const rewrittenEmbedding = await embed(rewritten);

  // Run all arms in parallel
  const [arm1Res, arm2Res, arm3OrigRes, arm3RewriteRes] = await Promise.all([
    // Arm 1: vector search on original query
    supabase.rpc('match_memories', {
      query_embedding: JSON.stringify(originalEmbedding),
      match_project: project,
      match_threshold: VECTOR_THRESHOLD,
      match_count: CANDIDATE_COUNT,
    }),
    // Arm 2: vector search on rewritten query
    rewrittenEmbedding
      ? supabase.rpc('match_memories', {
          query_embedding: JSON.stringify(rewrittenEmbedding),
          match_project: project,
          match_threshold: VECTOR_THRESHOLD,
          match_count: CANDIDATE_COUNT,
        })
      : Promise.resolve({ data: [], error: null }),
    // Arm 3a: FTS on original query
    supabase.rpc('match_memories_fts', {
      query_text: query,
      match_project: project,
      match_count: CANDIDATE_COUNT,
    }),
    // Arm 3b: FTS on rewritten query
    supabase.rpc('match_memories_fts', {
      query_text: rewritten,
      match_project: project,
      match_count: CANDIDATE_COUNT,
    }),
  ]);

  // Track arm health for this retrieval
  const health: RetrievalHealth = {
    arm1_vector: 'ok',
    arm2_rewrite: isQueryRewriteAvailable() ? 'ok' : 'disabled',
    arm3_fts: 'ok',
  };

  if (arm1Res.error) throw new Error(`match_memories RPC failed: ${arm1Res.error.message}`);

  if (!rewrittenEmbedding) {
    health.arm2_rewrite = 'degraded';
    console.error('[trace] ⚠️  Arm 2 degraded — rewritten query embedding failed (Voyage rate limit or error)');
  }

  if (arm3OrigRes.error || arm3RewriteRes.error) {
    health.arm3_fts = 'degraded';
    const msg = arm3OrigRes.error?.message || arm3RewriteRes.error?.message;
    console.error(`[trace] ⚠️  Arm 3 (FTS) degraded: ${msg}`);
  }

  lastHealth = health;

  // Build per-arm ranked lists (ordered arrays of IDs + full row data)
  const rowMap = new Map<string, RankedRow>();

  const arm1Ids = extractIds(arm1Res.data, rowMap);
  const arm2Ids = extractIds(arm2Res.data, rowMap);
  const arm3Ids = mergeRankedIds(
    extractIds(arm3OrigRes.data, rowMap),
    extractIds(arm3RewriteRes.data, rowMap),
  );

  // RRF fusion: score(m) = Σ 1/(k + rank)
  const scores = new Map<string, number>();

  applyRRF(arm1Ids, scores);
  applyRRF(arm2Ids, scores);
  applyRRF(arm3Ids, scores);

  // Sort by fused score, take top K
  const ranked = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, TOP_K);

  return ranked.map(([id, score]) => {
    const row = rowMap.get(id)!;
    return {
      id: row.id,
      created_at: row.created_at,
      type: row.type as MemoryChunk['type'],
      content: row.content,
      reason: row.reason,
      tags: row.tags,
      files_touched: row.files_touched,
      stored_by: row.stored_by,
      conflict_group_id: row.conflict_group_id,
      similarity: score,
    };
  });
}

function extractIds(data: any[] | null, rowMap: Map<string, RankedRow>): string[] {
  if (!data) return [];
  const ids: string[] = [];
  for (const row of data) {
    ids.push(row.id);
    if (!rowMap.has(row.id)) {
      rowMap.set(row.id, {
        id: row.id,
        created_at: row.created_at,
        type: row.type,
        content: row.content,
        reason: row.reason,
        tags: row.tags ?? [],
        files_touched: row.files_touched ?? [],
        stored_by: row.stored_by ?? 'unknown',
        conflict_group_id: row.conflict_group_id ?? null,
      });
    }
  }
  return ids;
}

function mergeRankedIds(a: string[], b: string[]): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && !seen.has(a[i])) { seen.add(a[i]); merged.push(a[i]); }
    if (j < b.length && !seen.has(b[j])) { seen.add(b[j]); merged.push(b[j]); }
    i++; j++;
  }
  return merged;
}

function applyRRF(rankedIds: string[], scores: Map<string, number>): void {
  for (let rank = 0; rank < rankedIds.length; rank++) {
    const id = rankedIds[rank];
    const prev = scores.get(id) ?? 0;
    scores.set(id, prev + 1 / (RRF_K + rank + 1));
  }
}
