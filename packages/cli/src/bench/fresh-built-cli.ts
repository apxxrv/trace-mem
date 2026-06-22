import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../../../..');
const traceBin = path.join(repoRoot, 'packages/cli/dist/bin/trace.js');

async function main(): Promise<void> {
  if (!fs.existsSync(traceBin)) {
    throw new Error('Built CLI not found. Run: npm run build:cli');
  }

  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-built-cli-'));
  writeSaasFixture(workdir);
  git(workdir, ['init']);

  const setup = trace(workdir, ['setup']);
  assertIncludes(setup, 'Applied 2 setup steps', 'built CLI setup should apply quickstart and hooks');
  assertIncludes(setup, 'Trace setup looks ready', 'built CLI setup should leave repo ready');

  const doctorJson = parseJson<DoctorJson>(trace(workdir, ['doctor', '--json']), 'doctor --json');
  assertEquals(doctorJson.ready, true, 'built CLI doctor should report ready');
  assertEquals(doctorJson.next_command, 'trace review HEAD~1', 'built CLI doctor should expose next review command');

  assertFileExists(path.join(workdir, '.trace/trace.db'));
  assertFileExists(path.join(workdir, 'AGENTS.md'));
  assertFileExists(path.join(workdir, '.cursor/rules/trace-generated.mdc'));

  console.log('FRESH BUILT CLI: PASS');
  console.log('');
  console.log('Temp repo: ' + workdir);
  printSection('node dist trace setup', setup);
  printSection('node dist trace doctor --json', JSON.stringify(doctorJson, null, 2));
}

interface DoctorJson {
  ready: boolean;
  next_command: string;
}

function trace(workdir: string, args: string[]): string {
  return execFileSync('node', [traceBin, ...args], {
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

function assertFileExists(filePath: string): void {
  if (!fs.existsSync(filePath)) {
    throw new Error(`expected file to exist: ${filePath}`);
  }
}

function parseJson<T>(output: string, command: string): T {
  try {
    return JSON.parse(output) as T;
  } catch (error) {
    throw new Error(`${command} did not return valid JSON: ${error instanceof Error ? error.message : String(error)}`);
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
