#!/usr/bin/env tsx
// Codex Stop hook — fires when a Codex session ends.
// Reads the rollout file, extracts memories, stores them with agent_type: 'codex'.
//
// Install: add to ~/.codex/hooks.json or <repo>/.codex/hooks.json:
// {
//   "hooks": {
//     "Stop": [{ "hooks": [{ "type": "command", "command": "tsx /path/to/trace/hooks/codex-session-end.ts", "async": true }] }]
//   }
// }
// Also requires: [features] codex_hooks = true in ~/.codex/config.toml
//
// IMPORTANT: Codex Stop hook REQUIRES valid JSON on stdout. Plain text is invalid.

import 'dotenv/config';
import { join } from 'path';
import { homedir } from 'os';
import { statSync } from 'fs';
import { extract } from '../packages/mcp-server/src/extraction.js';
import { saveMemory, initDB, getCheckpoint, setCheckpoint, getSupersedesCandidates } from '../packages/mcp-server/src/store.js';
import { embed } from '../packages/mcp-server/src/embedder.js';
import { codexReader, codexCheckpointKey, getRolloutMtime } from '../packages/mcp-server/src/readers/codex.js';

const SUPERSEDES_THRESHOLD = 0.88;

function cosine(a: number[], b: number[]): number {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]; normA += a[i] * a[i]; normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

async function findSupersedes(newVec: number[], type: string, project: string): Promise<string | undefined> {
  const candidates = await getSupersedesCandidates(project, type);
  let best = { id: '', score: 0 };
  for (const { id, embedding } of candidates) {
    const vec = JSON.parse(embedding) as number[];
    const score = cosine(newVec, vec);
    if (score > best.score) best = { id, score };
  }
  return best.score >= SUPERSEDES_THRESHOLD ? best.id : undefined;
}

async function main() {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf-8').trim();

  let sessionId: string;
  let cwd: string;

  try {
    const data = JSON.parse(raw);
    sessionId = data.session_id ?? data.sessionId;
    cwd       = data.cwd ?? process.cwd();
  } catch {
    process.stdout.write('{}');
    process.exit(0);
  }

  const project    = process.env.TRACE_PROJECT ?? 'default';
  const storedBy   = process.env.TRACE_USER    ?? 'unknown';

  try {
    initDB();

    const rolloutPath = await codexReader.findLatestSession(cwd, sessionId);
    if (!rolloutPath) {
      process.stdout.write('{}');
      process.exit(0);
    }

    const checkpointKey = codexCheckpointKey(sessionId);
    const checkpoint    = await getCheckpoint(checkpointKey);
    const lastMtime     = checkpoint?.last_uuid ?? null;
    const currentMtime  = getRolloutMtime(rolloutPath);

    // Skip if we already processed this exact rollout snapshot
    if (lastMtime && lastMtime >= currentMtime) {
      process.stdout.write('{}');
      process.exit(0);
    }

    const turns = await codexReader.readSession(rolloutPath);
    if (!turns.length) {
      process.stdout.write('{}');
      process.exit(0);
    }

    const memories = await extract(turns, project);

    for (const mem of memories) {
      const embedding  = await embed(mem.content);
      const supersedes = mem.supersedes ?? await findSupersedes(embedding, mem.type, project);
      await saveMemory(
        { ...mem, supersedes, stored_by: storedBy, agent_type: 'codex' },
        embedding
      );
    }

    await setCheckpoint(checkpointKey, project, currentMtime);
  } catch (err) {
    // Never throw to terminal — log silently and exit 0
    process.stderr.write(`[trace] codex-session-end failed: ${err}\n`);
  }

  // Codex Stop hook requires JSON on stdout
  process.stdout.write('{}');
}

main();
