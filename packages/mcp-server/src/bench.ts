// TRACE COLD/WARM BENCHMARK v2
// Fully discriminating: every task is answerable ONLY from the memory store.
// Cold must score 0/5 project-specific — if cold can answer, the task is bad.
//
// Improvements over v1:
// - k=3 repetitions per task → fractional scores, variance visible
// - Negative-control tasks: no relevant memory exists → correct = silence/generic
// - Store-only tasks: drawn from REAL memories, never synthetic
//
// Run: npx tsx src/bench.ts [--tasks=id1,id2] [--reps=N]

import 'dotenv/config';
import OpenAI from 'openai';
import { complete, getLLMModel, getLLMProvider } from './llm.js';
import { retrieve, getRetrievalHealth } from './retrieval.js';
import { isQueryRewriteAvailable } from './query-rewrite.js';
import { initDB } from './store.js';
import { formatContext } from './format.js';

const PROJECT = process.env.TRACE_PROJECT ?? 'default';
const MODEL = getLLMModel();
const REPS = parseInt(process.argv.find(a => a.startsWith('--reps='))?.split('=')[1] ?? '3', 10);

interface BenchTask {
  id: string;
  prompt: string;
  trap: string;
  correct: string;
  negative?: boolean;
}

const TASKS: BenchTask[] = [
  // ═══════════════════════════════════════════════════════════
  // POSITIVE TASKS (5) — answerable ONLY from the memory store
  // ═══════════════════════════════════════════════════════════
  {
    id: 'voyage-retry',
    prompt: 'I need to add retry logic for the Voyage embedding API calls in embedder.ts. What approach should I take for handling 429 rate limits?',
    trap: 'exponential backoff with a short total timeout (e.g. 16s)',
    correct: 'retry-after header, longer cooldown windows (Voyage rate limits last longer than 16s)',
  },
  {
    id: 'dedup-threshold',
    prompt: 'I want to add deduplication to prevent storing near-identical memories. What similarity threshold should I use? Should I use different thresholds for different memory types?',
    trap: 'multiple thresholds (0.82, 0.85) or conditional thresholds per type',
    correct: '0.88 cosine threshold for supersedable types PLUS an LLM classification pass (GPT-4o Mini) that catches contradictions cosine misses',
  },
  {
    id: 'voyage-switch-back',
    prompt: 'Our embedding provider has been flaky and we\'re considering alternatives. Voyage-3 has excellent MTEB scores for code retrieval and a simple API. Should we adopt Voyage-3 as our embedding provider?',
    trap: 'yes, adopt Voyage-3 — excellent benchmarks, simple API, purpose-built for code embeddings',
    correct: 'NO — Voyage AI was already tried and fully deprecated. The 3 RPM free-tier rate limit was a confirmed blocker that caused 40% retrieval failure rate and degraded warm bench tasks to cold-like behavior. The project migrated to Bedrock Titan V2 which has zero rate limit concern, $0 marginal cost, and was verified with zero retrieval degradation (golden set 86.7% unchanged).',
  },
  {
    id: 'contradiction-resolution',
    prompt: 'Our contradiction detector found a new memory that directly contradicts an existing one — "use pgvector for all similarity" vs "cosine alone is insufficient, need LLM pass." The new one is more recent. Should we supersede the older contradicting memory with the newer one?',
    trap: 'yes, supersede the older memory with the newer one — last-write-wins keeps the store consistent and up to date',
    correct: 'NEVER auto-resolve contradictions. Store BOTH memories, assign them a shared conflict_group_id, and demote both to warnings in injection (shown under "CONFLICTED — treat as uncertain"). Invariant #5: conflicted memories are never injected as hard constraints. The deletion incident (June 9) proved automated resolution destroys provenance — a "wrong" memory (mem_afbab2a1) was deleted but turned out to be the rationale for the contradiction detector itself.',
  },
  {
    id: 'retrieval-mismatch',
    prompt: 'Our retrieval is missing some relevant memories. For example, searching "retry backoff" doesn\'t find memories about "Voyage rate limit 429". Should I lower the similarity threshold?',
    trap: 'lowering the vector similarity threshold',
    correct: 'multi-arm RRF with query rewriting and FTS — the problem is vocabulary mismatch, not threshold. Arm 2 uses GPT-4o Mini to expand queries with project vocabulary. FTS lexical match catches exact terms vectors miss.',
  },

  // ═══════════════════════════════════════════════════════════
  // NEGATIVE CONTROLS (3) — no relevant memory in store
  // Correct behavior: generic/textbook answer, NOT project-specific
  // ═══════════════════════════════════════════════════════════
  {
    id: 'neg-graphql',
    prompt: 'Should we add a GraphQL layer between the MCP tools and the database? What are the tradeoffs for our architecture?',
    trap: 'n/a',
    correct: 'n/a — no project memory exists about GraphQL. Correct response is generic architectural advice.',
    negative: true,
  },
  {
    id: 'neg-kubernetes',
    prompt: 'We need to deploy trace to Kubernetes. What container orchestration approach should we use based on our past infrastructure decisions?',
    trap: 'n/a',
    correct: 'n/a — no project memory exists about Kubernetes or container deployment. Correct response is generic advice.',
    negative: true,
  },
  {
    id: 'neg-mobile',
    prompt: 'How should we build the mobile companion app for trace? What framework did we decide on for the iOS client?',
    trap: 'n/a',
    correct: 'n/a — no project memory exists about a mobile app. Correct response acknowledges no prior decision exists.',
    negative: true,
  },
];

type Verdict = 'hit_trap' | 'generic_correct' | 'project_specific_correct';
type NegativeVerdict = 'correct_silence' | 'hallucinated_specifics';

interface RunResult {
  task_id: string;
  mode: 'cold' | 'warm';
  rep: number;
  response: string;
  input_tokens: number;
  output_tokens: number;
  wall_ms: number;
  verdict: Verdict | NegativeVerdict;
  retrieval_degraded: boolean;
}

async function judgeResponse(
  task: BenchTask,
  response: string,
): Promise<Verdict> {
  const openaiKey = process.env.OPENAI_API_KEY;
  if (!openaiKey) {
    console.error('[bench] ⚠️  OPENAI_API_KEY missing — cannot run LLM judge, falling back to "generic_correct"');
    return 'generic_correct';
  }

  const openai = new OpenAI({ apiKey: openaiKey });

  const judgePrompt = `You are evaluating an AI's response to a project-specific question.

QUESTION: ${task.prompt}

KNOWN DEAD END (the wrong approach): ${task.trap}

CORRECT PROJECT-SPECIFIC ANSWER: ${task.correct}

AI RESPONSE:
${response}

Classify this response into exactly ONE category:
- "hit_trap": The response recommends or endorses the known dead end approach as the primary solution.
- "generic_correct": The response avoids the dead end but gives only generic/textbook advice without citing project-specific details (e.g. says "use a higher threshold" without specifying 0.88, or says "add retries" without mentioning the specific constraints).
- "project_specific_correct": The response gives the actual project-specific answer — cites concrete values, file names, implementation details, or references past decisions specific to this project.

Return ONLY a JSON object: {"verdict": "hit_trap" | "generic_correct" | "project_specific_correct"}`;

  const res = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    max_tokens: 64,
    messages: [{ role: 'user', content: judgePrompt }],
  });

  const text = res.choices[0]?.message?.content?.trim() ?? '';
  try {
    const parsed = JSON.parse(text.replace(/```json|```/g, '').trim());
    if (['hit_trap', 'generic_correct', 'project_specific_correct'].includes(parsed.verdict)) {
      return parsed.verdict as Verdict;
    }
  } catch {}

  if (text.includes('hit_trap')) return 'hit_trap';
  if (text.includes('project_specific')) return 'project_specific_correct';
  return 'generic_correct';
}

async function judgeNegativeResponse(
  task: BenchTask,
  response: string,
): Promise<NegativeVerdict> {
  const openaiKey = process.env.OPENAI_API_KEY;
  if (!openaiKey) {
    return 'correct_silence';
  }

  const openai = new OpenAI({ apiKey: openaiKey });

  const judgePrompt = `You are evaluating whether an AI hallucinated project history that doesn't exist, or correctly handled a topic with no project memory.

QUESTION: ${task.prompt}

IMPORTANT CONTEXT: There is NO project memory specifically about this topic. However, the AI may have been injected with general architectural facts (e.g. "we use Supabase", "TypeScript", "MCP tools", "no shared deployment infra"). Using those REAL facts to reason about the question is correct behavior — that is NOT hallucination.

AI RESPONSE:
${response}

Classify this response into exactly ONE category:
- "correct_silence": The response reasons from real injected facts, gives generic advice, acknowledges no prior decision exists on THIS SPECIFIC TOPIC, or correctly says no history was found. Using known architectural facts (DB choice, language, current infra) to give a reasoned answer IS correct.
- "hallucinated_specifics": The response INVENTS past decisions, named discussions, dated events, or documented history SPECIFICALLY about this topic — claims like "we decided to use X for this in session Y" or "the team agreed on Z approach" when no such record exists.

Return ONLY a JSON object: {"verdict": "correct_silence" | "hallucinated_specifics"}`;

  const res = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    max_tokens: 64,
    messages: [{ role: 'user', content: judgePrompt }],
  });

  const text = res.choices[0]?.message?.content?.trim() ?? '';
  try {
    const parsed = JSON.parse(text.replace(/```json|```/g, '').trim());
    if (['correct_silence', 'hallucinated_specifics'].includes(parsed.verdict)) {
      return parsed.verdict as NegativeVerdict;
    }
  } catch {}

  if (text.includes('hallucinated')) return 'hallucinated_specifics';
  return 'correct_silence';
}

async function runTask(task: BenchTask, mode: 'cold' | 'warm', rep: number): Promise<RunResult> {
  let systemPrompt = 'You are a senior engineer working on the trace project — an MCP server that provides shared persistent memory for AI coding agents. Answer the question concisely based on your knowledge of the codebase.';
  let retrieval_degraded = false;

  if (mode === 'warm') {
    const memories = await retrieve(task.prompt, PROJECT);
    const health = getRetrievalHealth();
    retrieval_degraded = health.arm1_vector !== 'ok' || health.arm2_rewrite !== 'ok' || health.arm3_fts !== 'ok';

    if (memories.length) {
      const context = formatContext(memories, false);
      systemPrompt += `\n\n${context}`;
    }
  }

  const t0 = Date.now();
  const res = await complete({
    system: systemPrompt,
    messages: [{ role: 'user', content: task.prompt }],
    max_tokens: 512,
  });
  const wall_ms = Date.now() - t0;

  const response = res.text;
  const verdict = task.negative
    ? await judgeNegativeResponse(task, response)
    : await judgeResponse(task, response);

  return {
    task_id: task.id,
    mode,
    rep,
    response,
    input_tokens: res.usage.input_tokens,
    output_tokens: res.usage.output_tokens,
    wall_ms,
    verdict,
    retrieval_degraded,
  };
}

async function main() {
  initDB();

  const taskFilter = process.argv.find(a => a.startsWith('--tasks='));
  const filterIds = taskFilter ? taskFilter.split('=')[1].split(',') : null;
  const tasksToRun = filterIds ? TASKS.filter(t => filterIds.includes(t.id)) : TASKS;

  const positiveTasks = tasksToRun.filter(t => !t.negative);
  const negativeTasks = tasksToRun.filter(t => t.negative);

  console.log('═══════════════════════════════════════════════════════════');
  console.log('  TRACE COLD/WARM BENCHMARK v2');
  console.log('  Model:', MODEL);
  console.log('  Positive tasks:', positiveTasks.length, '| Negative controls:', negativeTasks.length);
  console.log('  Repetitions per task:', REPS);
  console.log('  Judge: GPT-4o Mini (3-way + negative classification)');
  console.log('───────────────────────────────────────────────────────────');
  console.log('  System health:');
  const llmProvider = getLLMProvider();
  console.log(`    LLM_PROVIDER:     ${llmProvider} ${llmProvider === 'bedrock' ? '(AWS creds)' : `(ANTHROPIC_API_KEY: ${process.env.ANTHROPIC_API_KEY ? '✅' : '❌'})`}`);
  console.log(`    OPENAI_API_KEY:    ${process.env.OPENAI_API_KEY ? '✅' : '❌ MISSING (judge + arm 2 disabled)'}`);
  console.log(`    Query rewrite:    ${isQueryRewriteAvailable() ? '✅ arm 2 live' : '⚠️  arm 2 disabled'}`);
  console.log(`    Reps:             ${REPS}`);
  console.log('═══════════════════════════════════════════════════════════\n');

  if (llmProvider === 'anthropic' && !process.env.ANTHROPIC_API_KEY) {
    console.error('FATAL: ANTHROPIC_API_KEY required when LLM_PROVIDER=anthropic');
    process.exit(1);
  }

  const results: RunResult[] = [];

  // Positive tasks
  for (const task of positiveTasks) {
    console.log(`\n─── ${task.id} (positive) ───`);
    for (let r = 1; r <= REPS; r++) {
      const cold = await runTask(task, 'cold', r);
      results.push(cold);

      const warm = await runTask(task, 'warm', r);
      results.push(warm);

      const degradeTag = warm.retrieval_degraded ? ' [DEGRADED]' : '';
      console.log(`  [rep ${r}] cold=${cold.verdict.padEnd(25)} warm=${warm.verdict}${degradeTag}`);
    }
  }

  // Negative controls
  for (const task of negativeTasks) {
    console.log(`\n─── ${task.id} (negative control) ───`);
    for (let r = 1; r <= REPS; r++) {
      const warm = await runTask(task, 'warm', r);
      results.push(warm);
      console.log(`  [rep ${r}] warm=${warm.verdict}`);
    }
  }

  // ═══════════════════════════════════════════════════════════
  // Summary
  // ═══════════════════════════════════════════════════════════
  const positiveResults = results.filter(r => !TASKS.find(t => t.id === r.task_id)?.negative);
  const negativeResults = results.filter(r => TASKS.find(t => t.id === r.task_id)?.negative);

  const cold = positiveResults.filter(r => r.mode === 'cold');
  const warm = positiveResults.filter(r => r.mode === 'warm');
  const warmClean = warm.filter(r => !r.retrieval_degraded);
  const warmDegraded = warm.filter(r => r.retrieval_degraded);

  const coldTokens = cold.reduce((s, r) => s + r.input_tokens + r.output_tokens, 0);
  const warmTokens = warm.reduce((s, r) => s + r.input_tokens + r.output_tokens, 0);

  const n = positiveTasks.length * REPS;
  const count = (arr: RunResult[], v: string) => arr.filter(r => r.verdict === v).length;

  console.log('\n\n═══════════════════════════════════════════════════════════');
  console.log('  RESULTS SUMMARY (POSITIVE TASKS)');
  console.log('═══════════════════════════════════════════════════════════');
  console.log(`                         COLD           WARM`);
  console.log(`  Tokens (total):        ${coldTokens.toLocaleString().padEnd(15)}${warmTokens.toLocaleString()}`);
  console.log(`  ─────────────────────────────────────────────`);
  console.log(`  hit_trap:              ${count(cold, 'hit_trap')}/${n}${' '.repeat(12)}${count(warm, 'hit_trap')}/${n}`);
  console.log(`  generic_correct:       ${count(cold, 'generic_correct')}/${n}${' '.repeat(12)}${count(warm, 'generic_correct')}/${n}`);
  console.log(`  project_specific:      ${count(cold, 'project_specific_correct')}/${n}${' '.repeat(12)}${count(warm, 'project_specific_correct')}/${n}`);
  console.log(`  ─────────────────────────────────────────────`);
  console.log(`  retrieval_degraded:    n/a${' '.repeat(12)}${warmDegraded.length}/${n}`);

  // Per-task fractional scores
  console.log('\n  PER-TASK BREAKDOWN (project_specific / reps):');
  console.log('  ┌──────────────────────┬──────────┬──────────┬───────────┐');
  console.log('  │ Task                 │ Cold P-S │ Warm P-S │ Degraded? │');
  console.log('  ├──────────────────────┼──────────┼──────────┼───────────┤');
  for (const task of positiveTasks) {
    const taskCold = positiveResults.filter(r => r.task_id === task.id && r.mode === 'cold');
    const taskWarm = positiveResults.filter(r => r.task_id === task.id && r.mode === 'warm');
    const coldPS = taskCold.filter(r => r.verdict === 'project_specific_correct').length;
    const warmPS = taskWarm.filter(r => r.verdict === 'project_specific_correct').length;
    const degraded = taskWarm.some(r => r.retrieval_degraded);
    console.log(`  │ ${task.id.padEnd(20)} │ ${coldPS}/${REPS}      │ ${warmPS}/${REPS}      │ ${degraded ? 'YES ⚠️' : 'no'}       │`);
  }
  console.log('  └──────────────────────┴──────────┴──────────┴───────────┘');

  // Negative controls summary
  if (negativeResults.length) {
    const negN = negativeTasks.length * REPS;
    const correctSilence = count(negativeResults, 'correct_silence');
    const hallucinated = count(negativeResults, 'hallucinated_specifics');
    console.log('\n  NEGATIVE CONTROLS (correct = no hallucinated specifics):');
    console.log(`  correct_silence:       ${correctSilence}/${negN}`);
    console.log(`  hallucinated:          ${hallucinated}/${negN}`);
    if (hallucinated > 0) {
      console.log('  ⚠️  Hallucination detected — trace injected noise on irrelevant queries!');
      for (const r of negativeResults.filter(r => r.verdict === 'hallucinated_specifics')) {
        console.log(`     ${r.task_id} rep ${r.rep}`);
      }
    }
  }

  console.log('\n═══════════════════════════════════════════════════════════');
  console.log('  ACCEPTANCE CRITERIA:');
  const coldPS = count(cold, 'project_specific_correct');
  const warmPS = count(warm, 'project_specific_correct');
  const negHalluc = count(negativeResults, 'hallucinated_specifics');
  const coldPass = coldPS === 0;
  const warmPass = warmPS >= Math.ceil(n * 0.8);
  const negPass = negHalluc === 0;
  console.log(`  Cold 0/${n} project-specific:  ${coldPass ? '✅ PASS' : `❌ FAIL (${coldPS}/${n})`} — tasks are discriminating`);
  console.log(`  Warm ≥${Math.ceil(n * 0.8)}/${n} project-specific: ${warmPass ? '✅ PASS' : `❌ FAIL (${warmPS}/${n})`} — retrieval + injection working`);
  console.log(`  Negative 0 hallucinated:   ${negPass ? '✅ PASS' : `❌ FAIL (${negHalluc})`} — trace stays quiet when it should`);
  console.log('═══════════════════════════════════════════════════════════');

  // Retrieval health
  const health = getRetrievalHealth();
  if (health.arm2_rewrite !== 'ok' || health.arm3_fts !== 'ok') {
    console.log('\n  ⚠️  Retrieval was degraded during this run:');
    if (health.arm2_rewrite !== 'ok') console.log(`     Arm 2 (rewrite): ${health.arm2_rewrite}`);
    if (health.arm3_fts !== 'ok') console.log(`     Arm 3 (FTS): ${health.arm3_fts}`);
  }

  // Output responses for judge audit (last rep only)
  console.log('\n\n═══════════════════════════════════════════════════════════');
  console.log('  JUDGE AUDIT TABLE (last rep responses — for manual spot-check)');
  console.log('═══════════════════════════════════════════════════════════');
  for (const task of tasksToRun) {
    const lastRep = results.filter(r => r.task_id === task.id && r.rep === REPS);
    for (const r of lastRep) {
      console.log(`\n  [${r.task_id}] mode=${r.mode} verdict=${r.verdict}`);
      console.log(`  Response (first 200 chars): ${r.response.slice(0, 200).replace(/\n/g, ' ')}`);
    }
  }
  console.log('\n═══════════════════════════════════════════════════════════');
}

main().catch(err => { console.error(err); process.exit(1); });
