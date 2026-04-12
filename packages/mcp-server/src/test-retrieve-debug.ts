import { initDB, saveMemory, getAllEmbeddings } from './store.js';
import { embed, bufferToFloats } from './embedder.js';

initDB(':memory:');

const content = 'Switched to CatVTON — IDM-VTON had 8s inference latency, unacceptable for real-time try-on';
const embedding = await embed(content);
saveMemory({ type: 'decision', content, tags: ['CatVTON', 'IDM-VTON', 'latency'], project: 'test' }, embedding);

const query = 'why did we stop using IDM-VTON for the fitting pipeline';
const queryBuf = await embed(query);
const queryVec = bufferToFloats(queryBuf);

const all = getAllEmbeddings('test');
for (const { id, embedding: emb } of all) {
  const vec = bufferToFloats(emb);
  let dot = 0, nA = 0, nB = 0;
  for (let i = 0; i < queryVec.length; i++) { dot += queryVec[i]*vec[i]; nA += queryVec[i]**2; nB += vec[i]**2; }
  const score = dot / (Math.sqrt(nA) * Math.sqrt(nB));
  console.log('id:', id);
  console.log('similarity:', score.toFixed(4), score >= 0.72 ? '✓ above threshold' : '✗ below 0.72 threshold');
}
