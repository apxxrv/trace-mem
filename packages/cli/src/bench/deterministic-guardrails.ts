import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getDb, insertRule, runMigrations, saveDb } from '../db/index.js';
import { LocalDAO } from '../db/dao.js';
import { runMigrationsV2 } from '../db/schema-v2.js';
import type { RuleCategory } from '../types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../../../..');
const cliRoot = path.resolve(__dirname, '../..');
const traceBin = path.join(cliRoot, 'src/bin/trace.ts');
const tsxBin = path.join(repoRoot, 'node_modules/.bin/tsx');

const CASES = [
  {
    id: 'localstorage-auth-token',
    filePath: 'src/auth/login.ts',
    base: `export async function persistLogin(_accessToken: string) {
  return { ok: true };
}
`,
    failingFixture: 'localstorage-auth-token/failing-login.ts',
    fixedFixture: 'localstorage-auth-token/fixed-login.ts',
    rule: {
      id: 'rule_no_browser_auth_token_storage',
      title: 'Do not store auth tokens in browser storage',
      statement:
        'Auth tokens must not be stored in localStorage or sessionStorage. Use the secure httpOnly cookie flow.',
      category: 'security' as RuleCategory,
      scope: 'src/auth/**/*.ts',
      checkSpec: { type: 'localstorage_auth_token' },
      rationale:
        'localStorage/sessionStorage auth tokens are readable by injected JavaScript after XSS.',
    },
    expectedReason: 'Auth token written to localStorage/sessionStorage',
    expectedEvidence: "localStorage.setItem('accessToken', accessToken);",
  },
  {
    id: 'import-boundary',
    filePath: 'src/api/orders/route.ts',
    base: `export async function GET() {
  return Response.json({ orders: [] });
}
`,
    failingFixture: 'import-boundary/failing-route.ts',
    fixedFixture: 'import-boundary/fixed-route.ts',
    rule: {
      id: 'rule_api_routes_use_service_layer',
      title: 'API routes use service layer',
      statement:
        'API route handlers must not import the database directly. Use the service layer boundary.',
      category: 'architecture' as RuleCategory,
      scope: 'src/api/**/*.ts',
      checkSpec: {
        type: 'forbidden_import',
        forbidden_imports: ['\\.\\./\\.\\./db$'],
        reason:
          'API route imports the database directly; this boundary requires route handlers to call the service layer.',
        suggested_fix:
          'Remove the direct database import and call the matching service module instead.',
      },
      rationale:
        'Direct database access in route handlers bypasses shared auth, validation, and auditing conventions.',
    },
    expectedReason: 'API route imports the database directly',
    expectedEvidence: "import { db } from '../../db';",
  },
  {
    id: 'payment-idempotency',
    filePath: 'src/payments/retry.ts',
    base: `export async function retryCapture(_paymentId: string) {
  return { ok: true };
}
`,
    failingFixture: 'payment-idempotency/failing-retry.ts',
    fixedFixture: 'payment-idempotency/fixed-retry.ts',
    rule: {
      id: 'rule_payment_capture_idempotency',
      title: 'Payment capture retries use idempotency key',
      statement:
        'Payment capture retries must include an idempotency key so retries cannot double-charge.',
      category: 'correctness' as RuleCategory,
      scope: 'src/payments/**/*.ts',
      checkSpec: {
        type: 'required_pattern_for_call',
        call_pattern: 'paymentProvider\\.capture\\(',
        required_pattern: 'idempotencyKey',
        reason:
          'Payment capture call was added without an idempotency key, so a retry can double-charge.',
        suggested_fix:
          'Create or reuse a stable idempotencyKey and pass it with the capture request.',
      },
      rationale:
        'Network retries can submit the same capture more than once unless the provider receives a stable idempotency key.',
    },
    expectedReason: 'without an idempotency key',
    expectedEvidence: 'return paymentProvider.capture(paymentId);',
  },
];

async function main(): Promise<void> {
  const results = [];
  for (const testCase of CASES) {
    results.push(await runCase(testCase));
  }

  console.log('DETERMINISTIC GUARDRAILS: PASS');
  console.log('');
  for (const result of results) {
    console.log(`Case: ${result.id}`);
    console.log(`Temp repo: ${result.workdir}`);
    printSection('BEFORE trace review HEAD', result.before);
    printSection('AFTER trace review HEAD', result.after);
  }
}

async function runCase(testCase: typeof CASES[number]): Promise<{
  id: string;
  workdir: string;
  before: string;
  after: string;
}> {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), `trace-${testCase.id}-`));
  const targetPath = path.join(workdir, testCase.filePath);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, testCase.base, 'utf-8');
  fs.writeFileSync(path.join(workdir, '.gitignore'), '.trace/\n', 'utf-8');

  git(workdir, ['init']);
  await seedTrace(workdir, testCase);
  git(workdir, ['add', '.']);
  git(workdir, [
    '-c',
    'user.email=trace@example.test',
    '-c',
    'user.name=Trace Test',
    'commit',
    '-m',
    `base ${testCase.id}`,
  ]);

  fs.copyFileSync(path.join(cliRoot, 'fixtures', testCase.failingFixture), targetPath);
  const before = trace(workdir, ['review', 'HEAD']);
  assertIncludes(before, '1 violation(s) found.', `${testCase.id} should fail before fix`);
  assertIncludes(before, testCase.rule.id, `${testCase.id} should name the rule`);
  assertIncludes(before, `File: ${testCase.filePath}`, `${testCase.id} should show file`);
  assertIncludes(before, 'Line:', `${testCase.id} should show line`);
  assertIncludes(before, testCase.expectedReason, `${testCase.id} should explain violation`);
  assertIncludes(before, 'Suggested fix:', `${testCase.id} should show suggested fix`);
  assertIncludes(before, testCase.expectedEvidence, `${testCase.id} should show evidence`);

  fs.copyFileSync(path.join(cliRoot, 'fixtures', testCase.fixedFixture), targetPath);
  const after = trace(workdir, ['review', 'HEAD']);
  assertIncludes(after, testCase.rule.title, `${testCase.id} should still show the rule`);
  assertIncludes(after, 'passed', `${testCase.id} should pass after fix`);
  if (after.includes('violation(s) found')) {
    throw new Error(`${testCase.id} still reports a violation after fix`);
  }

  return { id: testCase.id, workdir, before, after };
}

async function seedTrace(workdir: string, testCase: typeof CASES[number]): Promise<void> {
  const tracePath = path.join(workdir, '.trace');
  fs.mkdirSync(path.join(tracePath, 'runs'), { recursive: true });
  fs.mkdirSync(path.join(tracePath, 'generated'), { recursive: true });
  fs.writeFileSync(
    path.join(tracePath, 'config.json'),
    JSON.stringify(
      {
        version: 1,
        project_name: testCase.id,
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
      id: testCase.rule.id,
      title: testCase.rule.title,
      statement: testCase.rule.statement,
      category: testCase.rule.category,
      severity: 'block',
      enforcement_mode: 'block',
      check_type: 'deterministic',
      check_spec: JSON.stringify(testCase.rule.checkSpec),
      active: true,
    },
    [
      {
        rule_id: testCase.rule.id,
        scope_type: 'path_glob',
        pattern: testCase.rule.scope,
        description: testCase.rule.statement,
      },
    ],
    {
      rule_id: testCase.rule.id,
      source_type: 'architecture_decision',
      source_ref: `${testCase.id}-fixture`,
      author: 'trace',
      rationale: testCase.rule.rationale,
      good_example: 'See fixed fixture.',
      bad_example: 'See failing fixture.',
    },
  );

  const dao = new LocalDAO(db);
  dao.insertMemory({
    content: testCase.rule.statement,
    reason: testCase.rule.rationale,
    type: 'decision',
    project: 'default',
    team: 'default',
    owner: 'trace',
    confidence: 1,
    scope_globs: [path.dirname(testCase.filePath) + '/**'],
    tags: ['guardrail', testCase.id],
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

function printSection(title: string, body: string): void {
  console.log('--- ' + title + ' ---');
  console.log(body.trim());
  console.log('');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
