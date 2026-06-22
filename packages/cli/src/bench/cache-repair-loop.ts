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

const CASES = [
  {
    id: 'missing-invalidation',
    fixture: 'failing-user.ts',
    expectedReason: 'without invalidating the user:<id> cache entry',
  },
  {
    id: 'wrong-key',
    fixture: 'wrong-key-user.ts',
    expectedReason: 'not tied to user:<id>',
    expectedEvidence: "await cache.del('user:wrong');",
  },
  {
    id: 'wrong-order',
    fixture: 'wrong-order-user.ts',
    expectedReason: 'runs before the DB write',
    expectedEvidence: 'await cache.del(`user:${id}`);',
  },
  {
    id: 'write-through',
    fixture: 'write-through-user.ts',
    expectedReason: 'updates the cache with cache.set instead of invalidating user:<id>',
    expectedEvidence: 'await cache.set(`user:${id}`, JSON.stringify(updated), { ttl: 300 });',
  },
];

const BASE_USER_SERVICE = `import { db } from '../db';

export async function getUser(id: string) {
  return db.user.findUnique({ where: { id } });
}
`;

async function main(): Promise<void> {
  const results = [];

  for (const testCase of CASES) {
    results.push(await runCase(testCase));
  }

  console.log('CACHE REPAIR LOOP: PASS');
  console.log('');

  for (const result of results) {
    console.log(`Case: ${result.id}`);
    console.log('Temp repo: ' + result.workdir);
    printSection('trace rules relevant --diff HEAD~1', result.relevant);
    printSection('trace hooks install + git commit', result.hookCommit);
    printSection('trace hooks install --pre-push + git push', result.hookPush);
    printSection('trace recall --diff HEAD~1', result.recall);
    printSection('trace sync status', result.syncStatus);
    printSection('trace sync push --dry-run', result.syncDryRun);
    printSection('BEFORE trace review HEAD~1', result.before);
    printSection('trace repair rule_cache_user_invalidation', result.repair);
    printSection('trace learn <violation-id> --feedback useful', result.learn);
    printSection('trace violation view <violation-id>', result.view);
    printSection('trace runs recent --limit 1', result.runsRecent);
    printSection('trace handoff', result.handoff);
    printSection('AFTER trace review HEAD~1', result.after);
  }
}

async function runCase(testCase: {
  id: string;
  fixture: string;
  expectedReason: string;
  expectedEvidence?: string;
}): Promise<{
  id: string;
  workdir: string;
  before: string;
  relevant: string;
  hookCommit: string;
  hookPush: string;
  recall: string;
  syncStatus: string;
  syncDryRun: string;
  repair: string;
  learn: string;
  view: string;
  runsRecent: string;
  handoff: string;
  after: string;
}> {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-cache-repair-loop-'));
  const userServicePath = path.join(workdir, 'src/services/user.ts');

  fs.mkdirSync(path.dirname(userServicePath), { recursive: true });
  fs.writeFileSync(userServicePath, BASE_USER_SERVICE, 'utf-8');
  fs.writeFileSync(path.join(workdir, '.gitignore'), '.trace/\n', 'utf-8');

  git(workdir, ['init']);
  await seedTrace(workdir);
  git(workdir, ['add', '.']);
  git(workdir, ['-c', 'user.email=trace@example.test', '-c', 'user.name=Trace Test', 'commit', '-m', 'base user service']);

  const hooksInstall = trace(workdir, ['hooks', 'install', '--command', `${tsxBin} ${traceBin}`]);
  assertIncludes(hooksInstall, 'Installed Trace hook: pre-commit', 'hooks install should install pre-commit automation');
  const hooksStatus = trace(workdir, ['hooks', 'status']);
  assertIncludes(hooksStatus, 'pre-commit: installed', 'hooks status should show installed pre-commit automation');

  fs.copyFileSync(path.join(cliRoot, 'fixtures/cache-hint-leak', testCase.fixture), userServicePath);
  git(workdir, ['add', '.']);
  const hookCommit = gitAllowFailure(workdir, [
    '-c',
    'user.email=trace@example.test',
    '-c',
    'user.name=Trace Test',
    'commit',
    '-m',
    `introduce ${testCase.id}`,
  ]);
  if (hookCommit.exitCode === 0) {
    throw new Error('pre-commit hook should block the known cache violation');
  }
  assertIncludes(hookCommit.output, 'Trace hook: reviewing staged changes', 'pre-commit hook should run trace review');
  assertIncludes(hookCommit.output, 'violation(s) found', 'pre-commit hook should report violations');
  assertIncludes(hookCommit.output, 'Trace hook: blocked commit', 'pre-commit hook should block the commit');

  git(workdir, [
    '-c',
    'user.email=trace@example.test',
    '-c',
    'user.name=Trace Test',
    'commit',
    '--no-verify',
    '-m',
    `introduce ${testCase.id}`,
  ]);

  const remoteDir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-cache-repair-loop-remote-'));
  git(remoteDir, ['init', '--bare']);
  git(workdir, ['remote', 'add', 'origin', remoteDir]);

  const prePushInstall = trace(workdir, ['hooks', 'install', '--pre-push', '--command', `${tsxBin} ${traceBin}`]);
  assertIncludes(prePushInstall, 'Installed Trace hook: pre-push', 'hooks install should install pre-push automation');
  const prePushStatus = trace(workdir, ['hooks', 'status']);
  assertIncludes(prePushStatus, 'pre-push: installed', 'hooks status should show installed pre-push automation');

  const hookPush = gitAllowFailure(workdir, ['push', 'origin', 'HEAD:main']);
  if (hookPush.exitCode === 0) {
    throw new Error('pre-push hook should block the known cache violation');
  }
  assertIncludes(hookPush.output, 'Trace hook: reviewing outgoing changes', 'pre-push hook should run trace review');
  assertIncludes(hookPush.output, 'violation(s) found', 'pre-push hook should report violations');
  assertIncludes(hookPush.output, 'Trace hook: blocked push', 'pre-push hook should block the push');

  const recall = trace(workdir, ['recall', '--diff', 'HEAD~1', '--query', 'cache', '--limit', '5']);
  assertIncludes(recall, 'Found 1 memories', 'recall by diff should find the scoped cache memory');
  assertIncludes(recall, 'cache-hint-leak-fixture', 'recall by diff should show the seeded memory');
  assertIncludes(recall, 'src/services/user.ts', 'recall by diff should explain the matched file');

  const syncStatus = trace(workdir, ['sync', 'status']);
  assertIncludes(syncStatus, 'Trace Sync Status', 'sync status should show a header');
  assertIncludes(syncStatus, 'Local Trace DB', 'sync status should show local DB state');
  assertIncludes(syncStatus, '- rules: 1', 'sync status should count local rules');
  assertIncludes(syncStatus, '- memories: 1', 'sync status should count local memories');
  assertIncludes(syncStatus, 'Remote Supabase', 'sync status should show remote status');
  assertIncludes(syncStatus, 'Dashboard Compatibility', 'sync status should show dashboard compatibility');
  assertIncludes(syncStatus, 'CLI remote writes: trace_memories', 'sync status should show CLI remote target');

  const syncDryRun = trace(workdir, ['sync', 'push', '--dry-run', '--limit', '5']);
  assertIncludes(syncDryRun, 'Trace Sync Push Dry Run', 'sync dry-run should show a header');
  assertIncludes(syncDryRun, 'No writes performed.', 'sync dry-run should guarantee no writes');
  assertIncludes(syncDryRun, '- trace_memories: 1', 'sync dry-run should count memories');
  assertIncludes(syncDryRun, '- trace_rules: 1', 'sync dry-run should count rules');
  assertIncludes(syncDryRun, '- trace_check_runs: 2', 'sync dry-run should count check runs');
  assertIncludes(syncDryRun, '- trace_violations: 2', 'sync dry-run should count violations');
  assertIncludes(syncDryRun, '- trace_repair_attempts: 0', 'sync dry-run should count repair attempts');
  assertIncludes(syncDryRun, '- trace_feedback: 0', 'sync dry-run should count feedback');
  assertIncludes(syncDryRun, 'cache-hint-leak-fixture', 'sync dry-run should preview the local memory');
  assertIncludes(syncDryRun, 'rule_cache_user_invalidation', 'sync dry-run should preview the local rule');
  assertIncludes(syncDryRun, 'Preview: trace_check_runs', 'sync dry-run should preview check runs');
  assertIncludes(syncDryRun, 'Preview: trace_violations', 'sync dry-run should preview violations');
  assertIncludes(syncDryRun, 'Not Synced Yet', 'sync dry-run should show unsupported local data section');
  assertIncludes(syncDryRun, 'none for the local review/repair loop preview', 'sync dry-run should say the local loop is covered by preview tables');

  const syncPushWithoutEnv = traceAllowFailureWithoutSupabase(workdir, ['sync', 'push', '--yes']);
  if (syncPushWithoutEnv.exitCode === 0) {
    throw new Error('sync push --yes should require Supabase credentials');
  }
  assertIncludes(
    syncPushWithoutEnv.output,
    'SUPABASE_URL and SUPABASE_SERVICE_KEY are required',
    'sync push --yes should fail clearly without Supabase credentials',
  );

  const relevant = trace(workdir, ['rules', 'relevant', '--diff', 'HEAD~1']);
  assertIncludes(relevant, '1 relevant rules found', 'rules relevant should find the cache rule');
  assertIncludes(relevant, 'src/services/user.ts', 'rules relevant should show the changed user service');
  assertIncludes(relevant, 'rule_cache_user_invalidation', 'rules relevant should show the cache rule id');
  assertIncludes(relevant, 'Invalidate user cache after writes', 'rules relevant should show the cache rule title');

  const before = trace(workdir, ['review', 'HEAD~1']);
  assertIncludes(before, '1 violation(s) found.', 'before review should fail');
  assertIncludes(before, 'rule_cache_user_invalidation', 'before review should name the rule');
  assertIncludes(before, 'ID: vio_', 'before review should print a persisted violation id');
  assertIncludes(before, 'File: src/services/user.ts', 'before review should show file');
  assertIncludes(before, 'Line:', 'before review should show line');
  assertIncludes(before, testCase.expectedReason, 'before review should explain the specific cache violation');
  assertIncludes(before, 'Suggested fix:', 'before review should show suggested fix');
  if (testCase.expectedEvidence) {
    assertIncludes(before, testCase.expectedEvidence, 'before review should show wrong-key evidence');
  }

  const violationId = extractViolationId(before);
  const repair = trace(workdir, ['repair', violationId]);
  assertIncludes(repair, 'Targeted cache invalidation fix applied.', 'repair should apply targeted fix');
  await assertRepairPersisted(workdir, violationId);

  const learn = trace(workdir, ['learn', violationId, '--feedback', 'useful']);
  assertIncludes(learn, `Recorded useful feedback for ${violationId}`, 'learn should record useful feedback');
  await assertFeedbackPersisted(workdir, violationId, 'useful');

  const view = trace(workdir, ['violation', 'view', violationId]);
  assertIncludes(view, `Violation ${violationId}`, 'violation view should show the id');
  assertIncludes(view, 'Status:', 'violation view should show status');
  assertIncludes(view, 'useful', 'violation view should show feedback-updated status');
  assertIncludes(view, 'Check run:', 'violation view should show check run metadata');
  assertIncludes(view, 'Repair attempts: 1', 'violation view should show repair attempts');
  assertIncludes(view, 'Feedback signals: 1', 'violation view should show feedback signals');

  const runsRecent = trace(workdir, ['runs', 'recent', '--limit', '1']);
  assertIncludes(runsRecent, 'Recent Check Runs', 'runs recent should show a header');
  assertIncludes(runsRecent, 'run_', 'runs recent should show a run id');
  assertIncludes(runsRecent, violationId, 'runs recent should show the violation id');
  assertIncludes(runsRecent, 'rule_cache_user_invalidation', 'runs recent should show the rule id');

  const handoff = trace(workdir, ['handoff']);
  assertIncludes(handoff, 'Handoff written:', 'handoff should write a local markdown file');
  assertIncludes(handoff, 'Latest run: run_', 'handoff should show the latest run id');
  assertIncludes(handoff, 'Violations: 1', 'handoff should summarize violation count');
  const handoffPath = extractHandoffPath(handoff);
  const handoffBody = fs.readFileSync(path.join(workdir, handoffPath), 'utf-8');
  assertIncludes(handoffBody, '# Trace Handoff', 'handoff file should have a title');
  assertIncludes(handoffBody, violationId, 'handoff file should include the violation id');
  assertIncludes(handoffBody, 'Repair attempts:', 'handoff file should include repair attempts');
  assertIncludes(handoffBody, 'Feedback signals:', 'handoff file should include feedback signals');
  assertIncludes(handoffBody, 'No open violations in the latest stored run.', 'handoff should reflect repaired state');

  const after = trace(workdir, ['review', 'HEAD~1']);
  assertIncludes(after, 'Invalidate user cache after writes', 'after review should still show the relevant rule');
  assertIncludes(after, 'passed', 'after review should pass the deterministic rule');
  if (after.includes('violation(s) found')) {
    throw new Error('after review still reports a violation');
  }

  return {
    id: testCase.id,
    workdir,
    relevant,
    before,
    repair,
    hookCommit: hookCommit.output,
    hookPush: hookPush.output,
    recall,
    syncStatus,
    syncDryRun,
    learn,
    view,
    runsRecent,
    handoff,
    after,
  };
}

async function seedTrace(workdir: string): Promise<void> {
  const tracePath = path.join(workdir, '.trace');
  fs.mkdirSync(path.join(tracePath, 'runs'), { recursive: true });
  fs.mkdirSync(path.join(tracePath, 'generated'), { recursive: true });

  fs.writeFileSync(
    path.join(tracePath, 'config.json'),
    JSON.stringify(
      {
        version: 1,
        project_name: 'cache-repair-loop',
        created_at: new Date().toISOString(),
      },
      null,
      2,
    ) + '\n',
    'utf-8',
  );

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
    tags: ['cache', 'user-service', 'repair-loop'],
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

function traceAllowFailureWithoutSupabase(workdir: string, args: string[]): { exitCode: number; output: string } {
  const env: NodeJS.ProcessEnv = { ...process.env, FORCE_COLOR: '0' };
  delete env.SUPABASE_URL;
  delete env.SUPABASE_SERVICE_KEY;

  try {
    const output = execFileSync(tsxBin, [traceBin, ...args], {
      cwd: workdir,
      encoding: 'utf-8',
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { exitCode: 0, output };
  } catch (error: unknown) {
    const err = error as { status?: number; stdout?: Buffer | string; stderr?: Buffer | string };
    const stdout = Buffer.isBuffer(err.stdout) ? err.stdout.toString('utf-8') : err.stdout ?? '';
    const stderr = Buffer.isBuffer(err.stderr) ? err.stderr.toString('utf-8') : err.stderr ?? '';
    return { exitCode: err.status ?? 1, output: `${stdout}${stderr}` };
  }
}

function git(workdir: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd: workdir,
    encoding: 'utf-8',
  });
}

function gitAllowFailure(workdir: string, args: string[]): { exitCode: number; output: string } {
  try {
    const output = execFileSync('git', args, {
      cwd: workdir,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { exitCode: 0, output };
  } catch (error: unknown) {
    const err = error as { status?: number; stdout?: Buffer | string; stderr?: Buffer | string };
    const stdout = Buffer.isBuffer(err.stdout) ? err.stdout.toString('utf-8') : err.stdout ?? '';
    const stderr = Buffer.isBuffer(err.stderr) ? err.stderr.toString('utf-8') : err.stderr ?? '';
    return { exitCode: err.status ?? 1, output: `${stdout}${stderr}` };
  }
}

function assertIncludes(output: string, needle: string, message: string): void {
  if (!output.includes(needle)) {
    throw new Error(`${message}: missing "${needle}"`);
  }
}

function extractViolationId(output: string): string {
  const match = output.match(/\bID: (vio_[a-f0-9]+)\b/);
  if (!match) {
    throw new Error('review output did not include a violation id');
  }
  return match[1];
}

function extractHandoffPath(output: string): string {
  const match = output.match(/Handoff written:\s+(.+)/);
  if (!match) {
    throw new Error('handoff output did not include a path');
  }
  return match[1].trim();
}

async function assertRepairPersisted(workdir: string, violationId: string): Promise<void> {
  const db = await getDb(path.join(workdir, '.trace'));
  const statusRows = db.exec('SELECT status FROM violations WHERE id = ?', [violationId]);
  const status = statusRows[0]?.values[0]?.[0];
  if (status !== 'fixed') {
    throw new Error(`expected ${violationId} to be marked fixed, got ${String(status)}`);
  }

  const repairRows = db.exec('SELECT COUNT(*) FROM repair_attempts WHERE violation_id = ?', [violationId]);
  const count = Number(repairRows[0]?.values[0]?.[0] ?? 0);
  db.close();

  if (count < 1) {
    throw new Error(`expected a repair_attempt for ${violationId}`);
  }
}

async function assertFeedbackPersisted(
  workdir: string,
  violationId: string,
  signal: string,
): Promise<void> {
  const db = await getDb(path.join(workdir, '.trace'));
  const statusRows = db.exec('SELECT status FROM violations WHERE id = ?', [violationId]);
  const status = statusRows[0]?.values[0]?.[0];
  if (status !== signal) {
    throw new Error(`expected ${violationId} to be marked ${signal}, got ${String(status)}`);
  }

  const feedbackRows = db.exec(
    'SELECT COUNT(*) FROM feedback_signals WHERE target_id = ? AND signal = ?',
    [violationId, signal],
  );
  const count = Number(feedbackRows[0]?.values[0]?.[0] ?? 0);
  db.close();

  if (count < 1) {
    throw new Error(`expected ${signal} feedback for ${violationId}`);
  }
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
