// Re-embed all memories with the current EMBEDDING_PROVIDER.
// Run after switching providers to ensure vector consistency.
// Usage: EMBEDDING_PROVIDER=bedrock npx tsx src/re-embed.ts

import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
import { embedBatch, getEmbeddingProvider } from './embedder.js';

const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY!;
const BATCH_SIZE = 20;

async function main() {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    console.error('SUPABASE_URL and SUPABASE_SERVICE_KEY required');
    process.exit(1);
  }

  const provider = getEmbeddingProvider();
  console.log(`Re-embedding all memories with provider: ${provider}\n`);

  const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

  // Get total count
  const { count } = await supabase
    .from('memories')
    .select('*', { count: 'exact', head: true });

  console.log(`Total memories: ${count}\n`);

  let offset = 0;
  let updated = 0;
  let failed = 0;

  while (true) {
    const { data: batch, error } = await supabase
      .from('memories')
      .select('id, content, reason')
      .order('created_at', { ascending: true })
      .range(offset, offset + BATCH_SIZE - 1);

    if (error) {
      console.error(`Fetch error at offset ${offset}:`, error.message);
      break;
    }
    if (!batch || batch.length === 0) break;

    const texts = batch.map(m => `${m.content} ${m.reason ?? ''}`.trim());
    const embeddings = await embedBatch(texts);

    for (let i = 0; i < batch.length; i++) {
      const embedding = embeddings[i];
      if (!embedding) {
        failed++;
        console.error(`  ✗ Failed: ${batch[i].id}`);
        continue;
      }

      const { error: updateErr } = await supabase
        .from('memories')
        .update({ embedding: JSON.stringify(embedding) })
        .eq('id', batch[i].id);

      if (updateErr) {
        failed++;
        console.error(`  ✗ Update failed for ${batch[i].id}: ${updateErr.message}`);
      } else {
        updated++;
      }
    }

    offset += batch.length;
    const pct = count ? ((offset / count) * 100).toFixed(1) : '?';
    console.log(`  ${offset}/${count} processed (${pct}%) — ${updated} updated, ${failed} failed`);

    // Brief pause between batches to avoid throttling
    if (provider === 'bedrock') await new Promise(r => setTimeout(r, 200));
  }

  console.log(`\nDone. ${updated} re-embedded, ${failed} failed.`);
  if (failed > 0) {
    console.error('⚠️  Some embeddings failed — re-run or investigate.');
    process.exit(1);
  }

  console.log('\nNext steps:');
  console.log('  1. Clear embedding cache: rm .embedding-cache.json');
  console.log('  2. Run golden set: npx tsx src/golden-set.ts');
  console.log('  3. Run bench: npx tsx src/bench.ts');
  console.log('  Both must hold (golden ≥ current, bench warm ≥ 4/5).');
}

main().catch(err => { console.error(err); process.exit(1); });
