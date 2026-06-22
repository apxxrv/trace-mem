import * as fs from 'node:fs';
import * as path from 'node:path';
import chalk from 'chalk';
import {
  getDb,
  getRuleById,
  insertRule,
  runMigrations,
  saveDb,
  type Database,
} from '../db/index.js';
import { runMigrationsV2 } from '../db/schema-v2.js';
import { getStarterPack, STARTER_PACKS, type StarterPack, type StarterRule } from '../packs/starter-packs.js';
import { recommendStarterPack, type PackRecommendation } from '../packs/detector.js';

export interface PackApplyResult {
  pack: StarterPack;
  installed: string[];
  skipped: string[];
}

function getTracePath(): string {
  const tracePath = path.join(process.cwd(), '.trace');
  if (!fs.existsSync(tracePath)) {
    console.error('Not a trace project. Run "trace init" first.');
    process.exit(1);
  }
  return tracePath;
}

export async function packsListCommand(): Promise<void> {
  console.log(chalk.bold('Trace Starter Packs'));
  console.log('');
  for (const pack of STARTER_PACKS) {
    console.log(`${chalk.cyan(pack.id)} — ${pack.title}`);
    console.log(`  Audience: ${pack.audience}`);
    console.log(`  Rules:    ${pack.rules.length}`);
    console.log(`  Mode:     ${pack.defaultMode}`);
    console.log('');
  }
  console.log('Apply one with: trace packs apply <pack-id>');
}

export async function packsRecommendCommand(): Promise<void> {
  const recommendation = recommendStarterPack(process.cwd());
  printRecommendation(recommendation);
}

export async function packsExplainCommand(packId: string): Promise<void> {
  const pack = getStarterPack(packId);
  if (!pack) {
    printUnknownPack(packId);
    process.exit(1);
  }

  console.log(`${chalk.bold(pack.title)} (${chalk.cyan(pack.id)})`);
  console.log('');
  console.log(`Audience: ${pack.audience}`);
  console.log(`Mode:     ${pack.defaultMode}`);
  console.log('');
  console.log(pack.description);
  console.log('');
  console.log(chalk.bold(`Rules (${pack.rules.length})`));
  for (const rule of pack.rules) {
    console.log(`- ${formatSeverity(rule.severity)} ${rule.id}`);
    console.log(`  ${rule.title}`);
    console.log(`  Scope: ${rule.scopes.map((scope) => scope.pattern).join(', ')}`);
  }
}

export async function packsApplyCommand(packId: string): Promise<void> {
  const tracePath = getTracePath();
  const db = await getDb(tracePath);
  runMigrations(db);
  runMigrationsV2(db);

  const resolvedPackId = resolvePackId(packId);
  const result = applyStarterPackToDb(db, resolvedPackId);
  saveDb(db, tracePath);
  db.close();

  printApplyResult(result);
}

export function applyStarterPackToDb(db: Database, packId: string): PackApplyResult {
  const pack = getStarterPack(packId);
  if (!pack) {
    throw new Error(`Unknown starter pack: ${packId}`);
  }

  const installed: string[] = [];
  const skipped: string[] = [];

  for (const starterRule of pack.rules) {
    if (getRuleById(db, starterRule.id)) {
      skipped.push(starterRule.id);
      continue;
    }

    insertStarterRule(db, starterRule);
    installed.push(starterRule.id);
  }

  return { pack, installed, skipped };
}

export function resolvePackId(packId: string): string {
  if (packId !== 'auto') return packId;
  return recommendStarterPack(process.cwd()).packId;
}

function insertStarterRule(db: Database, starterRule: StarterRule): void {
  insertRule(
    db,
    {
      id: starterRule.id,
      title: starterRule.title,
      statement: starterRule.statement,
      category: starterRule.category,
      severity: starterRule.severity,
      enforcement_mode: starterRule.enforcement_mode,
      check_type: starterRule.check_type,
      check_spec: starterRule.check_spec,
      active: true,
    },
    starterRule.scopes.map((scope) => ({
      ...scope,
      rule_id: starterRule.id,
    })),
    {
      ...starterRule.source,
      rule_id: starterRule.id,
    },
  );
}

export function printApplyResult(
  result: PackApplyResult,
  options: { showNext?: boolean } = {},
): void {
  const showNext = options.showNext ?? true;
  console.log(`${chalk.green('✓')} Applied starter pack: ${chalk.cyan(result.pack.id)} (${result.pack.title})`);
  console.log(`Installed: ${result.installed.length}`);
  console.log(`Skipped existing: ${result.skipped.length}`);

  if (result.installed.length > 0) {
    console.log('');
    console.log(chalk.bold('Installed rules:'));
    for (const id of result.installed) console.log(`  ${id}`);
  }

  if (result.skipped.length > 0) {
    console.log('');
    console.log(chalk.bold('Already present:'));
    for (const id of result.skipped) console.log(`  ${id}`);
  }

  console.log('');
  if (showNext) console.log('Next: trace rules relevant --diff HEAD~1');
}

export function printUnknownPack(packId: string): void {
  console.error(`Unknown starter pack: ${packId}`);
  console.error(`Available packs: auto, ${STARTER_PACKS.map((pack) => pack.id).join(', ')}`);
}

export function printRecommendation(recommendation: PackRecommendation): void {
  console.log(chalk.bold('Trace Starter Pack Recommendation'));
  console.log('');
  console.log(`Recommended: ${chalk.cyan(recommendation.packId)}`);
  console.log(`Confidence:  ${recommendation.confidence}`);
  console.log(`Reason:      ${recommendation.reason}`);
  console.log('');
  console.log(chalk.bold('Scores'));
  for (const [packId, score] of Object.entries(recommendation.scores)) {
    console.log(`  ${packId}: ${score}`);
  }
  console.log('');
  console.log(chalk.bold('Signals'));
  if (recommendation.signals.length === 0) {
    console.log('  none');
  } else {
    for (const signal of recommendation.signals) {
      console.log(`  ${signal.label}`);
      for (const evidence of signal.evidence.slice(0, 5)) {
        console.log(`    - ${evidence}`);
      }
    }
  }
  console.log('');
  console.log(`Apply with: trace init --pack ${recommendation.packId}`);
  console.log('Or let Trace choose: trace init --pack auto');
}

function formatSeverity(severity: string): string {
  if (severity === 'block') return chalk.red('[block]');
  if (severity === 'warn') return chalk.yellow('[warn]');
  if (severity === 'require_approval') return chalk.magenta('[approval]');
  return `[${severity}]`;
}
