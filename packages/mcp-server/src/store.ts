import Database from 'better-sqlite3';
import { randomUUID } from 'crypto';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { CREATE_TABLE_SQL, CheckpointEntry, MemoryEntry, StoreMemoryInput } from './schema.js';

// Default DB lives next to this file — never relative to cwd, which changes per project
const DEFAULT_DB_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'trace.db');

let db: Database.Database;

// Opens (or creates) the SQLite file and sets up all tables + indexes.
// Must be called once before any other function.
export function initDB(path: string = DEFAULT_DB_PATH) {
  db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.exec(CREATE_TABLE_SQL);
}

// Inserts a new memory into the DB and syncs it to the FTS5 keyword index.
// Generates the ID and timestamp — caller just provides content + embedding.
// Returns the new memory ID e.g. 'mem_4f9a2b'.
export function saveMemory(input: StoreMemoryInput, embedding: Buffer): string {
  const id = 'mem_' + randomUUID().slice(0, 8);
  db.prepare(`
    INSERT INTO memories
    (id, timestamp, type, content, reason, embedding, tags, project, layer1_refs, files_touched, supersedes, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, new Date().toISOString(), input.type, input.content,
    input.reason || '',
    embedding, JSON.stringify(input.tags || []),
    input.project, JSON.stringify(input.layer1_refs || []),
    JSON.stringify(input.files_touched || []),
    input.supersedes || null, input.created_by || 'auto'
  );
  db.prepare(`
    INSERT INTO memories_fts(rowid, content, tags)
    SELECT rowid, content, tags FROM memories WHERE id = ?
  `).run(id);
  return id;
}

// Finds existing active memories of the same type for supersedes candidates.
// Only returns state, next_step, blocker — types where old entries become stale.
export function getSupersedesCandidates(
  project: string,
  type: string
): { id: string; embedding: Buffer }[] {
  const supersedableTypes = ['state', 'next_step', 'blocker'];
  if (!supersedableTypes.includes(type)) return [];
  return db.prepare(`
    SELECT id, embedding FROM memories
    WHERE project = ? AND type = ?
    AND id NOT IN (SELECT supersedes FROM memories WHERE supersedes IS NOT NULL)
  `).all(project, type) as any[];
}

// Returns every { id, embedding } for a project — used by Person 2 to run cosine similarity.
// Skips superseded entries so stale memories are never compared against.
export function getAllEmbeddings(project: string): { id: string; embedding: Buffer }[] {
  return db.prepare(`
    SELECT id, embedding FROM memories
    WHERE project = ?
    AND id NOT IN (SELECT supersedes FROM memories WHERE supersedes IS NOT NULL)
  `).all(project) as any[];
}

// Fetches full memory rows by ID list — called after cosine + FTS5 return their top IDs.
export function getMemoriesByIds(ids: string[]): MemoryEntry[] {
  const placeholders = ids.map(() => '?').join(',');
  return db.prepare(
    `SELECT * FROM memories WHERE id IN (${placeholders})`
  ).all(...ids) as MemoryEntry[];
}

// Keyword search using SQLite FTS5 — runs in parallel with cosine similarity as a fallback.
// Good for exact keyword queries like 'fp16 weights' where semantic search may miss.
// Caller is responsible for passing a safe query string (e.g. terms joined with ' OR ').
export function ftsSearch(query: string, project: string, limit = 5): MemoryEntry[] {
  return db.prepare(`
    SELECT m.* FROM memories m
    JOIN memories_fts f ON m.rowid = f.rowid
    WHERE memories_fts MATCH ?
    AND m.project = ?
    AND m.id NOT IN (SELECT supersedes FROM memories WHERE supersedes IS NOT NULL)
    LIMIT ?
  `).all(query, project, limit) as MemoryEntry[];
}

// Returns the checkpoint for a session — the UUID of the last processed message.
// Returns null if this session has never been processed before.
export function getCheckpoint(sessionId: string): CheckpointEntry | null {
  return db.prepare(
    `SELECT * FROM checkpoints WHERE session_id = ?`
  ).get(sessionId) as CheckpointEntry | null;
}

// Saves or updates the checkpoint for a session after extraction completes.
// Next run will start from this UUID onward — never re-processes old messages.
export function setCheckpoint(sessionId: string, project: string, lastUuid: string): void {
  db.prepare(`
    INSERT INTO checkpoints (session_id, project, last_uuid, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(session_id) DO UPDATE SET last_uuid = excluded.last_uuid, updated_at = excluded.updated_at
  `).run(sessionId, project, lastUuid, new Date().toISOString());
}

// Returns total memory count, superseded count, and 5 most recent active entries.
// Used by the trace_status MCP tool and the /traces slash command.
export function getStatus(project: string) {
  const count = (db.prepare(
    `SELECT COUNT(*) as n FROM memories WHERE project = ?`
  ).get(project) as any).n;

  const superseded = (db.prepare(
    `SELECT COUNT(*) as n FROM memories
     WHERE project = ? AND id IN (SELECT supersedes FROM memories WHERE supersedes IS NOT NULL)`
  ).get(project) as any).n;

  const recent = db.prepare(
    `SELECT type, content, reason, timestamp FROM memories
     WHERE project = ?
     AND id NOT IN (SELECT supersedes FROM memories WHERE supersedes IS NOT NULL)
     ORDER BY timestamp DESC LIMIT 5`
  ).all(project);

  return { count, active: count - superseded, superseded, recent };
}
