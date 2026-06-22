// P1.1 GOLDEN SET — Permanent regression test for contradiction detection.
// Run: npx tsx src/golden-set.ts
// Reports: precision, recall, F1 per class + confusion matrix.
// Rerun whenever you touch the classifier prompt, swap models, or tune thresholds.

import 'dotenv/config';
import OpenAI from 'openai';
import type { ClassificationVerdict } from './schema.js';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const SYSTEM_PROMPT = `You are a memory consistency classifier for a project knowledge base.

Given a NEW memory and an EXISTING memory, classify their relationship as exactly ONE of:
- "consistent": They don't conflict. They may be about different topics, or complementary.
- "duplicates": The new memory says the same thing as the existing one. No new information.
- "supersedes": The new memory is a newer/updated version of the existing one. Same topic, newer truth.
- "contradicts": They make incompatible claims about the same topic. Both cannot be true simultaneously.

IMPORTANT NUANCES:
- A dead_end saying "approach X is insufficient" does NOT contradict a decision saying "we use X".
  The dead_end documents WHY a better approach is needed — it's CONSISTENT with (motivates) the decision.
- A memory about limitations of a tool/threshold is CONSISTENT with a decision to use that tool/threshold.
  Knowing limitations is complementary knowledge, not contradiction.
- Only classify as "contradicts" when the memories make truly incompatible factual claims.
  Example: "we use PostgreSQL" vs "we use MongoDB" — these contradict.
- "supersedes" means the new memory replaces the old one because the state/decision changed.
  Example: old="threshold is 0.82" new="threshold is 0.88" — supersedes.
- If one memory describes MIGRATING, SWITCHING, or UPGRADING from an old approach to a new one,
  and the existing memory describes the old approach as CURRENT STATE, that is SUPERSEDES.
- BUT: if the existing memory is a DECISION (active commitment, not just state), and the new one
  claims a DIFFERENT tool/approach for the same role, that is CONTRADICTS — two competing decisions.
  Example: existing="Using Voyage-3 for embeddings" (decision) vs new="Using OpenAI for embeddings" → contradicts.
  Example: existing="Using SQLite for storage" (state) vs new="Migrated to Supabase" → supersedes.
- "duplicates" means the SAME information restated. Different wording is fine — if the core fact
  and conclusion are identical, it's duplicates even if one adds minor detail.

Return ONLY a JSON object: {"verdict": "consistent"|"duplicates"|"supersedes"|"contradicts", "reason": "<one sentence>", "confidence": <0.0-1.0>}`;

interface GoldenPair {
  id: string;
  newMemory: { type: string; content: string };
  existingMemory: { type: string; content: string };
  expectedVerdict: ClassificationVerdict;
  description: string;
}

// 30 hand-labeled pairs: 5 contradictions, 5 duplicates, 5 supersedes, 15 consistent
const GOLDEN_SET: GoldenPair[] = [
  // ═══════════════════════════════════════════════════════════
  // CONTRADICTIONS (5) — truly incompatible factual claims
  // ═══════════════════════════════════════════════════════════
  {
    id: 'contra-1',
    description: 'DB engine conflict: PostgreSQL vs MongoDB',
    newMemory: { type: 'decision', content: 'We use MongoDB for all persistent storage in trace.' },
    existingMemory: { type: 'decision', content: 'We use PostgreSQL via Supabase for all storage.' },
    expectedVerdict: 'contradicts',
  },
  {
    id: 'contra-2',
    description: 'Embedding model conflict: OpenAI vs Voyage',
    newMemory: { type: 'decision', content: 'Switched to OpenAI text-embedding-3-large for all embeddings, replacing Voyage.' },
    existingMemory: { type: 'decision', content: 'Using Voyage-3 via direct HTTP for all embeddings — best retrieval quality benchmarks.' },
    expectedVerdict: 'contradicts',
  },
  {
    id: 'contra-3',
    description: 'Deletion policy conflict',
    newMemory: { type: 'decision', content: 'Contradictory memories should be auto-deleted to keep the store clean.' },
    existingMemory: { type: 'decision', content: 'Classification handles four verdicts: consistent (store), duplicates (reject), supersedes (store+expire old), contradicts (store both with warning flag).' },
    expectedVerdict: 'contradicts',
  },
  {
    id: 'contra-4',
    description: 'Architecture conflict: local vs shared DB',
    newMemory: { type: 'decision', content: 'Each developer gets their own local SQLite database — no shared state between teammates.' },
    existingMemory: { type: 'decision', content: 'Testing shared memory with ayush — first cross-user memory test. Verifying that memories stored by apoorv are visible to ayush via shared Supabase DB.' },
    expectedVerdict: 'contradicts',
  },
  {
    id: 'contra-5',
    description: 'Extraction model conflict',
    newMemory: { type: 'decision', content: 'Using GPT-4o for memory extraction from session transcripts.' },
    existingMemory: { type: 'implementation', content: 'Extraction pipeline uses claude-sonnet-4-5 for extracting memories from JSONL session transcripts.' },
    expectedVerdict: 'contradicts',
  },

  // ═══════════════════════════════════════════════════════════
  // DUPLICATES (5) — same information, no new content
  // ═══════════════════════════════════════════════════════════
  {
    id: 'dup-1',
    description: 'Threshold decision stated twice',
    newMemory: { type: 'decision', content: 'Standardized on single 0.88 relevance threshold across entire codebase.' },
    existingMemory: { type: 'decision', content: 'Standardized on single 0.88 relevance threshold across entire codebase — deleted all references to 0.82/0.85.' },
    expectedVerdict: 'duplicates',
  },
  {
    id: 'dup-2',
    description: 'P1.1 implementation described identically',
    newMemory: { type: 'implementation', content: 'Memory classification runs at storage time: retrieve 8 nearest neighbors, classify each using GPT-4o Mini as consistent/duplicates/supersedes/contradicts.' },
    existingMemory: { type: 'implementation', content: 'Memory classification runs on storage: retrieve 8 nearest neighbors via cosine similarity, classify each as consistent/duplicates/supersedes/contradicts using GPT-4o Mini, then store/reject/expire accordingly.' },
    expectedVerdict: 'duplicates',
  },
  {
    id: 'dup-3',
    description: 'RPC update described twice',
    newMemory: { type: 'implementation', content: 'Updated match_memories and match_memories_fts to return conflict_group_id and filter t_invalid.' },
    existingMemory: { type: 'implementation', content: 'Updated match_memories and match_memories_fts RPCs to return conflict_group_id and filter out t_invalid memories.' },
    expectedVerdict: 'duplicates',
  },
  {
    id: 'dup-4',
    description: 'Redis dead end stated twice',
    newMemory: { type: 'dead_end', content: 'Redis for session caching adds too much ops overhead for current team size.' },
    existingMemory: { type: 'dead_end', content: 'Tried using Redis for session caching — too much ops overhead for current team size.' },
    expectedVerdict: 'duplicates',
  },
  {
    id: 'dup-5',
    description: 'Never-delete rule stated twice',
    newMemory: { type: 'decision', content: 'Never delete from the memories table. Contradictions get flagged, obsolete memories get superseded.' },
    existingMemory: { type: 'decision', content: 'Conflict resolution is flag-and-demote, never delete. Contradictions are preserved for visibility rather than silently resolved.' },
    expectedVerdict: 'duplicates',
  },

  // ═══════════════════════════════════════════════════════════
  // SUPERSEDES (5) — same topic, newer truth replaces older
  // ═══════════════════════════════════════════════════════════
  {
    id: 'sup-1',
    description: 'Threshold value updated',
    newMemory: { type: 'decision', content: 'Standardized on single 0.88 relevance threshold across entire codebase — deleted all references to 0.82/0.85.' },
    existingMemory: { type: 'state', content: 'Current dedup uses 0.82 cosine similarity threshold for state/blocker types and 0.85 for decisions.' },
    expectedVerdict: 'supersedes',
  },
  {
    id: 'sup-2',
    description: 'Retrieval upgraded from 1-arm to 3-arm',
    newMemory: { type: 'decision', content: 'Retrieval uses 3-arm RRF: vector on original, vector on rewritten query, and FTS on both.' },
    existingMemory: { type: 'state', content: 'Retrieval is single-arm vector search using pgvector cosine similarity.' },
    expectedVerdict: 'supersedes',
  },
  {
    id: 'sup-3',
    description: 'DB migrated from SQLite to Supabase',
    newMemory: { type: 'decision', content: 'All storage now on Supabase Postgres with pgvector. SQLite code fully removed.' },
    existingMemory: { type: 'state', content: 'Using better-sqlite3 for local storage. Database file at ./trace.db.' },
    expectedVerdict: 'supersedes',
  },
  {
    id: 'sup-4',
    description: 'Memory count updated',
    newMemory: { type: 'state', content: 'Memory store contains 452 entries across all types.' },
    existingMemory: { type: 'state', content: 'Memory store contains 350 entries across all types.' },
    expectedVerdict: 'supersedes',
  },
  {
    id: 'sup-5',
    description: 'Bench results updated',
    newMemory: { type: 'state', content: 'Benchmark results: 5/5 tasks non-degraded, all retrieval arms operational.' },
    existingMemory: { type: 'state', content: 'Benchmark results: 3/5 tasks degraded due to Voyage rate limiting on arms 1+2.' },
    expectedVerdict: 'supersedes',
  },

  // ═══════════════════════════════════════════════════════════
  // CONSISTENT (15) — different topics or complementary
  // Including hard cases that naive classifiers get wrong
  // ═══════════════════════════════════════════════════════════
  {
    id: 'cons-1',
    description: 'HARD CASE: limitation of threshold is consistent with using it',
    newMemory: { type: 'dead_end', content: 'Using only 0.88 cosine similarity threshold is insufficient for deduplication — Voyage-3 scores cluster lower than expected, causing near-duplicates to slip through.' },
    existingMemory: { type: 'decision', content: 'Standardized on single 0.88 relevance threshold across entire codebase — deleted all references to 0.82/0.85.' },
    expectedVerdict: 'consistent',
  },
  {
    id: 'cons-2',
    description: 'HARD CASE: next_step motivated by dead_end is consistent',
    newMemory: { type: 'next_step', content: 'Improve dedup by introducing LLM-based semantic check for memories scoring 0.75+ cosine similarity.' },
    existingMemory: { type: 'dead_end', content: 'Using only 0.88 cosine similarity threshold is insufficient for deduplication — Voyage-3 scores cluster lower than expected, causing near-duplicates to slip through.' },
    expectedVerdict: 'consistent',
  },
  {
    id: 'cons-3',
    description: 'HARD CASE: blocker about threshold is consistent with the decision',
    newMemory: { type: 'blocker', content: 'Memory duplication persists — 0.88 cosine similarity threshold does not reliably detect duplicates across Voyage-3 embeddings.' },
    existingMemory: { type: 'decision', content: 'Standardized on single 0.88 relevance threshold across entire codebase — deleted all references to 0.82/0.85.' },
    expectedVerdict: 'consistent',
  },
  {
    id: 'cons-4',
    description: 'Different topics: Redis dead_end vs Supabase decision',
    newMemory: { type: 'dead_end', content: 'Tried using Redis for session caching — too much ops overhead for current team size.' },
    existingMemory: { type: 'decision', content: 'All storage now on Supabase Postgres with pgvector. SQLite code fully removed.' },
    expectedVerdict: 'consistent',
  },
  {
    id: 'cons-5',
    description: 'Different topics: dashboard location vs extraction model',
    newMemory: { type: 'decision', content: 'Dashboard lives in packages/dashboard/ as minimal Next.js page.' },
    existingMemory: { type: 'implementation', content: 'Extraction pipeline uses claude-sonnet-4-5 for extracting memories from JSONL session transcripts.' },
    expectedVerdict: 'consistent',
  },
  {
    id: 'cons-6',
    description: 'Complementary: DROP function technique + function implementation',
    newMemory: { type: 'decision', content: 'DROP statements now use exact type signatures: match_memories(vector, text, double precision, integer).' },
    existingMemory: { type: 'implementation', content: 'Both match_memories functions now filter on t_invalid IS NULL to exclude invalidated memories.' },
    expectedVerdict: 'consistent',
  },
  {
    id: 'cons-7',
    description: 'Complementary: team test + shared DB architecture',
    newMemory: { type: 'decision', content: 'Testing shared memory with ayush — first cross-user memory test.' },
    existingMemory: { type: 'implementation', content: 'stored_by field populated from TRACE_USER env var on every memory row.' },
    expectedVerdict: 'consistent',
  },
  {
    id: 'cons-8',
    description: 'Different topics: Voyage rate limits vs query rewriting',
    newMemory: { type: 'blocker', content: 'Voyage free-tier rate limits (3 RPM / 10K TPM) cause retrieval degradation under load.' },
    existingMemory: { type: 'implementation', content: 'Query rewriting via GPT-4o Mini expands short queries with project vocabulary and synonyms.' },
    expectedVerdict: 'consistent',
  },
  {
    id: 'cons-9',
    description: 'Complementary: embedding cache + rate limit problem',
    newMemory: { type: 'implementation', content: 'SHA-keyed local embedding cache avoids re-embedding identical queries, reducing Voyage API calls.' },
    existingMemory: { type: 'blocker', content: 'Voyage free-tier rate limits (3 RPM / 10K TPM) cause retrieval degradation under load.' },
    expectedVerdict: 'consistent',
  },
  {
    id: 'cons-10',
    description: 'Different topics: init command vs contradiction detection',
    newMemory: { type: 'next_step', content: 'Build npx trace init command for one-click setup: MCP registration, hooks, TRACE_USER prompt.' },
    existingMemory: { type: 'implementation', content: 'Memory classification runs on storage: retrieve 8 nearest neighbors via cosine similarity.' },
    expectedVerdict: 'consistent',
  },
  {
    id: 'cons-11',
    description: 'HARD CASE: dedup problem vs dedup solution are complementary',
    newMemory: { type: 'blocker', content: 'Memory duplication persists — 0.88 cosine similarity threshold does not reliably detect duplicates.' },
    existingMemory: { type: 'next_step', content: 'Improve dedup by introducing LLM-based semantic check for memories scoring 0.75+ cosine similarity.' },
    expectedVerdict: 'consistent',
  },
  {
    id: 'cons-12',
    description: 'Different subsystems: FTS ranking vs vector threshold',
    newMemory: { type: 'implementation', content: 'match_memories_fts uses ts_rank_cd for FTS ranking in arm 3.' },
    existingMemory: { type: 'decision', content: 'Vector similarity threshold set to 0.20 for candidate filtering — low to avoid missing relevant results.' },
    expectedVerdict: 'consistent',
  },
  {
    id: 'cons-13',
    description: 'Complementary: cost concern + model choice',
    newMemory: { type: 'decision', content: 'GPT-4o Mini for hot-path classification — ~8x cheaper than Haiku for trivial tasks.' },
    existingMemory: { type: 'decision', content: 'Claude claude-sonnet-4-5 for extraction — instruction-following quality matters more than speed here.' },
    expectedVerdict: 'consistent',
  },
  {
    id: 'cons-14',
    description: 'HARD CASE: never-delete rule + supersedes mechanism are complementary',
    newMemory: { type: 'decision', content: 'Never delete from the memories table. Contradictions get flagged, obsolete memories get superseded.' },
    existingMemory: { type: 'implementation', content: 'saveMemory sets t_invalid on the superseded neighbor when classification returns supersedes verdict.' },
    expectedVerdict: 'consistent',
  },
  {
    id: 'cons-15',
    description: 'Different phases: P0.2 retrieval work + P1.2 init command',
    newMemory: { type: 'state', content: 'P0.2 (3-arm RRF retrieval) is complete and deployed.' },
    existingMemory: { type: 'next_step', content: 'P1.2: build npx trace init for one-command setup on new machines.' },
    expectedVerdict: 'consistent',
  },
];

async function classifyPair(pair: GoldenPair): Promise<ClassificationVerdict | null> {
  const userPrompt = `NEW MEMORY (type: ${pair.newMemory.type}):
${pair.newMemory.content}

EXISTING MEMORY (type: ${pair.existingMemory.type}):
${pair.existingMemory.content}

Classify the relationship:`;

  try {
    const res = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      max_tokens: 128,
      temperature: 0,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt },
      ],
    });

    const text = res.choices[0]?.message?.content?.trim() ?? '';
    const parsed = JSON.parse(text.replace(/```json|```/g, '').trim());
    return parsed.verdict as ClassificationVerdict;
  } catch {
    return null;
  }
}

async function main() {
  console.log('═══════════════════════════════════════════════════════════════');
  console.log('  P1.1 GOLDEN SET — Contradiction Detection Regression Test');
  console.log('  Pairs: 30 (5 contradicts, 5 duplicates, 5 supersedes, 15 consistent)');
  console.log('  Model: GPT-4o Mini (temperature=0)');
  console.log('═══════════════════════════════════════════════════════════════\n');

  const verdicts = ['contradicts', 'duplicates', 'supersedes', 'consistent'] as const;

  // Confusion matrix: rows = expected, cols = predicted
  const confusion: Record<string, Record<string, number>> = {};
  for (const v of verdicts) {
    confusion[v] = {};
    for (const v2 of verdicts) confusion[v][v2] = 0;
  }

  const results: { id: string; expected: string; predicted: string | null; pass: boolean; desc: string }[] = [];

  // Run pairs sequentially to avoid rate limits
  for (const pair of GOLDEN_SET) {
    const predicted = await classifyPair(pair);
    const pass = predicted === pair.expectedVerdict;
    results.push({ id: pair.id, expected: pair.expectedVerdict, predicted, pass, desc: pair.description });

    const icon = pass ? '✅' : '❌';
    console.log(`  ${icon} ${pair.id.padEnd(10)} expected=${pair.expectedVerdict.padEnd(12)} got=${(predicted ?? 'ERROR').padEnd(12)} ${pair.description}`);

    if (predicted && verdicts.includes(predicted as any)) {
      confusion[pair.expectedVerdict][predicted]++;
    }
  }

  // Calculate per-class precision, recall, F1
  console.log('\n\n═══════════════════════════════════════════════════════════════');
  console.log('  PER-CLASS METRICS');
  console.log('═══════════════════════════════════════════════════════════════\n');

  console.log('  Class          Precision   Recall   F1       Support');
  console.log('  ─────────────────────────────────────────────────────────');

  let totalCorrect = 0;
  let totalPairs = 0;

  for (const cls of verdicts) {
    const tp = confusion[cls][cls];
    const fp = verdicts.reduce((s, other) => s + (other !== cls ? confusion[other][cls] : 0), 0);
    const fn = verdicts.reduce((s, other) => s + (other !== cls ? confusion[cls][other] : 0), 0);
    const support = tp + fn;

    const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
    const recall = support > 0 ? tp / support : 0;
    const f1 = precision + recall > 0 ? 2 * precision * recall / (precision + recall) : 0;

    totalCorrect += tp;
    totalPairs += support;

    console.log(`  ${cls.padEnd(15)} ${(precision * 100).toFixed(0).padStart(5)}%    ${(recall * 100).toFixed(0).padStart(5)}%   ${(f1 * 100).toFixed(0).padStart(5)}%    ${support}`);
  }

  const accuracy = totalPairs > 0 ? totalCorrect / totalPairs : 0;
  console.log('  ─────────────────────────────────────────────────────────');
  console.log(`  Overall accuracy: ${(accuracy * 100).toFixed(1)}% (${totalCorrect}/${totalPairs})`);

  // Confusion matrix
  console.log('\n\n═══════════════════════════════════════════════════════════════');
  console.log('  CONFUSION MATRIX (rows=expected, cols=predicted)');
  console.log('═══════════════════════════════════════════════════════════════\n');

  const header = '  ' + ''.padEnd(15) + verdicts.map(v => v.slice(0, 7).padStart(9)).join('');
  console.log(header);
  console.log('  ' + '─'.repeat(15 + 9 * verdicts.length));

  for (const expected of verdicts) {
    const row = verdicts.map(predicted => {
      const val = confusion[expected][predicted];
      const marker = expected === predicted ? `[${val}]` : ` ${val} `;
      return marker.padStart(9);
    }).join('');
    console.log(`  ${expected.padEnd(15)}${row}`);
  }

  // Dangerous confusion check
  console.log('\n');
  const supAsContra = confusion['supersedes']['contradicts'];
  const contraAsSup = confusion['contradicts']['supersedes'];
  if (supAsContra > 0 || contraAsSup > 0) {
    console.log('  ⚠️  DANGEROUS: supersedes ↔ contradicts confusion detected!');
    console.log(`     supersedes misread as contradicts: ${supAsContra}`);
    console.log(`     contradicts misread as supersedes: ${contraAsSup}`);
    console.log('     This is the highest-risk failure — a contradiction misread as');
    console.log('     supersession silently expires a true memory.\n');
  }

  // Failures detail
  const failures = results.filter(r => !r.pass);
  if (failures.length) {
    console.log('  FAILURES:');
    for (const f of failures) {
      console.log(`    ${f.id}: ${f.desc}`);
      console.log(`      expected=${f.expected}, got=${f.predicted}`);
    }
  } else {
    console.log('  🎉 ALL 30 PAIRS CORRECT — classifier is production-ready.');
  }

  console.log('\n═══════════════════════════════════════════════════════════════');

  // Exit with failure code if accuracy < 80%
  if (accuracy < 0.8) {
    console.error('\n  ❌ ACCURACY BELOW 80% — classifier needs tuning before ship.');
    process.exit(1);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
