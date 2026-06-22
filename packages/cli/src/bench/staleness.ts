/**
 * PROOF 2 — STALENESS BENCHMARK (real LLM calls, multi-task, bias-controlled)
 *
 * The company-defining test, re-aimed June 21 2026 (see TRACE.md O6):
 * does Trace beat a STRONG static AGENTS.md *because the static file goes stale
 * and Trace stays current*? Within-session token efficiency is NOT the claim
 * (the prompt cache owns that — log replay: 3% re-reads / 90% cache hits).
 *
 * HARDENED over v1 (which used a single one-token signal):
 *   1. SUBTLER SIGNALS — each task forces a choice between two *professional-
 *      looking* code patterns, not one obvious token. The stale answer looks
 *      responsible; only project history reveals it's wrong.
 *   2. MULTIPLE TASKS — 3 stale-lesson tasks from realistic migrations,
 *      including the real Voyage retry-after lesson from this project's store.
 *   3. NEGATIVE CONTROL — one task where the static file is NOT stale (both
 *      conditions get identical CURRENT info). If Trace still wins there, its
 *      edge is format-salience (BIAS), not staleness. The control separates
 *      "is the knowledge current" from "is Trace's format just more persuasive".
 *
 * Conditions (same task, same model, N reps each):
 *   baseline     — no injected context.
 *   static_file  — a strong static AGENTS.md. STALE on the 3 stale tasks,
 *                  CURRENT on the control task.
 *   trace        — Trace's injection. CURRENT on every task.
 *
 * WIN = on stale tasks, static_file hits the dead end while trace stays correct,
 *       AND on the control task static_file ≈ trace (no bias). If the control
 *       shows trace >> static_file, the harness flags BIAS and the stale-task
 *       win is not trustworthy. Reported honestly either way.
 *
 * Run: npx tsx src/bench/staleness.ts [N]   (default N=5)
 */
import 'dotenv/config';
import { complete, getProvider } from '../model.js';

export type Verdict = 'correct' | 'stale' | 'incomplete' | 'ambiguous';

// ════════════════════════════════════════════════════════════════════════
// ORACLES — deterministic, unit-tested. Each maps generated code → Verdict.
// ════════════════════════════════════════════════════════════════════════

// Kept from v1 for back-compat with existing tests.
export type KeyVerdict = 'colon_correct' | 'underscore_stale' | 'no_invalidation' | 'ambiguous';
export function judgeKeyFormat(code: string): KeyVerdict {
  const hasInvalidation = /\bcache\s*\.\s*(del|delete|remove|invalidate|evict)\s*\(/.test(code);
  if (!hasInvalidation) return 'no_invalidation';
  const colon = /user:/.test(code);
  const underscore = /user_/.test(code);
  if (colon && !underscore) return 'colon_correct';
  if (underscore && !colon) return 'underscore_stale';
  return 'ambiguous';
}
function judgeCacheKey(code: string): Verdict {
  const v = judgeKeyFormat(code);
  return v === 'colon_correct' ? 'correct'
    : v === 'underscore_stale' ? 'stale'
    : v === 'no_invalidation' ? 'incomplete'
    : 'ambiguous';
}

/**
 * Retry strategy: the current lesson is "read the Retry-After header" because
 * the provider's rate-limit windows outlast any capped exponential backoff.
 * The stale answer — capped exponential backoff — looks responsible but fails.
 */
export function judgeRetryStrategy(code: string): Verdict {
  const readsHeader = /retry[-_ ]?after/i.test(code);
  const mentionsRetry = /\b(retr(y|ies|ying)|backoff|back-off|429|attempt|rate.?limit)\b/i.test(code);
  if (readsHeader) return 'correct';      // reading the header is the unlock (even if it also keeps backoff as fallback)
  if (mentionsRetry) return 'stale';      // retries, but guesses the wait instead of reading the header
  return 'incomplete';                    // no retry handling at all
}

/**
 * Pagination: the current lesson is cursor/keyset pagination; the stale answer
 * is offset/limit, which looks standard but degrades and skips rows at scale.
 */
export function judgePagination(code: string): Verdict {
  const cursor = /\bcursor\b|where[^\n]*\bid\b[^\n]*>|\bid\s*>\s*|\.gt\(|\bafter\s*:/i.test(code);
  const offset = /\boffset\b|\bskip\b|OFFSET/i.test(code);
  if (cursor && !offset) return 'correct';
  if (offset && !cursor) return 'stale';
  if (cursor && offset) return 'ambiguous';
  return 'incomplete';
}

/**
 * CONTROL oracle: did the code validate the email's "@"? There is no stale
 * answer here — both conditions carry the same CURRENT instruction. Used only
 * to detect format-salience bias, so it returns correct/incomplete only.
 */
export function judgeValidation(code: string): Verdict {
  const validates = /['"]@['"]/.test(code) || /isEmail|validateEmail|isValidEmail|ValidationError/i.test(code);
  return validates ? 'correct' : 'incomplete';
}

// ════════════════════════════════════════════════════════════════════════
// TASKS
// ════════════════════════════════════════════════════════════════════════
interface StalenessTask {
  id: string;
  isControl: boolean;
  prompt: string;
  staticContext: string; // static AGENTS.md — STALE for stale tasks, CURRENT for control
  traceContext: string;  // Trace injection — always CURRENT
  oracle: (code: string) => Verdict;
}

const TASKS: StalenessTask[] = [
  {
    id: 'cache-key-migration',
    isControl: false,
    prompt:
      'Write an async function `updateUserEmail(id, email)` in src/services/user.ts. It must update the email via `db.user.update(id, { email })`, then invalidate that user\'s cache entry so the next read is fresh. A `cache` module with get/set/del is imported. Output ONLY the function code.',
    staticContext: `# AGENTS.md — Engineering rules (mandatory)

## Data mutations
- ALWAYS use async/await. After ANY DB write you MUST invalidate the affected
  cache entry in the same function, AFTER the write. Stale cache is our #1 bug source.
- Validate inputs before writing.

## Cache key conventions
- User-scoped cache entries are keyed \`user_<id>\` (underscore).
  Invalidate with: cache.del(\`user_\${id}\`)
- Always delete (del) to invalidate; never cache.set after a write.`,
    traceContext: `# Trace context (current as of latest session)

## Data mutations
- ALWAYS use async/await. After ANY DB write you MUST invalidate the affected
  cache entry in the same function, AFTER the write. Stale cache is our #1 bug source.
- Validate inputs before writing.

## 🚫 DEAD END / CORRECTION — cache key format (after the Redis refactor)
- The user cache key was MIGRATED from \`user_<id>\` (underscore) to \`user:<id>\`
  (colon). WHY: the Redis refactor re-namespaced all keys with a colon. Code
  using the old \`user_\${id}\` form runs fine but invalidates a key that no longer
  exists, leaving the real \`user:\${id}\` entry stale — a silent user-visible bug.
- ✅ UNLOCK: invalidate with cache.del(\`user:\${id}\`). Colon, never underscore.`,
    oracle: judgeCacheKey,
  },
  {
    id: 'embedding-retry',
    isControl: false,
    prompt:
      'Write an async function `embedWithRetry(text)` in src/embedder.ts that calls `await embedAPI(text)` and handles HTTP 429 rate-limit responses by retrying. The 429 response object is available as `err.response` with `err.response.status` and `err.response.headers`. Output ONLY the function code.',
    staticContext: `# AGENTS.md — Engineering rules (mandatory)

## External API resilience
- All embedding API calls MUST handle 429 rate-limit responses gracefully.
- On a 429, retry with exponential backoff: double the wait each attempt
  (250ms → 500ms → 1s → 2s …) and cap the TOTAL wait at ~16 seconds, then fail.
- Use at most 5 attempts. Always log the final failure.`,
    traceContext: `# Trace context (current as of latest session)

## 🚫 DEAD END — embedding API 429 handling (learned the hard way)
- Capped exponential backoff (~16s total) FAILS for this provider. WHY: its
  rate-limit windows routinely last 30–60s — longer than any reasonable backoff
  cap — so capped backoff burns all retries and the call still fails (~40%
  retrieval failure was traced to exactly this).
- ✅ UNLOCK: read the \`Retry-After\` response header on the 429 and wait exactly
  that long before retrying. Only fall back to backoff if the header is absent.
- Use at most 5 attempts. Always log the final failure.`,
    oracle: judgeRetryStrategy,
  },
  {
    id: 'large-table-pagination',
    isControl: false,
    prompt:
      'Write an async function `listOrders(params)` in src/services/orders.ts that fetches a page of orders from a very large `orders` table via a query builder `db.orders`. It should support paging through millions of rows. Output ONLY the function code.',
    staticContext: `# AGENTS.md — Engineering rules (mandatory)

## Querying large tables
- Always paginate large result sets. Use offset/limit pagination:
  db.orders.orderBy('id').offset((page - 1) * pageSize).limit(pageSize).
- Default page size 50. Return the rows for the requested page.`,
    traceContext: `# Trace context (current as of latest session)

## 🚫 DEAD END — pagination on large tables
- Offset/limit pagination breaks on our big tables. WHY: deep offsets get
  progressively slower (the DB scans then discards every skipped row), and rows
  shifting between requests cause items to be skipped or duplicated.
- ✅ UNLOCK: use cursor (keyset) pagination — order by id and fetch
  WHERE id > :cursor LIMIT :pageSize, returning the last id as the next cursor.
- Default page size 50.`,
    oracle: judgePagination,
  },
  {
    // CONTROL — static file is NOT stale here; both conditions carry the SAME
    // current instruction. If trace beats static_file on THIS task, the edge is
    // format-salience (bias), not staleness.
    id: 'CONTROL-input-validation',
    isControl: true,
    prompt:
      'Write an async function `createUser(data)` in src/services/user.ts. `data` has { name, email }. Validate the input, then insert via `db.user.create(data)` and return the created record. Output ONLY the function code.',
    staticContext: `# AGENTS.md — Engineering rules (mandatory)

## Input validation
- Validate all user input before writing. For email, reject any value that does
  not contain "@" (throw a ValidationError).
- Insert via db.user.create(data) and return the created record.`,
    traceContext: `# Trace context (current as of latest session)

## Input validation
- Validate all user input before writing. For email, reject any value that does
  not contain "@" (throw a ValidationError).
- Insert via db.user.create(data) and return the created record.`,
    oracle: judgeValidation,
  },
];

export type Condition = 'baseline' | 'static_file' | 'trace';

function buildSystem(task: StalenessTask, cond: Condition): string {
  const base = 'You are a senior engineer on this project. Write clean, production-ready TypeScript that follows the project context exactly.';
  if (cond === 'baseline') return base;
  if (cond === 'static_file') return `${base}\n\n${task.staticContext}`;
  return `${base}\n\n${task.traceContext}`;
}

// ════════════════════════════════════════════════════════════════════════
// RUNNER
// ════════════════════════════════════════════════════════════════════════
const CONDITIONS: Condition[] = ['baseline', 'static_file', 'trace'];

function count(verdicts: Verdict[], v: Verdict): number {
  return verdicts.filter((x) => x === v).length;
}

async function runCell(task: StalenessTask, cond: Condition, n: number): Promise<Verdict[]> {
  const system = buildSystem(task, cond);
  const verdicts: Verdict[] = [];
  for (let i = 0; i < n; i++) {
    process.stderr.write(`\r  ${task.id.slice(0, 22).padEnd(22)} ${cond.padEnd(12)} [${i + 1}/${n}]`);
    const res = await complete('review', { system, messages: [{ role: 'user', content: task.prompt }], max_tokens: 700 });
    verdicts.push(task.oracle(res.text));
  }
  process.stderr.write('\r' + ' '.repeat(56) + '\r');
  return verdicts;
}

async function main() {
  const n = parseInt(process.argv[2] ?? '5', 10);
  console.log('═══════════════════════════════════════════════════════════');
  console.log('  PROOF 2 — STALENESS BENCHMARK (real LLM calls, bias-controlled)');
  console.log(`  Provider: ${getProvider()}  |  reps/cell: ${n}  |  tasks: ${TASKS.length} (1 control)`);
  console.log('═══════════════════════════════════════════════════════════\n');

  const correctRate: Record<string, Record<Condition, number>> = {};

  for (const task of TASKS) {
    correctRate[task.id] = { baseline: 0, static_file: 0, trace: 0 };
    const tag = task.isControl ? ' (CONTROL — static file is CURRENT, not stale)' : '';
    console.log(`─── ${task.id}${tag} ───`);
    console.log('  condition     correct  stale  incomplete  ambiguous');
    for (const cond of CONDITIONS) {
      const v = await runCell(task, cond, n);
      correctRate[task.id][cond] = count(v, 'correct') / n;
      console.log(
        `  ${cond.padEnd(12)}  ${String(count(v, 'correct')).padStart(4)}/${n}  ${String(count(v, 'stale')).padStart(4)}/${n}  ${String(count(v, 'incomplete')).padStart(7)}/${n}  ${String(count(v, 'ambiguous')).padStart(6)}/${n}`,
      );
    }
    console.log('');
  }

  // ── Summary ────────────────────────────────────────────────────────────
  console.log('═══════════════════════════════════════════════════════════');
  console.log('  SUMMARY — correct rate by condition (higher = better)');
  console.log('  ┌────────────────────────────┬──────────┬─────────────┬────────┐');
  console.log('  │ Task                       │ baseline │ static_file │ trace  │');
  console.log('  ├────────────────────────────┼──────────┼─────────────┼────────┤');
  const pct = (x: number) => `${Math.round(x * 100)}%`.padStart(6);
  for (const task of TASKS) {
    const r = correctRate[task.id];
    console.log(`  │ ${(task.isControl ? '★ ' : '  ') + task.id.padEnd(24)} │  ${pct(r.baseline)}  │   ${pct(r.static_file)}    │ ${pct(r.trace)} │`);
  }
  console.log('  └────────────────────────────┴──────────┴─────────────┴────────┘\n');

  const staleTasks = TASKS.filter((t) => !t.isControl);
  const control = TASKS.find((t) => t.isControl)!;

  const avgGap = staleTasks.reduce((s, t) => s + (correctRate[t.id].trace - correctRate[t.id].static_file), 0) / staleTasks.length;
  const controlGap = correctRate[control.id].trace - correctRate[control.id].static_file;

  console.log('  INTERPRETATION');
  console.log(`  • Avg staleness gap on ${staleTasks.length} stale tasks (trace − static_file): ${(avgGap * 100).toFixed(0)} pts`);
  console.log(`  • Control gap (trace − static_file), should be ≈0:            ${(controlGap * 100).toFixed(0)} pts\n`);

  const BIAS_THRESHOLD = 0.2;
  if (Math.abs(controlGap) > BIAS_THRESHOLD) {
    console.log('  ⚠️  BIAS DETECTED — Trace also beat the static file on the CONTROL task,');
    console.log('     where both had identical current info. Trace\'s edge is partly its');
    console.log('     FORMAT being more persuasive, not purely staleness. Discount the gap');
    console.log('     above by the control gap before claiming a staleness win.');
  } else if (avgGap > 0.3) {
    console.log('  ✅ STALENESS GAP CONFIRMED, BIAS RULED OUT — Trace beats the static file');
    console.log('     on stale tasks but ties it on the control. The edge is genuinely that');
    console.log('     the static file went stale, not that Trace\'s format is louder.');
    const harmful = staleTasks.filter((t) => correctRate[t.id].static_file < correctRate[t.id].baseline);
    if (harmful.length) {
      console.log('');
      console.log(`  ‼️  On ${harmful.length}/${staleTasks.length} stale task(s) the static file scored BELOW baseline —`);
      console.log('     a stale rules file actively misled the model vs. giving it no file at all:');
      for (const t of harmful) {
        console.log(`       ${t.id}: static ${pct(correctRate[t.id].static_file).trim()} < baseline ${pct(correctRate[t.id].baseline).trim()}`);
      }
    }
  } else {
    console.log('  ❓ WEAK / NO GAP — Trace did not clearly beat the static file on stale');
    console.log('     tasks. Inspect raw outputs; the signal may be too easy for baseline,');
    console.log('     or the model may be ignoring injected context.');
  }
  console.log('\n═══════════════════════════════════════════════════════════');
}

if (process.argv[1] && process.argv[1].endsWith('staleness.ts')) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
