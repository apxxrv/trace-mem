import * as fs from 'node:fs';
import * as path from 'node:path';
import chalk from 'chalk';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getActiveRules, getDb, runMigrations, saveDb, type Database } from '../db/index.js';
import { runMigrationsV2 } from '../db/schema-v2.js';
import type { CheckType, EnforcementMode, Rule, RuleCategory, RuleSeverity } from '../types.js';

const LOCAL_TABLES = [
  ['rules', 'rules'],
  ['trace_memories', 'memories'],
  ['trace_rules', 'remote-shaped rules'],
  ['check_runs', 'check runs'],
  ['violations', 'violations'],
  ['repair_attempts', 'repair attempts'],
  ['feedback_signals', 'violation feedback'],
  ['trace_feedback', 'memory/rule feedback'],
] as const;

const REMOTE_TABLES = [
  ['memories', 'old dashboard memories'],
  ['trace_memories', 'new Trace memories'],
  ['trace_rules', 'new Trace rules'],
  ['trace_check_runs', 'Trace check runs'],
  ['trace_violations', 'Trace violations'],
  ['trace_repair_attempts', 'Trace repair attempts'],
  ['trace_feedback', 'new Trace feedback'],
] as const;

interface SyncPushOptions {
  dryRun?: boolean;
  yes?: boolean;
  limit?: string;
}

interface SyncPullOptions {
  dryRun?: boolean;
  yes?: boolean;
  limit?: string;
}

interface SyncRows {
  memories: Record<string, unknown>[];
  rules: Record<string, unknown>[];
  checkRuns: Record<string, unknown>[];
  violations: Record<string, unknown>[];
  repairAttempts: Record<string, unknown>[];
  feedback: Record<string, unknown>[];
}

export async function syncStatusCommand(): Promise<void> {
  const cwd = process.cwd();
  const tracePath = path.join(cwd, '.trace');

  if (!fs.existsSync(tracePath)) {
    console.error('Not a trace project. Run "trace init" first.');
    process.exit(1);
  }

  const db = await getDb(tracePath);
  runMigrations(db);
  runMigrationsV2(db);

  console.log(chalk.bold('Trace Sync Status'));
  console.log('');

  printLocalStatus(db, tracePath);
  await printRemoteStatus();
  printDashboardCompatibility(cwd);

  db.close();
}

export async function syncPushCommand(opts: SyncPushOptions): Promise<void> {
  if (!opts.dryRun && !opts.yes) {
    console.error('Refusing to push without --dry-run or --yes.');
    console.error('Preview first: trace sync push --dry-run');
    console.error('Push after reviewing: trace sync push --yes');
    process.exit(1);
  }

  if (opts.dryRun && opts.yes) {
    console.error('Choose either --dry-run or --yes, not both.');
    process.exit(1);
  }

  const cwd = process.cwd();
  const tracePath = path.join(cwd, '.trace');

  if (!fs.existsSync(tracePath)) {
    console.error('Not a trace project. Run "trace init" first.');
    process.exit(1);
  }

  const db = await getDb(tracePath);
  runMigrations(db);
  runMigrationsV2(db);

  const limit = Math.max(1, Math.min(Number(opts.limit ?? '10') || 10, 50));
  const rows = buildSyncRows(db, cwd);
  const plan = buildPushDryRunPlan(rows, limit);

  if (opts.yes) {
    await pushSyncRows(rows);
    db.close();
    return;
  }

  console.log(chalk.bold('Trace Sync Push Dry Run'));
  console.log('No writes performed.');
  console.log('');

  const hasRemoteConfig = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY);
  console.log(chalk.bold('Remote Target'));
  console.log(`Supabase configured: ${hasRemoteConfig ? chalk.green('yes') : chalk.gray('no')}`);
  console.log('Target tables: trace_memories, trace_rules, trace_check_runs, trace_violations, trace_repair_attempts, trace_feedback');
  console.log('');

  console.log(chalk.bold('Would Push'));
  console.log(`- trace_memories: ${plan.memories.total}`);
  console.log(`- trace_rules: ${plan.rules.total}`);
  console.log(`- trace_check_runs: ${plan.checkRuns.total}`);
  console.log(`- trace_violations: ${plan.violations.total}`);
  console.log(`- trace_repair_attempts: ${plan.repairAttempts.total}`);
  console.log(`- trace_feedback: ${plan.feedback.total}`);
  console.log('');

  printPreview('trace_memories', plan.memories.preview, formatMemoryPreview);
  printPreview('trace_rules', plan.rules.preview, formatRulePreview);
  printPreview('trace_check_runs', plan.checkRuns.preview, formatCheckRunPreview);
  printPreview('trace_violations', plan.violations.preview, formatViolationPreview);
  printPreview('trace_repair_attempts', plan.repairAttempts.preview, formatRepairAttemptPreview);
  printPreview('trace_feedback', plan.feedback.preview, formatFeedbackPreview);

  console.log(chalk.bold('Not Synced Yet'));
  console.log('- none for the local review/repair loop preview');
  console.log('');
  console.log('Next safe step: trace sync push --yes');

  db.close();
}

export async function syncPullCommand(opts: SyncPullOptions): Promise<void> {
  if (!opts.dryRun && !opts.yes) {
    console.error('Refusing to pull without --dry-run or --yes.');
    console.error('Preview first: trace sync pull --dry-run');
    console.error('Pull after reviewing: trace sync pull --yes');
    process.exit(1);
  }

  if (opts.dryRun && opts.yes) {
    console.error('Choose either --dry-run or --yes, not both.');
    process.exit(1);
  }

  const cwd = process.cwd();
  const tracePath = path.join(cwd, '.trace');

  if (!fs.existsSync(tracePath)) {
    console.error('Not a trace project. Run "trace init" first.');
    process.exit(1);
  }

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) {
    console.error('SUPABASE_URL and SUPABASE_SERVICE_KEY are required for trace sync pull.');
    process.exit(1);
  }

  const limit = Math.max(1, Math.min(Number(opts.limit ?? '50') || 50, 500));
  const supabase = createClient(url, key);
  const rows = await fetchRemoteSyncRows(supabase, limit);

  console.log(chalk.bold(opts.dryRun ? 'Trace Sync Pull Dry Run' : 'Trace Sync Pull'));
  console.log(opts.dryRun ? 'No local writes performed.' : 'Writing remote Trace rows into local SQLite...');
  console.log('');
  console.log(`- trace_memories: ${rows.memories.length}`);
  console.log(`- trace_rules: ${rows.rules.length}`);
  console.log('');
  printPreview('trace_memories', rows.memories.slice(0, 10), formatMemoryPreview);
  printPreview('trace_rules', rows.rules.slice(0, 10).map(traceRuleRowToPreview), formatRulePreview);

  if (opts.dryRun) {
    console.log('Next safe step: trace sync pull --yes');
    return;
  }

  const db = await getDb(tracePath);
  runMigrations(db);
  runMigrationsV2(db);
  importPulledRows(db, rows);
  saveDb(db, tracePath);
  db.close();

  console.log(chalk.green('Sync pull complete.'));
  console.log('Pulled memories are available to recall. New pulled rules are mirrored into local review rules.');
  console.log('Conflict handling is last-write-by-id only; no merge UI yet.');
}

function printLocalStatus(db: Database, tracePath: string): void {
  console.log(chalk.bold('Local Trace DB'));
  console.log(`Path: ${path.relative(process.cwd(), path.join(tracePath, 'trace.db'))}`);

  for (const [table, label] of LOCAL_TABLES) {
    console.log(`- ${label}: ${countLocalRows(db, table)}`);
  }

  console.log('');
}

async function printRemoteStatus(): Promise<void> {
  console.log(chalk.bold('Remote Supabase'));

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;

  if (!url || !key) {
    console.log(`Connected: ${chalk.gray('no')} (SUPABASE_URL / SUPABASE_SERVICE_KEY not configured)`);
    console.log('');
    return;
  }

  const supabase = createClient(url, key);
  console.log(`Connected: ${chalk.green('configured')}`);

  for (const [table, label] of REMOTE_TABLES) {
    const result = await countRemoteRows(supabase, table);
    if (result.ok) {
      console.log(`- ${label} (${table}): ${result.count}`);
    } else {
      console.log(`- ${label} (${table}): ${chalk.yellow(result.error)}`);
    }
  }

  console.log('');
}

function printDashboardCompatibility(cwd: string): void {
  console.log(chalk.bold('Dashboard Compatibility'));

  const dashboardTable = detectDashboardMemoryTable(cwd);
  const cliRemoteTable = 'trace_memories';

  console.log(`Dashboard reads: ${dashboardTable ?? chalk.gray('unknown')}`);
  console.log(`CLI remote writes: ${cliRemoteTable}`);

  if (dashboardTable === null) {
    console.log(`Status: ${chalk.yellow('unknown')} (dashboard memory page not found)`);
  } else if (dashboardTable === cliRemoteTable) {
    console.log(`Status: ${chalk.green('aligned')}`);
  } else {
    console.log(`Status: ${chalk.yellow('mismatch')} (dashboard will not show new CLI remote memories yet)`);
  }

  console.log('');
  console.log('Next safe step: trace sync push --dry-run');
}

function countLocalRows(db: Database, table: string): number {
  try {
    const rows = db.exec(`SELECT COUNT(*) FROM ${table}`);
    return Number(rows[0]?.values[0]?.[0] ?? 0);
  } catch {
    return 0;
  }
}

function buildPushDryRunPlan(rows: SyncRows, limit: number): {
  memories: { total: number; preview: Record<string, unknown>[] };
  rules: { total: number; preview: RulePreview[] };
  checkRuns: { total: number; preview: Record<string, unknown>[] };
  violations: { total: number; preview: Record<string, unknown>[] };
  repairAttempts: { total: number; preview: Record<string, unknown>[] };
  feedback: { total: number; preview: Record<string, unknown>[] };
} {
  return {
    memories: {
      total: rows.memories.length,
      preview: rows.memories.slice(0, limit),
    },
    rules: {
      total: rows.rules.length,
      preview: rows.rules.slice(0, limit).map(traceRuleRowToPreview),
    },
    checkRuns: {
      total: rows.checkRuns.length,
      preview: rows.checkRuns.slice(0, limit),
    },
    violations: {
      total: rows.violations.length,
      preview: rows.violations.slice(0, limit),
    },
    repairAttempts: {
      total: rows.repairAttempts.length,
      preview: rows.repairAttempts.slice(0, limit),
    },
    feedback: {
      total: rows.feedback.length,
      preview: rows.feedback.slice(0, limit),
    },
  };
}

function buildSyncRows(db: Database, cwd: string): SyncRows {
  return {
    memories: selectAllRows(db, 'trace_memories').map(toRemoteMemoryRow),
    rules: [
      ...getActiveRules(db).map((rule) => ruleToRemoteRow(rule)),
      ...selectAllRows(db, 'trace_rules').map(toRemoteRuleRow),
    ],
    checkRuns: selectAllRows(db, 'check_runs').map((row) => toRemoteCheckRunRow(row, cwd)),
    violations: selectAllRows(db, 'violations').map(toRemoteViolationRow),
    repairAttempts: selectAllRows(db, 'repair_attempts').map(toRemoteRepairAttemptRow),
    feedback: [
      ...selectAllRows(db, 'trace_feedback').map(toRemoteFeedbackRow),
      ...selectAllRows(db, 'feedback_signals').map(feedbackSignalToTraceFeedbackPreview),
    ],
  };
}

function selectPreviewRows(db: Database, table: string, limit: number): Record<string, unknown>[] {
  try {
    const rows = db.exec(`SELECT * FROM ${table} LIMIT ?`, [limit]);
    if (!rows.length || !rows[0].values.length) return [];

    return rows[0].values.map((row) => {
      const obj: Record<string, unknown> = {};
      rows[0].columns.forEach((column, index) => {
        obj[column] = row[index];
      });
      return obj;
    });
  } catch {
    return [];
  }
}

function selectAllRows(db: Database, table: string): Record<string, unknown>[] {
  try {
    const rows = db.exec(`SELECT * FROM ${table}`);
    if (!rows.length || !rows[0].values.length) return [];

    return rows[0].values.map((row) => {
      const obj: Record<string, unknown> = {};
      rows[0].columns.forEach((column, index) => {
        obj[column] = row[index];
      });
      return obj;
    });
  } catch {
    return [];
  }
}

interface RulePreview {
  id: string;
  title: string;
  category: string;
  severity: string;
  scope_globs: string[];
  target: 'trace_rules';
}

function ruleToPreview(
  rule: Rule & { scopes: Array<{ pattern: string }> },
): RulePreview {
  return {
    id: rule.id,
    title: rule.title,
    category: rule.category,
    severity: rule.severity,
    scope_globs: rule.scopes.map((scope) => scope.pattern),
    target: 'trace_rules',
  };
}

function ruleToRemoteRow(
  rule: Rule & {
    scopes: Array<{ pattern: string }>;
    source?: {
      author?: string | null;
      good_example?: string | null;
      bad_example?: string | null;
    } | null;
  },
): Record<string, unknown> {
  return {
    id: rule.id,
    memory_id: null,
    title: rule.title,
    statement: rule.statement,
    category: rule.category,
    severity: rule.severity,
    scope_globs: rule.scopes.map((scope) => scope.pattern),
    check_type: rule.check_type,
    deterministic_pattern: rule.check_spec,
    good_example: rule.source?.good_example ?? '',
    bad_example: rule.source?.bad_example ?? '',
    project: process.env.TRACE_PROJECT ?? 'default',
    team: process.env.TRACE_TEAM ?? process.env.TRACE_PROJECT ?? 'default',
    owner: rule.source?.author ?? 'local',
    rank_score: Date.parse(rule.created_at) / 1000,
    active: rule.active,
    created_at: rule.created_at,
    updated_at: rule.updated_at,
  };
}

function toRemoteMemoryRow(row: Record<string, unknown>): Record<string, unknown> {
  return {
    ...row,
    scope_globs: parseJsonStringArray(row.scope_globs),
    tags: parseJsonStringArray(row.tags),
    active: truthyNumberOrBoolean(row.active),
  };
}

function toRemoteRuleRow(row: Record<string, unknown>): Record<string, unknown> {
  return {
    ...row,
    scope_globs: parseJsonStringArray(row.scope_globs),
    active: truthyNumberOrBoolean(row.active),
  };
}

function toRemoteCheckRunRow(row: Record<string, unknown>, cwd: string): Record<string, unknown> {
  return {
    ...row,
    project: process.env.TRACE_PROJECT ?? 'default',
    team: process.env.TRACE_TEAM ?? process.env.TRACE_PROJECT ?? 'default',
    repo_path: cwd,
  };
}

function toRemoteViolationRow(row: Record<string, unknown>): Record<string, unknown> {
  return row;
}

function toRemoteRepairAttemptRow(row: Record<string, unknown>): Record<string, unknown> {
  return {
    ...row,
    success: truthyNumberOrBoolean(row.success),
  };
}

function toRemoteFeedbackRow(row: Record<string, unknown>): Record<string, unknown> {
  return row;
}

async function fetchRemoteSyncRows(
  supabase: SupabaseClient,
  limit: number,
): Promise<{ memories: Record<string, unknown>[]; rules: Record<string, unknown>[] }> {
  const memories = await fetchRemoteTable(supabase, 'trace_memories', limit);
  const rules = await fetchRemoteTable(supabase, 'trace_rules', limit);
  return { memories, rules };
}

async function fetchRemoteTable(
  supabase: SupabaseClient,
  table: string,
  limit: number,
): Promise<Record<string, unknown>[]> {
  const { data, error } = await supabase
    .from(table)
    .select('*')
    .order('updated_at', { ascending: false })
    .limit(limit);

  if (error) {
    throw new Error(`Failed to fetch ${table}: ${error.message}`);
  }

  return (data ?? []) as Record<string, unknown>[];
}

function importPulledRows(
  db: Database,
  rows: { memories: Record<string, unknown>[]; rules: Record<string, unknown>[] },
): void {
  for (const memory of rows.memories) {
    upsertLocalTraceMemory(db, memory);
  }

  for (const rule of rows.rules) {
    upsertLocalTraceRule(db, rule);
    mirrorRemoteRuleForReview(db, rule);
  }
}

function upsertLocalTraceMemory(db: Database, row: Record<string, unknown>): void {
  db.run(
    `INSERT OR REPLACE INTO trace_memories (
      id, content, reason, type, project, team, owner, rank_score, supersedes, active,
      confidence, scope_globs, tags, feedback_useful, feedback_stale, feedback_wrong,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      String(row.id),
      String(row.content ?? ''),
      String(row.reason ?? ''),
      normalizeMemoryType(row.type),
      String(row.project ?? 'default'),
      String(row.team ?? row.project ?? 'default'),
      String(row.owner ?? 'remote'),
      Number(row.rank_score ?? Date.now() / 1000),
      row.supersedes ?? null,
      truthyNumberOrBoolean(row.active ?? true) ? 1 : 0,
      row.confidence ?? null,
      JSON.stringify(parseJsonStringArray(row.scope_globs)),
      JSON.stringify(parseJsonStringArray(row.tags)),
      Number(row.feedback_useful ?? 0),
      Number(row.feedback_stale ?? 0),
      Number(row.feedback_wrong ?? 0),
      String(row.created_at ?? new Date().toISOString()),
      String(row.updated_at ?? row.created_at ?? new Date().toISOString()),
    ],
  );
}

function upsertLocalTraceRule(db: Database, row: Record<string, unknown>): void {
  db.run(
    `INSERT OR REPLACE INTO trace_rules (
      id, memory_id, title, statement, category, severity, scope_globs, check_type,
      deterministic_pattern, good_example, bad_example, project, team, owner,
      rank_score, active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      String(row.id),
      row.memory_id ?? null,
      String(row.title ?? '(untitled rule)'),
      String(row.statement ?? ''),
      normalizeRuleCategory(row.category),
      normalizeRuleSeverity(row.severity),
      JSON.stringify(parseJsonStringArray(row.scope_globs)),
      normalizeCheckType(row.check_type),
      row.deterministic_pattern ?? null,
      String(row.good_example ?? ''),
      String(row.bad_example ?? ''),
      String(row.project ?? 'default'),
      String(row.team ?? row.project ?? 'default'),
      String(row.owner ?? 'remote'),
      Number(row.rank_score ?? Date.now() / 1000),
      truthyNumberOrBoolean(row.active ?? true) ? 1 : 0,
      String(row.created_at ?? new Date().toISOString()),
      String(row.updated_at ?? row.created_at ?? new Date().toISOString()),
    ],
  );
}

function mirrorRemoteRuleForReview(db: Database, row: Record<string, unknown>): void {
  const id = String(row.id);
  const existing = db.exec('SELECT COUNT(*) FROM rules WHERE id = ?', [id]);
  const count = Number(existing[0]?.values[0]?.[0] ?? 0);
  if (count > 0) return;

  const now = new Date().toISOString();
  const category = normalizeRuleCategory(row.category);
  const severity = normalizeRuleSeverity(row.severity);
  const checkType = normalizeCheckType(row.check_type);
  const deterministicPattern =
    typeof row.deterministic_pattern === 'string' && row.deterministic_pattern.length > 0
      ? row.deterministic_pattern
      : null;

  db.run(
    `INSERT INTO rules (id, title, statement, category, severity, enforcement_mode, check_type, check_spec, active, created_at, updated_at, current_version)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      String(row.title ?? '(untitled rule)'),
      String(row.statement ?? ''),
      category,
      severity,
      severity as EnforcementMode,
      checkType,
      deterministicPattern,
      truthyNumberOrBoolean(row.active ?? true) ? 1 : 0,
      String(row.created_at ?? now),
      String(row.updated_at ?? now),
      1,
    ],
  );

  const scopes = parseJsonStringArray(row.scope_globs);
  for (const scope of scopes) {
    db.run(
      `INSERT INTO rule_scopes (id, rule_id, scope_type, pattern, description)
       VALUES (?, ?, ?, ?, ?)`,
      [`scope_${Math.random().toString(16).slice(2, 10)}`, id, 'path_glob', scope, 'Pulled from Trace sync'],
    );
  }

  db.run(
    `INSERT INTO rule_sources (id, rule_id, source_type, source_ref, author, created_at, rationale, good_example, bad_example)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      `src_${Math.random().toString(16).slice(2, 10)}`,
      id,
      'manual',
      'trace_sync_pull',
      String(row.owner ?? 'remote'),
      now,
      String(row.statement ?? ''),
      String(row.good_example ?? ''),
      String(row.bad_example ?? ''),
    ],
  );
}

function normalizeMemoryType(value: unknown): string {
  const allowed = new Set([
    'decision',
    'incident',
    'failed_attempt',
    'accepted_pattern',
    'rejected_approach',
    'deployment_note',
    'review_correction',
    'team_preference',
    'customer_constraint',
    'agent_observation',
    'dead_end',
    'pattern',
    'know_how',
  ]);
  const type = String(value ?? 'know_how');
  return allowed.has(type) ? type : 'know_how';
}

function normalizeRuleCategory(value: unknown): RuleCategory {
  const category = String(value ?? 'institutional_knowledge');
  if (category === 'institutional') return 'institutional_knowledge';
  if (
    category === 'security' ||
    category === 'architecture' ||
    category === 'maintainability' ||
    category === 'correctness' ||
    category === 'institutional_knowledge' ||
    category === 'agent_behavior' ||
    category === 'deployment' ||
    category === 'handoff'
  ) {
    return category;
  }
  return 'institutional_knowledge';
}

function normalizeRuleSeverity(value: unknown): RuleSeverity {
  const severity = String(value ?? 'warn');
  if (
    severity === 'info' ||
    severity === 'warn' ||
    severity === 'block' ||
    severity === 'require_approval' ||
    severity === 'audit_only'
  ) {
    return severity;
  }
  return 'warn';
}

function normalizeCheckType(value: unknown): CheckType {
  const checkType = String(value ?? 'semantic');
  if (
    checkType === 'deterministic' ||
    checkType === 'semantic' ||
    checkType === 'hybrid' ||
    checkType === 'manual'
  ) {
    return checkType;
  }
  return 'semantic';
}

function traceRuleRowToPreview(row: Record<string, unknown>): RulePreview {
  return {
    id: String(row.id ?? '(unknown)'),
    title: String(row.title ?? '(untitled)'),
    category: String(row.category ?? '(unknown)'),
    severity: String(row.severity ?? '(unknown)'),
    scope_globs: parseJsonStringArray(row.scope_globs),
    target: 'trace_rules',
  };
}

function printPreview<T>(
  table: string,
  rows: T[],
  formatter: (row: T) => string,
): void {
  console.log(chalk.bold(`Preview: ${table}`));
  if (rows.length === 0) {
    console.log('- none');
    console.log('');
    return;
  }

  for (const row of rows) {
    console.log(`- ${formatter(row)}`);
  }
  console.log('');
}

function formatMemoryPreview(row: Record<string, unknown>): string {
  const type = String(row.type ?? '(unknown)');
  const id = String(row.id ?? '(unknown)');
  const scope = parseJsonStringArray(row.scope_globs).join(', ') || '(global)';
  const content = truncate(String(row.content ?? ''), 96);
  return `${id} [${type}] scope=${scope} "${content}"`;
}

function formatRulePreview(row: RulePreview): string {
  const scope = row.scope_globs.join(', ') || '(global)';
  return `${row.id} [${row.severity}/${row.category}] scope=${scope} "${row.title}"`;
}

function formatFeedbackPreview(row: Record<string, unknown>): string {
  const id = String(row.id ?? '(unknown)');
  const targetType = String(row.target_type ?? '(unknown)');
  const targetId = String(row.target_id ?? '(unknown)');
  const signal = String(row.signal ?? '(unknown)');
  return `${id} ${signal} -> ${targetType}:${targetId}`;
}

function formatCheckRunPreview(row: Record<string, unknown>): string {
  const id = String(row.id ?? '(unknown)');
  const ref = `${String(row.base_ref ?? '(unknown)')} -> ${String(row.head_ref ?? '(unknown)')}`;
  const violations = String(row.total_violations ?? 0);
  return `${id} ${ref} violations=${violations}`;
}

function formatViolationPreview(row: Record<string, unknown>): string {
  const id = String(row.id ?? '(unknown)');
  const rule = String(row.rule_id ?? '(unknown)');
  const file = String(row.file_path ?? '(unknown)');
  const status = String(row.status ?? '(unknown)');
  return `${id} ${status} ${rule} ${file}${formatLineSuffix(row.line_start, row.line_end)}`;
}

function formatRepairAttemptPreview(row: Record<string, unknown>): string {
  const id = String(row.id ?? '(unknown)');
  const violationId = String(row.violation_id ?? '(unknown)');
  const model = String(row.model ?? '(unknown)');
  const success = truthyNumberOrBoolean(row.success) ? 'success' : 'failed';
  return `${id} ${success} ${model} -> ${violationId}`;
}

function feedbackSignalToTraceFeedbackPreview(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: row.id,
    target_type: row.target_type,
    target_id: row.target_id,
    signal: row.signal,
    context: row.note ?? '',
    given_by: 'local',
    project: process.env.TRACE_PROJECT ?? 'default',
    created_at: row.created_at,
  };
}

async function pushSyncRows(rows: SyncRows): Promise<void> {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;

  if (!url || !key) {
    console.error('SUPABASE_URL and SUPABASE_SERVICE_KEY are required for trace sync push --yes.');
    process.exit(1);
  }

  const supabase = createClient(url, key);

  console.log(chalk.bold('Trace Sync Push'));
  console.log('Pushing local Trace rows to Supabase...');
  console.log('');

  await upsertRows(supabase, 'trace_memories', rows.memories);
  await upsertRows(supabase, 'trace_rules', rows.rules);
  await upsertRows(supabase, 'trace_check_runs', rows.checkRuns);
  await upsertRows(supabase, 'trace_violations', rows.violations);
  await upsertRows(supabase, 'trace_repair_attempts', rows.repairAttempts);
  await upsertRows(supabase, 'trace_feedback', rows.feedback);

  console.log('');
  console.log(chalk.green('Sync push complete.'));
}

async function upsertRows(
  supabase: SupabaseClient,
  table: string,
  rows: Record<string, unknown>[],
): Promise<void> {
  if (rows.length === 0) {
    console.log(`- ${table}: 0`);
    return;
  }

  const { error } = await supabase
    .from(table)
    .upsert(rows, { onConflict: 'id' });

  if (error) {
    throw new Error(`Failed to upsert ${table}: ${error.message}`);
  }

  console.log(`- ${table}: ${rows.length}`);
}

function formatLineSuffix(start: unknown, end: unknown): string {
  if (start === null || start === undefined) return '';
  if (end !== null && end !== undefined && end !== start) return `:${String(start)}-${String(end)}`;
  return `:${String(start)}`;
}

function truthyNumberOrBoolean(value: unknown): boolean {
  return value === true || value === 1 || value === '1';
}

function parseJsonStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 3)}...`;
}

async function countRemoteRows(
  supabase: SupabaseClient,
  table: string,
): Promise<{ ok: true; count: number } | { ok: false; error: string }> {
  const { count, error } = await supabase
    .from(table)
    .select('*', { count: 'exact', head: true });

  if (error) {
    return { ok: false, error: error.message };
  }

  return { ok: true, count: count ?? 0 };
}

function detectDashboardMemoryTable(cwd: string): string | null {
  const pagePath = path.join(cwd, 'packages/dashboard/src/app/memories/page.tsx');
  if (!fs.existsSync(pagePath)) return null;

  const content = fs.readFileSync(pagePath, 'utf-8');
  const match = content.match(/\.from\(['"`]([^'"`]+)['"`]\)/);
  return match?.[1] ?? null;
}
