import * as fs from 'node:fs';
import * as path from 'node:path';
import chalk from 'chalk';
import { getDb, getActiveRules } from '../db/index.js';
import { generateAgentsMd } from '../generators/agents-md.js';
import { generateClaudeMd } from '../generators/claude-md.js';
import { generateCursorRules } from '../generators/cursor-rules.js';
import type { RuleWithContext } from '../generators/agents-md.js';

export async function genCommand(): Promise<void> {
  const cwd = process.cwd();
  const tracePath = path.join(cwd, '.trace');

  if (!fs.existsSync(tracePath)) {
    console.error('Not a trace project. Run "trace init" first.');
    process.exit(1);
  }

  const result = await generateInstructionFiles(cwd, tracePath);
  if (result.activeRuleCount === 0) {
    console.log('No active rules found. Add rules with: trace rule add');
    return;
  }

  printGeneratedFiles(result.activeRuleCount);
}

export interface GenerateInstructionFilesResult {
  activeRuleCount: number;
}

export async function generateInstructionFiles(
  cwd: string,
  tracePath: string,
): Promise<GenerateInstructionFilesResult> {
  const db = await getDb(tracePath);
  const activeRules = getActiveRules(db);
  db.close();

  if (activeRules.length === 0) {
    return { activeRuleCount: 0 };
  }

  const rules: RuleWithContext[] = activeRules.map((r) => ({
    id: r.id,
    title: r.title,
    statement: r.statement,
    category: r.category,
    severity: r.severity,
    scopes: r.scopes.map((s) => ({ pattern: s.pattern })),
    rationale: r.source?.rationale ?? '',
    good_example: r.source?.good_example ?? null,
    bad_example: r.source?.bad_example ?? null,
  }));

  const agentsMd = generateAgentsMd(rules);
  const claudeMd = generateClaudeMd(rules);
  const cursorRules = generateCursorRules(rules);

  // Write to .trace/generated/
  const genDir = path.join(tracePath, 'generated');
  fs.mkdirSync(genDir, { recursive: true });

  fs.writeFileSync(path.join(genDir, 'AGENTS.md'), agentsMd);
  fs.writeFileSync(path.join(genDir, 'CLAUDE.trace.md'), claudeMd);
  fs.writeFileSync(path.join(genDir, 'cursor-rules.mdc'), cursorRules);

  // Also write to project root and .cursor/rules/
  fs.writeFileSync(path.join(cwd, 'AGENTS.md'), agentsMd);

  const cursorDir = path.join(cwd, '.cursor', 'rules');
  fs.mkdirSync(cursorDir, { recursive: true });
  fs.writeFileSync(path.join(cursorDir, 'trace-generated.mdc'), cursorRules);

  return { activeRuleCount: activeRules.length };
}

export function printGeneratedFiles(activeRuleCount: number): void {
  console.log(`${chalk.green('✓')} Generated:`);
  console.log('  - AGENTS.md');
  console.log('  - .cursor/rules/trace-generated.mdc');
  console.log('  - .trace/generated/CLAUDE.trace.md');
  console.log('');
  console.log(`  ${activeRuleCount} active rules compiled.`);
}
