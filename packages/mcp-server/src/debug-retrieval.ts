// debug-retrieval.ts — run with:
//   VOYAGE_API_KEY=... TRACE_DB_PATH=... npx tsx packages/mcp-server/src/debug-retrieval.ts "your query"
import 'dotenv/config';
import { initDB, getAllEmbeddings, getMemoriesByIds, ftsSearch } from './store.js';
import { embed, bufferToFloats } from './embedder.js';

const query = process.argv[2] ?? 'LoRA weight issues';
const project = process.argv[3] ?? 'trace';
const dbPath = process.env.TRACE_DB_PATH ?? './trace.db';

console.log(`\n=== trace debug-retrieval ===`);
console.log(`query   : "${query}"`);
console.log(`project : ${project}`);
console.log(`db      : ${dbPath}\n`);

initDB(dbPath);

// --- Step 1: cosine similarity ---
console.log('--- Cosine similarity ---');
const queryBuf = await embed(query);
const queryVec = bufferToFloats(queryBuf);

const allEmbeddings = getAllEmbeddings(project);
if (!allEmbeddings.length) {
  console.log('  (no embeddings in DB for this project)');
} else {
  const scored = allEmbeddings
    .map(({ id, embedding }) => {
      const vec = bufferToFloats(embedding);
      return { id, score: cosine(queryVec, vec) };
    })
    .sort((a, b) => b.score - a.score);

  for (const { id, score } of scored) {
    const bar = '█'.repeat(Math.round(score * 20)).padEnd(20);
    console.log(`  ${id}  ${score.toFixed(4)}  ${bar}`);
  }

  const NOISE_FLOOR = 0.20;
  const passing = scored.filter(x => x.score >= NOISE_FLOOR);
  console.log(`\n  NOISE_FLOOR = ${NOISE_FLOOR} → ${passing.length}/${scored.length} pass`);
  if (passing.length) {
    const entries = getMemoriesByIds(passing.map(x => x.id));
    for (const e of entries) {
      console.log(`\n  ✓ ${e.id}`);
      console.log(`    type   : ${e.type}`);
      console.log(`    content: ${e.content}`);
      console.log(`    tags   : ${e.tags}`);
    }
  }
}

// --- Step 2: FTS5 keyword search ---
console.log('\n--- FTS5 keyword search ---');
const orQuery = query.trim().split(/\s+/).join(' OR ');
console.log(`  raw query : "${query}"`);
console.log(`  OR query  : "${orQuery}"`);

const ftsResults = ftsSearch(orQuery, project, 5);
if (!ftsResults.length) {
  console.log('  (no FTS5 hits)');
} else {
  for (const r of ftsResults) {
    console.log(`\n  ✓ ${r.id}`);
    console.log(`    type   : ${r.type}`);
    console.log(`    content: ${r.content}`);
    console.log(`    tags   : ${r.tags}`);
  }
}

// --- cosine helper ---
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
