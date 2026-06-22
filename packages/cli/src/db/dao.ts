// DAO — local SQLite + remote Supabase store for trace_memories, trace_rules, trace_feedback.
// All Supabase queries use parameterized RPCs. Never interpolate user input.

import type { Database } from 'sql.js';
import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { minimatch } from 'minimatch';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface Memory {
  id: string;
  content: string;
  reason: string;
  type: 'decision' | 'dead_end' | 'pattern' | 'know_how';
  project: string;
  team: string;
  owner: string;
  rank_score: number;
  supersedes: string | null;
  active: boolean;
  confidence: number | null;
  scope_globs: string[];
  tags: string[];
  feedback_useful: number;
  feedback_stale: number;
  feedback_wrong: number;
  created_at: string;
  updated_at: string;
}

export interface Source {
  id: string;
  memory_id: string;
  type: 'session' | 'git_commit' | 'pr_comment' | 'manual' | 'incident';
  ref: string;
  context: string;
  captured_at: string;
}

export interface Rule {
  id: string;
  memory_id: string | null;
  title: string;
  statement: string;
  category: string;
  severity: string;
  scope_globs: string[];
  check_type: string;
  deterministic_pattern: string | null;
  good_example: string;
  bad_example: string;
  project: string;
  team: string;
  owner: string;
  rank_score: number;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Feedback {
  id: string;
  target_type: 'memory' | 'rule';
  target_id: string;
  signal: 'useful' | 'stale' | 'wrong' | 'ignored' | 'overridden';
  context: string;
  given_by: string;
  project: string;
  created_at: string;
}

export interface MatchReason {
  glob?: string;
  file?: string;
  terms?: string[];
  field?: string;
  term_overlap?: number;
  total_terms?: number;
}

export interface RecallResult {
  id: string;
  content: string;
  reason: string;
  type: string;
  rank_score: number;
  scope_globs: string[];
  tags: string[];
  owner: string;
  supersedes: string | null;
  confidence: number | null;
  created_at: string;
  match_source: 'scope' | 'keyword' | 'semantic';
  match_reason: MatchReason;
}

export interface InsertMemoryInput {
  content: string;
  reason: string;
  type: Memory['type'];
  project: string;
  team: string;
  owner: string;
  supersedes?: string | null;
  confidence?: number | null;
  scope_globs?: string[];
  tags?: string[];
}

export interface InsertSourceInput {
  memory_id: string;
  type: Source['type'];
  ref: string;
  context?: string;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function genId(prefix: string): string {
  return `${prefix}_${randomUUID().slice(0, 8)}`;
}

function nowISO(): string {
  return new Date().toISOString();
}

// ─── Local SQLite DAO ────────────────────────────────────────────────────────

export class LocalDAO {
  constructor(private db: Database) {}

  insertMemory(input: InsertMemoryInput): Memory {
    const now = nowISO();
    const id = genId('mem');
    const mem: Memory = {
      id,
      content: input.content,
      reason: input.reason,
      type: input.type,
      project: input.project,
      team: input.team,
      owner: input.owner,
      rank_score: Date.now() / 1000,
      supersedes: input.supersedes ?? null,
      active: true,
      confidence: input.confidence ?? null,
      scope_globs: input.scope_globs ?? [],
      tags: input.tags ?? [],
      feedback_useful: 0,
      feedback_stale: 0,
      feedback_wrong: 0,
      created_at: now,
      updated_at: now,
    };

    this.db.run(
      `INSERT INTO trace_memories (id, content, reason, type, project, team, owner, rank_score, supersedes, active, confidence, scope_globs, tags, feedback_useful, feedback_stale, feedback_wrong, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [mem.id, mem.content, mem.reason, mem.type, mem.project, mem.team, mem.owner, mem.rank_score,
       mem.supersedes, mem.active ? 1 : 0, mem.confidence, JSON.stringify(mem.scope_globs),
       JSON.stringify(mem.tags), 0, 0, 0, mem.created_at, mem.updated_at]
    );
    return mem;
  }

  insertSource(input: InsertSourceInput): Source {
    const id = genId('src');
    const now = nowISO();
    const src: Source = {
      id,
      memory_id: input.memory_id,
      type: input.type,
      ref: input.ref,
      context: input.context ?? '',
      captured_at: now,
    };
    this.db.run(
      `INSERT INTO trace_sources (id, memory_id, type, ref, context, captured_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [src.id, src.memory_id, src.type, src.ref, src.context, src.captured_at]
    );
    return src;
  }

  supersede(newId: string, oldId: string): void {
    const now = nowISO();
    this.db.run(
      `UPDATE trace_memories SET supersedes = ?, updated_at = ? WHERE id = ?`,
      [oldId, now, newId]
    );
  }

  recallMemories(project: string, team: string, files: string[], limit = 20): RecallResult[] {
    const rows = this.db.exec(
      `SELECT id, content, reason, type, rank_score, scope_globs, tags, owner, supersedes, confidence, created_at
       FROM trace_memories
       WHERE project = ? AND team = ? AND active = 1
         AND id NOT IN (
           SELECT supersedes FROM trace_memories
           WHERE supersedes IS NOT NULL AND active = 1 AND project = ?
         )
       ORDER BY rank_score DESC`,
      [project, team, project]
    );

    if (!rows.length || !rows[0].values.length) return [];

    const cols = rows[0].columns;
    const all = rows[0].values.map(row => {
      const obj: Record<string, unknown> = {};
      cols.forEach((c, i) => { obj[c] = row[i]; });
      return obj;
    });

    const results: RecallResult[] = [];
    for (const m of all) {
      const globs: string[] = JSON.parse((m.scope_globs as string) || '[]');
      const appliesToAll = globs.length === 0;

      let matchedGlob: string | undefined;
      let matchedFile: string | undefined;
      if (!appliesToAll) {
        for (const f of files) {
          for (const g of globs) {
            if (fileMatchesScope(f, g)) {
              matchedGlob = g;
              matchedFile = f;
              break;
            }
          }
          if (matchedGlob) break;
        }
        if (!matchedGlob) continue;
      }

      results.push({
        id: m.id as string,
        content: m.content as string,
        reason: m.reason as string,
        type: m.type as string,
        rank_score: m.rank_score as number,
        scope_globs: globs,
        tags: JSON.parse((m.tags as string) || '[]'),
        owner: m.owner as string,
        supersedes: m.supersedes as string | null,
        confidence: m.confidence as number | null,
        created_at: m.created_at as string,
        match_source: 'scope',
        match_reason: appliesToAll
          ? { glob: '(global — empty scope)' }
          : { glob: matchedGlob!, file: matchedFile! },
      });
      if (results.length >= limit) break;
    }
    return results;
  }

  recallByKeyword(project: string, team: string, query: string, limit = 20): RecallResult[] {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return [];

    const termRegexes = terms.map(t => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'));

    const rows = this.db.exec(
      `SELECT id, content, reason, type, rank_score, scope_globs, tags, owner, supersedes, confidence, created_at
       FROM trace_memories
       WHERE project = ? AND team = ? AND active = 1
         AND id NOT IN (
           SELECT supersedes FROM trace_memories
           WHERE supersedes IS NOT NULL AND active = 1 AND project = ?
         )
       ORDER BY rank_score DESC`,
      [project, team, project]
    );

    if (!rows.length || !rows[0].values.length) return [];
    const cols = rows[0].columns;

    const candidates: Array<{ result: RecallResult; overlap: number }> = [];
    for (const row of rows[0].values) {
      const obj: Record<string, unknown> = {};
      cols.forEach((c, i) => { obj[c] = row[i]; });

      const contentText = String(obj.content ?? '');
      const reasonText = String(obj.reason ?? '');

      const matchedTerms: string[] = [];
      let matchField: string | undefined;

      for (let i = 0; i < termRegexes.length; i++) {
        if (termRegexes[i].test(contentText)) {
          matchedTerms.push(terms[i]);
          matchField = matchField ?? 'content';
        } else if (termRegexes[i].test(reasonText)) {
          matchedTerms.push(terms[i]);
          if (!matchField) matchField = 'reason';
        }
      }

      if (matchedTerms.length === 0) continue;

      candidates.push({
        overlap: matchedTerms.length,
        result: {
          id: obj.id as string,
          content: contentText,
          reason: reasonText,
          type: obj.type as string,
          rank_score: obj.rank_score as number,
          scope_globs: JSON.parse((obj.scope_globs as string) || '[]'),
          tags: JSON.parse((obj.tags as string) || '[]'),
          owner: obj.owner as string,
          supersedes: obj.supersedes as string | null,
          confidence: obj.confidence as number | null,
          created_at: obj.created_at as string,
          match_source: 'keyword',
          match_reason: {
            terms: matchedTerms,
            field: matchField!,
            term_overlap: matchedTerms.length,
            total_terms: terms.length,
          },
        },
      });
    }

    candidates.sort((a, b) => b.overlap - a.overlap || b.result.rank_score - a.result.rank_score);
    return candidates.slice(0, limit).map(c => c.result);
  }

  getMemoryCount(project: string): number {
    const rows = this.db.exec(
      `SELECT COUNT(*) as cnt FROM trace_memories WHERE project = ?`, [project]
    );
    if (!rows.length || !rows[0].values.length) return 0;
    return rows[0].values[0][0] as number;
  }
}

function fileMatchesScope(filePath: string, scope: string): boolean {
  const normalizedFile = filePath.replace(/^\.\//, '');
  const normalizedScope = scope.replace(/^\.\//, '');
  return (
    normalizedFile === normalizedScope ||
    normalizedFile.startsWith(`${normalizedScope.replace(/\/$/, '')}/`) ||
    minimatch(normalizedFile, normalizedScope, { dot: true })
  );
}

// ─── Remote Supabase DAO ─────────────────────────────────────────────────────

export class RemoteDAO {
  private supabase: SupabaseClient;

  constructor() {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_KEY;
    if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_KEY required');
    this.supabase = createClient(url, key);
  }

  async insertMemory(input: InsertMemoryInput): Promise<Memory> {
    const now = nowISO();
    const id = genId('mem');
    const mem: Memory = {
      id,
      content: input.content,
      reason: input.reason,
      type: input.type,
      project: input.project,
      team: input.team,
      owner: input.owner,
      rank_score: Date.now() / 1000,
      supersedes: input.supersedes ?? null,
      active: true,
      confidence: input.confidence ?? null,
      scope_globs: input.scope_globs ?? [],
      tags: input.tags ?? [],
      feedback_useful: 0,
      feedback_stale: 0,
      feedback_wrong: 0,
      created_at: now,
      updated_at: now,
    };

    const { error } = await this.supabase.from('trace_memories').insert({
      ...mem,
      active: true,
    });
    if (error) throw new Error(`insertMemory failed: ${error.message}`);
    return mem;
  }

  async insertSource(input: InsertSourceInput): Promise<Source> {
    const id = genId('src');
    const now = nowISO();
    const src: Source = { id, memory_id: input.memory_id, type: input.type, ref: input.ref, context: input.context ?? '', captured_at: now };
    const { error } = await this.supabase.from('trace_sources').insert(src);
    if (error) throw new Error(`insertSource failed: ${error.message}`);
    return src;
  }

  async supersede(newId: string, oldId: string): Promise<void> {
    const { error } = await this.supabase.rpc('trace_supersede', { p_new_id: newId, p_old_id: oldId });
    if (error) throw new Error(`trace_supersede failed: ${error.message}`);
  }

  async recallMemories(project: string, team: string, files: string[], limit = 20): Promise<RecallResult[]> {
    const { data, error } = await this.supabase.rpc('trace_recall_memories', {
      p_project: project,
      p_team: team,
      p_files: files,
      p_limit: limit,
    });
    if (error) throw new Error(`trace_recall_memories failed: ${error.message}`);
    return ((data ?? []) as Record<string, unknown>[]).map(row => ({
      id: row.id as string,
      content: row.content as string,
      reason: row.reason as string,
      type: row.type as string,
      rank_score: row.rank_score as number,
      scope_globs: row.scope_globs as string[],
      tags: row.tags as string[],
      owner: row.owner as string,
      supersedes: row.supersedes as string | null,
      confidence: row.confidence as number | null,
      created_at: row.created_at as string,
      match_source: 'scope' as const,
      match_reason: { glob: '(remote RPC — scope overlap)' },
    }));
  }

  async recallRules(project: string, team: string, files: string[], limit = 20): Promise<Rule[]> {
    const { data, error } = await this.supabase.rpc('trace_recall_rules', {
      p_project: project,
      p_team: team,
      p_files: files,
      p_limit: limit,
    });
    if (error) throw new Error(`trace_recall_rules failed: ${error.message}`);
    return (data ?? []) as Rule[];
  }

  async addFeedback(input: Omit<Feedback, 'id' | 'created_at'>): Promise<void> {
    const id = genId('fb');
    const { error } = await this.supabase.from('trace_feedback').insert({ id, ...input, created_at: nowISO() });
    if (error) throw new Error(`addFeedback failed: ${error.message}`);

    // Increment counter on target
    const col = `feedback_${input.signal === 'useful' ? 'useful' : input.signal === 'stale' ? 'stale' : 'wrong'}`;
    if (['useful', 'stale', 'wrong'].includes(input.signal)) {
      const table = input.target_type === 'memory' ? 'trace_memories' : 'trace_rules';
      const { data: row } = await this.supabase.from(table).select(col).eq('id', input.target_id).single();
      if (row) {
        const current = (row as unknown as Record<string, number>)[col] ?? 0;
        await this.supabase.from(table).update({ [col]: current + 1, updated_at: nowISO() }).eq('id', input.target_id);
      }
    }
  }
}
