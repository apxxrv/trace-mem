import 'dotenv/config';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import { extract, ConversationTurn } from './extraction.js';
import { saveMemory, initDB, getCheckpoint, setCheckpoint } from './store.js';
import type { StoreMemoryInput } from './schema.js';
import { embed } from './embedder.js';

const MAX_MESSAGES = 8;
const INACTIVITY_MS = 30 * 60 * 1000; // 30 minutes
const MESSAGE_COUNT_THRESHOLD = 10;   // auto-extract if 10 messages pile up since last checkpoint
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
  const projectKey = projectPath.replace(/\//g, '-');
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

  // Store each memory
  for (const mem of memories) {
    const embedding = await embed(mem.content);
    saveMemory({ ...mem, files_touched: filesTouched }, embedding);
    console.log(`[trace] stored ${mem.type}: ${mem.content.slice(0, 60)}...`);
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
  const projectKey = projectPath.replace(/\//g, '-');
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
  const projectKey = projectPath.replace(/\//g, '-');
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

// Checks if a message contains the self-report trigger phrase.
// Used by the PostToolUse hook to detect when Claude wraps up a topic.
export function isWrapUpMessage(text: string): boolean {
  return WRAP_UP_PATTERN.test(text);
}
