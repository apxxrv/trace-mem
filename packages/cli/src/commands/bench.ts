import * as fs from 'node:fs';
import * as path from 'node:path';
import chalk from 'chalk';
import {
  getBuiltinTasks,
  runBenchmark,
  type BenchmarkReport,
  type BenchmarkResult,
} from '../bench/runner.js';
import { runBenchmarkV2, formatReportV2, formatResultsJson } from '../bench/runner-v2.js';

export async function benchCommand(opts: { v2?: boolean; n?: string; seed?: string }): Promise<void> {
  if (opts.v2) {
    const N = Number(opts.n) || 30;
    const seed = Number(opts.seed) || 42;

    if (!process.env.OPENAI_API_KEY) {
      console.error(chalk.red('Error: OPENAI_API_KEY is not set.'));
      console.error('v2 benchmark now makes real LLM calls. Set OPENAI_API_KEY to run.');
      process.exit(1);
    }

    console.log(chalk.bold(`Running Trace benchmark v2 (${N} runs/cell, real LLM calls)...`));
    console.log(chalk.gray('This will make many API calls. Estimated time: ~2-5 min for N=5.\n'));

    const { cells } = await runBenchmarkV2(N, seed);
    const output = formatReportV2(N, seed, cells);
    console.log(output);

    const cwd = process.cwd();
    const runsDir = path.join(cwd, '.trace', 'runs');
    fs.mkdirSync(runsDir, { recursive: true });
    const results = formatResultsJson(N, seed, cells);
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filepath = path.join(runsDir, `bench_v2_${timestamp}.json`);
    fs.writeFileSync(filepath, JSON.stringify(results, null, 2));
    console.log(`\nResults saved to ${path.relative(cwd, filepath)}`);
    return;
  }

  // v1: real LLM benchmark
  if (!process.env.OPENAI_API_KEY) {
    console.error(chalk.red('Error: OPENAI_API_KEY is not set.'));
    console.error('Set it in your environment to run the benchmark.');
    console.error('Or use --v2 for the statistical simulation (no API key needed).');
    process.exit(1);
  }

  const tasks = getBuiltinTasks();
  const conditions = 4;
  const totalRuns = tasks.length * conditions;

  console.log(
    chalk.bold(
      `Running Trace benchmark (${tasks.length} tasks × ${conditions} conditions = ${totalRuns} runs)...`,
    ),
  );
  console.log('');

  const model = 'gpt-4o-mini';
  const report = await runBenchmark(tasks, model);

  printSummaryTable(report);
  console.log('');
  printTaskBreakdown(report);

  saveReport(report);
}

// ---------------------------------------------------------------------------
// Output formatting
// ---------------------------------------------------------------------------

function printSummaryTable(report: BenchmarkReport): void {
  const line = '─'.repeat(57);

  console.log(chalk.bold('Benchmark Results:'));
  console.log(line);
  console.log(
    padRight('Condition', 24) + '| ' + padRight('Adherence Rate', 16) + '| Violations',
  );
  console.log(line);

  for (const s of report.summary) {
    const pct = `${Math.round(s.adherence_rate * 100)}%`;
    const violations = `${s.total_violations}/${s.total_rules_checked}`;
    console.log(
      padRight(s.condition, 24) +
        '| ' +
        padRight(colorAdherence(pct, s.adherence_rate), 16) +
        '| ' +
        violations,
    );
  }

  console.log(line);
}

function printTaskBreakdown(report: BenchmarkReport): void {
  console.log(chalk.bold('Per-task breakdown:'));
  console.log('');

  for (const task of report.tasks) {
    console.log(chalk.bold(`  ${task.title}`) + chalk.gray(` (${task.id})`));

    const taskResults = report.results.filter((r) => r.task_id === task.id);
    for (const result of taskResults) {
      const status =
        result.violations_found === 0
          ? chalk.green('✓')
          : chalk.red(`✗ ${result.violations_found} violation(s)`);

      console.log(`    ${padRight(result.condition, 18)} ${status}`);

      if (result.rules_violated.length > 0) {
        for (const violated of result.rules_violated) {
          console.log(chalk.red(`      - ${violated}`));
        }
      }
    }
    console.log('');
  }
}

// ---------------------------------------------------------------------------
// Save results
// ---------------------------------------------------------------------------

function saveReport(report: BenchmarkReport): void {
  const cwd = process.cwd();
  const runsDir = path.join(cwd, '.trace', 'runs');

  fs.mkdirSync(runsDir, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `bench_${timestamp}.json`;
  const filepath = path.join(runsDir, filename);

  fs.writeFileSync(filepath, JSON.stringify(report, null, 2));
  console.log(chalk.gray(`Results saved to ${path.relative(cwd, filepath)}`));
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function padRight(str: string, len: number): string {
  // Strip ANSI for length calculation
  const stripped = str.replace(/\[[0-9;]*m/g, '');
  if (stripped.length >= len) return str;
  return str + ' '.repeat(len - stripped.length);
}

function colorAdherence(pct: string, rate: number): string {
  if (rate >= 0.8) return chalk.green(pct);
  if (rate >= 0.6) return chalk.yellow(pct);
  return chalk.red(pct);
}
