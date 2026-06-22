import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../../../..');
const cliRoot = path.resolve(__dirname, '../..');
const traceBin = path.join(cliRoot, 'src/bin/trace.ts');
const tsxBin = path.join(repoRoot, 'node_modules/.bin/tsx');

async function main(): Promise<void> {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-doctor-'));
  writeFile(workdir, 'package.json', JSON.stringify({
    dependencies: {
      '@prisma/client': '^5.0.0',
      next: '^14.0.0',
      react: '^18.0.0',
      stripe: '^14.0.0',
    },
    devDependencies: {
      prisma: '^5.0.0',
      typescript: '^5.0.0',
    },
  }, null, 2));
  writeFile(workdir, 'app/api/stripe/webhook/route.ts', 'export async function POST() { return Response.json({ ok: true }); }\n');
  writeFile(workdir, 'prisma/schema.prisma', 'model User { id String @id }\n');
  writeFile(workdir, 'supabase/migrations/001_init.sql', 'select 1;\n');
  writeFile(workdir, 'src/admin/export/users.ts', 'export const exportUsers = () => [];\n');

  const before = trace(workdir, ['doctor']);
  assertIncludes(before, 'Trace project: .trace/ is missing', 'doctor should show missing Trace setup');
  assertIncludes(before, 'fix: trace init --quickstart', 'doctor should suggest quickstart before init');
  assertIncludes(before, 'Next fix', 'doctor should include next fix section');

  const beforeJson = parseDoctorJson(trace(workdir, ['doctor', '--json']));
  assertEquals(beforeJson.ready, false, 'doctor json should mark missing setup as not ready');
  assertEquals(beforeJson.status, 'not_initialized', 'doctor json should mark missing setup as not initialized');
  assertEquals(beforeJson.next_fix, 'trace init --quickstart', 'doctor json should expose first fix');
  assertCheck(beforeJson, 'trace_project', 'fail');
  assertCheck(beforeJson, 'active_rules', 'warn');

  git(workdir, ['init']);

  const init = trace(workdir, ['init', '--quickstart']);
  assertIncludes(init, 'Auto-selected starter pack: startup-saas', 'quickstart should select SaaS pack');
  assertIncludes(init, 'Generated:', 'quickstart should generate agent files');

  const afterQuickstart = trace(workdir, ['doctor']);
  assertIncludes(afterQuickstart, 'Trace project: .trace/ exists', 'doctor should see Trace setup');
  assertIncludes(afterQuickstart, 'Active rules: 10 active rules', 'doctor should count quickstart rules');
  assertIncludes(afterQuickstart, 'Agent instructions: 3/3 generated files present', 'doctor should see generated agent files');
  assertIncludes(afterQuickstart, 'Automation hooks: Trace pre-commit hook is not installed', 'doctor should report missing hook');
  assertIncludes(afterQuickstart, 'trace hooks install --pre-commit', 'doctor should suggest hook install next');

  const afterQuickstartJson = parseDoctorJson(trace(workdir, ['doctor', '--json']));
  assertEquals(afterQuickstartJson.ready, false, 'doctor json should wait for hooks before ready');
  assertEquals(afterQuickstartJson.status, 'needs_attention', 'doctor json should report attention after quickstart');
  assertEquals(afterQuickstartJson.next_fix, 'trace hooks install --pre-commit', 'doctor json should expose hook fix');
  assertCheck(afterQuickstartJson, 'active_rules', 'ok');
  assertCheck(afterQuickstartJson, 'agent_instructions', 'ok');
  assertCheck(afterQuickstartJson, 'automation_hooks', 'warn');

  const hooks = trace(workdir, ['hooks', 'install', '--pre-commit']);
  assertIncludes(hooks, 'Installed Trace hook: pre-commit', 'hook install should succeed');

  const afterHooks = trace(workdir, ['doctor']);
  assertIncludes(afterHooks, 'Automation hooks: pre-commit installed', 'doctor should see installed pre-commit hook');
  assertIncludes(afterHooks, 'Trace setup looks ready. Next useful command: trace review HEAD~1', 'doctor should show ready next step');

  const afterHooksJson = parseDoctorJson(trace(workdir, ['doctor', '--json']));
  assertEquals(afterHooksJson.ready, true, 'doctor json should mark setup ready after hooks');
  assertEquals(afterHooksJson.status, 'ready', 'doctor json should report ready status');
  assertEquals(afterHooksJson.next_fix, null, 'doctor json should have no next fix when ready');
  assertEquals(afterHooksJson.next_command, 'trace review HEAD~1', 'doctor json should expose next useful command');
  assertCheck(afterHooksJson, 'automation_hooks', 'ok');

  const setupCase = runSetupCase();
  const setupJsonCase = runSetupJsonCase();

  console.log('DOCTOR: PASS');
  console.log('');
  console.log('Temp repo: ' + workdir);
  printSection('BEFORE trace doctor', before);
  printSection('BEFORE trace doctor --json', JSON.stringify(beforeJson, null, 2));
  printSection('trace init --quickstart', init);
  printSection('AFTER QUICKSTART trace doctor', afterQuickstart);
  printSection('AFTER QUICKSTART trace doctor --json', JSON.stringify(afterQuickstartJson, null, 2));
  printSection('trace hooks install --pre-commit', hooks);
  printSection('AFTER HOOKS trace doctor', afterHooks);
  printSection('AFTER HOOKS trace doctor --json', JSON.stringify(afterHooksJson, null, 2));
  printSection('trace setup', setupCase.setup);
  printSection('trace setup --json', JSON.stringify(setupCase.setupJson, null, 2));
  printSection('fresh trace setup --json', JSON.stringify(setupJsonCase.setupJson, null, 2));
}

function runSetupCase(): { setup: string; setupJson: SetupJson } {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-setup-'));
  writeSaasFixture(workdir);
  git(workdir, ['init']);

  const setup = trace(workdir, ['setup']);
  assertIncludes(setup, 'Applied 2 setup steps', 'setup should apply quickstart and hook install');
  assertIncludes(setup, 'trace init --quickstart', 'setup should apply quickstart');
  assertIncludes(setup, 'trace hooks install --pre-commit', 'setup should apply hooks');
  assertIncludes(setup, 'Trace setup looks ready', 'setup should finish ready');

  const setupJson = parseSetupJson(trace(workdir, ['setup', '--json']));
  assertEquals(setupJson.report.ready, true, 'setup json should report ready state');
  assertEquals(setupJson.report.next_command, 'trace review HEAD~1', 'setup json should expose next review command');
  assertEquals(setupJson.applied.length, 0, 'setup json should not reapply when already ready');

  return { setup, setupJson };
}

function runSetupJsonCase(): { setupJson: SetupJson } {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-setup-json-'));
  writeSaasFixture(workdir);
  git(workdir, ['init']);

  const setupJson = parseSetupJson(trace(workdir, ['setup', '--json']));
  assertEquals(setupJson.applied.length, 2, 'fresh setup --json should apply quickstart and hooks');
  assertEquals(setupJson.applied[0], 'trace init --quickstart', 'fresh setup --json should apply quickstart first');
  assertEquals(setupJson.applied[1], 'trace hooks install --pre-commit', 'fresh setup --json should apply hooks second');
  assertEquals(setupJson.report.ready, true, 'fresh setup --json should finish ready');

  return { setupJson };
}

function writeSaasFixture(workdir: string): void {
  writeFile(workdir, 'package.json', JSON.stringify({
    dependencies: {
      '@prisma/client': '^5.0.0',
      next: '^14.0.0',
      react: '^18.0.0',
      stripe: '^14.0.0',
    },
    devDependencies: {
      prisma: '^5.0.0',
      typescript: '^5.0.0',
    },
  }, null, 2));
  writeFile(workdir, 'app/api/stripe/webhook/route.ts', 'export async function POST() { return Response.json({ ok: true }); }\n');
  writeFile(workdir, 'prisma/schema.prisma', 'model User { id String @id }\n');
  writeFile(workdir, 'supabase/migrations/001_init.sql', 'select 1;\n');
  writeFile(workdir, 'src/admin/export/users.ts', 'export const exportUsers = () => [];\n');
}

interface DoctorJson {
  ready: boolean;
  status: string;
  next_fix: string | null;
  next_command: string;
  checks: { id: string; status: string; label: string; detail: string; fix?: string }[];
}

interface SetupJson {
  applied: string[];
  skipped: string[];
  report: DoctorJson;
}

function trace(workdir: string, args: string[]): string {
  return execFileSync(tsxBin, [traceBin, ...args], {
    cwd: workdir,
    encoding: 'utf-8',
    env: {
      ...process.env,
      FORCE_COLOR: '0',
      SUPABASE_SERVICE_KEY: '',
      SUPABASE_URL: '',
    },
  });
}

function git(workdir: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd: workdir,
    encoding: 'utf-8',
  });
}

function writeFile(workdir: string, filePath: string, content: string): void {
  const fullPath = path.join(workdir, filePath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, 'utf-8');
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

function assertCheck(report: DoctorJson, id: string, status: string): void {
  const check = report.checks.find((item) => item.id === id);
  if (!check) throw new Error(`doctor json missing check: ${id}`);
  assertEquals(check.status, status, `doctor json check ${id} status`);
}

function parseDoctorJson(output: string): DoctorJson {
  try {
    return JSON.parse(output) as DoctorJson;
  } catch (error) {
    throw new Error(`doctor --json did not return valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function parseSetupJson(output: string): SetupJson {
  try {
    return JSON.parse(output) as SetupJson;
  } catch (error) {
    throw new Error(`setup --json did not return valid JSON: ${error instanceof Error ? error.message : String(error)}`);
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
