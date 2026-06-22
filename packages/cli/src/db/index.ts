import initSqlJs from 'sql.js';
import type { Database } from 'sql.js';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type {
  CheckRun,
  Rule,
  RuleScope,
  RuleSource,
  Violation,
} from '../types.js';

export type { Database } from 'sql.js';

let cachedSqlJs: Awaited<ReturnType<typeof initSqlJs>> | null = null;

async function getSqlJs() {
  if (!cachedSqlJs) {
    cachedSqlJs = await initSqlJs();
  }
  return cachedSqlJs;
}

export async function getDb(tracePath: string): Promise<Database> {
  const SQL = await getSqlJs();
  const dbPath = path.join(tracePath, 'trace.db');

  let db: Database;
  if (fs.existsSync(dbPath)) {
    const buffer = fs.readFileSync(dbPath);
    db = new SQL.Database(buffer);
  } else {
    db = new SQL.Database();
  }

  db.run('PRAGMA foreign_keys = ON');
  return db;
}

export function saveDb(db: Database, tracePath: string): void {
  const dbPath = path.join(tracePath, 'trace.db');
  const data = db.export();
  fs.writeFileSync(dbPath, Buffer.from(data));
}

export function runMigrations(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS rules (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      statement TEXT NOT NULL,
      category TEXT NOT NULL,
      severity TEXT NOT NULL,
      enforcement_mode TEXT NOT NULL,
      check_type TEXT NOT NULL,
      check_spec TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      current_version INTEGER NOT NULL DEFAULT 1
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS rule_scopes (
      id TEXT PRIMARY KEY,
      rule_id TEXT NOT NULL REFERENCES rules(id),
      scope_type TEXT NOT NULL,
      pattern TEXT NOT NULL,
      description TEXT
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS rule_sources (
      id TEXT PRIMARY KEY,
      rule_id TEXT NOT NULL REFERENCES rules(id),
      source_type TEXT NOT NULL,
      source_ref TEXT,
      author TEXT,
      created_at TEXT NOT NULL,
      rationale TEXT NOT NULL,
      good_example TEXT,
      bad_example TEXT
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS rule_versions (
      id TEXT PRIMARY KEY,
      rule_id TEXT NOT NULL REFERENCES rules(id),
      version_number INTEGER NOT NULL,
      statement TEXT NOT NULL,
      severity TEXT NOT NULL,
      scope_snapshot TEXT NOT NULL,
      rationale_snapshot TEXT NOT NULL,
      changed_by TEXT,
      changed_at TEXT NOT NULL,
      change_reason TEXT,
      superseded_by TEXT
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS check_runs (
      id TEXT PRIMARY KEY,
      diff_hash TEXT NOT NULL,
      base_ref TEXT NOT NULL,
      head_ref TEXT NOT NULL,
      model_used TEXT,
      ruleset_version INTEGER NOT NULL,
      total_rules_considered INTEGER NOT NULL DEFAULT 0,
      total_rules_run INTEGER NOT NULL DEFAULT 0,
      total_violations INTEGER NOT NULL DEFAULT 0,
      total_false_positives INTEGER NOT NULL DEFAULT 0,
      started_at TEXT NOT NULL,
      completed_at TEXT
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS violations (
      id TEXT PRIMARY KEY,
      check_run_id TEXT NOT NULL REFERENCES check_runs(id),
      rule_id TEXT NOT NULL REFERENCES rules(id),
      file_path TEXT NOT NULL,
      line_start INTEGER,
      line_end INTEGER,
      severity TEXT NOT NULL,
      explanation TEXT NOT NULL,
      suggested_fix TEXT,
      confidence REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS repair_attempts (
      id TEXT PRIMARY KEY,
      violation_id TEXT NOT NULL REFERENCES violations(id),
      model TEXT NOT NULL,
      prompt_hash TEXT NOT NULL,
      patch TEXT NOT NULL,
      success INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS feedback_signals (
      id TEXT PRIMARY KEY,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      signal TEXT NOT NULL,
      note TEXT,
      created_at TEXT NOT NULL
    )
  `);
}

function shortId(): string {
  return crypto.randomUUID().slice(0, 8);
}

export function generateCheckRunId(): string {
  return `run_${shortId()}`;
}

export function generateViolationId(): string {
  return `vio_${shortId()}`;
}

export function generateRepairAttemptId(): string {
  return `rep_${shortId()}`;
}

export function generateFeedbackSignalId(): string {
  return `fb_${shortId()}`;
}

export function generateRuleId(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 3)
    .join('_');

  const suffix = String(Math.floor(Math.random() * 900) + 100);
  return `rule_${slug}_${suffix}`;
}

export function insertRule(
  db: Database,
  rule: Omit<Rule, 'created_at' | 'updated_at' | 'current_version'>,
  scopes: Omit<RuleScope, 'id'>[],
  source: Omit<RuleSource, 'id' | 'created_at'>,
): Rule {
  const now = new Date().toISOString();

  const fullRule: Rule = {
    ...rule,
    active: rule.active ?? true,
    created_at: now,
    updated_at: now,
    current_version: 1,
  };

  db.run(
    `INSERT INTO rules (id, title, statement, category, severity, enforcement_mode, check_type, check_spec, active, created_at, updated_at, current_version)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [fullRule.id, fullRule.title, fullRule.statement, fullRule.category, fullRule.severity,
     fullRule.enforcement_mode, fullRule.check_type, fullRule.check_spec,
     fullRule.active ? 1 : 0, fullRule.created_at, fullRule.updated_at, fullRule.current_version]
  );

  for (const scope of scopes) {
    db.run(
      `INSERT INTO rule_scopes (id, rule_id, scope_type, pattern, description)
       VALUES (?, ?, ?, ?, ?)`,
      [shortId(), fullRule.id, scope.scope_type, scope.pattern, scope.description ?? null]
    );
  }

  db.run(
    `INSERT INTO rule_sources (id, rule_id, source_type, source_ref, author, created_at, rationale, good_example, bad_example)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [shortId(), fullRule.id, source.source_type, source.source_ref ?? null,
     source.author ?? null, now, source.rationale, source.good_example ?? null, source.bad_example ?? null]
  );

  return fullRule;
}

export function getActiveRules(db: Database): (Rule & { scopes: RuleScope[]; source: RuleSource | null })[] {
  const rows = db.exec('SELECT * FROM rules WHERE active = 1 ORDER BY created_at DESC');
  if (!rows.length || !rows[0].values.length) return [];

  const columns = rows[0].columns;
  return rows[0].values.map((row: unknown[]) => {
    const ruleRow = rowToObject(columns, row) as unknown as RuleRow;
    return hydrate(db, ruleRow);
  });
}

export function getRuleById(db: Database, id: string): (Rule & { scopes: RuleScope[]; source: RuleSource | null }) | null {
  const rows = db.exec('SELECT * FROM rules WHERE id = ?', [id]);
  if (!rows.length || !rows[0].values.length) return null;

  const columns = rows[0].columns;
  const ruleRow = rowToObject(columns, rows[0].values[0]) as unknown as RuleRow;
  return hydrate(db, ruleRow);
}

export function listRules(db: Database, opts?: { category?: string; active?: boolean }): Rule[] {
  let sql = 'SELECT * FROM rules WHERE 1=1';
  const params: (string | number)[] = [];

  if (opts?.category) {
    sql += ' AND category = ?';
    params.push(opts.category);
  }

  if (opts?.active !== undefined) {
    sql += ' AND active = ?';
    params.push(opts.active ? 1 : 0);
  }

  sql += ' ORDER BY created_at DESC';

  const rows = db.exec(sql, params);
  if (!rows.length || !rows[0].values.length) return [];

  const columns = rows[0].columns;
  return rows[0].values.map((row: unknown[]) => {
    const r = rowToObject(columns, row) as unknown as RuleRow;
    return {
      id: r.id,
      title: r.title,
      statement: r.statement,
      category: r.category as Rule['category'],
      severity: r.severity as Rule['severity'],
      enforcement_mode: r.enforcement_mode as Rule['enforcement_mode'],
      check_type: r.check_type as Rule['check_type'],
      check_spec: r.check_spec,
      active: r.active === 1,
      created_at: r.created_at,
      updated_at: r.updated_at,
      current_version: r.current_version,
    };
  });
}

export function deactivateRule(db: Database, id: string): void {
  const now = new Date().toISOString();
  db.run('UPDATE rules SET active = 0, updated_at = ? WHERE id = ?', [now, id]);
}

export function insertCheckRun(
  db: Database,
  input: {
    id?: string;
    diff_hash: string;
    base_ref: string;
    head_ref: string;
    model_used?: string | null;
    ruleset_version: number;
    total_rules_considered: number;
    total_rules_run: number;
    total_violations: number;
    total_false_positives?: number;
  },
): CheckRun {
  const now = new Date().toISOString();
  const checkRun: CheckRun = {
    id: input.id ?? generateCheckRunId(),
    diff_hash: input.diff_hash,
    base_ref: input.base_ref,
    head_ref: input.head_ref,
    model_used: input.model_used ?? null,
    ruleset_version: input.ruleset_version,
    total_rules_considered: input.total_rules_considered,
    total_rules_run: input.total_rules_run,
    total_violations: input.total_violations,
    total_false_positives: input.total_false_positives ?? 0,
    started_at: now,
    completed_at: now,
  };

  db.run(
    `INSERT INTO check_runs (id, diff_hash, base_ref, head_ref, model_used, ruleset_version,
      total_rules_considered, total_rules_run, total_violations, total_false_positives, started_at, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      checkRun.id,
      checkRun.diff_hash,
      checkRun.base_ref,
      checkRun.head_ref,
      checkRun.model_used,
      checkRun.ruleset_version,
      checkRun.total_rules_considered,
      checkRun.total_rules_run,
      checkRun.total_violations,
      checkRun.total_false_positives,
      checkRun.started_at,
      checkRun.completed_at,
    ],
  );

  return checkRun;
}

export function insertViolation(
  db: Database,
  input: Omit<Violation, 'id' | 'status' | 'created_at'> & {
    id?: string;
    status?: Violation['status'];
  },
): Violation {
  const violation: Violation = {
    id: input.id ?? generateViolationId(),
    check_run_id: input.check_run_id,
    rule_id: input.rule_id,
    file_path: input.file_path,
    line_start: input.line_start,
    line_end: input.line_end,
    severity: input.severity,
    explanation: input.explanation,
    suggested_fix: input.suggested_fix,
    confidence: input.confidence,
    status: input.status ?? 'open',
    created_at: new Date().toISOString(),
  };

  db.run(
    `INSERT INTO violations (id, check_run_id, rule_id, file_path, line_start, line_end,
      severity, explanation, suggested_fix, confidence, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      violation.id,
      violation.check_run_id,
      violation.rule_id,
      violation.file_path,
      violation.line_start,
      violation.line_end,
      violation.severity,
      violation.explanation,
      violation.suggested_fix,
      violation.confidence,
      violation.status,
      violation.created_at,
    ],
  );

  return violation;
}

export function getViolationById(db: Database, id: string): Violation | null {
  const rows = db.exec('SELECT * FROM violations WHERE id = ?', [id]);
  if (!rows.length || !rows[0].values.length) return null;

  return rowToObject(rows[0].columns, rows[0].values[0]) as unknown as Violation;
}

export function updateViolationStatus(
  db: Database,
  id: string,
  status: Violation['status'],
): void {
  db.run('UPDATE violations SET status = ? WHERE id = ?', [status, id]);
}

export function insertRepairAttempt(
  db: Database,
  input: {
    violation_id: string;
    model: string;
    prompt_hash: string;
    patch: string;
    success: boolean;
  },
): void {
  db.run(
    `INSERT INTO repair_attempts (id, violation_id, model, prompt_hash, patch, success, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      generateRepairAttemptId(),
      input.violation_id,
      input.model,
      input.prompt_hash,
      input.patch,
      input.success ? 1 : 0,
      new Date().toISOString(),
    ],
  );
}

export function insertFeedbackSignal(
  db: Database,
  input: {
    target_type: 'violation' | 'rule' | 'repair_attempt';
    target_id: string;
    signal: string;
    note?: string | null;
  },
): void {
  db.run(
    `INSERT INTO feedback_signals (id, target_type, target_id, signal, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      generateFeedbackSignalId(),
      input.target_type,
      input.target_id,
      input.signal,
      input.note ?? null,
      new Date().toISOString(),
    ],
  );
}

export interface RepairAttemptRow {
  id: string;
  violation_id: string;
  model: string;
  prompt_hash: string;
  patch: string;
  success: number;
  created_at: string;
}

export interface FeedbackSignalRow {
  id: string;
  target_type: string;
  target_id: string;
  signal: string;
  note: string | null;
  created_at: string;
}

export interface ViolationDetail {
  violation: Violation;
  rule: (Rule & { scopes: RuleScope[]; source: RuleSource | null }) | null;
  checkRun: CheckRun | null;
  repairAttempts: RepairAttemptRow[];
  feedbackSignals: FeedbackSignalRow[];
}

export interface CheckRunSummary {
  checkRun: CheckRun;
  violations: Violation[];
}

export function getViolationDetail(db: Database, id: string): ViolationDetail | null {
  const violation = getViolationById(db, id);
  if (!violation) return null;

  const checkRunRows = db.exec('SELECT * FROM check_runs WHERE id = ?', [violation.check_run_id]);
  const checkRun =
    checkRunRows.length && checkRunRows[0].values.length
      ? rowToObject(checkRunRows[0].columns, checkRunRows[0].values[0]) as unknown as CheckRun
      : null;

  const repairRows = db.exec(
    'SELECT * FROM repair_attempts WHERE violation_id = ? ORDER BY created_at ASC',
    [id],
  );
  const repairAttempts =
    repairRows.length && repairRows[0].values.length
      ? repairRows[0].values.map((row) =>
          rowToObject(repairRows[0].columns, row) as unknown as RepairAttemptRow,
        )
      : [];

  const feedbackRows = db.exec(
    'SELECT * FROM feedback_signals WHERE target_type = ? AND target_id = ? ORDER BY created_at ASC',
    ['violation', id],
  );
  const feedbackSignals =
    feedbackRows.length && feedbackRows[0].values.length
      ? feedbackRows[0].values.map((row) =>
          rowToObject(feedbackRows[0].columns, row) as unknown as FeedbackSignalRow,
        )
      : [];

  return {
    violation,
    rule: getRuleById(db, violation.rule_id),
    checkRun,
    repairAttempts,
    feedbackSignals,
  };
}

export function listRecentCheckRuns(
  db: Database,
  limit: number,
): CheckRunSummary[] {
  const boundedLimit = Math.max(1, Math.min(limit, 50));
  const rows = db.exec(
    `SELECT * FROM check_runs
     ORDER BY COALESCE(completed_at, started_at) DESC
     LIMIT ?`,
    [boundedLimit],
  );

  if (!rows.length || !rows[0].values.length) return [];

  return rows[0].values.map((row) => {
    const checkRun = rowToObject(rows[0].columns, row) as unknown as CheckRun;
    const violationRows = db.exec(
      `SELECT * FROM violations
       WHERE check_run_id = ?
       ORDER BY created_at ASC`,
      [checkRun.id],
    );
    const violations =
      violationRows.length && violationRows[0].values.length
        ? violationRows[0].values.map((violationRow) =>
            rowToObject(violationRows[0].columns, violationRow) as unknown as Violation,
          )
        : [];

    return { checkRun, violations };
  });
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

interface RuleRow {
  id: string;
  title: string;
  statement: string;
  category: string;
  severity: string;
  enforcement_mode: string;
  check_type: string;
  check_spec: string | null;
  active: number;
  created_at: string;
  updated_at: string;
  current_version: number;
}

function rowToObject(columns: string[], values: unknown[]): Record<string, unknown> {
  const obj: Record<string, unknown> = {};
  for (let i = 0; i < columns.length; i++) {
    obj[columns[i]] = values[i];
  }
  return obj;
}

function hydrate(db: Database, row: RuleRow): Rule & { scopes: RuleScope[]; source: RuleSource | null } {
  const scopeRows = db.exec('SELECT * FROM rule_scopes WHERE rule_id = ?', [row.id]);
  const scopes: RuleScope[] = [];
  if (scopeRows.length && scopeRows[0].values.length) {
    const cols = scopeRows[0].columns;
    for (const v of scopeRows[0].values) {
      scopes.push(rowToObject(cols, v) as unknown as RuleScope);
    }
  }

  let source: RuleSource | null = null;
  const sourceRows = db.exec('SELECT * FROM rule_sources WHERE rule_id = ? ORDER BY created_at DESC LIMIT 1', [row.id]);
  if (sourceRows.length && sourceRows[0].values.length) {
    const cols = sourceRows[0].columns;
    source = rowToObject(cols, sourceRows[0].values[0]) as unknown as RuleSource;
  }

  return {
    id: row.id,
    title: row.title,
    statement: row.statement,
    category: row.category as Rule['category'],
    severity: row.severity as Rule['severity'],
    enforcement_mode: row.enforcement_mode as Rule['enforcement_mode'],
    check_type: row.check_type as Rule['check_type'],
    check_spec: row.check_spec,
    active: row.active === 1,
    created_at: row.created_at,
    updated_at: row.updated_at,
    current_version: row.current_version,
    scopes,
    source,
  };
}
