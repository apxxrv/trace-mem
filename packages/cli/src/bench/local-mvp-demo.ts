import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getDb, insertRule, runMigrations, saveDb } from '../db/index.js';
import { LocalDAO } from '../db/dao.js';
import { runMigrationsV2 } from '../db/schema-v2.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../../../..');
const cliRoot = path.resolve(__dirname, '../..');
const traceBin = path.join(cliRoot, 'src/bin/trace.ts');
const tsxBin = path.join(repoRoot, 'node_modules/.bin/tsx');

const BASE_USER_SERVICE = `import { db } from '../db';

export async function getUser(id: string) {
  return db.user.findUnique({ where: { id } });
}
`;

async function main(): Promise<void> {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-local-mvp-demo-'));
  const userServicePath = path.join(workdir, 'src/services/user.ts');

  fs.mkdirSync(path.dirname(userServicePath), { recursive: true });
  fs.writeFileSync(userServicePath, BASE_USER_SERVICE, 'utf-8');
  fs.writeFileSync(path.join(workdir, '.gitignore'), '', 'utf-8');

  git(workdir, ['init']);

  const init = trace(workdir, ['init']);
  assertIncludes(init, 'Initialized Trace in .trace/', 'trace init should initialize the repo');
  assertIncludes(init, '.trace/generated/TRACE_QUICKSTART.md', 'trace init should create quickstart output');
  assertFileExists(path.join(workdir, '.trace/generated/TRACE_QUICKSTART.md'));
  assertFileExists(path.join(workdir, '.trace/handoffs'));

  await seedCacheRule(workdir);

  git(workdir, ['add', '.']);
  git(workdir, [
    '-c',
    'user.email=trace@example.test',
    '-c',
    'user.name=Trace Test',
    'commit',
    '-m',
    'base trace local mvp',
  ]);

  fs.copyFileSync(path.join(cliRoot, 'fixtures/cache-hint-leak/failing-user.ts'), userServicePath);

  const context = trace(workdir, ['prepare-context', '--diff', 'HEAD', '--query', 'cache', '--limit', '5']);
  assertIncludes(context, 'Trace Context', 'prepare-context should render an agent-ready context block');
  assertIncludes(context, 'rule_cache_user_invalidation', 'prepare-context should include the scoped cache rule');

  const before = trace(workdir, ['review', 'HEAD']);
  assertIncludes(before, '1 violation(s) found.', 'review should catch the cache violation before repair');
  assertIncludes(before, 'Suggested fix:', 'review should include suggested fix');
  const violationId = extractViolationId(before);

  const beforeJson = parseJson<ReviewJson>(trace(workdir, ['review', 'HEAD', '--json']), 'review --json');
  assertEquals(beforeJson.violations.length, 1, 'review --json should include one violation');
  assertEquals(beforeJson.violations[0].rule_id, 'rule_cache_user_invalidation', 'review --json should include rule id');
  assertEquals(beforeJson.blocking_count, 1, 'review --json should include blocking count');

  const repair = trace(workdir, ['repair', violationId]);
  assertIncludes(repair, 'Targeted cache invalidation fix applied.', 'repair should apply targeted cache fix');

  const after = trace(workdir, ['review', 'HEAD']);
  assertIncludes(after, 'passed', 'review should pass after repair');
  if (after.includes('violation(s) found')) {
    throw new Error('review still reports a violation after repair');
  }

  const learn = trace(workdir, ['learn', violationId, '--feedback', 'useful']);
  assertIncludes(learn, `Recorded useful feedback for ${violationId}`, 'learn should record useful feedback');

  const runs = trace(workdir, ['runs', 'recent', '--limit', '5']);
  assertIncludes(runs, violationId, 'runs recent should show the repaired violation');

  const runsJson = parseJson<RunsJson>(trace(workdir, ['runs', 'recent', '--limit', '5', '--json']), 'runs recent --json');
  if (!runsJson.runs.some((run) => run.violations.some((violation) => violation.id === violationId))) {
    throw new Error('runs recent --json should include repaired violation id');
  }

  const view = trace(workdir, ['violation', 'view', violationId]);
  assertIncludes(view, 'Repair attempts: 1', 'violation view should show repair history');
  assertIncludes(view, 'Feedback signals: 1', 'violation view should show feedback history');

  const viewJson = parseJson<ViolationJson>(trace(workdir, ['violation', 'view', violationId, '--json']), 'violation view --json');
  assertEquals(viewJson.violation.id, violationId, 'violation view --json should include requested violation');
  assertEquals(viewJson.repair_attempts.length, 1, 'violation view --json should include repair attempts');
  assertEquals(viewJson.feedback_signals.length, 1, 'violation view --json should include feedback');

  const syncStatus = trace(workdir, ['sync', 'status']);
  assertIncludes(syncStatus, 'Trace Sync Status', 'sync status should render local/remote state');

  const syncDryRun = trace(workdir, ['sync', 'push', '--dry-run', '--limit', '5']);
  assertIncludes(syncDryRun, 'Trace Sync Push Dry Run', 'sync dry-run should preview remote rows');
  assertIncludes(syncDryRun, 'trace_violations', 'sync dry-run should include violations table');
  assertIncludes(syncDryRun, 'trace_repair_attempts', 'sync dry-run should include repair attempts table');

  console.log('LOCAL MVP DEMO: PASS');
  console.log('');
  console.log('Temp repo: ' + workdir);
  printSection('trace init', init);
  printSection('trace prepare-context --diff HEAD --query cache', context);
  printSection('BEFORE trace review HEAD', before);
  printSection('BEFORE trace review HEAD --json', JSON.stringify(beforeJson, null, 2));
  printSection(`trace repair ${violationId}`, repair);
  printSection('AFTER trace review HEAD', after);
  printSection(`trace learn ${violationId} --feedback useful`, learn);
  printSection('trace runs recent --limit 5', runs);
  printSection('trace runs recent --limit 5 --json', JSON.stringify(runsJson, null, 2));
  printSection(`trace violation view ${violationId}`, view);
  printSection(`trace violation view ${violationId} --json`, JSON.stringify(viewJson, null, 2));
  printSection('trace sync status', syncStatus);
  printSection('trace sync push --dry-run --limit 5', syncDryRun);
  console.log('Dashboard check: npm run build -w packages/dashboard');
  console.log('Dashboard dev:   npm run dev -w packages/dashboard');
}

interface ReviewJson {
  check_run_id: string;
  violations: Array<{ id?: string; violation_id?: string; rule_id: string }>;
  blocking_count: number;
}

interface RunsJson {
  runs: Array<{
    id: string;
    violations: Array<{ id: string }>;
  }>;
}

interface ViolationJson {
  violation: { id: string };
  repair_attempts: unknown[];
  feedback_signals: unknown[];
}

async function seedCacheRule(workdir: string): Promise<void> {
  const tracePath = path.join(workdir, '.trace');
  const db = await getDb(tracePath);
  runMigrations(db);
  runMigrationsV2(db);
  insertRule(
    db,
    {
      id: 'rule_cache_user_invalidation',
      title: 'Invalidate user cache after writes',
      statement:
        'Every user write must invalidate the user:<id> cache entry after the DB write and before returning.',
      category: 'correctness',
      severity: 'block',
      enforcement_mode: 'block',
      check_type: 'deterministic',
      check_spec: JSON.stringify({ type: 'cache_invalidation', cache_key_prefix: 'user' }),
      active: true,
    },
    [
      {
        rule_id: 'rule_cache_user_invalidation',
        scope_type: 'path_glob',
        pattern: 'src/services/user.ts',
        description: 'User service writes can leak stale user cache hints.',
      },
    ],
    {
      rule_id: 'rule_cache_user_invalidation',
      source_type: 'incident',
      source_ref: 'cache-hint-leak-fixture',
      author: 'trace',
      rationale:
        'Stale user cache entries caused by writes that return before invalidation can leak old user data.',
      good_example: 'await cache.del(`user:${id}`) immediately after db.user.update(...)',
      bad_example: 'return updated without invalidating user:${id}',
    },
  );

  const dao = new LocalDAO(db);
  dao.insertMemory({
    content:
      'cache-hint-leak-fixture: user writes must invalidate user:<id> cache after the database write.',
    reason:
      'Stale user cache entries previously leaked old user data when agents returned before invalidation.',
    type: 'decision',
    project: 'default',
    team: 'default',
    owner: 'trace',
    confidence: 1,
    scope_globs: ['src/services/**'],
    tags: ['cache', 'user-service', 'local-mvp-demo'],
  });
  saveDb(db, tracePath);
  db.close();
}

function trace(workdir: string, args: string[]): string {
  return execFileSync(tsxBin, [traceBin, ...args], {
    cwd: workdir,
    encoding: 'utf-8',
    env: { ...process.env, FORCE_COLOR: '0' },
  });
}

function git(workdir: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd: workdir,
    encoding: 'utf-8',
  });
}

function assertIncludes(output: string, needle: string, message: string): void {
  if (!output.includes(needle)) {
    throw new Error(`${message}: missing "${needle}"`);
  }
}

function assertEquals(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function parseJson<T>(output: string, command: string): T {
  try {
    return JSON.parse(output) as T;
  } catch (error) {
    throw new Error(`${command} did not return valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function assertFileExists(filePath: string): void {
  if (!fs.existsSync(filePath)) {
    throw new Error(`expected file to exist: ${filePath}`);
  }
}

function extractViolationId(output: string): string {
  const match = output.match(/\bID: (vio_[a-f0-9]+)\b/);
  if (!match) {
    throw new Error('review output did not include a violation id');
  }
  return match[1];
}

function printSection(title: string, body: string): void {
  console.log('--- ' + title + ' ---');
  console.log(body.trim());
  console.log('');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
