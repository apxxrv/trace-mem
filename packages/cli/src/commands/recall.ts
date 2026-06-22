// trace recall — retrieve relevant memories by scope (file paths) and/or keyword.
// Scope matching: expand globs via minimatch, pass resolved paths to RPC/local query.
// Semantic + rerank: stubbed (seam exists, not wired).

import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync, execSync } from 'node:child_process';
import { minimatch } from 'minimatch';
import { getDb } from '../db/index.js';
import { runMigrationsV2 } from '../db/schema-v2.js';
import { LocalDAO, RemoteDAO, type RecallResult, type MatchReason } from '../db/dao.js';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface RecallOptions {
  project: string;
  team: string;
  files?: string[];
  diff?: string;
  query?: string;
  limit?: number;
  tracePath: string;
  remote?: boolean;
}

export interface RecallOutput {
  results: RecallResult[];
  match_sources: Record<string, number>;
  total: number;
  semantic_used: boolean;
  rerank_used: boolean;
}

// ─── Scope expansion ─────────────────────────────────────────────────────────

function expandGlobs(globs: string[], cwd: string): string[] {
  if (!globs.length) return [];
  const expanded: Set<string> = new Set();

  for (const glob of globs) {
    if (!glob.includes('*') && !glob.includes('?')) {
      expanded.add(glob);
      continue;
    }
    const allFiles = walkDir(cwd, 3);
    for (const f of allFiles) {
      const relative = path.relative(cwd, f);
      if (minimatch(relative, glob)) {
        expanded.add(relative);
      }
    }
  }
  return [...expanded];
}

function walkDir(dir: string, maxDepth: number, depth = 0): string[] {
  if (depth > maxDepth) return [];
  const results: string[] = [];
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isFile()) {
        results.push(full);
      } else if (entry.isDirectory()) {
        results.push(...walkDir(full, maxDepth, depth + 1));
      }
    }
  } catch {
    // permission errors, etc.
  }
  return results;
}

// ─── Git changed files ───────────────────────────────────────────────────────

function getWorkingTreeChangedFiles(): string[] {
  try {
    const out = execSync('git diff --name-only HEAD 2>/dev/null || git diff --name-only', { encoding: 'utf-8', cwd: process.cwd() });
    return out.split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

function getDiffChangedFiles(ref: string): string[] {
  try {
    const out = execFileSync('git', ['diff', '--name-only', ref], {
      encoding: 'utf-8',
      cwd: process.cwd(),
    });
    return out.split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

// ─── Dedup + merge ───────────────────────────────────────────────────────────

function dedup(results: RecallResult[]): RecallResult[] {
  const seen = new Set<string>();
  const out: RecallResult[] = [];
  for (const r of results) {
    if (!seen.has(r.id)) {
      seen.add(r.id);
      out.push(r);
    }
  }
  return out;
}

// ─── Semantic recall (stub) ──────────────────────────────────────────────────

async function semanticRecall(_query: string, _project: string, _team: string, _limit: number): Promise<RecallResult[]> {
  // STUB: when embedding-based recall is wired, this will:
  // 1. Embed the query
  // 2. Call match_memories_embedding RPC
  // 3. Return results with match_source: 'semantic'
  return [];
}

// ─── Rerank (stub) ───────────────────────────────────────────────────────────

async function rerank(results: RecallResult[], _query: string): Promise<RecallResult[]> {
  // STUB: when reranking is wired, this will score results against the query
  // using a cross-encoder or LLM judge and re-sort.
  return results;
}

// ─── Main recall ─────────────────────────────────────────────────────────────

export async function recall(opts: RecallOptions): Promise<RecallOutput> {
  const limit = opts.limit ?? 20;
  let allResults: RecallResult[] = [];
  let semanticUsed = false;
  let rerankUsed = false;

  const files = opts.files?.length
    ? opts.files
    : opts.diff
      ? getDiffChangedFiles(opts.diff)
      : getWorkingTreeChangedFiles();
  const expandedFiles = files.flatMap(f => {
    if (f.includes('*') || f.includes('?')) {
      return expandGlobs([f], process.cwd());
    }
    return [f];
  });

  if (opts.remote) {
    const dao = new RemoteDAO();
    const scopeResults = await dao.recallMemories(opts.project, opts.team, expandedFiles, limit);
    allResults.push(...scopeResults);
  } else {
    const db = await getDb(opts.tracePath);
    runMigrationsV2(db);
    const dao = new LocalDAO(db);

    const scopeResults = dao.recallMemories(opts.project, opts.team, expandedFiles, limit);
    allResults.push(...scopeResults);

    if (opts.query) {
      const kwResults = dao.recallByKeyword(opts.project, opts.team, opts.query, limit);
      allResults.push(...kwResults);
    }
  }

  // Semantic seam
  if (opts.query) {
    const semResults = await semanticRecall(opts.query, opts.project, opts.team, limit);
    if (semResults.length) {
      allResults.push(...semResults);
      semanticUsed = true;
    }
  }

  allResults = dedup(allResults);

  // Rerank seam
  if (opts.query && allResults.length > 3) {
    allResults = await rerank(allResults, opts.query);
    rerankUsed = false; // stays false until rerank is real
  }

  allResults.sort((a, b) => b.rank_score - a.rank_score);
  allResults = allResults.slice(0, limit);

  const matchSources: Record<string, number> = {};
  for (const r of allResults) {
    matchSources[r.match_source] = (matchSources[r.match_source] ?? 0) + 1;
  }

  return {
    results: allResults,
    match_sources: matchSources,
    total: allResults.length,
    semantic_used: semanticUsed,
    rerank_used: rerankUsed,
  };
}

// ─── CLI entry point ─────────────────────────────────────────────────────────

export async function runRecall(args: string[]): Promise<void> {
  const project = process.env.TRACE_PROJECT ?? 'default';
  const team = process.env.TRACE_TEAM ?? project;
  const tracePath = path.join(process.cwd(), '.trace');

  if (!fs.existsSync(tracePath)) {
    console.error('[trace] No .trace/ directory found. Run `trace init` first.');
    process.exit(1);
  }

  const files: string[] = [];
  let query: string | undefined;
  let diff: string | undefined;
  let limit = 20;
  let remote = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--query' || args[i] === '-q') {
      query = args[++i];
    } else if (args[i] === '--diff') {
      diff = args[++i];
    } else if (args[i] === '--limit') {
      limit = Number(args[++i]) || 20;
    } else if (args[i] === '--remote') {
      remote = true;
    } else if (args[i] === '--files' || args[i] === '-f') {
      while (i + 1 < args.length && !args[i + 1].startsWith('-')) {
        files.push(args[++i]);
      }
    } else if (!args[i].startsWith('-')) {
      files.push(args[i]);
    }
  }

  const output = await recall({ project, team, files, diff, query, limit, tracePath, remote });
  const fileScopeLabel = files.length
    ? files.join(', ')
    : diff
      ? `(git diff ${diff})`
      : '(git changed files)';

  if (!output.total) {
    console.log('No memories found.');
    console.log(`  Project: ${project} | Team: ${team}`);
    console.log(`  Files: ${fileScopeLabel}`);
    console.log(`  Query: ${query ?? '(none)'}`);
    return;
  }

  console.log(`Found ${output.total} memories (scope: ${output.match_sources.scope ?? 0}, keyword: ${output.match_sources.keyword ?? 0}, semantic: ${output.match_sources.semantic ?? 0}):`);
  console.log(`  files: ${fileScopeLabel}`);
  console.log(`  semantic_used: ${output.semantic_used} | rerank_used: ${output.rerank_used}`);
  console.log('');

  for (const r of output.results) {
    console.log(`  [${r.type}] ${r.id} (${r.match_source}, rank=${r.rank_score.toFixed(0)})`);
    console.log(`    ${r.content}`);
    if (r.reason) console.log(`    Why: ${r.reason}`);
    if (r.scope_globs.length) console.log(`    Scope: ${r.scope_globs.join(', ')}`);
    console.log(`    Match: ${formatMatchReason(r.match_source, r.match_reason)}`);
    console.log('');
  }
}

function formatMatchReason(source: string, reason: MatchReason): string {
  if (source === 'scope') {
    if (reason.file && reason.glob) {
      return `file "${reason.file}" matched scope "${reason.glob}"`;
    }
    return reason.glob ?? 'scope match';
  }
  if (source === 'keyword') {
    const overlap = reason.term_overlap ?? 0;
    const total = reason.total_terms ?? 0;
    const terms = reason.terms?.join(', ') ?? '';
    return `${overlap}/${total} terms matched [${terms}] in ${reason.field ?? 'content'}`;
  }
  return 'semantic match';
}
