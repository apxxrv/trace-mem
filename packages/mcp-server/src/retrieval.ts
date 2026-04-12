// packages/mcp-server/src/retrieval.ts
import { getAllEmbeddings, getMemoriesByIds, ftsSearch } from './store.js';
import { embed, bufferToFloats } from './embedder.js';
import type { MemoryChunk } from './schema.js';

const NOISE_FLOOR = 0.20; // Voyage-3 scores conservatively — 0.40+ is related, 0.19 is noise. Top-k handles the rest.
const TOP_K = 5;

export async function retrieve(query: string, project: string): Promise<MemoryChunk[]> {
  // Step 1: embed the query into a vector
  const queryBuf = await embed(query);
  const queryVec = bufferToFloats(queryBuf);

  // Step 2: cosine similarity against every stored memory vector
  const allEmbeddings = getAllEmbeddings(project);
  const allScored = allEmbeddings
    .map(({ id, embedding }) => ({ id, score: cosine(queryVec, bufferToFloats(embedding)) }));

  // Debug — log every score so we can see what Voyage-3 actually returns
  console.error('[trace:debug] cosine scores:');
  allScored.forEach(({ id, score }) => console.error(`  ${id}: ${score.toFixed(4)}`));
  console.error(`[trace:debug] NOISE_FLOOR: ${NOISE_FLOOR}`);

  const scored = allScored
    .filter(x => x.score >= NOISE_FLOOR)
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP_K);

  // Step 3: FTS5 keyword search as parallel fallback
  // Split into individual terms with OR — "LoRA weight issues" → LoRA OR weight OR issues
  // This way any matching term hits, not all of them (AND semantics kills multi-word queries)
  const ftsQuery = query.trim().split(/\s+/).join(' OR ');
  const ftsResults = ftsSearch(ftsQuery, project, TOP_K);

  // Step 4: merge both result sets, deduplicate by ID, cap at TOP_K
  const allIds = [...new Set([
    ...scored.map(x => x.id),
    ...ftsResults.map(r => r.id),
  ])].slice(0, TOP_K);

  if (!allIds.length) return [];

  // Step 5: hydrate full memory entries from the merged ID list
  const entries = getMemoriesByIds(allIds);
  const scoreMap = new Map(scored.map(x => [x.id, x.score]));

  return entries
    .map(e => ({
      id: e.id,
      type: e.type,
      content: e.content,
      reason: e.reason || '',
      tags: JSON.parse(e.tags),
      files_touched: JSON.parse(e.files_touched || '[]'),
      timestamp: e.timestamp,
      similarity: scoreMap.get(e.id) ?? 0.5, // FTS-only hits get neutral score
    }))
    .sort((a, b) => b.similarity - a.similarity);
}

// Cosine similarity — measures the angle between two vectors
// Returns 1.0 (identical) to -1.0 (opposite). Threshold 0.72 = meaningfully related.
function cosine(a: number[], b: number[]): number {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot   += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
