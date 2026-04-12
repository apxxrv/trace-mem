import { initDB, saveMemory } from './store.js';
import { embed } from './embedder.js';
import { retrieve } from './retrieval.js';

// Use a fresh in-memory DB so we don't pollute trace.db
initDB(':memory:');

// Store a memory about fashion / ML — something specific
const embedding = await embed('CatVTON pipeline working end to end for virtual try-on');
saveMemory({
  type: 'state',
  content: 'CatVTON pipeline working end to end for virtual try-on',
  tags: ['CatVTON', 'pipeline', 'try-on'],
  project: 'test',
}, embedding);

// Query with something completely unrelated
const results = await retrieve('how do I configure a kubernetes ingress controller', 'test');

console.log('results:', results.length, results.length === 0 ? '✓ returns []' : `✗ expected [], got ${results.length} results`);
console.log(results);
