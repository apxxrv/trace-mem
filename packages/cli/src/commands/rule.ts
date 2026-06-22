import * as fs from 'node:fs';
import * as path from 'node:path';
import chalk from 'chalk';
import { getDb, listRules, getRuleById, saveDb } from '../db/index.js';
import { ruleAdd } from './rule-add.js';

function getTracePath(): string {
  const tracePath = path.join(process.cwd(), '.trace');
  if (!fs.existsSync(tracePath)) {
    console.error('Not a trace project. Run "trace init" first.');
    process.exit(1);
  }
  return tracePath;
}

export async function ruleAddCommand(): Promise<void> {
  await ruleAdd();
}

export async function ruleListCommand(opts: { category?: string; all?: boolean }): Promise<void> {
  const tracePath = getTracePath();
  const db = await getDb(tracePath);

  const activeFilter = opts.all ? undefined : true;
  const rules = listRules(db, { category: opts.category, active: activeFilter });

  if (rules.length === 0) {
    console.log('No rules found.');
    db.close();
    return;
  }

  console.log(`${chalk.bold('Rules')} (${rules.length})\n`);
  for (const rule of rules) {
    const status = rule.active ? chalk.green('active') : chalk.gray('inactive');
    const severity = rule.severity === 'block' ? chalk.red(rule.severity) : chalk.yellow(rule.severity);
    console.log(`  ${chalk.cyan(rule.id)}  ${rule.title}`);
    console.log(`    ${status} | ${severity} | ${rule.category}`);
    console.log('');
  }

  db.close();
}

export async function ruleViewCommand(id: string): Promise<void> {
  const tracePath = getTracePath();
  const db = await getDb(tracePath);

  const rule = getRuleById(db, id);
  if (!rule) {
    console.error(`Rule not found: ${id}`);
    db.close();
    process.exit(1);
  }

  console.log(`${chalk.bold(rule.title)} (${chalk.cyan(rule.id)})\n`);
  console.log(`  Statement:    ${rule.statement}`);
  console.log(`  Category:     ${rule.category}`);
  console.log(`  Severity:     ${rule.severity}`);
  console.log(`  Enforcement:  ${rule.enforcement_mode}`);
  console.log(`  Check type:   ${rule.check_type}`);
  console.log(`  Active:       ${rule.active ? 'yes' : 'no'}`);
  console.log(`  Version:      ${rule.current_version}`);
  console.log(`  Created:      ${rule.created_at}`);

  if (rule.scopes.length > 0) {
    console.log(`\n  ${chalk.bold('Scopes:')}`);
    for (const scope of rule.scopes) {
      console.log(`    ${scope.scope_type}: ${scope.pattern}${scope.description ? ` (${scope.description})` : ''}`);
    }
  }

  if (rule.source) {
    console.log(`\n  ${chalk.bold('Source:')}`);
    console.log(`    Type:       ${rule.source.source_type}`);
    console.log(`    Rationale:  ${rule.source.rationale}`);
    if (rule.source.author) console.log(`    Author:     ${rule.source.author}`);
    if (rule.source.good_example) console.log(`    Good example: ${rule.source.good_example}`);
    if (rule.source.bad_example) console.log(`    Bad example:  ${rule.source.bad_example}`);
  }

  db.close();
}
