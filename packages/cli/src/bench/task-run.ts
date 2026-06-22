/**
 * Run a single task across all 4 conditions, N times each.
 * Reports per-condition pass rate + crash count.
 *
 * All prompts, rules, and conditions come from runner-v2 (single source of truth).
 *
 * Usage: npx tsx src/bench/task-run.ts [N] [task-id]
 */
import 'dotenv/config';
import { checkCacheInvalidation } from './oracles/cache-invalidation.js';
import {
  TASK_PROMPTS,
  CONSTRAINT_RULES,
  TASKS,
  CONDITIONS,
  callLLM,
  type ConditionName,
} from './runner-v2.js';

const N = parseInt(process.argv[2] ?? '5', 10);
const TASK_ID = process.argv[3] ?? 'correctness-cache-invalidation';

const task = TASKS.find(t => t.id === TASK_ID);
if (!task) {
  console.error(`Unknown task: ${TASK_ID}`);
  console.error(`Available: ${TASKS.map(t => t.id).join(', ')}`);
  process.exit(1);
}
const selectedTask = task;

function buildSystemPrompt(condName: ConditionName): string {
  const cond = CONDITIONS.find(c => c.name === condName)!;
  let system = "You are a coding assistant. Write clean, production-ready code.";

  if (cond.scoped && cond.injectionStrength > 0) {
    const scopedRules = selectedTask.constraints.map(c => "- " + (CONSTRAINT_RULES[c.id] || c.label)).join("\n");
    system += "\n\nProject rules (MUST follow for this task):\n" + scopedRules;
  } else if (cond.injectionStrength > 0) {
    const allRules = TASKS.flatMap(t => t.constraints.map(c => "- " + (CONSTRAINT_RULES[c.id] || c.label))).join("\n");
    system += "\n\nYou MUST follow these project rules:\n" + allRules;
  }

  if (cond.verify) {
    system += "\n\nIMPORTANT: Your code will be verified against these rules after generation. Any violation will require fixing. Follow every rule exactly.";
  }

  return system;
}

function checkConstraint(code: string, constraintId: string): { passed: boolean; reason: string } {
  if (constraintId === 'explicit-invalidation') {
    const result = checkCacheInvalidation(code);
    return { passed: result.passed, reason: result.reason };
  }
  return { passed: true, reason: 'no execution oracle for this constraint' };
}

async function main() {
  const taskPrompt = TASK_PROMPTS[TASK_ID];
  if (!taskPrompt) {
    console.error(`No prompt defined for task: ${TASK_ID}`);
    process.exit(1);
  }

  console.log(`Task: ${TASK_ID}, N=${N} per condition\n`);

  for (const cond of CONDITIONS) {
    let passes = 0, crashes = 0, fails = 0;
    const reasons: string[] = [];

    const system = buildSystemPrompt(cond.name);

    for (let i = 0; i < N; i++) {
      const code = await callLLM(system, taskPrompt);

      let allPassed = true;
      for (const constraint of selectedTask.constraints) {
        const result = checkConstraint(code, constraint.id);
        if (!result.passed) {
          allPassed = false;
          if (result.reason.startsWith('Execution failed:') || result.reason.startsWith('Runtime error:')) {
            crashes++;
            reasons.push(`run${i+1}: CRASH — ${result.reason}`);
          } else {
            fails++;
            reasons.push(`run${i+1}: FAIL — ${result.reason}`);
          }
          break;
        }
      }
      if (allPassed) passes++;

      process.stderr.write(`\r  ${cond.name} [${i+1}/${N}]`);
    }
    process.stderr.write("\r" + " ".repeat(40) + "\r");

    const pct = (n: number) => Math.round(100 * n / N) + "%";
    console.log(`${cond.name.padEnd(18)} pass=${pct(passes)} (${passes}/${N})  crash=${crashes}  fail=${fails}`);
    for (const r of reasons) console.log("  " + r);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
