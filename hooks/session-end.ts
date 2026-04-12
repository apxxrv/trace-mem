#!/usr/bin/env tsx
// Called by Claude Code's SessionEnd hook when a session closes.
// Reads session info from stdin, processes any unextracted messages from the JSONL.
//
// Configure in ~/.claude/settings.json:
// {
//   "hooks": {
//     "Stop": [{ "matcher": "", "hooks": [{ "type": "command", "command": "tsx /path/to/trace/hooks/session-end.ts" }] }]
//   }
// }

import 'dotenv/config';
import { processSession } from '../packages/mcp-server/src/process-session.js';

async function main() {
  // Claude Code passes session info as JSON via stdin
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf-8').trim();

  let sessionId: string;
  let projectPath: string;

  try {
    const data = JSON.parse(raw);
    sessionId = data.session_id ?? data.sessionId;
    projectPath = data.cwd ?? process.cwd();
  } catch {
    console.error('[trace] session-end hook: could not parse stdin JSON');
    process.exit(0); // exit 0 so Claude Code doesn't treat it as an error
  }

  const project = process.env.TRACE_PROJECT ?? 'default';

  try {
    await processSession(sessionId, projectPath, project);
    console.log('[trace] session end processing complete');
  } catch (err) {
    console.error('[trace] session end processing failed:', err);
  }
}

main();
