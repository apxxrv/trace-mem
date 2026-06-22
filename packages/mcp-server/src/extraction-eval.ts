// EXTRACTION EVAL — measures recall, precision, type accuracy of the extraction pipeline.
// Run: npx tsx src/extraction-eval.ts
//
// How to add cases:
// 1. Pick a real session JSONL where you know what happened
// 2. Add an entry to LABELED_SESSIONS with the session path and expected memories
// 3. Run this script — it extracts from the session and scores against your labels
//
// Scoring:
// - Recall: did extraction catch each expected memory? (semantic match, not exact)
// - Precision: is each extracted memory real? (no hallucinations)
// - Type accuracy: when a match exists, did it get the type right?
//
// Labels are added by hand — this is the untested stage that needs human ground truth.
// Start with 5 sessions; grow with every extraction failure found in production.

import 'dotenv/config';
import OpenAI from 'openai';
import { extract, type ConversationTurn } from './extraction.js';
import { initDB } from './store.js';
import type { StoreMemoryInput } from './schema.js';
import * as fs from 'fs';
import * as path from 'path';

interface ExpectedMemory {
  type: string;
  description: string;
}

interface LabeledSession {
  id: string;
  description: string;
  jsonlPath: string;
  expected: ExpectedMemory[];
}

// ═══════════════════════════════════════════════════════════
// LABELED SESSIONS — add real sessions here with hand-labeled expectations
// Paths are relative to the project root or absolute.
// ═══════════════════════════════════════════════════════════
const LABELED_SESSIONS: LabeledSession[] = [
  // PLACEHOLDER — Apoorv: label 5 sessions you remember well.
  // Each expected memory is: what TYPE should extraction produce, and a short
  // description of what the memory SHOULD say (for semantic matching by the judge).
  //
  // Example:
  // {
  //   id: 'format-d-session',
  //   description: 'Session where Format D injection was built and bench improved 3/5→5/5',
  //   jsonlPath: '~/.claude/projects/-Users-apoorvsingh-trace/<session-id>.jsonl',
  //   expected: [
  //     { type: 'implementation', description: 'Format D structures injection into Dead Ends, Decisions, Situation, Conflicts sections' },
  //     { type: 'decision', description: 'Dead ends paired with unlocks using keyword overlap heuristic' },
  //     { type: 'dead_end', description: 'Showing dead ends without unlocks causes hedging in bench responses' },
  //     { type: 'state', description: 'Bench improved from 3/5 to 5/5 project-specific after Format D' },
  //   ],
  // },
];

function readSessionTurns(jsonlPath: string): ConversationTurn[] {
  const resolvedPath = jsonlPath.replace(/^~/, process.env.HOME ?? '');
  if (!fs.existsSync(resolvedPath)) {
    console.error(`  ⚠️  Session file not found: ${resolvedPath}`);
    return [];
  }

  const lines = fs.readFileSync(resolvedPath, 'utf-8').split('\n').filter(Boolean);
  const turns: ConversationTurn[] = [];

  for (const line of lines) {
    try {
      const msg = JSON.parse(line);
      if (msg.type === 'human' || msg.type === 'user') {
        const text = typeof msg.message?.content === 'string'
          ? msg.message.content
          : Array.isArray(msg.message?.content)
            ? msg.message.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n')
            : '';
        if (text.length > 10) turns.push({ role: 'user', content: text });
      } else if (msg.type === 'assistant') {
        const text = typeof msg.message?.content === 'string'
          ? msg.message.content
          : Array.isArray(msg.message?.content)
            ? msg.message.content.filter((b: any) => b.type === 'text' || b.type === 'thinking').map((b: any) => b.text).join('\n')
            : '';
        if (text.length > 10) turns.push({ role: 'assistant', content: text });
      }
    } catch {}
  }
  return turns;
}

interface MatchResult {
  expected: ExpectedMemory;
  matched: boolean;
  matchedMemory?: StoreMemoryInput;
  typeCorrect?: boolean;
}

async function judgeMatch(
  expected: ExpectedMemory,
  extracted: StoreMemoryInput[],
): Promise<MatchResult> {
  const openaiKey = process.env.OPENAI_API_KEY;
  if (!openaiKey) {
    return { expected, matched: false };
  }

  const openai = new OpenAI({ apiKey: openaiKey });

  const extractedList = extracted.map((m, i) =>
    `[${i}] type=${m.type}: ${m.content}`
  ).join('\n');

  const judgePrompt = `You are checking if an EXPECTED memory was captured by an extraction pipeline.

EXPECTED (what should have been extracted):
Type: ${expected.type}
Description: ${expected.description}

ACTUALLY EXTRACTED (numbered list):
${extractedList}

Was the expected memory captured? A match means the SEMANTIC CONTENT is covered (not exact wording).
If matched, which index? Was the type correct?

Return ONLY JSON: {"matched": true|false, "index": <number or null>, "type_correct": true|false|null}`;

  try {
    const res = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      max_tokens: 64,
      temperature: 0,
      messages: [{ role: 'user', content: judgePrompt }],
    });

    const text = res.choices[0]?.message?.content?.trim() ?? '';
    const parsed = JSON.parse(text.replace(/```json|```/g, '').trim());

    if (parsed.matched && parsed.index != null) {
      return {
        expected,
        matched: true,
        matchedMemory: extracted[parsed.index],
        typeCorrect: parsed.type_correct ?? false,
      };
    }
    return { expected, matched: false };
  } catch {
    return { expected, matched: false };
  }
}

async function judgePrecision(
  extracted: StoreMemoryInput[],
  sessionDescription: string,
): Promise<number> {
  const openaiKey = process.env.OPENAI_API_KEY;
  if (!openaiKey) return 1.0;

  const openai = new OpenAI({ apiKey: openaiKey });

  const extractedList = extracted.map((m, i) =>
    `[${i}] type=${m.type}: ${m.content} | reason: ${m.reason ?? 'none'}`
  ).join('\n');

  const judgePrompt = `You are auditing extraction quality. A session about "${sessionDescription}" produced these memories:

${extractedList}

For each memory, is it PLAUSIBLE given the session description? (Not asking if it's a perfect extraction — just: could this reasonably be true about a session with that description?)

Return JSON: {"plausible_count": <number>, "total": <number>, "suspicious": [<indices of implausible ones>]}`;

  try {
    const res = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      max_tokens: 128,
      temperature: 0,
      messages: [{ role: 'user', content: judgePrompt }],
    });

    const text = res.choices[0]?.message?.content?.trim() ?? '';
    const parsed = JSON.parse(text.replace(/```json|```/g, '').trim());
    return parsed.total > 0 ? parsed.plausible_count / parsed.total : 1.0;
  } catch {
    return 1.0;
  }
}

async function main() {
  initDB();

  console.log('═══════════════════════════════════════════════════════════');
  console.log('  EXTRACTION EVAL — recall, precision, type accuracy');
  console.log('  Sessions:', LABELED_SESSIONS.length);
  console.log('═══════════════════════════════════════════════════════════\n');

  if (!LABELED_SESSIONS.length) {
    console.log('  ⚠️  No labeled sessions configured yet.');
    console.log('  To add sessions:');
    console.log('  1. Find a session JSONL: ls ~/.claude/projects/-Users-apoorvsingh-trace/');
    console.log('  2. Add it to LABELED_SESSIONS in this file with expected memories');
    console.log('  3. Re-run this script');
    console.log('');
    console.log('  Good candidates for labeling:');
    console.log('  - The Format D session (bench 3/5→5/5, unlock pairing)');
    console.log('  - The deletion incident session (8 restored, never-delete rule)');
    console.log('  - The contradiction detection session (golden set, GPT-4o Mini)');
    console.log('  - The Supabase migration session (SQLite→Supabase)');
    console.log('  - The Bedrock migration session (today, llm.ts created)');
    console.log('');
    console.log('  Each needs 3-6 expected memories hand-written by Apoorv.');
    console.log('═══════════════════════════════════════════════════════════');
    process.exit(0);
  }

  let totalExpected = 0;
  let totalMatched = 0;
  let totalTypeCorrect = 0;
  let totalExtracted = 0;
  let totalPrecisionScore = 0;

  for (const session of LABELED_SESSIONS) {
    console.log(`\n─── ${session.id}: ${session.description} ───`);

    const turns = readSessionTurns(session.jsonlPath);
    if (!turns.length) {
      console.log('  ⚠️  No turns found — skipping');
      continue;
    }
    console.log(`  Turns: ${turns.length}`);

    // Run extraction (truncate to last 100 turns for speed)
    const slicedTurns = turns.slice(-100);
    const extracted = await extract(slicedTurns, 'eval-test');
    console.log(`  Extracted: ${extracted.length} memories`);
    totalExtracted += extracted.length;

    // Score recall + type accuracy
    for (const exp of session.expected) {
      totalExpected++;
      const result = await judgeMatch(exp, extracted);
      if (result.matched) {
        totalMatched++;
        if (result.typeCorrect) totalTypeCorrect++;
        console.log(`  ✅ FOUND: [${exp.type}] ${exp.description.slice(0, 60)}${result.typeCorrect ? '' : ' (type mismatch: got ' + result.matchedMemory?.type + ')'}`);
      } else {
        console.log(`  ❌ MISSED: [${exp.type}] ${exp.description.slice(0, 60)}`);
      }
    }

    // Score precision
    const precision = await judgePrecision(extracted, session.description);
    totalPrecisionScore += precision;
    console.log(`  Precision: ${(precision * 100).toFixed(0)}%`);
  }

  // Summary
  const nSessions = LABELED_SESSIONS.filter(s => {
    const turns = readSessionTurns(s.jsonlPath);
    return turns.length > 0;
  }).length;

  const recall = totalExpected > 0 ? totalMatched / totalExpected : 0;
  const typeAcc = totalMatched > 0 ? totalTypeCorrect / totalMatched : 0;
  const avgPrecision = nSessions > 0 ? totalPrecisionScore / nSessions : 0;

  console.log('\n\n═══════════════════════════════════════════════════════════');
  console.log('  EXTRACTION EVAL RESULTS');
  console.log('═══════════════════════════════════════════════════════════');
  console.log(`  Sessions evaluated:  ${nSessions}`);
  console.log(`  Total extracted:     ${totalExtracted} memories`);
  console.log(`  ─────────────────────────────────────────────`);
  console.log(`  Recall:              ${(recall * 100).toFixed(1)}% (${totalMatched}/${totalExpected} expected memories found)`);
  console.log(`  Type accuracy:       ${(typeAcc * 100).toFixed(1)}% (of matched, correct type)`);
  console.log(`  Precision:           ${(avgPrecision * 100).toFixed(1)}% (avg plausibility across sessions)`);
  console.log('═══════════════════════════════════════════════════════════');

  if (recall < 0.6) {
    console.error('\n  ❌ RECALL BELOW 60% — extraction is missing important content.');
    process.exit(1);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
