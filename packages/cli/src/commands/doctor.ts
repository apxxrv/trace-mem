import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import chalk from 'chalk';
import { getDb, type Database } from '../db/index.js';

const HOOK_START = '# >>> trace managed pre-commit hook >>>';

interface DoctorOptions {
  json?: boolean;
  strict?: boolean;
}

export interface DoctorCheck {
  id: string;
  label: string;
  status: 'ok' | 'warn' | 'fail';
  detail: string;
  fix?: string;
}

export interface DoctorReport {
  ready: boolean;
  status: 'ready' | 'needs_attention' | 'not_initialized';
  next_fix: string | null;
  next_command: string;
  checks: DoctorCheck[];
}

export async function doctorCommand(opts: DoctorOptions = {}): Promise<void> {
  const report = await getDoctorReport(process.cwd());

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printDoctorReport(report);
  }

  if (opts.strict && report.checks.some((check) => check.status === 'fail')) {
    process.exit(1);
  }
}

export async function getDoctorReport(cwd = process.cwd()): Promise<DoctorReport> {
  const checks = await collectDoctorChecks(cwd);
  return buildDoctorReport(checks);
}

async function collectDoctorChecks(cwd: string): Promise<DoctorCheck[]> {
  const tracePath = path.join(cwd, '.trace');
  const checks: DoctorCheck[] = [];

  const traceExists = fs.existsSync(tracePath);
  checks.push({
    id: 'trace_project',
    label: 'Trace project',
    status: traceExists ? 'ok' : 'fail',
    detail: traceExists ? '.trace/ exists' : '.trace/ is missing',
    fix: traceExists ? undefined : 'trace init --quickstart',
  });

  let db: Database | null = null;
  if (traceExists) {
    try {
      db = await getDb(tracePath);
      checks.push({
        id: 'local_database',
        label: 'Local database',
        status: fs.existsSync(path.join(tracePath, 'trace.db')) ? 'ok' : 'fail',
        detail: fs.existsSync(path.join(tracePath, 'trace.db')) ? '.trace/trace.db opens' : '.trace/trace.db is missing',
        fix: fs.existsSync(path.join(tracePath, 'trace.db')) ? undefined : 'trace init --quickstart',
      });
    } catch (error) {
      checks.push({
        id: 'local_database',
        label: 'Local database',
        status: 'fail',
        detail: `could not open .trace/trace.db: ${error instanceof Error ? error.message : String(error)}`,
        fix: 'trace init --quickstart',
      });
    }
  } else {
    checks.push({
      id: 'local_database',
      label: 'Local database',
      status: 'fail',
      detail: '.trace/trace.db is missing',
      fix: 'trace init --quickstart',
    });
  }

  const activeRuleCount = db ? countRows(db, 'rules', 'active = 1') : 0;
  checks.push({
    id: 'active_rules',
    label: 'Active rules',
    status: activeRuleCount > 0 ? 'ok' : 'warn',
    detail: `${activeRuleCount} active rule${activeRuleCount === 1 ? '' : 's'}`,
    fix: activeRuleCount > 0 ? undefined : 'trace packs apply auto',
  });

  const generatedFiles = [
    'AGENTS.md',
    '.cursor/rules/trace-generated.mdc',
    '.trace/generated/CLAUDE.trace.md',
  ];
  const presentGeneratedFiles = generatedFiles.filter((file) => fs.existsSync(path.join(cwd, file)));
  checks.push({
    id: 'agent_instructions',
    label: 'Agent instructions',
    status: presentGeneratedFiles.length === generatedFiles.length ? 'ok' : 'warn',
    detail: `${presentGeneratedFiles.length}/${generatedFiles.length} generated files present`,
    fix: presentGeneratedFiles.length === generatedFiles.length ? undefined : 'trace gen',
  });

  const gitStatus = getGitStatus(cwd);
  checks.push({
    id: 'git_repository',
    label: 'Git repository',
    status: gitStatus.ok ? 'ok' : 'warn',
    detail: gitStatus.detail,
    fix: gitStatus.ok ? undefined : 'git init',
  });

  const hookStatus = gitStatus.ok ? getHookStatus(cwd) : { preCommit: false, prePush: false };
  checks.push({
    id: 'automation_hooks',
    label: 'Automation hooks',
    status: hookStatus.preCommit ? 'ok' : 'warn',
    detail: hookStatus.preCommit
      ? `pre-commit installed${hookStatus.prePush ? ', pre-push installed' : ''}`
      : 'Trace pre-commit hook is not installed',
    fix: hookStatus.preCommit ? undefined : 'trace hooks install --pre-commit',
  });

  const hasSupabase = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY);
  checks.push({
    id: 'supabase_sync',
    label: 'Supabase sync',
    status: 'ok',
    detail: hasSupabase
      ? 'SUPABASE_URL and SUPABASE_SERVICE_KEY are configured'
      : 'not configured; local mode still works',
  });

  db?.close();
  return checks;
}

function buildDoctorReport(checks: DoctorCheck[]): DoctorReport {
  const nextFix = checks.find((check) => check.status === 'fail' || check.status === 'warn')?.fix ?? null;
  const hasFail = checks.some((check) => check.status === 'fail');
  const hasWarn = checks.some((check) => check.status === 'warn');
  return {
    ready: !hasFail && !hasWarn,
    status: hasFail ? 'not_initialized' : hasWarn ? 'needs_attention' : 'ready',
    next_fix: nextFix,
    next_command: nextFix ?? 'trace review HEAD~1',
    checks,
  };
}

export function printDoctorReport(report: DoctorReport): void {
  console.log(chalk.bold('Trace Doctor'));
  console.log('');
  for (const check of report.checks) {
    console.log(`${formatStatus(check.status)} ${check.label}: ${check.detail}`);
    if (check.fix) console.log(`   fix: ${check.fix}`);
  }
  console.log('');
  console.log(chalk.bold('Next fix'));
  console.log(report.next_fix ?? `Trace setup looks ready. Next useful command: ${report.next_command}`);
}

function formatStatus(status: DoctorCheck['status']): string {
  if (status === 'ok') return chalk.green('✓');
  if (status === 'warn') return chalk.yellow('!');
  return chalk.red('✗');
}

function countRows(db: Database, table: string, where?: string): number {
  try {
    const sql = `SELECT COUNT(*) AS count FROM ${table}${where ? ` WHERE ${where}` : ''}`;
    const rows = db.exec(sql);
    if (!rows.length || !rows[0].values.length) return 0;
    return Number(rows[0].values[0][0]) || 0;
  } catch {
    return 0;
  }
}

function getGitStatus(cwd: string): { ok: boolean; detail: string } {
  try {
    const root = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return { ok: true, detail: `git root: ${path.relative(cwd, root) || '.'}` };
  } catch {
    return { ok: false, detail: 'not a git repository' };
  }
}

function getHookStatus(cwd: string): { preCommit: boolean; prePush: boolean } {
  return {
    preCommit: hasTraceHook(cwd, 'pre-commit'),
    prePush: hasTraceHook(cwd, 'pre-push'),
  };
}

function hasTraceHook(cwd: string, name: string): boolean {
  try {
    const output = execFileSync('git', ['rev-parse', '--git-path', `hooks/${name}`], {
      cwd,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const hookPath = path.isAbsolute(output) ? output : path.resolve(cwd, output);
    return fs.existsSync(hookPath) && fs.readFileSync(hookPath, 'utf-8').includes(HOOK_START);
  } catch {
    return false;
  }
}
