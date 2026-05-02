export type MemoryType = 'decision' | 'dead_end' | 'state' | 'next_step' | 'blocker' | 'implementation';

// Matches the `memories` table schema in Supabase exactly.
// Tags, layer1_refs, files_touched are native Postgres text[] — no JSON stringification.
export interface MemoryEntry {
  id:            string;
  created_at:    string;       // ISO 8601 timestamptz
  type:          MemoryType;
  content:       string;
  reason:        string;
  tags:          string[];
  project:       string;
  layer1_refs:   string[];
  files_touched: string[];
  supersedes:    string | null;
  created_by:    'auto' | 'manual';
  stored_by:     string;       // TRACE_USER env — who stored this memory
}

// Returned by retrieve() — a hydrated memory chunk with similarity score attached.
export interface MemoryChunk {
  id:            string;
  created_at:    string;
  type:          MemoryType;
  content:       string;
  reason:        string;
  tags:          string[];
  files_touched: string[];
  stored_by:     string;
  similarity:    number;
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
}

export interface CheckpointEntry {
  session_id:  string;
  project:     string;
  last_uuid:   string;
  updated_at:  string;
}
