import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const PROJECT = 'test-shared';

// ── helpers ──────────────────────────────────────────────────────────────────

async function voyageEmbed(text) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch('https://api.voyageai.com/v1/embeddings', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${process.env.VOYAGE_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'voyage-3', input: [text] }),
    });
    if (res.ok) {
      const json = await res.json();
      return json.data[0].embedding;
    }
    if (res.status === 429) {
      const wait = 2000 * Math.pow(2, attempt);
      console.log(`  ⏳ Voyage rate limit — waiting ${wait/1000}s...`);
      await new Promise(r => setTimeout(r, wait));
      continue;
    }
    throw new Error(`Voyage error: ${res.status}`);
  }
  throw new Error('Voyage embed failed after retries');
}

async function storeMemory({ type, content, reason, tags, stored_by }) {
  const embedding = await voyageEmbed(content);
  const id = 'mem_' + Math.random().toString(36).slice(2, 10);
  const { error } = await supabase.from('memories').insert({
    id, type, content, reason: reason ?? '', embedding: JSON.stringify(embedding),
    tags: tags ?? [], project: PROJECT, layer1_refs: [], files_touched: [],
    supersedes: null, created_by: 'manual', stored_by,
  });
  if (error) throw new Error(`store failed: ${error.message}`);
  return id;
}

async function queryMemory(query) {
  const embedding = await voyageEmbed(query);
  const { data, error } = await supabase.rpc('match_memories', {
    query_embedding: JSON.stringify(embedding),
    match_project: PROJECT,
    match_threshold: 0.2,
    match_count: 5,
  });
  if (error) throw new Error(`query failed: ${error.message}`);
  return data ?? [];
}

async function cleanup() {
  await supabase.from('memories').delete().eq('project', PROJECT);
}

// ── test ─────────────────────────────────────────────────────────────────────

console.log('🧪 trace — shared memory test\n');

await cleanup();

// 1. Ayush stores memories from his session
console.log('📝 Ayush storing memories...');
const id1 = await storeMemory({
  type: 'decision',
  content: 'Switched the Supabase client to use service role key everywhere — anon key does not have access to the memories table due to RLS.',
  reason: 'Anon key was returning empty results silently, hard to debug.',
  tags: ['supabase', 'auth'],
  stored_by: 'ayush',
});
console.log(`  ✓ stored decision: ${id1}`);

const id2 = await storeMemory({
  type: 'dead_end',
  content: 'Tried using Supabase realtime subscriptions to push memory updates — too much latency and adds a persistent websocket connection to the MCP server.',
  reason: 'MCP server is stateless per request; realtime does not fit the model.',
  tags: ['supabase', 'realtime'],
  stored_by: 'ayush',
});
console.log(`  ✓ stored dead_end: ${id2}`);

const id3 = await storeMemory({
  type: 'state',
  content: 'Currently refactoring the retrieval pipeline to return ranked results with scores exposed in the formatted output.',
  reason: 'Apoorv asked for visibility into why certain memories are surfaced.',
  tags: ['retrieval'],
  stored_by: 'ayush',
});
console.log(`  ✓ stored state: ${id3}`);

// 2. Apoorv opens a new session — trace_load_context fires
console.log('\n🔍 Apoorv opening new session — querying context...\n');
const results = await queryMemory('supabase setup and retrieval pipeline');

if (!results.length) {
  console.log('❌ No results returned — something is wrong');
  process.exit(1);
}

// 3. Format exactly as trace_load_context would
const typeIcon = t => ({ decision:'✅', dead_end:'🚫', state:'📍', next_step:'➡️', blocker:'🔴', implementation:'🔧' }[t] ?? '•');

const lines = [
  '🧠 trace — memory loaded',
  '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
];
for (const c of results) {
  lines.push(`${typeIcon(c.type)} ${c.type.toUpperCase().padEnd(14)} (${c.stored_by}, ${c.created_at.slice(0,10)}): ${c.content}`);
  if (c.reason) lines.push(`   ↳ ${c.reason}`);
}
lines.push('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(lines.join('\n'));

// 4. Verify attribution
const ayushResults = results.filter(r => r.stored_by === 'ayush');
console.log(`\n✅ ${ayushResults.length}/${results.length} results attributed to ayush`);
if (ayushResults.length === 0) {
  console.log('❌ FAIL — ayush memories not surfacing');
  process.exit(1);
}

console.log('\n✅ PASS — shared memory working end to end');

await cleanup();
console.log('🧹 test rows cleaned up');
