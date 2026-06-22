import * as fs from 'node:fs';
import * as path from 'node:path';
import chalk from 'chalk';
import { getDb, runMigrations, saveDb } from '../db/index.js';
import { runMigrationsV2 } from '../db/schema-v2.js';
import { applyStarterPackToDb, printApplyResult, printUnknownPack, resolvePackId } from './packs.js';
import { getStarterPack } from '../packs/starter-packs.js';
import { generateInstructionFiles, printGeneratedFiles } from './gen.js';

interface InitOptions {
  generate?: boolean;
  hooks?: boolean;
  pack?: string;
  quickstart?: boolean;
}

export async function initCommand(opts: InitOptions = {}): Promise<void> {
  const cwd = process.cwd();
  const tracePath = path.join(cwd, '.trace');
  const requestedPack = opts.pack ?? (opts.quickstart ? 'auto' : undefined);
  const shouldGenerate = opts.generate === true || opts.quickstart === true;
  const resolvedPack = requestedPack ? resolvePackId(requestedPack) : undefined;

  if (resolvedPack && !getStarterPack(resolvedPack)) {
    printUnknownPack(requestedPack ?? resolvedPack);
    process.exit(1);
  }

  if (fs.existsSync(tracePath)) {
    console.log('Trace already initialized in this project.');
    console.log('');
    if (resolvedPack) {
      printAutoSelection(requestedPack, resolvedPack);
      await applyPackToExistingProject(tracePath, resolvedPack, !shouldGenerate);
    }
    const generated = shouldGenerate ? await generateOrExit(cwd, tracePath) : false;
    if (resolvedPack || shouldGenerate) {
      printNextSteps(opts.hooks === true, resolvedPack, generated);
      return;
    }
    printNextSteps(opts.hooks === true, resolvedPack, generated);
    process.exit(0);
  }

  if (opts.quickstart) {
    console.log('Quickstart: applying the recommended starter pack and generating agent instructions.');
    console.log('');
  }

  fs.mkdirSync(tracePath, { recursive: true });
  for (const dir of ['rules', 'runs', 'generated', 'handoffs', 'briefs', 'benchmarks']) {
    fs.mkdirSync(path.join(tracePath, dir), { recursive: true });
  }

  const db = await getDb(tracePath);
  runMigrations(db);
  runMigrationsV2(db);
  printAutoSelection(requestedPack, resolvedPack);
  const packResult = resolvedPack ? applyPackOrExit(db, resolvedPack) : null;
  saveDb(db, tracePath);
  db.close();

  const projectName = path.basename(cwd);
  const config = {
    version: 1,
    project_name: projectName,
    default_team: process.env.TRACE_TEAM ?? projectName,
    local_first: true,
    created_at: new Date().toISOString(),
  };
  fs.writeFileSync(
    path.join(tracePath, 'config.json'),
    JSON.stringify(config, null, 2) + '\n',
  );

  const gitignorePath = path.join(cwd, '.gitignore');
  if (fs.existsSync(gitignorePath)) {
    const content = fs.readFileSync(gitignorePath, 'utf-8');
    if (!content.includes('.trace')) {
      const separator = content.endsWith('\n') ? '' : '\n';
      fs.appendFileSync(gitignorePath, `${separator}.trace/\n`);
    }
  } else {
    fs.writeFileSync(gitignorePath, '.trace/\n');
  }

  fs.writeFileSync(path.join(tracePath, 'README.md'), renderTraceReadme(projectName), 'utf-8');
  fs.writeFileSync(path.join(tracePath, 'generated', 'TRACE_QUICKSTART.md'), renderQuickstart(), 'utf-8');

  console.log(`${chalk.green('✓')} Initialized Trace in .trace/`);
  console.log('');
  console.log('Created:');
  console.log('  .trace/trace.db');
  console.log('  .trace/config.json');
  console.log('  .trace/generated/TRACE_QUICKSTART.md');
  console.log('  .trace/{runs,handoffs,briefs,benchmarks}');
  console.log('');
  if (packResult) {
    printApplyResult(packResult, { showNext: !shouldGenerate });
  }
  const generated = shouldGenerate ? await generateOrExit(cwd, tracePath) : false;
  printNextSteps(opts.hooks === true, resolvedPack, generated);
}

async function applyPackToExistingProject(
  tracePath: string,
  packId: string,
  showNext: boolean,
): Promise<void> {
  const db = await getDb(tracePath);
  runMigrations(db);
  runMigrationsV2(db);
  const result = applyPackOrExit(db, packId);
  saveDb(db, tracePath);
  db.close();
  printApplyResult(result, { showNext });
}

function applyPackOrExit(db: Awaited<ReturnType<typeof getDb>>, packId: string) {
  try {
    return applyStarterPackToDb(db, packId);
  } catch {
    printUnknownPack(packId);
    process.exit(1);
  }
}

async function generateOrExit(cwd: string, tracePath: string): Promise<boolean> {
  const result = await generateInstructionFiles(cwd, tracePath);
  if (result.activeRuleCount === 0) {
    console.log('No active rules found, so agent instructions were not generated.');
    console.log('');
    return false;
  }
  printGeneratedFiles(result.activeRuleCount);
  console.log('');
  return true;
}

function printNextSteps(hooksRequested: boolean, pack?: string, generated?: boolean): void {
  console.log('Next steps:');
  console.log(`  1. ${pack ? 'Inspect starter rules:' : 'Add a starter pack:'}   ${pack ? 'trace rule list' : 'trace packs list'}`);
  if (generated) {
    console.log('  2. Prepare coding context:   trace prepare-context --diff HEAD~1');
    console.log('  3. Review a diff:            trace review HEAD~1');
    console.log('  4. Repair cache violations:  trace repair <vio_id>');
    console.log('  5. Record feedback:          trace learn <vio_id> --feedback useful');
    console.log('  6. Inspect memory:           trace runs recent');
  } else {
    console.log('  2. Generate agent context:   trace gen');
    console.log('  3. Prepare coding context:   trace prepare-context --diff HEAD~1');
    console.log('  4. Review a diff:            trace review HEAD~1');
    console.log('  5. Repair cache violations:  trace repair <vio_id>');
    console.log('  6. Record feedback:          trace learn <vio_id> --feedback useful');
    console.log('  7. Inspect memory:           trace runs recent');
  }
  console.log('');
  console.log(`Automation: ${hooksRequested ? 'run trace hooks install next' : 'trace hooks install --pre-commit'}`);
  console.log('Quickstart: .trace/generated/TRACE_QUICKSTART.md');
}

function printAutoSelection(requestedPack: string | undefined, resolvedPack: string | undefined): void {
  if (requestedPack !== 'auto' || !resolvedPack) return;
  console.log(`Auto-selected starter pack: ${chalk.cyan(resolvedPack)}`);
  console.log('');
}

function renderTraceReadme(projectName: string): string {
  return `# Trace Local Store

This directory is the local Trace store for ${projectName}.

Trace keeps repo-local memory, rules, review runs, violations, repair attempts, feedback, handoffs, briefs, and benchmark results here.

The SQLite database is the source of truth for the local MVP:

- trace.db
- config.json
- generated/
- runs/
- handoffs/
- briefs/
- benchmarks/

Do not commit this directory unless your team deliberately decides to share local Trace state through git.
`;
}

function renderQuickstart(): string {
  return `# Trace Quickstart

Trace is local-first engineering memory that acts.

## Starter packs

\`\`\`bash
trace setup
trace init --quickstart
trace doctor
trace doctor --json
trace setup --json
trace packs list
trace packs recommend
trace packs apply auto
\`\`\`

## First loop

\`\`\`bash
trace rule add
trace gen
trace prepare-context --diff HEAD~1
trace review HEAD~1
trace review HEAD~1 --json
trace repair <vio_id>
trace review HEAD~1
trace learn <vio_id> --feedback useful
\`\`\`

## Automation

\`\`\`bash
trace hooks install --pre-commit
trace hooks status
trace doctor
trace doctor --json
\`\`\`

## Inspection

\`\`\`bash
trace runs recent
trace runs recent --json
trace violation view <vio_id>
trace violation view <vio_id> --json
trace sync status
\`\`\`

## Sync preview

\`\`\`bash
trace sync push --dry-run
\`\`\`

Use \`trace sync push --yes\` only after Supabase credentials and schema are configured.
`;
}
