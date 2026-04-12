import { initDB, saveMemory, getAllEmbeddings } from './store.js';
import { embed, bufferToFloats } from './embedder.js';

initDB(':memory:');

const content = 'Switched to CatVTON — IDM-VTON had 8s inference latency, unacceptable for real-time try-on';
const embedding = await embed(content);
saveMemory({ type: 'decision', content, tags: ['CatVTON', 'IDM-VTON', 'latency'], project: 'test' }, embedding);

function score(queryVec: number[], embBuf: Buffer): number {
  const vec = bufferToFloats(embBuf);
  let dot = 0, nA = 0, nB = 0;
  for (let i = 0; i < queryVec.length; i++) { dot += queryVec[i]*vec[i]; nA += queryVec[i]**2; nB += vec[i]**2; }
  return dot / (Math.sqrt(nA) * Math.sqrt(nB));
}

const [storedEmb] = getAllEmbeddings('test');

const relatedBuf   = await embed('why did we stop using IDM-VTON for the fitting pipeline');
const unrelatedBuf = await embed('how do I configure a kubernetes ingress controller');

console.log('related query score:  ', score(bufferToFloats(relatedBuf), storedEmb.embedding).toFixed(4));
console.log('unrelated query score:', score(bufferToFloats(unrelatedBuf), storedEmb.embedding).toFixed(4));
