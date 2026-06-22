import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import type { ConversationTurn } from '../extraction.js';
import type { SessionReader } from './index.js';

const MAX_MESSAGES = 8;

export interface JsonlEntry {
  type:      'user' | 'assistant' | 'queue-operation';
  uuid?:     string;
  timestamp: string;
  message?: {
    role:    'user' | 'assistant';
    content: string | Array<{
      type:      'text' | 'thinking' | 'tool_use' | 'tool_result';
      text?:     string;
      thinking?: string;
      name?:     string;
      input?:    Record<string, string>;
    }>;
  };
  sessionId: string;
}

export function getJsonlPath(sessionId: string, projectPath: string): string {
  const projectKey = projectPath.replace(/[\\/. ]/g, '-');
  return join(homedir(), '.claude', 'projects', projectKey, `${sessionId}.jsonl`);
}

export function readJsonl(filePath: string): JsonlEntry[] {
  const lines = readFileSync(filePath, 'utf-8').trim().split('\n');
  return lines.flatMap(line => {
    try { return [JSON.parse(line) as JsonlEntry]; }
    catch { return []; }
  });
}

export function getMessageText(entry: JsonlEntry): string {
  if (!entry.message?.content) return '';
  const content = entry.message.content;
  if (typeof content === 'string') return content.trim();
  return content
    .filter((b: any) => b.type === 'text' || b.type === 'thinking')
    .map((b: any) => b.text ?? b.thinking ?? '')
    .join('\n')
    .trim();
}

export function extractFilesTouched(entries: JsonlEntry[]): string[] {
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

export function getUnprocessedMessages(entries: JsonlEntry[], lastUuid: string | null): JsonlEntry[] {
  const messageEntries = entries.filter(
    e => (e.type === 'user' || e.type === 'assistant') && e.message && e.uuid
  );
  if (!lastUuid) return messageEntries.slice(-MAX_MESSAGES);
  const lastIndex = messageEntries.findIndex(e => e.uuid === lastUuid);
  if (lastIndex === -1) return messageEntries.slice(-MAX_MESSAGES);
  return messageEntries.slice(lastIndex + 1).slice(-MAX_MESSAGES);
}

class ClaudeCodeReader implements SessionReader {
  agentType = 'claude-code' as const;

  async readSession(sessionPath: string): Promise<ConversationTurn[]> {
    const entries = readJsonl(sessionPath);
    const messageEntries = entries.filter(
      e => (e.type === 'user' || e.type === 'assistant') && e.message && e.uuid
    );
    return messageEntries
      .map(e => ({ role: e.message!.role, content: getMessageText(e) }))
      .filter(t => t.content.length > 0);
  }

  async findLatestSession(cwd: string, sessionId?: string): Promise<string | null> {
    if (sessionId) {
      return getJsonlPath(sessionId, cwd);
    }
    const projectKey = cwd.replace(/[\\/. ]/g, '-');
    const dir = join(homedir(), '.claude', 'projects', projectKey);

    let files: string[];
    try { files = readdirSync(dir).filter(f => f.endsWith('.jsonl')); }
    catch { return null; }

    if (!files.length) return null;

    let latestFile = '', latestMtime = 0;
    for (const file of files) {
      try {
        const { mtimeMs } = statSync(join(dir, file));
        if (mtimeMs > latestMtime) { latestMtime = mtimeMs; latestFile = file; }
      } catch { /* skip */ }
    }

    return latestFile ? join(dir, latestFile) : null;
  }
}

export const claudeCodeReader: SessionReader = new ClaudeCodeReader();
