// trace capture — extract memories from session logs, git history, or manual input.
// Types: decision, dead_end, pattern, know_how

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as readline from 'node:readline';
import { execSync } from 'node:child_process';
import { getDb, saveDb } from '../db/index.js';
import { runMigrationsV2 } from '../db/schema-v2.js';
import { LocalDAO, type InsertMemoryInput } from '../db/dao.js';
import { complete, type LLMMessage } from '../model.js';

// ─── Types ───────────────────────────────────────────────────────────────────

interface SessionMessage {
  type?: string;
  message?: { role?: string; content?: unknown };
  uuid?: string;
  timestamp?: string;
  [key: string]: unknown;
}

interface ExtractedMemory {
  content: string;
  reason: string;
  type: 'decision' | 'dead_end' | 'pattern' | 'know_how';
  scope_globs: string[];
  tags: string[];
  confidence: number;
}

interface CaptureResult {
  memories_created: number;
  sources_created: number;
  memories: Array<{ id: string; content: string; type: string }>;
}

// ─── Session log reader ──────────────────────────────────────────────────────

function readSessionLog(filePath: string): SessionMessage[] {
  const lines = fs.readFileSync(filePath, 'utf-8').split('\n').filter(Boolean);
  const messages: SessionMessage[] = [];
  for (const line of lines) {
    try {
      messages.push(JSON.parse(line));
    } catch {
      // skip malformed lines
    }
  }
  return messages;
}

// ─── Extract real touched files from tool calls ──────────────────────────────

function extractTouchedFiles(messages: SessionMessage[], repoRoot: string): string[] {
  const files = new Set<string>();

  for (const msg of messages) {
    if (msg.type !== 'assistant' || msg.message?.role !== 'assistant') continue;
    const content = msg.message.content;
    if (!Array.isArray(content)) continue;

    for (const block of content) {
      const b = block as { type?: string; name?: string; input?: Record<string, unknown> };
      if (b.type !== 'tool_use') continue;

      const toolName = b.name ?? '';
      const input = b.input ?? {};

      if (['Read', 'Edit', 'Write'].includes(toolName) && typeof input.file_path === 'string') {
        const abs = input.file_path as string;
        const rel = abs.startsWith(repoRoot) ? abs.slice(repoRoot.length + 1) : abs;
        if (rel && !rel.startsWith('/') && !rel.startsWith('..')) {
          files.add(rel);
        }
      }
    }
  }

  return [...files];
}

function collapseToDirectories(files: string[], threshold = 5): string[] {
  if (files.length <= threshold) return files;

  const dirCounts = new Map<string, number>();
  for (const f of files) {
    const dir = path.dirname(f);
    if (dir !== '.') {
      const prefix = dir.endsWith('/') ? dir : dir + '/';
      dirCounts.set(prefix, (dirCounts.get(prefix) ?? 0) + 1);
    }
  }

  const result = new Set<string>();
  for (const f of files) {
    const dir = path.dirname(f);
    const prefix = dir === '.' ? '' : (dir.endsWith('/') ? dir : dir + '/');
    if (prefix && (dirCounts.get(prefix) ?? 0) >= 3) {
      result.add(prefix);
    } else {
      result.add(f);
    }
  }
  return [...result];
}

function extractConversation(messages: SessionMessage[]): string {
  const parts: string[] = [];
  for (const msg of messages) {
    if (msg.type === 'user' && msg.message?.role === 'user') {
      const content = msg.message.content;
      if (typeof content === 'string') {
        parts.push(`USER: ${content.slice(0, 2000)}`);
      } else if (Array.isArray(content)) {
        const text = content
          .filter((b: { type?: string }) => b.type === 'text')
          .map((b: { text?: string }) => b.text ?? '')
          .join('\n');
        if (text) parts.push(`USER: ${text.slice(0, 2000)}`);
      }
    } else if (msg.type === 'assistant' && msg.message?.role === 'assistant') {
      const content = msg.message.content;
      if (typeof content === 'string') {
        parts.push(`ASSISTANT: ${content.slice(0, 2000)}`);
      } else if (Array.isArray(content)) {
        const text = content
          .filter((b: { type?: string }) => b.type === 'text')
          .map((b: { text?: string }) => b.text ?? '')
          .join('\n');
        if (text) parts.push(`ASSISTANT: ${text.slice(0, 2000)}`);
      }
    }
  }
  return parts.join('\n\n');
}

// ─── LLM extraction ─────────────────────────────────────────────────────────

const EXTRACT_SYSTEM = `You extract engineering memories from coding sessions.

A memory is a lesson learned — a decision made, a dead end hit, a pattern discovered, or know-how gained.

Types:
- decision: A choice made about architecture, tooling, approach, or trade-off.
- dead_end: Something that was tried and failed, so it should not be tried again.
- pattern: A reusable approach or code pattern that worked well.
- know_how: Factual knowledge about the codebase, environment, or domain.

For each memory:
- content: What was learned (1-2 sentences, actionable)
- reason: Why it matters or what prompted it
- type: One of the four types above
- scope_globs: File/directory prefixes where this applies (empty if global). Use directory prefixes like "src/api/" not glob wildcards.
- tags: Relevant labels
- confidence: 0.0-1.0 how certain this memory is

Return a JSON array of memories. Return [] if nothing worth remembering. Be selective — only extract memories that would help a future developer or agent avoid a mistake or make a better choice.`;

async function extractFromText(text: string): Promise<ExtractedMemory[]> {
  if (!text.trim()) return [];

  const messages: LLMMessage[] = [{ role: 'user', content: `Extract engineering memories from the following session transcript. Return ONLY a JSON array of memory objects. No other text.

<transcript>
${text.slice(0, 12000)}
</transcript>

Return a JSON array of memories. If nothing worth remembering, return []. Output ONLY valid JSON, no markdown fences, no explanation.` }];

  const response = await complete('extract', { system: EXTRACT_SYSTEM, messages, max_tokens: 4000 });

  try {
    const jsonMatch = response.text.match(/\[[\s\S]*\]/);
    if (!jsonMatch) return [];
    const parsed = JSON.parse(jsonMatch[0]);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((m: unknown) => {
      if (!m || typeof m !== 'object') return false;
      const obj = m as Record<string, unknown>;
      return obj.content && obj.type && ['decision', 'dead_end', 'pattern', 'know_how'].includes(obj.type as string);
    }).map((m: Record<string, unknown>) => ({
      content: String(m.content),
      reason: String(m.reason ?? ''),
      type: m.type as ExtractedMemory['type'],
      scope_globs: Array.isArray(m.scope_globs) ? m.scope_globs.filter((s: unknown) => typeof s === 'string') : [],
      tags: Array.isArray(m.tags) ? m.tags.filter((s: unknown) => typeof s === 'string') : [],
      confidence: typeof m.confidence === 'number' ? Math.min(1, Math.max(0, m.confidence)) : 0.7,
    }));
  } catch {
    return [];
  }
}

// ─── Git capture ─────────────────────────────────────────────────────────────

function getRecentCommitMessages(n = 10): string {
  try {
    const out = execSync(`git log --oneline -${n} --format="%s%n%b---"`, { encoding: 'utf-8', cwd: process.cwd() });
    return out;
  } catch {
    return '';
  }
}

function getCommitFiles(n = 10): string[] {
  try {
    const out = execSync(`git diff --name-only HEAD~${n}..HEAD`, { encoding: 'utf-8', cwd: process.cwd() });
    return out.split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

// ─── Public API ──────────────────────────────────────────────────────────────

export interface CaptureOptions {
  source: 'session' | 'git' | 'manual';
  sessionPath?: string;
  manualContent?: string;
  manualType?: ExtractedMemory['type'];
  project: string;
  team: string;
  owner: string;
  tracePath: string;
}

export async function capture(opts: CaptureOptions): Promise<CaptureResult> {
  const db = await getDb(opts.tracePath);
  runMigrationsV2(db);
  const dao = new LocalDAO(db);
  const result: CaptureResult = { memories_created: 0, sources_created: 0, memories: [] };

  try {
    if (opts.source === 'manual') {
      if (!opts.manualContent) throw new Error('manualContent required for manual capture');
      const mem = dao.insertMemory({
        content: opts.manualContent,
        reason: '',
        type: opts.manualType ?? 'know_how',
        project: opts.project,
        team: opts.team,
        owner: opts.owner,
        scope_globs: [],
        tags: ['manual'],
      });
      dao.insertSource({ memory_id: mem.id, type: 'manual', ref: 'cli-input' });
      result.memories_created = 1;
      result.sources_created = 1;
      result.memories.push({ id: mem.id, content: mem.content, type: mem.type });

    } else if (opts.source === 'session') {
      const sessionPath = opts.sessionPath ?? findLatestSession();
      if (!sessionPath || !fs.existsSync(sessionPath)) {
        throw new Error(`Session file not found: ${sessionPath ?? '(none)'}`);
      }
      const messages = readSessionLog(sessionPath);
      const conversation = extractConversation(messages);
      if (!conversation) {
        console.error('[trace] No conversation content found in session');
        return result;
      }

      const repoRoot = process.cwd();
      const touchedFiles = extractTouchedFiles(messages, repoRoot);
      const realScope = collapseToDirectories(touchedFiles);
      const hasRealScope = realScope.length > 0;

      console.error(`[trace] Touched files: ${touchedFiles.length} → scope: ${realScope.length > 0 ? realScope.slice(0, 5).join(', ') : '(none)'}`);
      console.error(`[trace] Extracting from session (${messages.length} messages, ${conversation.length} chars)...`);
      const extracted = await extractFromText(conversation);
      console.error(`[trace] Extracted ${extracted.length} memories`);

      for (const ext of extracted) {
        const mem = dao.insertMemory({
          content: ext.content,
          reason: ext.reason,
          type: ext.type,
          project: opts.project,
          team: opts.team,
          owner: opts.owner,
          confidence: hasRealScope ? ext.confidence : 0.3,
          scope_globs: hasRealScope ? realScope : ext.scope_globs,
          tags: hasRealScope ? ext.tags : [...ext.tags, 'guessed-scope'],
        });
        dao.insertSource({ memory_id: mem.id, type: 'session', ref: path.basename(sessionPath) });
        result.memories_created++;
        result.sources_created++;
        result.memories.push({ id: mem.id, content: mem.content, type: mem.type });
      }

    } else if (opts.source === 'git') {
      const commits = getRecentCommitMessages(10);
      if (!commits) {
        console.error('[trace] No git history found');
        return result;
      }

      const commitFiles = getCommitFiles(10);
      const gitScope = collapseToDirectories(commitFiles);
      console.error(`[trace] Git files: ${commitFiles.length} → scope: ${gitScope.slice(0, 5).join(', ') || '(none)'}`);
      console.error('[trace] Extracting from recent git history...');
      const extracted = await extractFromText(`Recent commits:\n${commits}`);
      console.error(`[trace] Extracted ${extracted.length} memories from git`);

      for (const ext of extracted) {
        const mem = dao.insertMemory({
          content: ext.content,
          reason: ext.reason,
          type: ext.type,
          project: opts.project,
          team: opts.team,
          owner: opts.owner,
          confidence: ext.confidence,
          scope_globs: gitScope.length > 0 ? gitScope : ext.scope_globs,
          tags: gitScope.length > 0 ? ext.tags : [...ext.tags, 'guessed-scope'],
        });
        dao.insertSource({ memory_id: mem.id, type: 'git_commit', ref: 'recent-history' });
        result.memories_created++;
        result.sources_created++;
        result.memories.push({ id: mem.id, content: mem.content, type: mem.type });
      }
    }
  } finally {
    saveDb(db, opts.tracePath);
  }

  return result;
}

// ─── Session discovery ───────────────────────────────────────────────────────

function findLatestSession(): string | null {
  const projectDir = path.join(
    process.env.HOME ?? '~',
    '.claude/projects',
    `-${process.cwd().replace(/\//g, '-')}`
  );

  if (!fs.existsSync(projectDir)) return null;

  const files = fs.readdirSync(projectDir)
    .filter(f => f.endsWith('.jsonl'))
    .map(f => ({ name: f, mtime: fs.statSync(path.join(projectDir, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);

  return files.length ? path.join(projectDir, files[0].name) : null;
}

// ─── CLI entry point ─────────────────────────────────────────────────────────

export async function runCapture(args: string[]): Promise<void> {
  const source = (args[0] ?? 'session') as CaptureOptions['source'];
  const project = process.env.TRACE_PROJECT ?? 'default';
  const team = process.env.TRACE_TEAM ?? project;
  const owner = process.env.TRACE_USER ?? 'unknown';
  const tracePath = path.join(process.cwd(), '.trace');

  if (!fs.existsSync(tracePath)) {
    fs.mkdirSync(tracePath, { recursive: true });
  }

  const opts: CaptureOptions = { source, project, team, owner, tracePath };

  if (source === 'session' && args[1]) {
    opts.sessionPath = args[1];
  }
  if (source === 'manual') {
    opts.manualContent = args.slice(1).join(' ');
    if (!opts.manualContent) {
      const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
      opts.manualContent = await new Promise(resolve => {
        rl.question('Memory content: ', answer => { rl.close(); resolve(answer); });
      });
    }
  }

  const result = await capture(opts);

  console.log(`Captured ${result.memories_created} memories:`);
  for (const m of result.memories) {
    console.log(`  [${m.type}] ${m.id}: ${m.content.slice(0, 80)}`);
  }
}
