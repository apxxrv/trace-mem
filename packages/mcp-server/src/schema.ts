export type MemoryType = 'decision' | 'dead_end' | 'state' | 'next_step' | 'blocker' | 'implementation';

// Matches the `memories` table schema in Supabase exactly.
// Tags, layer1_refs, files_touched are native Postgres text[] — no JSON stringification.
export interface MemoryEntry {
  id:               string;
  created_at:       string;       // ISO 8601 timestamptz
  type:             MemoryType;
  content:          string;
  reason:           string;
  tags:             string[];
  project:          string;
  layer1_refs:      string[];
  files_touched:    string[];
  supersedes:       string | null;
  created_by:       'auto' | 'manual';
  stored_by:        string;       // TRACE_USER env — who stored this memory
  agent_type:       'claude-code' | 'codex';
  t_valid:          string;       // ISO 8601 — when memory became true
  t_invalid:        string | null; // ISO 8601 — when memory stopped being current (null = still valid)
  conflict_group_id: string | null; // links contradicting memories
  confidence:       number | null;  // classifier confidence 0.0–1.0
}

export type ClassificationVerdict = 'consistent' | 'duplicates' | 'supersedes' | 'contradicts';

export interface ClassificationResult {
  neighbor_id: string;
  verdict:     ClassificationVerdict;
  reason:      string;
  confidence:  number;
}

// Returned by retrieve() — a hydrated memory chunk with similarity score attached.
export interface MemoryChunk {
  id:               string;
  created_at:       string;
  type:             MemoryType;
  content:          string;
  reason:           string;
  tags:             string[];
  files_touched:    string[];
  stored_by:        string;
  conflict_group_id: string | null;
  similarity:       number;
}

// Input to saveMemory() — caller provides content, store generates id + created_at.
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
  stored_by?:     string;
  agent_type?:    'claude-code' | 'codex';
}

export interface CheckpointEntry {
  session_id:  string;
  project:     string;
  last_uuid:   string;
  updated_at:  string;
}
