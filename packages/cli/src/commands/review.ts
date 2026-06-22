import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import chalk from 'chalk';
import {
  getDb,
  getActiveRules,
  insertCheckRun,
  insertViolation,
  runMigrations,
  saveDb,
} from '../db/index.js';
import { getChangedFiles, parseDiff } from '../diff/parser.js';
import { matchRulesToFiles } from '../diff/scope-matcher.js';
import { runChecks, formatViolations } from '../checks/runner.js';
import type { RuleWithScopes } from '../diff/scope-matcher.js';
import type { RuleSeverity } from '../types.js';

export async function reviewCommand(
  ref: string | undefined,
  opts?: { staged?: boolean; failOnViolation?: boolean; json?: boolean },
): Promise<void> {
  const cwd = process.cwd();
  const tracePath = path.join(cwd, '.trace');
  const reviewRef = opts?.staged ? '--cached' : (ref ?? 'HEAD~1');

  if (!fs.existsSync(tracePath)) {
    console.error('Not a trace project. Run "trace init" first.');
    process.exit(1);
  }

  const db = await getDb(tracePath);
  runMigrations(db);
  const activeRules = getActiveRules(db);

  if (activeRules.length === 0) {
    if (opts?.json) {
      printJson({
        reviewed_files: 0,
        relevant_rules: 0,
        violations: [],
        passed_rules: [],
        message: 'No active rules. Add rules with: trace rule add',
      });
    } else {
      console.log('No active rules. Add rules with: trace rule add');
    }
    db.close();
    return;
  }

  const changedFiles = await getChangedFiles(reviewRef);

  if (changedFiles.length === 0) {
    if (opts?.json) {
      printJson({
        ref: reviewRef,
        reviewed_files: 0,
        changed_files: [],
        relevant_rules: 0,
        violations: [],
        passed_rules: [],
        message: 'No changed files in this diff.',
      });
    } else {
      console.log('No changed files in this diff.');
    }
    db.close();
    return;
  }

  const filePaths = changedFiles.map((f) => f.path);

  const rulesWithScopes: RuleWithScopes[] = activeRules.map((r) => ({
    id: r.id,
    title: r.title,
    statement: r.statement,
    category: r.category,
    severity: r.severity,
    enforcement_mode: r.enforcement_mode,
    check_type: r.check_type,
    check_spec: r.check_spec,
    scopes: r.scopes,
    source: r.source,
  }));

  const matched = matchRulesToFiles(filePaths, rulesWithScopes);

  if (!opts?.json) {
    console.log(`Trace reviewed ${chalk.bold(String(changedFiles.length))} changed files.`);
    console.log(`${chalk.bold(String(matched.length))} relevant rules found.`);
  }

  if (matched.length === 0) {
    const run = persistReviewRun(db, tracePath, {
      ref: reviewRef,
      diffHash: hashDiff(changedFiles),
      rulesetVersion: getRulesetVersion(activeRules),
      totalRulesConsidered: activeRules.length,
      totalRulesRun: 0,
      violations: [],
    });
    db.close();
    if (opts?.json) {
      printJson({
        check_run_id: run.id,
        ref: reviewRef,
        reviewed_files: changedFiles.length,
        changed_files: filePaths,
        relevant_rules: 0,
        violations: [],
        passed_rules: [],
        message: 'No rules apply to this diff. Looks good.',
      });
    } else {
      console.log(chalk.green('\nNo rules apply to this diff. Looks good.'));
    }
    return;
  }

  // Run deterministic checks
  const diffFiles = await parseDiff(reviewRef);
  const violations = await runChecks(matched, diffFiles);
  const run = persistReviewRun(db, tracePath, {
    ref: reviewRef,
    diffHash: hashDiff(diffFiles),
    rulesetVersion: getRulesetVersion(activeRules),
    totalRulesConsidered: activeRules.length,
    totalRulesRun: matched.length,
    violations,
  });
  db.close();

  if (opts?.json) {
    const passedRules = matched
      .filter((match) => !violations.some((violation) => violation.rule_id === match.rule.id))
      .map((match) => ({
        rule_id: match.rule.id,
        rule_title: match.rule.title,
        severity: match.rule.severity,
        matched_files: match.matched_files,
      }));
    printJson({
      check_run_id: run.id,
      ref: reviewRef,
      reviewed_files: changedFiles.length,
      changed_files: filePaths,
      relevant_rules: matched.length,
      violations,
      passed_rules: passedRules,
      blocking_count: violations.filter((v) => v.severity === 'block').length,
      warning_count: violations.filter((v) => v.severity === 'warn').length,
    });
    if (opts.failOnViolation && violations.length > 0) {
      process.exit(1);
    }
    return;
  }

  if (violations.length > 0) {
    const blockCount = violations.filter((v) => v.severity === 'block').length;
    const warnCount = violations.filter((v) => v.severity === 'warn').length;

    console.log(
      chalk.red(`${violations.length} violation(s) found.`) +
      (blockCount > 0 ? chalk.red(` ${blockCount} blocking.`) : '') +
      (warnCount > 0 ? chalk.yellow(` ${warnCount} warning(s).`) : '')
    );
    console.log('');
    console.log(formatViolations(violations));
    if (opts?.failOnViolation) {
      process.exit(1);
    }
  } else {
    // Show which rules matched but no violations found yet
    console.log('');
    for (let i = 0; i < matched.length; i++) {
      const { rule, matched_files } = matched[i];
      const severityLabel = formatSeverity(rule.severity);
      const checkLabel = rule.check_spec
        ? chalk.green('✓ passed')
        : chalk.gray('semantic only — no deterministic check');

      console.log(`${i + 1}. ${severityLabel} ${chalk.bold(rule.title)} — ${checkLabel}`);
      console.log(`   Applies to: ${matched_files.map((f) => chalk.cyan(f)).join(', ')}`);
    }

    const semanticCount = matched.filter(
      (m) => m.rule.check_type === 'semantic' || (m.rule.check_type === 'hybrid' && !m.rule.check_spec)
    ).length;

    if (semanticCount > 0) {
      console.log('');
      console.log(chalk.gray(`${semanticCount} rule(s) require semantic (LLM) checks — coming soon.`));
    }
  }
}

function persistReviewRun(
  db: Awaited<ReturnType<typeof getDb>>,
  tracePath: string,
  input: {
    ref: string;
    diffHash: string;
    rulesetVersion: number;
    totalRulesConsidered: number;
    totalRulesRun: number;
    violations: Awaited<ReturnType<typeof runChecks>>;
  },
): { id: string } {
  const checkRun = insertCheckRun(db, {
    diff_hash: input.diffHash,
    base_ref: input.ref,
    head_ref: 'WORKTREE',
    model_used: null,
    ruleset_version: input.rulesetVersion,
    total_rules_considered: input.totalRulesConsidered,
    total_rules_run: input.totalRulesRun,
    total_violations: input.violations.length,
  });

  for (const violation of input.violations) {
    const stored = insertViolation(db, {
      check_run_id: checkRun.id,
      rule_id: violation.rule_id,
      file_path: violation.file_path,
      line_start: violation.line_start,
      line_end: violation.line_end,
      severity: violation.severity as RuleSeverity,
      explanation: violation.explanation,
      suggested_fix: violation.suggested_fix,
      confidence: violation.confidence,
    });
    violation.violation_id = stored.id;
  }

  saveDb(db, tracePath);
  return { id: checkRun.id };
}

function printJson(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

function hashDiff(value: unknown): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(value))
    .digest('hex')
    .slice(0, 16);
}

function getRulesetVersion(
  rules: Array<{ current_version: number }>,
): number {
  return rules.reduce((max, rule) => Math.max(max, rule.current_version), 1);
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
