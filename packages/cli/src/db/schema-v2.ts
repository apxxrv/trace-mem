/**
 * Local cache schema (v2) — mirrors Supabase trace_* tables minus embedding/fts.
 * See docs/schema.md for the contract.
 *
 * KNOWN LIMIT: No embedding column locally. Semantic recall is cloud-only.
 * Keyword + scope matching works offline via these tables.
 */
import type { Database } from 'sql.js';

export function runMigrationsV2(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS trace_memories (
      id          TEXT PRIMARY KEY,
      content     TEXT NOT NULL,
      reason      TEXT NOT NULL DEFAULT '',
      type        TEXT NOT NULL CHECK (type IN ('decision', 'incident', 'failed_attempt', 'accepted_pattern', 'rejected_approach', 'deployment_note', 'review_correction', 'team_preference', 'customer_constraint', 'agent_observation', 'dead_end', 'pattern', 'know_how')),
      project     TEXT NOT NULL,
      team        TEXT NOT NULL,
      owner       TEXT NOT NULL,
      rank_score  REAL NOT NULL DEFAULT (strftime('%s', 'now')),
      supersedes  TEXT REFERENCES trace_memories(id),
      active      INTEGER NOT NULL DEFAULT 1,
      confidence  REAL,
      scope_globs TEXT NOT NULL DEFAULT '[]',
      tags        TEXT NOT NULL DEFAULT '[]',
      feedback_useful INTEGER NOT NULL DEFAULT 0,
      feedback_stale  INTEGER NOT NULL DEFAULT 0,
      feedback_wrong  INTEGER NOT NULL DEFAULT 0,
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  db.run(`CREATE INDEX IF NOT EXISTS idx_trace_memories_project ON trace_memories(project)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_trace_memories_team ON trace_memories(team, project)`);

  db.run(`
    CREATE TABLE IF NOT EXISTS trace_sources (
      id          TEXT PRIMARY KEY,
      memory_id   TEXT NOT NULL REFERENCES trace_memories(id),
      type        TEXT NOT NULL CHECK (type IN ('session', 'git_commit', 'pr_comment', 'manual', 'incident')),
      ref         TEXT NOT NULL,
      context     TEXT NOT NULL DEFAULT '',
      captured_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  db.run(`CREATE INDEX IF NOT EXISTS idx_trace_sources_memory ON trace_sources(memory_id)`);

  db.run(`
    CREATE TABLE IF NOT EXISTS trace_rules (
      id                    TEXT PRIMARY KEY,
      memory_id             TEXT REFERENCES trace_memories(id),
      title                 TEXT NOT NULL,
      statement             TEXT NOT NULL,
      category              TEXT NOT NULL CHECK (category IN ('security', 'architecture', 'maintainability', 'correctness', 'institutional_knowledge', 'agent_behavior', 'deployment', 'handoff', 'institutional')),
      severity              TEXT NOT NULL CHECK (severity IN ('info', 'warn', 'block', 'require_approval', 'audit_only')),
      scope_globs           TEXT NOT NULL DEFAULT '[]',
      check_type            TEXT NOT NULL CHECK (check_type IN ('deterministic', 'semantic', 'hybrid', 'manual')),
      deterministic_pattern TEXT,
      good_example          TEXT NOT NULL DEFAULT '',
      bad_example           TEXT NOT NULL DEFAULT '',
      project               TEXT NOT NULL,
      team                  TEXT NOT NULL,
      owner                 TEXT NOT NULL,
      rank_score            REAL NOT NULL DEFAULT (strftime('%s', 'now')),
      active                INTEGER NOT NULL DEFAULT 1,
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  db.run(`CREATE INDEX IF NOT EXISTS idx_trace_rules_project ON trace_rules(project)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_trace_rules_team ON trace_rules(team, project)`);

  db.run(`
    CREATE TABLE IF NOT EXISTS trace_feedback (
      id          TEXT PRIMARY KEY,
      target_type TEXT NOT NULL CHECK (target_type IN ('memory', 'rule', 'violation', 'repair_attempt')),
      target_id   TEXT NOT NULL,
      signal      TEXT NOT NULL CHECK (signal IN ('useful', 'stale', 'wrong', 'ignored', 'overridden', 'fixed', 'false_positive', 'not_useful')),
      context     TEXT NOT NULL DEFAULT '',
      given_by    TEXT NOT NULL,
      project     TEXT NOT NULL,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  db.run(`CREATE INDEX IF NOT EXISTS idx_trace_feedback_target ON trace_feedback(target_type, target_id)`);
}
