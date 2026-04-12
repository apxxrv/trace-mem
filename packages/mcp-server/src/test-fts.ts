import { initDB, saveMemory, ftsSearch } from './store.js';
import { embed } from './embedder.js';

initDB(':memory:');

// Store a memory with a specific technical term
const content = 'fp16 LoRA weights fail on bf16 base model — do not retry fp16 weights';
const embedding = await embed(content);
saveMemory({
  type: 'dead_end',
  content,
  tags: ['fp16', 'LoRA', 'bf16'],
  project: 'test',
}, embedding);

// Search with just the exact keyword — this is what FTS5 is for
const results = ftsSearch('fp16', 'test', 5);

console.log('results count:', results.length, results.length > 0 ? '✓' : '✗ expected a match');
if (results.length > 0) {
  console.log('type:', results[0].type);
  console.log('content:', results[0].content);
  console.log('✓ FTS5 keyword fallback works');
}
