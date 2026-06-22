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
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-starter-pack-'));
  const authPath = path.join(workdir, 'src/auth/login.ts');

  fs.mkdirSync(path.dirname(authPath), { recursive: true });
  fs.writeFileSync(
    authPath,
    `export async function persistLogin(_accessToken: string) {
  return { ok: true };
}
`,
    'utf-8',
  );

  git(workdir, ['init']);

  const recommendation = trace(workdir, ['packs', 'recommend']);
  assertIncludes(recommendation, 'Recommended: ai-startup', 'small repo should recommend ai-startup');
  assertIncludes(recommendation, 'JavaScript/TypeScript project', 'recommendation should explain detected signals');

  const list = trace(workdir, ['packs', 'list']);
  assertIncludes(list, 'ai-startup', 'packs list should include ai-startup');
  assertIncludes(list, 'startup-saas', 'packs list should include startup-saas');
  assertIncludes(list, 'enterprise-baseline', 'packs list should include enterprise-baseline');

  const explain = trace(workdir, ['packs', 'explain', 'ai-startup']);
  assertIncludes(explain, 'Do not commit secrets', 'packs explain should show starter rules');
  assertIncludes(explain, 'Do not store auth tokens in browser storage', 'packs explain should show auth token rule');

  const init = trace(workdir, ['init', '--pack', 'ai-startup']);
  assertIncludes(init, 'Initialized Trace in .trace/', 'init should initialize Trace');
  assertIncludes(init, 'Applied starter pack: ai-startup', 'init --pack should apply starter pack');
  assertIncludes(init, 'Installed: 7', 'ai-startup should install seven rules');

  const duplicateApply = trace(workdir, ['packs', 'apply', 'ai-startup']);
  assertIncludes(duplicateApply, 'Installed: 0', 're-applying pack should not duplicate rules');
  assertIncludes(duplicateApply, 'Skipped existing: 7', 're-applying pack should skip existing rules');

  const rules = trace(workdir, ['rule', 'list']);
  assertIncludes(rules, 'rule_starter_no_browser_token_storage', 'rule list should show starter auth token rule');
  assertIncludes(rules, 'rule_starter_no_committed_secrets', 'rule list should show starter secrets rule');

  git(workdir, ['add', '.']);
  git(workdir, [
    '-c',
    'user.email=trace@example.test',
    '-c',
    'user.name=Trace Test',
    'commit',
    '-m',
    'base auth file',
  ]);

  fs.writeFileSync(
    authPath,
    `export async function persistLogin(accessToken: string) {
  localStorage.setItem('accessToken', accessToken);
  return { ok: true };
}
`,
    'utf-8',
  );

  const before = trace(workdir, ['review', 'HEAD']);
  assertIncludes(before, '1 violation(s) found.', 'starter pack review should catch auth token browser storage');
  assertIncludes(before, 'rule_starter_no_browser_token_storage', 'review should name starter auth token rule');
  assertIncludes(before, 'File: src/auth/login.ts', 'review should show the file');
  assertIncludes(before, 'Suggested fix:', 'review should show suggested fix');

  const saas = runSaasRecommendationCase();
  const enterprise = runEnterpriseRecommendationCase();
  const quickstart = runQuickstartCase();

  console.log('STARTER PACKS: PASS');
  console.log('');
  console.log('Temp repo: ' + workdir);
  printSection('trace packs recommend', recommendation);
  printSection('trace packs list', list);
  printSection('trace packs explain ai-startup', explain);
  printSection('trace init --pack ai-startup', init);
  printSection('trace packs apply ai-startup', duplicateApply);
  printSection('trace review HEAD', before);
  printSection('saas trace packs recommend', saas.recommendation);
  printSection('saas trace init --pack auto', saas.initAuto);
  printSection('saas trace packs apply auto', saas.applyAuto);
  printSection('enterprise trace packs recommend', enterprise.recommendation);
  printSection('quickstart trace init --quickstart', quickstart.initQuickstart);
}

function runSaasRecommendationCase(): { recommendation: string; initAuto: string; applyAuto: string } {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-starter-pack-saas-'));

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

  const recommendation = trace(workdir, ['packs', 'recommend']);
  assertIncludes(recommendation, 'Recommended: startup-saas', 'SaaS repo should recommend startup-saas');
  assertIncludes(recommendation, 'Payment dependency or payment paths detected', 'SaaS recommendation should show payment evidence');
  assertIncludes(recommendation, 'Webhook handlers detected', 'SaaS recommendation should show webhook evidence');

  const initAuto = trace(workdir, ['init', '--pack', 'auto']);
  assertIncludes(initAuto, 'Auto-selected starter pack: startup-saas', 'init --pack auto should show SaaS selection');
  assertIncludes(initAuto, 'Applied starter pack: startup-saas', 'init --pack auto should apply SaaS starter pack');
  assertIncludes(initAuto, 'Installed: 10', 'startup-saas should install ten rules');

  const applyAuto = trace(workdir, ['packs', 'apply', 'auto']);
  assertIncludes(applyAuto, 'Applied starter pack: startup-saas', 'packs apply auto should resolve the SaaS starter pack');
  assertIncludes(applyAuto, 'Installed: 0', 'packs apply auto should not duplicate existing SaaS rules');
  assertIncludes(applyAuto, 'Skipped existing: 10', 'packs apply auto should skip existing SaaS rules');

  return { recommendation, initAuto, applyAuto };
}

function runEnterpriseRecommendationCase(): { recommendation: string } {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-starter-pack-enterprise-'));

  writeFile(workdir, 'package.json', JSON.stringify({
    workspaces: ['apps/*', 'packages/*'],
    dependencies: {
      next: '^14.0.0',
      react: '^18.0.0',
    },
    devDependencies: {
      typescript: '^5.0.0',
    },
  }, null, 2));
  writeFile(workdir, '.github/workflows/ci.yml', 'name: ci\non: [push]\njobs: {}\n');
  writeFile(workdir, 'apps/web/package.json', '{"name":"web"}\n');
  writeFile(workdir, 'packages/api/package.json', '{"name":"api"}\n');
  writeFile(workdir, 'infra/main.tf', 'terraform {}\n');
  writeFile(workdir, 'packages/api/src/auth/session.ts', 'export const auth = true;\n');

  const recommendation = trace(workdir, ['packs', 'recommend']);
  assertIncludes(recommendation, 'Recommended: enterprise-baseline', 'team-scale repo should recommend enterprise-baseline');
  assertIncludes(recommendation, 'GitHub Actions workflows detected', 'enterprise recommendation should show CI evidence');
  assertIncludes(recommendation, 'Monorepo/workspace structure detected', 'enterprise recommendation should show workspace evidence');

  return { recommendation };
}

function runQuickstartCase(): { initQuickstart: string } {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-starter-pack-quickstart-'));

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

  const initQuickstart = trace(workdir, ['init', '--quickstart']);
  assertIncludes(initQuickstart, 'Quickstart: applying the recommended starter pack', 'quickstart should describe the automated path');
  assertIncludes(initQuickstart, 'Auto-selected starter pack: startup-saas', 'quickstart should auto-select a starter pack');
  assertIncludes(initQuickstart, 'Applied starter pack: startup-saas', 'quickstart should apply the selected starter pack');
  assertIncludes(initQuickstart, 'Generated:', 'quickstart should generate agent instruction files');
  assertIncludes(initQuickstart, 'Prepare coding context:', 'quickstart next steps should skip manual trace gen');

  assertFileExists(path.join(workdir, 'AGENTS.md'));
  assertFileExists(path.join(workdir, '.cursor/rules/trace-generated.mdc'));
  assertFileExists(path.join(workdir, '.trace/generated/CLAUDE.trace.md'));

  return { initQuickstart };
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

function assertFileExists(filePath: string): void {
  if (!fs.existsSync(filePath)) {
    throw new Error(`expected file to exist: ${filePath}`);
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
