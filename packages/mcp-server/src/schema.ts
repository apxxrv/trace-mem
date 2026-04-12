export type MemoryType = 'decision' | 'dead_end' | 'state' | 'next_step' | 'blocker' | 'implementation';

export interface MemoryEntry {
  id:            string;
  timestamp:     string;
  type:          MemoryType;
  content:       string;
  reason:        string;       // why this memory matters — the explanation behind the content
  embedding:     Buffer;
  tags:          string;       // JSON stringified string[]
  project:       string;
  layer1_refs:   string;       // JSON stringified string[]
  files_touched: string;       // JSON stringified string[]
  supersedes:    string | null;
  created_by:    'auto' | 'manual';
}

export interface MemoryChunk {
  id:            string;
  type:          MemoryType;
  content:       string;
  reason:        string;
  tags:          string[];
  files_touched: string[];
  timestamp:     string;
  similarity:    number;
}

export interface StoreMemoryInput {
  type:           MemoryType;
  content:        string;
  reason?:        string;
  tags:           string[];
  project:        string;
  layer1_refs?:   string[];
  files_touched?: string[];
  supersedes?:    string;
  created_by?:    'auto' | 'manual';
}

export interface CheckpointEntry {
  session_id:  string;
  project:     string;
  last_uuid:   string;   // UUID of the last processed message in the JSONL
  updated_at:  string;   // ISO 8601
}

export const CREATE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS memories (
    id             TEXT PRIMARY KEY,
    timestamp      TEXT NOT NULL,
    type           TEXT NOT NULL,
    content        TEXT NOT NULL,
    reason         TEXT NOT NULL DEFAULT '',
    embedding      BLOB NOT NULL,
    tags           TEXT NOT NULL DEFAULT '[]',
    project        TEXT NOT NULL,
    layer1_refs    TEXT NOT NULL DEFAULT '[]',
    files_touched  TEXT NOT NULL DEFAULT '[]',
    supersedes     TEXT,
    created_by     TEXT NOT NULL DEFAULT 'auto'
  );
  CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
    content, tags, content=memories, content_rowid=rowid
  );
  CREATE INDEX IF NOT EXISTS idx_project ON memories(project);
  CREATE INDEX IF NOT EXISTS idx_supersedes ON memories(supersedes);
  CREATE TABLE IF NOT EXISTS checkpoints (
    session_id  TEXT PRIMARY KEY,
    project     TEXT NOT NULL,
    last_uuid   TEXT NOT NULL,
    updated_at  TEXT NOT NULL
  );
`;
