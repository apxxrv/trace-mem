import { initDB, saveMemory } from './store.js';
import { embed } from './embedder.js';
import { retrieve } from './retrieval.js';

initDB(':memory:');

// Store a specific memory
const content = 'Switched to CatVTON — IDM-VTON had 8s inference latency, unacceptable for real-time try-on';
const embedding = await embed(content);
saveMemory({
  type: 'decision',
  content,
  tags: ['CatVTON', 'IDM-VTON', 'latency'],
  project: 'test',
}, embedding);

// Query with semantically similar but different wording
const results = await retrieve('why did we stop using IDM-VTON for the fitting pipeline', 'test');

console.log('results count:', results.length, results.length > 0 ? '✓' : '✗ expected a match');
if (results.length > 0) {
  console.log('type:', results[0].type);
  console.log('content:', results[0].content);
  console.log('similarity:', results[0].similarity.toFixed(4));
  console.log(results[0].similarity >= 0.72 ? '✓ above threshold' : '✗ below threshold');
}
