import * as fs from 'node:fs';
import * as path from 'node:path';
import Enquirer from 'enquirer';
import chalk from 'chalk';
import { getDb, insertRule, generateRuleId, saveDb } from '../db/index.js';
import type { RuleCategory, RuleSeverity, EnforcementMode, CheckType, RuleScope, RuleSource } from '../types.js';

const enquirer = new Enquirer();

export async function ruleAdd(): Promise<void> {
  const tracePath = path.join(process.cwd(), '.trace');
  if (!fs.existsSync(tracePath)) {
    console.error('Not a trace project. Run "trace init" first.');
    process.exit(1);
  }

  const { title } = await enquirer.prompt<{ title: string }>({
    type: 'input',
    name: 'title',
    message: 'Rule title',
    validate: (v: string) => v.trim().length > 0 || 'Title is required',
  });

  const { category } = await enquirer.prompt<{ category: RuleCategory }>({
    type: 'select',
    name: 'category',
    message: 'Category',
    choices: [
      'security',
      'architecture',
      'maintainability',
      'correctness',
      'institutional_knowledge',
      'agent_behavior',
    ],
  });

  const { severity } = await enquirer.prompt<{ severity: RuleSeverity }>({
    type: 'select',
    name: 'severity',
    message: 'Severity',
    choices: ['info', 'warn', 'block', 'require_approval', 'audit_only'],
  });

  const { statement } = await enquirer.prompt<{ statement: string }>({
    type: 'input',
    name: 'statement',
    message: 'Rule statement',
    validate: (v: string) => v.trim().length > 0 || 'Statement is required',
  });

  const { scopeRaw } = await enquirer.prompt<{ scopeRaw: string }>({
    type: 'input',
    name: 'scopeRaw',
    message: 'Scope glob(s) (comma-separated)',
    validate: (v: string) => v.trim().length > 0 || 'At least one scope is required',
  });

  const { rationale } = await enquirer.prompt<{ rationale: string }>({
    type: 'input',
    name: 'rationale',
    message: 'Why does this rule exist?',
    validate: (v: string) => v.trim().length > 0 || 'Rationale is required',
  });

  const { goodExample } = await enquirer.prompt<{ goodExample: string }>({
    type: 'input',
    name: 'goodExample',
    message: 'Good example (optional, press Enter to skip)',
  });

  const { badExample } = await enquirer.prompt<{ badExample: string }>({
    type: 'input',
    name: 'badExample',
    message: 'Bad example (optional, press Enter to skip)',
  });

  const { checkSelection } = await enquirer.prompt<{ checkSelection: string }>({
    type: 'select',
    name: 'checkSelection',
    message: 'Deterministic check',
    choices: ['none', 'regex', 'file_contains', 'file_not_contains'],
  });

  let checkSpec: string | null = null;
  let checkType: CheckType = 'semantic';

  if (checkSelection !== 'none') {
    checkType = 'hybrid';

    if (checkSelection === 'regex') {
      const { regexPattern } = await enquirer.prompt<{ regexPattern: string }>({
        type: 'input',
        name: 'regexPattern',
        message: 'Regex pattern',
        validate: (v: string) => v.trim().length > 0 || 'Pattern is required',
      });
      checkSpec = JSON.stringify({ type: 'regex', pattern: regexPattern });
    } else {
      checkSpec = JSON.stringify({ type: checkSelection });
    }
  }

  const scopes: Omit<RuleScope, 'id'>[] = scopeRaw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((pattern) => ({
      rule_id: '',
      scope_type: 'path_glob' as const,
      pattern,
      description: null,
    }));

  const ruleId = generateRuleId(title);

  const rule = {
    id: ruleId,
    title: title.trim(),
    statement: statement.trim(),
    category,
    severity,
    enforcement_mode: severity as EnforcementMode,
    check_type: checkType,
    check_spec: checkSpec,
    active: true,
  };

  const source: Omit<RuleSource, 'id' | 'created_at'> = {
    rule_id: ruleId,
    source_type: 'manual',
    source_ref: null,
    author: null,
    rationale: rationale.trim(),
    good_example: goodExample.trim() || null,
    bad_example: badExample.trim() || null,
  };

  const scopesWithId = scopes.map((s) => ({ ...s, rule_id: ruleId }));

  const db = await getDb(tracePath);
  insertRule(db, rule, scopesWithId, source);
  saveDb(db, tracePath);
  db.close();

  const scopeDisplay = scopesWithId.map((s) => s.pattern).join(', ');
  console.log('');
  console.log(`${chalk.green('✓')} Rule created: ${chalk.cyan(ruleId)}`);
  console.log(`  Category: ${category}`);
  console.log(`  Severity: ${severity}`);
  console.log(`  Scope: ${scopeDisplay}`);
  console.log('');
  console.log(`  Run 'trace gen' to update agent instruction files.`);
}
