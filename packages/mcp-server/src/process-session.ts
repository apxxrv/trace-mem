import 'dotenv/config';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import { extract, ConversationTurn } from './extraction.js';
import { saveMemory, initDB, getCheckpoint, setCheckpoint, getSupersedesCandidates } from './store.js';
import type { StoreMemoryInput } from './schema.js';
import { embed, bufferToFloats } from './embedder.js';

const MAX_MESSAGES = 8;
const INACTIVITY_MS = 30 * 60 * 1000; // 30 minutes
const MESSAGE_COUNT_THRESHOLD = 3;   // TESTING: lowered to 3 (production: 10)
const WRAP_UP_PATTERN = /\[trace\] wrapping up:/i;

// A single entry from the Claude Code JSONL file
interface JsonlEntry {
  type: 'user' | 'assistant' | 'queue-operation';
  uuid?: string;
  timestamp: string;
  message?: {
    role: 'user' | 'assistant';
    // content can be a plain string (simple user messages) or an array of blocks
    content: string | Array<{
      type: 'text' | 'thinking' | 'tool_use' | 'tool_result';
      text?: string;
      thinking?: string;
      name?: string;
      input?: Record<string, string>;
    }>;
  };
  sessionId: string;
}

// Resolves the JSONL file path for a given session
function getJsonlPath(sessionId: string, projectPath: string): string {
  const projectKey = projectPath.replace(/[\\/. ]/g, '-');
  return join(homedir(), '.claude', 'projects', projectKey, `${sessionId}.jsonl`);
}

// Reads and parses a JSONL file into an array of entries
function readJsonl(filePath: string): JsonlEntry[] {
  const lines = readFileSync(filePath, 'utf-8').trim().split('\n');
  return lines.flatMap(line => {
    try { return [JSON.parse(line) as JsonlEntry]; }
    catch { return []; }
  });
}

const SUPERSEDES_THRESHOLD = 0.88;

// Finds an existing memory that the new memory should supersede.
// Only applies to state/next_step/blocker — types where old entries go stale.
// Returns the old memory's ID if similarity > 0.88, otherwise null.
function findSupersedes(newVec: number[], type: string, project: string): string | undefined {
  const candidates = getSupersedesCandidates(project, type);
  let best = { id: '', score: 0 };
  for (const { id, embedding } of candidates) {
    const score = cosine(newVec, bufferToFloats(embedding));
    if (score > best.score) best = { id, score };
  }
  return best.score >= SUPERSEDES_THRESHOLD ? best.id : undefined;
}

function cosine(a: number[], b: number[]): number {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]; normA += a[i] * a[i]; normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

// Extracts readable text from a message — includes thinking blocks for richer signal
function getMessageText(entry: JsonlEntry): string {
  if (!entry.message?.content) return '';
  const content = entry.message.content;
  // content can be a plain string (simple user messages) or an array of blocks
  if (typeof content === 'string') return content.trim();
  return content
    .filter((b: any) => b.type === 'text' || b.type === 'thinking')
    .map((b: any) => b.text ?? b.thinking ?? '')
    .join('\n')
    .trim();
}

// Extracts unique file paths from Edit and Write tool_use blocks in a slice.
// These are parsed directly from JSONL — always exact, never inferred.
function extractFilesTouched(entries: JsonlEntry[]): string[] {
  const files = new Set<string>();
  for (const entry of entries) {
    const content = entry.message?.content;
    if (!content || typeof content === 'string') continue;
    for (const block of content as any[]) {
      if (
        block.type === 'tool_use' &&
        (block.name === 'Edit' || block.name === 'Write') &&
        block.input?.file_path
      ) {
        files.add(block.input.file_path);
      }
    }
  }
  return [...files];
}

// Slices the JSONL entries from after the last checkpoint UUID to now.
// If no checkpoint exists, returns all entries. Caps at MAX_MESSAGES.
function getUnprocessedMessages(
  entries: JsonlEntry[],
  lastUuid: string | null
): JsonlEntry[] {
  const messageEntries = entries.filter(
    e => (e.type === 'user' || e.type === 'assistant') && e.message && e.uuid
  );

  if (!lastUuid) return messageEntries.slice(-MAX_MESSAGES);

  const lastIndex = messageEntries.findIndex(e => e.uuid === lastUuid);
  if (lastIndex === -1) return messageEntries.slice(-MAX_MESSAGES);

  const unprocessed = messageEntries.slice(lastIndex + 1);
  return unprocessed.slice(-MAX_MESSAGES);
}

// Core processor — reads JSONL, finds unprocessed messages, extracts + stores memories.
// Called by all three triggers: self-report, 30 min fallback, SessionEnd.
export async function processSession(
  sessionId: string,
  projectPath: string,
  project: string
): Promise<StoreMemoryInput[]> {
  initDB();

  const jsonlPath = getJsonlPath(sessionId, projectPath);
  const entries = readJsonl(jsonlPath);

  const checkpoint = getCheckpoint(sessionId);
  const lastUuid = checkpoint?.last_uuid ?? null;

  const unprocessed = getUnprocessedMessages(entries, lastUuid);
  if (!unprocessed.length) return [];

  // Build conversation turns for extraction
  const turns: ConversationTurn[] = unprocessed
    .map(e => ({
      role: e.message!.role,
      content: getMessageText(e),
    }))
    .filter(t => t.content.length > 0);

  if (!turns.length) return [];

  // Extract memories from this slice
  const memories = await extract(turns, project);

  // Parse files touched from tool_use blocks in this slice
  const filesTouched = extractFilesTouched(unprocessed);

  // Store each memory, auto-detecting supersedes for state/next_step/blocker types
  for (const mem of memories) {
    const embedding = await embed(mem.content);
    const newVec = bufferToFloats(embedding);

    // Find if this memory should supersede an older one of the same type
    const supersedes = mem.supersedes ?? findSupersedes(newVec, mem.type, project);

    saveMemory({ ...mem, files_touched: filesTouched, supersedes }, embedding);
    if (supersedes) {
      console.log(`[trace] stored ${mem.type} (supersedes ${supersedes}): ${mem.content.slice(0, 60)}...`);
    } else {
      console.log(`[trace] stored ${mem.type}: ${mem.content.slice(0, 60)}...`);
    }
  }

  if (!memories.length) {
    console.log('[trace] nothing worth storing in this slice');
  }

  // Advance checkpoint to last processed message
  const lastEntry = unprocessed[unprocessed.length - 1];
  if (lastEntry.uuid) {
    setCheckpoint(sessionId, project, lastEntry.uuid);
  }

  return memories;
}

// Checks all active sessions for inactivity — fires every 30 min.
// If a session's last message is older than INACTIVITY_MS, process it.
export async function checkInactivity(projectPath: string, project: string): Promise<void> {
  const projectKey = projectPath.replace(/[\\/. ]/g, '-');
  const dir = join(homedir(), '.claude', 'projects', projectKey);

  let sessionFiles: string[];
  try {
    sessionFiles = readdirSync(dir).filter(f => f.endsWith('.jsonl'));
  } catch {
    return;
  }

  const now = Date.now();

  for (const file of sessionFiles) {
    const sessionId = file.replace('.jsonl', '');
    const entries = readJsonl(join(dir, file));

    const lastEntry = [...entries].reverse().find(
      e => e.type === 'user' || e.type === 'assistant'
    );
    if (!lastEntry) continue;

    const lastActivity = new Date(lastEntry.timestamp).getTime();
    if (now - lastActivity >= INACTIVITY_MS) {
      await processSession(sessionId, projectPath, project);
    }
  }
}

// Checks all active sessions for message count — fires every 5 min.
// If messages since last checkpoint >= MESSAGE_COUNT_THRESHOLD, process immediately.
export async function checkMessageCount(projectPath: string, project: string): Promise<void> {
  const projectKey = projectPath.replace(/[\\/. ]/g, '-');
  const dir = join(homedir(), '.claude', 'projects', projectKey);

  let sessionFiles: string[];
  try {
    sessionFiles = readdirSync(dir).filter(f => f.endsWith('.jsonl'));
  } catch {
    return;
  }

  for (const file of sessionFiles) {
    const sessionId = file.replace('.jsonl', '');
    const entries = readJsonl(join(dir, file));

    const checkpoint = getCheckpoint(sessionId);
    const lastUuid = checkpoint?.last_uuid ?? null;

    const messageEntries = entries.filter(
      e => (e.type === 'user' || e.type === 'assistant') && e.message && e.uuid
    );

    const lastIndex = lastUuid
      ? messageEntries.findIndex(e => e.uuid === lastUuid)
      : -1;

    const unprocessedCount = lastIndex === -1
      ? messageEntries.length
      : messageEntries.length - (lastIndex + 1);

    if (unprocessedCount >= MESSAGE_COUNT_THRESHOLD) {
      await processSession(sessionId, projectPath, project);
    }
  }
}

// Returns the session ID of the most recently modified JSONL for a project.
// Used when trace_process is called without an explicit session_id.
export function getLatestSessionId(projectPath: string): string | null {
  const projectKey = projectPath.replace(/[\\/. ]/g, '-');
  const dir = join(homedir(), '.claude', 'projects', projectKey);

  let files: string[];
  try {
    files = readdirSync(dir).filter(f => f.endsWith('.jsonl'));
  } catch {
    return null;
  }

  if (!files.length) return null;

  let latestFile = '';
  let latestMtime = 0;
  for (const file of files) {
    try {
      const { mtimeMs } = statSync(join(dir, file));
      if (mtimeMs > latestMtime) { latestMtime = mtimeMs; latestFile = file; }
    } catch { /* skip */ }
  }

  return latestFile ? latestFile.replace('.jsonl', '') : null;
}

// Checks if a message contains the self-report trigger phrase.
// Used by the PostToolUse hook to detect when Claude wraps up a topic.
export function isWrapUpMessage(text: string): boolean {
  return WRAP_UP_PATTERN.test(text);
}

// Bulk-ingest all past sessions for a project — called by trace_import MCP tool.
// Processes every JSONL file found, batching messages and extracting memories.
// Returns a summary: { sessions, batches, memories, inputTokens, outputTokens }
const BULK_INGEST_MAX_MESSAGES = 50;

export async function bulkIngest(
  projectPath: string,
  project: string
): Promise<{ sessions: number; batches: number; memories: number; inputTokens: number; outputTokens: number }> {
  const projectKey = projectPath.replace(/[\\/. ]/g, '-');
  const dir = join(homedir(), '.claude', 'projects', projectKey);

  let sessionFiles: string[];
  try {
    sessionFiles = readdirSync(dir).filter(f => f.endsWith('.jsonl')).sort();
  } catch {
    return { sessions: 0, batches: 0, memories: 0, inputTokens: 0, outputTokens: 0 };
  }

  // Collect all messages across all sessions, most recent first
  // Cap at BULK_INGEST_MAX_MESSAGES to keep cost and time predictable
  const allMessages: { entry: JsonlEntry; file: string }[] = [];
  for (const file of sessionFiles) {
    const raw = readFileSync(join(dir, file), 'utf-8').trim().split('\n');
    const entries: JsonlEntry[] = raw.flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } });
    const messages = entries.filter(
      e => (e.type === 'user' || e.type === 'assistant') && e.message && e.uuid
    );
    for (const m of messages) allMessages.push({ entry: m, file });
  }

  // Take the most recent BULK_INGEST_MAX_MESSAGES messages
  const capped = allMessages.slice(-BULK_INGEST_MAX_MESSAGES);

  let totalMemories = 0;
  let totalBatches = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;

  for (let i = 0; i < capped.length; i += MAX_MESSAGES) {
    const batch = capped.slice(i, i + MAX_MESSAGES).map(m => m.entry);
    totalBatches++;

    const turns: ConversationTurn[] = batch
      .map(e => ({ role: e.message!.role, content: getMessageText(e) }))
      .filter(t => t.content.length > 0);

    const toolContext = buildBatchToolContext(batch);

    if (!turns.length && !toolContext) continue;

    try {
      const memories = await extract(turns, project, (u) => {
        totalInputTokens  += u.input_tokens;
        totalOutputTokens += u.output_tokens;
      }, toolContext);

      const filesTouched = extractFilesTouched(batch);

      for (const mem of memories) {
        const embedding = await embed(mem.content);
        const newVec = bufferToFloats(embedding);
        const supersedes = mem.supersedes ?? findSupersedes(newVec, mem.type, project);
        saveMemory({ ...mem, files_touched: filesTouched, supersedes }, embedding);
      }

      totalMemories += memories.length;
    } catch {
      // skip failed batches — don't abort the whole import
    }

    await new Promise(r => setTimeout(r, 1500));
  }

  return {
    sessions: sessionFiles.length,
    batches: totalBatches,
    memories: totalMemories,
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
  };
}

// Builds a tool context string for a batch — lists files modified and read.
function buildBatchToolContext(entries: JsonlEntry[]): string {
  const modified = new Set<string>();
  const read = new Set<string>();

  for (const e of entries) {
    const content = e.message?.content;
    if (!content || typeof content === 'string') continue;
    for (const block of content as any[]) {
      if (block.type !== 'tool_use' || !block.name) continue;
      if ((block.name === 'Edit' || block.name === 'Write') && block.input?.file_path) {
        modified.add((block.input.file_path as string).replace(/.*\//, ''));
      }
      if (block.name === 'Read' && block.input?.file_path) {
        read.add((block.input.file_path as string).replace(/.*\//, ''));
      }
    }
  }

  const parts: string[] = ['[Batch tool activity]'];
  if (modified.size) parts.push(`Files modified: ${[...modified].join(', ')}`);
  if (read.size)     parts.push(`Files read: ${[...read].join(', ')}`);
  return parts.length > 1 ? parts.join('\n') : '';
}
