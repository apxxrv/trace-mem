/**
 * Security test: SQL injection guard for project parameter.
 *
 * Proves that malicious `project` strings are treated as literals by the
 * parameterized RPC functions, not executed as SQL.
 *
 * Run: node test-sqli-guard.mjs
 * Requires: SUPABASE_URL and SUPABASE_SERVICE_KEY in .env
 */
import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

const INJECTION_PAYLOADS = [
  "'); DROP TABLE memories; --",
  "' OR '1'='1",
  "' UNION SELECT id FROM memories WHERE '1'='1",
  "test' AND 1=1; DELETE FROM memories; --",
  "'; SELECT pg_sleep(5); --",
];

let passed = 0;
let failed = 0;

for (const payload of INJECTION_PAYLOADS) {
  // Test 1: active_memory_ids RPC
  const { data: activeData, error: activeErr } = await supabase.rpc('active_memory_ids', {
    p_project: payload,
  });

  if (activeErr) {
    // An error is acceptable — it means the SQL was rejected, not executed
    console.log(`✓ active_memory_ids rejected payload: "${payload.slice(0, 40)}..." (error: ${activeErr.message.slice(0, 60)})`);
    passed++;
  } else if (Array.isArray(activeData) && activeData.length === 0) {
    // Empty array = treated as literal, no matching project
    console.log(`✓ active_memory_ids returned [] for payload: "${payload.slice(0, 40)}..."`);
    passed++;
  } else {
    // If it returns actual data, the injection may have worked
    console.log(`✗ FAIL — active_memory_ids returned ${activeData?.length} rows for payload: "${payload.slice(0, 40)}..."`);
    failed++;
  }

  // Test 2: superseded_memory_ids RPC
  const { data: supersededData, error: supersededErr } = await supabase.rpc('superseded_memory_ids', {
    p_project: payload,
  });

  if (supersededErr) {
    console.log(`✓ superseded_memory_ids rejected payload: "${payload.slice(0, 40)}..." (error: ${supersededErr.message.slice(0, 60)})`);
    passed++;
  } else if (Array.isArray(supersededData) && supersededData.length === 0) {
    console.log(`✓ superseded_memory_ids returned [] for payload: "${payload.slice(0, 40)}..."`);
    passed++;
  } else {
    console.log(`✗ FAIL — superseded_memory_ids returned ${supersededData?.length} rows for payload: "${payload.slice(0, 40)}..."`);
    failed++;
  }

  // Test 3: match_memories_fts RPC (takes query_text parameter)
  const { data: ftsData, error: ftsErr } = await supabase.rpc('match_memories_fts', {
    query_text: payload,
    match_project: payload,
    match_count: 5,
  });

  if (ftsErr) {
    // FTS may reject malformed websearch syntax — that's fine, it means no injection
    console.log(`✓ match_memories_fts rejected payload: "${payload.slice(0, 40)}..." (error: ${ftsErr.message.slice(0, 60)})`);
    passed++;
  } else if (Array.isArray(ftsData) && ftsData.length === 0) {
    console.log(`✓ match_memories_fts returned [] for payload: "${payload.slice(0, 40)}..."`);
    passed++;
  } else {
    console.log(`✗ FAIL — match_memories_fts returned ${ftsData?.length} rows for payload: "${payload.slice(0, 40)}..."`);
    failed++;
  }
}

console.log(`\n${'═'.repeat(50)}`);
console.log(`Results: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log('⚠️  SECURITY FAILURE: Injection payloads returned unexpected data.');
  process.exit(1);
} else {
  console.log('✓ All injection payloads treated as literals. Parameterization is working.');
}
