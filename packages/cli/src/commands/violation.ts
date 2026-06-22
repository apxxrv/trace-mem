import * as fs from 'node:fs';
import * as path from 'node:path';
import chalk from 'chalk';
import { getDb, getViolationDetail, runMigrations } from '../db/index.js';

function getTracePath(): string {
  const tracePath = path.join(process.cwd(), '.trace');
  if (!fs.existsSync(tracePath)) {
    console.error('Not a trace project. Run "trace init" first.');
    process.exit(1);
  }
  return tracePath;
}

export async function violationViewCommand(id: string, opts: { json?: boolean } = {}): Promise<void> {
  const tracePath = getTracePath();
  const db = await getDb(tracePath);
  runMigrations(db);

  const detail = getViolationDetail(db, id);
  if (!detail) {
    console.error(`Violation not found: ${id}`);
    db.close();
    process.exit(1);
  }

  const { violation, rule, checkRun, repairAttempts, feedbackSignals } = detail;

  if (opts.json) {
    console.log(JSON.stringify({
      violation,
      rule,
      check_run: checkRun,
      repair_attempts: repairAttempts,
      feedback_signals: feedbackSignals,
    }, null, 2));
    db.close();
    return;
  }

  console.log(`${chalk.bold('Violation')} ${chalk.cyan(violation.id)}\n`);
  console.log(`  Status:       ${formatStatus(violation.status)}`);
  console.log(`  Rule:         ${rule ? `${rule.title} (${rule.id})` : violation.rule_id}`);
  console.log(`  Severity:     ${violation.severity}`);
  console.log(`  File:         ${violation.file_path}`);
  console.log(`  Line:         ${formatLine(violation.line_start, violation.line_end)}`);
  console.log(`  Confidence:   ${violation.confidence}`);
  console.log(`  Created:      ${violation.created_at}`);
  console.log('');
  console.log(`  ${chalk.bold('Reason:')}`);
  console.log(`    ${violation.explanation}`);

  if (violation.suggested_fix) {
    console.log('');
    console.log(`  ${chalk.bold('Suggested fix:')}`);
    console.log(`    ${violation.suggested_fix}`);
  }

  if (checkRun) {
    console.log('');
    console.log(`  ${chalk.bold('Check run:')}`);
    console.log(`    ID:          ${checkRun.id}`);
    console.log(`    Base ref:    ${checkRun.base_ref}`);
    console.log(`    Head ref:    ${checkRun.head_ref}`);
    console.log(`    Diff hash:   ${checkRun.diff_hash}`);
    console.log(`    Rules run:   ${checkRun.total_rules_run}/${checkRun.total_rules_considered}`);
    console.log(`    Violations:  ${checkRun.total_violations}`);
    console.log(`    Completed:   ${checkRun.completed_at ?? 'not completed'}`);
  }

  console.log('');
  console.log(`  ${chalk.bold('Repair attempts:')} ${repairAttempts.length}`);
  for (const attempt of repairAttempts) {
    console.log(`    ${attempt.id} ${attempt.success ? chalk.green('success') : chalk.red('failed')} ${attempt.model} ${attempt.created_at}`);
  }

  console.log('');
  console.log(`  ${chalk.bold('Feedback signals:')} ${feedbackSignals.length}`);
  for (const signal of feedbackSignals) {
    const note = signal.note ? ` — ${signal.note}` : '';
    console.log(`    ${signal.id} ${signal.signal} ${signal.created_at}${note}`);
  }

  db.close();
}

function formatLine(start: number | null, end: number | null): string {
  if (start === null) return 'unknown';
  if (end !== null && end !== start) return `${start}-${end}`;
  return String(start);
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
