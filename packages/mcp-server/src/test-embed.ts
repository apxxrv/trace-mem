import { embed } from './embedder.js';

async function run() {
  const buf = await embed('test embedding');
  console.log('type:', Buffer.isBuffer(buf) ? 'Buffer ✓' : 'NOT a Buffer ✗');
  console.log('length:', buf.length, buf.length === 4096 ? '✓ (1024 floats × 4 bytes)' : `✗ expected 4096, got ${buf.length}`);
}
run();
