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

const BASE_LOGIN = `export async function persistLogin(_accessToken: string) {
  return { ok: true };
}
`;

async function main(): Promise<void> {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-localstorage-auth-token-'));
  const loginPath = path.join(workdir, 'src/auth/login.ts');

  fs.mkdirSync(path.dirname(loginPath), { recursive: true });
  fs.writeFileSync(loginPath, BASE_LOGIN, 'utf-8');
  fs.writeFileSync(path.join(workdir, '.gitignore'), '.trace/\n', 'utf-8');

  git(workdir, ['init']);
  await seedTrace(workdir);
  git(workdir, ['add', '.']);
  git(workdir, [
    '-c',
    'user.email=trace@example.test',
    '-c',
    'user.name=Trace Test',
    'commit',
    '-m',
    'base auth login',
  ]);

  fs.copyFileSync(
    path.join(cliRoot, 'fixtures/localstorage-auth-token/failing-login.ts'),
    loginPath,
  );

  const context = trace(workdir, [
    'prepare-context',
    '--diff',
    'HEAD',
    '--query',
    'auth token',
    '--limit',
    '5',
  ]);
  assertIncludes(context, 'Trace Context', 'prepare-context should render context');
  assertIncludes(context, 'rule_no_browser_auth_token_storage', 'prepare-context should include the scoped rule');
  assertIncludes(context, 'Auth tokens must use the secure cookie flow', 'prepare-context should include scoped memory');

  const before = trace(workdir, ['review', 'HEAD']);
  assertIncludes(before, '1 violation(s) found.', 'before review should fail');
  assertIncludes(before, 'rule_no_browser_auth_token_storage', 'before review should name the rule');
  assertIncludes(before, 'File: src/auth/login.ts', 'before review should show file');
  assertIncludes(before, 'Line:', 'before review should show line');
  assertIncludes(before, 'Auth token written to localStorage/sessionStorage', 'before review should show the reason');
  assertIncludes(before, 'Suggested fix:', 'before review should show suggested fix');
  assertIncludes(before, "localStorage.setItem('accessToken', accessToken);", 'before review should show evidence');
  const violationId = extractViolationId(before);

  const repair = trace(workdir, ['repair', violationId]);
  assertIncludes(repair, 'Targeted browser token storage fix applied.', 'repair should apply targeted token storage fix');
  const repairedContent = fs.readFileSync(loginPath, 'utf-8');
  if (repairedContent.includes('localStorage.setItem') || repairedContent.includes('sessionStorage.setItem')) {
    throw new Error('repair left browser token storage in the file');
  }

  const after = trace(workdir, ['review', 'HEAD']);
  assertIncludes(after, 'Do not store auth tokens in browser storage', 'after review should still show the rule');
  assertIncludes(after, 'passed', 'after review should pass the deterministic rule');
  if (after.includes('violation(s) found')) {
    throw new Error('after review still reports a localStorage auth token violation');
  }

  console.log('LOCALSTORAGE AUTH TOKEN REPAIR: PASS');
  console.log('');
  console.log('Temp repo: ' + workdir);
  printSection('trace prepare-context --diff HEAD --query "auth token"', context);
  printSection('BEFORE trace review HEAD', before);
  printSection(`trace repair ${violationId}`, repair);
  printSection('AFTER trace review HEAD', after);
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
        project_name: 'localstorage-auth-token',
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
      id: 'rule_no_browser_auth_token_storage',
      title: 'Do not store auth tokens in browser storage',
      statement:
        'Auth tokens must not be stored in localStorage or sessionStorage. Use the secure httpOnly cookie flow.',
      category: 'security',
      severity: 'block',
      enforcement_mode: 'block',
      check_type: 'deterministic',
      check_spec: JSON.stringify({ type: 'localstorage_auth_token' }),
      active: true,
    },
    [
      {
        rule_id: 'rule_no_browser_auth_token_storage',
        scope_type: 'path_glob',
        pattern: 'src/auth/**/*.ts',
        description: 'Auth client code must not persist bearer tokens in browser storage.',
      },
    ],
    {
      rule_id: 'rule_no_browser_auth_token_storage',
      source_type: 'architecture_decision',
      source_ref: 'auth-secure-cookie-flow',
      author: 'trace',
      rationale:
        'localStorage/sessionStorage auth tokens are readable by injected JavaScript after XSS. This project uses server-set httpOnly cookies.',
      good_example: 'Server login handler sets an httpOnly secure cookie.',
      bad_example: 'localStorage.setItem("accessToken", accessToken)',
    },
  );

  const dao = new LocalDAO(db);
  dao.insertMemory({
    content:
      'Auth tokens must use the secure cookie flow; browser storage may only hold non-sensitive session metadata.',
    reason:
      'The auth architecture avoids XSS token theft by keeping bearer credentials in httpOnly cookies.',
    type: 'decision',
    project: 'default',
    team: 'default',
    owner: 'trace',
    confidence: 1,
    scope_globs: ['src/auth/**'],
    tags: ['auth', 'security', 'cookies'],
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
