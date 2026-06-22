import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import chalk from 'chalk';
import { getActiveRules, getDb, listRecentCheckRuns, runMigrations } from '../db/index.js';
import { runMigrationsV2 } from '../db/schema-v2.js';
import { getChangedFiles } from '../diff/parser.js';
import { matchRulesToFiles, type RuleWithScopes } from '../diff/scope-matcher.js';
import { recall } from './recall.js';
import type { RuleSource } from '../types.js';

interface PrepareContextOptions {
  diff?: string;
  files?: string[];
  query?: string;
  limit?: string;
}

export async function prepareContextCommand(opts: PrepareContextOptions): Promise<void> {
  const tracePath = path.join(process.cwd(), '.trace');
  if (!fs.existsSync(tracePath)) {
    console.error('Not a trace project. Run "trace init" first.');
    process.exit(1);
  }

  const project = process.env.TRACE_PROJECT ?? 'default';
  const team = process.env.TRACE_TEAM ?? project;
  const limit = Math.max(1, Math.min(Number(opts.limit ?? '8') || 8, 20));
  const files = await resolveFiles(opts);

  const db = await getDb(tracePath);
  runMigrations(db);
  runMigrationsV2(db);

  const activeRules = getActiveRules(db);
  const matchedRules = matchRulesToFiles(
    files,
    activeRules.map(toRuleWithScopes),
  ).slice(0, limit);
  const recentRuns = listRecentCheckRuns(db, 3);

  const memoryOutput = await recall({
    project,
    team,
    files,
    diff: opts.diff,
    query: opts.query,
    limit,
    tracePath,
    remote: false,
  });

  db.close();

  console.log(chalk.bold('Trace Context'));
  console.log(`Project: ${project}`);
  console.log(`Team: ${team}`);
  console.log(`Scope: ${formatScope(opts, files)}`);
  if (opts.query) console.log(`Query: ${opts.query}`);
  console.log('');

  console.log(chalk.bold('Files'));
  if (files.length === 0) {
    console.log('- none detected');
  } else {
    for (const file of files) console.log(`- ${file}`);
  }
  console.log('');

  console.log(chalk.bold(`Relevant memories (${memoryOutput.total})`));
  if (memoryOutput.results.length === 0) {
    console.log('- none');
  } else {
    for (const memory of memoryOutput.results) {
      console.log(`- [${memory.type}] ${memory.id}`);
      console.log(`  ${memory.content}`);
      if (memory.reason) console.log(`  Why: ${memory.reason}`);
      if (memory.scope_globs.length) console.log(`  Scope: ${memory.scope_globs.join(', ')}`);
      console.log(`  Match: ${memory.match_source}`);
    }
  }
  console.log('');

  console.log(chalk.bold(`Relevant rules (${matchedRules.length})`));
  if (matchedRules.length === 0) {
    console.log('- none');
  } else {
    for (const match of matchedRules) {
      const source = match.rule.source as RuleSource | null | undefined;
      console.log(`- [${match.rule.severity}] ${match.rule.id}: ${match.rule.title}`);
      console.log(`  Statement: ${match.rule.statement}`);
      console.log(`  Files: ${match.matched_files.join(', ')}`);
      console.log(`  Why: ${source?.rationale ?? match.rule.statement}`);
    }
  }
  console.log('');

  console.log(chalk.bold('Recent review memory'));
  if (recentRuns.length === 0) {
    console.log('- no previous check runs');
  } else {
    for (const { checkRun, violations } of recentRuns) {
      console.log(`- ${checkRun.id}: ${checkRun.base_ref} -> ${checkRun.head_ref}, violations=${violations.length}`);
      for (const violation of violations.slice(0, 3)) {
        console.log(`  ${violation.status} ${violation.id}: ${violation.file_path}${formatLine(violation.line_start, violation.line_end)} (${violation.rule_id})`);
      }
    }
  }
  console.log('');

  console.log(chalk.bold('Agent instruction'));
  console.log('- Use the memories above as project-specific context, not generic advice.');
  console.log('- Follow the relevant active rules for this scope.');
  console.log('- After editing, run: trace review <ref> or trace review --staged.');
}

async function resolveFiles(opts: PrepareContextOptions): Promise<string[]> {
  if (opts.files?.length) return opts.files;
  if (opts.diff) {
    const changedFiles = await getChangedFiles(opts.diff);
    return changedFiles.map((file) => file.path);
  }

  try {
    const output = execFileSync('git', ['diff', '--name-only', 'HEAD'], {
      encoding: 'utf-8',
      cwd: process.cwd(),
    });
    return output.split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

function toRuleWithScopes(rule: ReturnType<typeof getActiveRules>[number]): RuleWithScopes {
  return {
    id: rule.id,
    title: rule.title,
    statement: rule.statement,
    category: rule.category,
    severity: rule.severity,
    enforcement_mode: rule.enforcement_mode,
    check_type: rule.check_type,
    check_spec: rule.check_spec,
    scopes: rule.scopes,
    source: rule.source,
  };
}

function formatScope(opts: PrepareContextOptions, files: string[]): string {
  if (opts.diff) return `git diff ${opts.diff}`;
  if (opts.files?.length) return opts.files.join(', ');
  return files.length ? 'working tree' : 'working tree (no changed files detected)';
}

function formatLine(start: number | null, end: number | null): string {
  if (!start) return '';
  if (end && end !== start) return `:${start}-${end}`;
  return `:${start}`;
}
