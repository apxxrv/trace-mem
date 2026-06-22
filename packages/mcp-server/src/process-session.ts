import 'dotenv/config';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import { extract, ConversationTurn } from './extraction.js';
import { saveMemory, initDB, getCheckpoint, setCheckpoint, getSupersedesCandidates } from './store.js';
import type { StoreMemoryInput } from './schema.js';
import { embedBatch } from './embedder.js';
import {
  JsonlEntry,
  getJsonlPath,
  readJsonl,
  getMessageText,
  extractFilesTouched,
  getUnprocessedMessages,
} from './readers/claude-code.js';

const MAX_MESSAGES           = 8;
const INACTIVITY_MS          = 30 * 60 * 1000;
const MESSAGE_COUNT_THRESHOLD = 3;
const SUPERSEDES_THRESHOLD   = 0.88;

// Cosine similarity — used only for supersedes candidate matching.
function cosine(a: number[], b: number[]): number {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]; normA += a[i] * a[i]; normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

async function findSupersedes(
  newVec: number[],
  type: string,
  project: string
): Promise<string | undefined> {
  const candidates = await getSupersedesCandidates(project, type);
  let best = { id: '', score: 0 };

  for (const { id, embedding } of candidates) {
    const vec = JSON.parse(embedding) as number[];
    const score = cosine(newVec, vec);
    if (score > best.score) best = { id, score };
  }

  return best.score >= SUPERSEDES_THRESHOLD ? best.id : undefined;
}

export async function processSession(
  sessionId: string,
  projectPath: string,
  project: string
): Promise<StoreMemoryInput[]> {
  initDB();

  const jsonlPath  = getJsonlPath(sessionId, projectPath);
  const entries    = readJsonl(jsonlPath);
  const checkpoint = await getCheckpoint(sessionId);
  const lastUuid   = checkpoint?.last_uuid ?? null;

  const unprocessed = getUnprocessedMessages(entries, lastUuid);
  if (!unprocessed.length) return [];

  const turns: ConversationTurn[] = unprocessed
    .map(e => ({ role: e.message!.role, content: getMessageText(e) }))
    .filter(t => t.content.length > 0);

  if (!turns.length) return [];

  const memories      = await extract(turns, project);
  const filesTouched  = extractFilesTouched(unprocessed);
  const storedBy      = process.env.TRACE_USER ?? 'unknown';

  const embeddings = await embedBatch(memories.map(m => m.content));

  for (let i = 0; i < memories.length; i++) {
    const mem = memories[i];
    const embedding = embeddings[i];
    const supersedes = mem.supersedes ?? (embedding ? await findSupersedes(embedding, mem.type, project) : undefined);

    await saveMemory({ ...mem, files_touched: filesTouched, supersedes, stored_by: storedBy }, embedding);

    console.error(supersedes
      ? `[trace] stored ${mem.type} (supersedes ${supersedes}): ${mem.content.slice(0, 60)}...`
      : `[trace] stored ${mem.type}: ${mem.content.slice(0, 60)}...`
    );
  }

  if (!memories.length) console.error('[trace] nothing worth storing in this slice');

  const lastEntry = unprocessed[unprocessed.length - 1];
  if (lastEntry.uuid) await setCheckpoint(sessionId, project, lastEntry.uuid);

  return memories;
}

export async function checkInactivity(projectPath: string, project: string): Promise<void> {
  const projectKey = projectPath.replace(/[\\/. ]/g, '-');
  const dir        = join(homedir(), '.claude', 'projects', projectKey);

  let sessionFiles: string[];
  try { sessionFiles = readdirSync(dir).filter(f => f.endsWith('.jsonl')); }
  catch { return; }

  const now = Date.now();
  for (const file of sessionFiles) {
    const sessionId  = file.replace('.jsonl', '');
    const entries    = readJsonl(join(dir, file));
    const lastEntry  = [...entries].reverse().find(e => e.type === 'user' || e.type === 'assistant');
    if (!lastEntry) continue;
    if (now - new Date(lastEntry.timestamp).getTime() >= INACTIVITY_MS) {
      await processSession(sessionId, projectPath, project);
    }
  }
}

export async function checkMessageCount(projectPath: string, project: string): Promise<void> {
  const projectKey = projectPath.replace(/[\\/. ]/g, '-');
  const dir        = join(homedir(), '.claude', 'projects', projectKey);

  let sessionFiles: string[];
  try { sessionFiles = readdirSync(dir).filter(f => f.endsWith('.jsonl')); }
  catch { return; }

  for (const file of sessionFiles) {
    const sessionId = file.replace('.jsonl', '');
    const entries   = readJsonl(join(dir, file));

    const checkpoint = await getCheckpoint(sessionId);
    const lastUuid   = checkpoint?.last_uuid ?? null;

    const messageEntries = entries.filter(
      e => (e.type === 'user' || e.type === 'assistant') && e.message && e.uuid
    );
    const lastIndex = lastUuid ? messageEntries.findIndex(e => e.uuid === lastUuid) : -1;
    const unprocessedCount = lastIndex === -1 ? messageEntries.length : messageEntries.length - (lastIndex + 1);

    if (unprocessedCount >= MESSAGE_COUNT_THRESHOLD) {
      await processSession(sessionId, projectPath, project);
    }
  }
}

export function getLatestSessionId(projectPath: string): string | null {
  const projectKey = projectPath.replace(/[\\/. ]/g, '-');
  const dir        = join(homedir(), '.claude', 'projects', projectKey);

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

  return latestFile ? latestFile.replace('.jsonl', '') : null;
}

export function isWrapUpMessage(text: string): boolean {
  return /\[trace\] wrapping up:/i.test(text);
}

const BULK_INGEST_MAX_MESSAGES = 50;

export async function bulkIngest(
  projectPath: string,
  project: string
): Promise<{ sessions: number; batches: number; memories: number; inputTokens: number; outputTokens: number }> {
  const projectKey = projectPath.replace(/[\\/. ]/g, '-');
  const dir        = join(homedir(), '.claude', 'projects', projectKey);

  let sessionFiles: string[];
  try { sessionFiles = readdirSync(dir).filter(f => f.endsWith('.jsonl')).sort(); }
  catch { return { sessions: 0, batches: 0, memories: 0, inputTokens: 0, outputTokens: 0 }; }

  const allMessages: { entry: JsonlEntry }[] = [];
  for (const file of sessionFiles) {
    const raw     = readFileSync(join(dir, file), 'utf-8').trim().split('\n');
    const entries: JsonlEntry[] = raw.flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } });
    const msgs    = entries.filter(e => (e.type === 'user' || e.type === 'assistant') && e.message && e.uuid);
    for (const m of msgs) allMessages.push({ entry: m });
  }

  const capped = allMessages.slice(-BULK_INGEST_MAX_MESSAGES);
  const storedBy = process.env.TRACE_USER ?? 'unknown';

  let totalMemories = 0, totalBatches = 0, totalInputTokens = 0, totalOutputTokens = 0;

  for (let i = 0; i < capped.length; i += MAX_MESSAGES) {
    const batch   = capped.slice(i, i + MAX_MESSAGES).map(m => m.entry);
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
      const embeddings = await embedBatch(memories.map(m => m.content));

      for (let i = 0; i < memories.length; i++) {
        const mem = memories[i];
        const embedding = embeddings[i];
        const supersedes = mem.supersedes ?? (embedding ? await findSupersedes(embedding, mem.type, project) : undefined);
        await saveMemory({ ...mem, files_touched: filesTouched, supersedes, stored_by: storedBy }, embedding);
      }

      totalMemories += memories.length;
    } catch (err) {
      console.error('[trace] bulkIngest batch failed:', err);
    }

    await new Promise(r => setTimeout(r, 1500));
  }

  return { sessions: sessionFiles.length, batches: totalBatches, memories: totalMemories, inputTokens: totalInputTokens, outputTokens: totalOutputTokens };
}

function buildBatchToolContext(entries: JsonlEntry[]): string {
  const modified = new Set<string>(), read = new Set<string>();
  for (const e of entries) {
    const content = e.message?.content;
    if (!content || typeof content === 'string') continue;
    for (const block of content as any[]) {
      if (block.type !== 'tool_use' || !block.name) continue;
      if ((block.name === 'Edit' || block.name === 'Write') && block.input?.file_path)
        modified.add((block.input.file_path as string).replace(/.*\//, ''));
      if (block.name === 'Read' && block.input?.file_path)
        read.add((block.input.file_path as string).replace(/.*\//, ''));
    }
  }
  const parts: string[] = ['[Batch tool activity]'];
  if (modified.size) parts.push(`Files modified: ${[...modified].join(', ')}`);
  if (read.size)     parts.push(`Files read: ${[...read].join(', ')}`);
  return parts.length > 1 ? parts.join('\n') : '';
}
