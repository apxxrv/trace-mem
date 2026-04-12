import { extract, triage, ConversationTurn } from './extraction.js';
import { saveMemory } from './store.js';
import { embed } from './embedder.js';

const BATCH_SIZE = 15;
const INACTIVITY_MS = 30 * 60 * 1000; // 30 minutes

interface SessionState {
  buffer: ConversationTurn[];
  lastActivity: number; // Date.now()
  project: string;
}

// Per-project session state — lives in memory while server is running
const sessions = new Map<string, SessionState>();

// Returns existing session or creates a fresh one for the project
function getSession(project: string): SessionState {
  if (!sessions.has(project)) {
    sessions.set(project, { buffer: [], lastActivity: Date.now(), project });
  }
  return sessions.get(project)!;
}

// Called by trace_observe on every message.
// Adds message to buffer. If buffer hits 15, runs triage + extraction.
export async function observeMessage(
  role: 'user' | 'assistant',
  content: string,
  project: string
): Promise<void> {
  const session = getSession(project);
  session.buffer.push({ role, content });
  session.lastActivity = Date.now();

  if (session.buffer.length >= BATCH_SIZE) {
    await runBatch(session);
  }
}

// Called by trace_checkpoint when user signals a new problem.
// Extracts immediately without waiting for batch size — resets buffer after.
export async function checkpoint(project: string): Promise<void> {
  const session = getSession(project);
  if (!session.buffer.length) return;
  await runBatch(session, true);
}

// Runs triage to find complete arcs, extracts memories, rolls over remainder.
// skipTriage=true skips arc detection and extracts everything (used by checkpoint).
async function runBatch(session: SessionState, skipTriage = false): Promise<void> {
  const toProcess = session.buffer.slice(0, BATCH_SIZE);
  let complete: ConversationTurn[];
  let remainder: ConversationTurn[];

  if (skipTriage) {
    complete = toProcess;
    remainder = session.buffer.slice(BATCH_SIZE);
  } else {
    const result = await triage(toProcess);
    complete = result.complete;
    // Roll incomplete messages + anything beyond BATCH_SIZE to next batch
    remainder = [...result.remainder, ...session.buffer.slice(BATCH_SIZE)];
  }

  // Reset buffer to just the rolled-over messages
  session.buffer = remainder;

  if (!complete.length) return;

  // Extract memories from the complete arc and store each one
  const memories = await extract(complete, session.project);
  for (const mem of memories) {
    const embedding = await embed(mem.content);
    saveMemory(mem, embedding);
  }
}

// 30 min inactivity fallback — runs in background while server is up.
// If buffer isn't empty and nothing happened for 30 mins, flush it.
export function startInactivityTimer(): void {
  setInterval(async () => {
    const now = Date.now();
    for (const session of sessions.values()) {
      if (
        session.buffer.length > 0 &&
        now - session.lastActivity >= INACTIVITY_MS
      ) {
        await runBatch(session, true);
      }
    }
  }, INACTIVITY_MS);
}
