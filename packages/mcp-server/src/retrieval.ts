import { createClient } from '@supabase/supabase-js';
import { ftsSearch } from './store.js';
import { embed } from './embedder.js';
import type { MemoryChunk } from './schema.js';

// Cosine similarity threshold — memories below this score are not returned.
// 0.20 is intentionally permissive; pgvector ordering ensures the best matches
// rise to the top even at low absolute scores.
const SIMILARITY_THRESHOLD = 0.20;
const TOP_K = 5;

// Retrieve the most relevant memories for a query using two parallel strategies:
// 1. pgvector cosine similarity via the match_memories RPC function
// 2. Postgres FTS websearch as a keyword fallback
// Results are merged, deduplicated, and sorted by similarity score.
export async function retrieve(query: string, project: string): Promise<MemoryChunk[]> {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_KEY must be set');

  const supabase = createClient(url, key);
  const queryEmbedding = await embed(query);

  // Run vector search and FTS in parallel
  const [vectorRes, ftsResults] = await Promise.all([
    supabase.rpc('match_memories', {
      query_embedding: JSON.stringify(queryEmbedding),
      match_project:   project,
      match_threshold: SIMILARITY_THRESHOLD,
      match_count:     TOP_K,
    }),
    ftsSearch(query, project, TOP_K),
  ]);

  if (vectorRes.error) throw new Error(`match_memories RPC failed: ${vectorRes.error.message}`);

  // Build a map of id → similarity from vector results
  const vectorRows = (vectorRes.data ?? []) as Array<{
    id: string; created_at: string; type: string; content: string;
    reason: string; tags: string[]; files_touched: string[];
    supersedes: string | null; created_by: string; stored_by: string;
    similarity: number;
  }>;
  const scoreMap = new Map(vectorRows.map(r => [r.id, r.similarity]));

  // Merge vector + FTS results, deduplicate by ID, cap at TOP_K
  const seenIds = new Set<string>();
  const merged: MemoryChunk[] = [];

  for (const row of vectorRows) {
    if (seenIds.has(row.id)) continue;
    seenIds.add(row.id);
    merged.push({
      id:            row.id,
      created_at:    row.created_at,
      type:          row.type as MemoryChunk['type'],
      content:       row.content,
      reason:        row.reason,
      tags:          row.tags,
      files_touched: row.files_touched,
      stored_by:     row.stored_by,
      similarity:    row.similarity,
    });
  }

  for (const row of ftsResults) {
    if (seenIds.has(row.id)) continue;
    seenIds.add(row.id);
    merged.push({
      id:            row.id,
      created_at:    row.created_at,
      type:          row.type,
      content:       row.content,
      reason:        row.reason,
      tags:          row.tags,
      files_touched: row.files_touched,
      stored_by:     row.stored_by,
      similarity:    scoreMap.get(row.id) ?? 0.5, // FTS-only hits get a neutral score
    });
  }

  return merged
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, TOP_K);
}
