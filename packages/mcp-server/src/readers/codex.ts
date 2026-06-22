import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import type { ConversationTurn } from '../extraction.js';
import type { SessionReader } from './index.js';

// ── Codex rollout format ──────────────────────────────────────────────────────
// Files live at ~/.codex/sessions/<thread_id>/rollout-*.jsonl
// New format wraps each item in a RolloutLine envelope; legacy uses bare JSON.
// EventPersistenceMode Limited persists: UserMessage, AgentMessage, TurnStarted, TurnComplete.

interface RolloutLine {
  type: string;
  item: RolloutItem;
}

type RolloutItem = SessionMeta | EventMsg | ResponseItem | Record<string, unknown>;

interface SessionMeta {
  type: 'session';
  cwd: string;
  originator?: string;
  model_provider?: string;
}

interface EventMsg {
  type: 'message';
  role: 'user' | 'assistant';
  content: string | ContentPart[];
}

interface ContentPart {
  type: string;
  text?: string;
}

interface ResponseItem {
  type: 'response';
  output?: OutputItem[];
}

interface OutputItem {
  type: string;
  content?: ContentPart[];
  text?: string;
}

function parseRolloutLine(raw: string): RolloutItem | null {
  try {
    const parsed = JSON.parse(raw);
    // New envelope format
    if (parsed && typeof parsed === 'object' && 'type' in parsed && 'item' in parsed) {
      return (parsed as RolloutLine).item;
    }
    // Legacy bare format
    return parsed as RolloutItem;
  } catch {
    return null;
  }
}

function extractText(content: string | ContentPart[] | undefined): string {
  if (!content) return '';
  if (typeof content === 'string') return content.trim();
  return content
    .filter(p => p.type === 'text' || p.type === 'output_text')
    .map(p => p.text ?? '')
    .join('\n')
    .trim();
}

function rolloutToTurns(filePath: string): ConversationTurn[] {
  const lines = readFileSync(filePath, 'utf-8').trim().split('\n');
  const turns: ConversationTurn[] = [];

  for (const line of lines) {
    if (!line.trim()) continue;
    const item = parseRolloutLine(line);
    if (!item || typeof item !== 'object' || !('type' in item)) continue;

    const itemType = (item as { type: string }).type;

    if (itemType === 'message') {
      const msg = item as EventMsg;
      const content = extractText(msg.content);
      if (content) turns.push({ role: msg.role, content });
      continue;
    }

    if (itemType === 'response') {
      const resp = item as ResponseItem;
      if (!resp.output) continue;
      for (const out of resp.output) {
        const text = out.text ?? extractText(out.content);
        if (text) turns.push({ role: 'assistant', content: text });
      }
    }
  }

  return turns;
}

function findLatestRollout(sessionDir: string): string | null {
  let files: string[];
  try { files = readdirSync(sessionDir).filter(f => f.startsWith('rollout-') && f.endsWith('.jsonl')); }
  catch { return null; }

  if (!files.length) return null;

  // Pick highest-numbered rollout file by mtime
  let latestFile = '', latestMtime = 0;
  for (const file of files) {
    try {
      const { mtimeMs } = statSync(join(sessionDir, file));
      if (mtimeMs > latestMtime) { latestMtime = mtimeMs; latestFile = file; }
    } catch { /* skip */ }
  }

  return latestFile ? join(sessionDir, latestFile) : null;
}

class CodexReader implements SessionReader {
  agentType = 'codex' as const;

  async readSession(sessionPath: string): Promise<ConversationTurn[]> {
    return rolloutToTurns(sessionPath);
  }

  async findLatestSession(cwd: string, sessionId?: string): Promise<string | null> {
    const baseDir = join(homedir(), '.codex', 'sessions');

    if (sessionId) {
      return findLatestRollout(join(baseDir, sessionId));
    }

    // Scan all thread dirs and find the most recently modified rollout file
    let threadDirs: string[];
    try { threadDirs = readdirSync(baseDir); }
    catch { return null; }

    let latestPath = '', latestMtime = 0;
    for (const dir of threadDirs) {
      const threadDir = join(baseDir, dir);
      try {
        const stat = statSync(threadDir);
        if (!stat.isDirectory()) continue;
      } catch { continue; }

      const rollout = findLatestRollout(threadDir);
      if (!rollout) continue;

      try {
        const { mtimeMs } = statSync(rollout);
        if (mtimeMs > latestMtime) { latestMtime = mtimeMs; latestPath = rollout; }
      } catch { /* skip */ }
    }

    return latestPath || null;
  }
}

export const codexReader: SessionReader = new CodexReader();

// Checkpoint key for Codex sessions — no per-message UUIDs, so we use the
// rollout file's mtime (ISO string) stored in last_uuid.
export function codexCheckpointKey(threadId: string): string {
  return `codex:${threadId}`;
}

export function getRolloutMtime(filePath: string): string {
  try {
    const { mtime } = statSync(filePath);
    return mtime.toISOString();
  } catch {
    return new Date(0).toISOString();
  }
}
