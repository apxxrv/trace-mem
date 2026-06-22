import * as fs from 'node:fs';
import * as path from 'node:path';
import chalk from 'chalk';
import { getDb, listRecentCheckRuns, runMigrations } from '../db/index.js';

function getTracePath(): string {
  const tracePath = path.join(process.cwd(), '.trace');
  if (!fs.existsSync(tracePath)) {
    console.error('Not a trace project. Run "trace init" first.');
    process.exit(1);
  }
  return tracePath;
}

export async function runsRecentCommand(opts: { limit?: string; json?: boolean }): Promise<void> {
  const tracePath = getTracePath();
  const db = await getDb(tracePath);
  runMigrations(db);

  const limit = Number(opts.limit ?? '10') || 10;
  const runs = listRecentCheckRuns(db, limit);

  if (opts.json) {
    console.log(JSON.stringify({
      runs: runs.map(({ checkRun, violations }) => ({
        ...checkRun,
        violations,
      })),
    }, null, 2));
    db.close();
    return;
  }

  if (runs.length === 0) {
    console.log('No check runs recorded yet. Run: trace review HEAD~1');
    db.close();
    return;
  }

  console.log(`${chalk.bold('Recent Check Runs')} (${runs.length})\n`);

  for (const { checkRun, violations } of runs) {
    const completed = checkRun.completed_at ?? checkRun.started_at;
    console.log(`${chalk.cyan(checkRun.id)}  ${completed}`);
    console.log(`  Ref:          ${checkRun.base_ref} -> ${checkRun.head_ref}`);
    console.log(`  Diff hash:    ${checkRun.diff_hash}`);
    console.log(`  Rules run:    ${checkRun.total_rules_run}/${checkRun.total_rules_considered}`);
    console.log(`  Violations:   ${checkRun.total_violations}`);

    if (violations.length > 0) {
      console.log(`  ${chalk.bold('Violation IDs:')}`);
      for (const violation of violations) {
        const line =
          violation.line_start === null
            ? ''
            : violation.line_end !== null && violation.line_end !== violation.line_start
              ? `:${violation.line_start}-${violation.line_end}`
              : `:${violation.line_start}`;
        console.log(
          `    ${chalk.cyan(violation.id)} ${formatStatus(violation.status)} ${violation.rule_id} ${violation.file_path}${line}`,
        );
      }
    }

    console.log('');
  }

  db.close();
}

function formatStatus(status: string): string {
  switch (status) {
    case 'fixed':
    case 'useful':
      return chalk.green(status);
    case 'false_positive':
    case 'stale':
      return chalk.yellow(status);
    case 'ignored':
    case 'overridden':
      return chalk.gray(status);
    default:
      return status;
  }
}
