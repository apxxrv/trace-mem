import * as fs from 'node:fs';
import * as path from 'node:path';
import chalk from 'chalk';
import { getActiveRules, getDb, runMigrations } from '../db/index.js';
import { getChangedFiles } from '../diff/parser.js';
import { matchRulesToFiles, type RuleWithScopes } from '../diff/scope-matcher.js';
import type { RuleSource } from '../types.js';

function getTracePath(): string {
  const tracePath = path.join(process.cwd(), '.trace');
  if (!fs.existsSync(tracePath)) {
    console.error('Not a trace project. Run "trace init" first.');
    process.exit(1);
  }
  return tracePath;
}

export async function rulesRelevantCommand(opts: { diff?: string }): Promise<void> {
  const ref = opts.diff;
  if (!ref) {
    console.error('Missing required --diff <ref>. Example: trace rules relevant --diff HEAD~1');
    process.exit(1);
  }

  const tracePath = getTracePath();
  const db = await getDb(tracePath);
  runMigrations(db);
  const activeRules = getActiveRules(db);
  db.close();

  if (activeRules.length === 0) {
    console.log('No active rules. Add rules with: trace rule add');
    return;
  }

  const changedFiles = await getChangedFiles(ref);
  if (changedFiles.length === 0) {
    console.log('No changed files in this diff.');
    return;
  }

  const filePaths = changedFiles.map((file) => file.path);
  const rulesWithScopes: RuleWithScopes[] = activeRules.map((rule) => ({
    id: rule.id,
    title: rule.title,
    statement: rule.statement,
    category: rule.category,
    severity: rule.severity,
    enforcement_mode: rule.enforcement_mode,
    check_type: rule.check_type,
    check_spec: rule.check_spec,
    scopes: rule.scopes,
    source: rule.source,
  }));
  const matched = matchRulesToFiles(filePaths, rulesWithScopes);

  console.log(`Trace found ${chalk.bold(String(changedFiles.length))} changed files for ${chalk.cyan(ref)}.`);
  console.log(`${chalk.bold(String(matched.length))} relevant rules found.\n`);

  console.log(chalk.bold('Changed files:'));
  for (const file of changedFiles) {
    console.log(`  ${file.status.padEnd(8)} ${chalk.cyan(file.path)}`);
  }

  if (matched.length === 0) {
    console.log(chalk.green('\nNo active rules match this diff.'));
    return;
  }

  console.log('');
  console.log(chalk.bold('Relevant rules:'));

  for (const { rule, matched_files, matched_scopes } of matched) {
    console.log(`  ${formatSeverity(rule.severity)} ${chalk.cyan(rule.id)} ${chalk.bold(rule.title)}`);
    console.log(`    Category:    ${rule.category}`);
    console.log(`    Check:       ${rule.check_type}${rule.check_spec ? ' + deterministic spec' : ''}`);
    console.log(`    Files:       ${matched_files.join(', ')}`);
    console.log(`    Scope match: ${matched_scopes.join(', ')}`);
    console.log(`    Why:         ${getRuleRationale(rule)}`);
    console.log('');
  }
}

function getRuleRationale(rule: RuleWithScopes): string {
  const source = rule.source as RuleSource | null | undefined;
  return source?.rationale ?? rule.statement;
}

function formatSeverity(severity: string): string {
  switch (severity) {
    case 'block': return chalk.red('[BLOCK]');
    case 'warn': return chalk.yellow('[WARN]');
    case 'info': return chalk.blue('[INFO]');
    case 'require_approval': return chalk.magenta('[APPROVAL]');
    case 'audit_only': return chalk.gray('[AUDIT]');
    default: return `[${severity.toUpperCase()}]`;
  }
}
