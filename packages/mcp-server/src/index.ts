import 'dotenv/config';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { initDB, saveMemory, getStatus } from './store.js';
import { retrieve } from './retrieval.js';
import { embed } from './embedder.js';
import { processSession, checkInactivity, checkMessageCount, getLatestSessionId, bulkIngest } from './process-session.js';
import { logUsage } from './logger.js';

const server = new McpServer({ name: 'trace', version: '0.1.0' });

// Initialize DB on server start — creates trace.db and all tables if they don't exist.
initDB(process.env.TRACE_DB_PATH ?? './trace.db');

// Start 30 min inactivity fallback — processes any session idle for 30+ mins.
const PROJECT_PATH = process.env.TRACE_PROJECT_PATH ?? process.cwd();
const PROJECT = process.env.TRACE_PROJECT ?? 'default';
setInterval(() => checkInactivity(PROJECT_PATH, PROJECT), 30 * 60 * 1000);
setInterval(() => checkMessageCount(PROJECT_PATH, PROJECT), 5 * 60 * 1000);

// Session start tool — called automatically by the agent at the beginning of every session.
// Injects the most relevant past memories into context before the agent answers.
server.registerTool(
  'trace_load_context',
  {
    description: 'Load relevant memory context at the start of a session.',
    inputSchema: { query: z.string(), project: z.string() },
  },
  async ({ query, project }) => {
    const t0 = Date.now();
    const chunks = await retrieve(query, project);
    const text = formatContext(chunks);
    logUsage({ event: 'trace_load_context', project, chunks: chunks.length, inject_chars: text.length, embed_ms: Date.now() - t0 });
    return { content: [{ type: 'text', text }] };
  }
);

// Mid-session query tool — called on demand when the agent needs to check past context.
// Same as trace_load_context but triggered explicitly during a session.
server.registerTool(
  'trace_query',
  {
    description: 'Query project memory mid-session for a specific topic.',
    inputSchema: { query: z.string(), project: z.string() },
  },
  async ({ query, project }) => {
    const t0 = Date.now();
    const chunks = await retrieve(query, project);
    const text = formatContext(chunks);
    logUsage({ event: 'trace_query', project, chunks: chunks.length, inject_chars: text.length, embed_ms: Date.now() - t0 });
    return { content: [{ type: 'text', text }] };
  }
);

// Store tool — saves a new memory to the DB.
// Called by /trace save (auto extraction) or /trace add (manual note).
server.registerTool(
  'trace_store',
  {
    description: 'Store a new memory entry — decision, dead end, state, next step, or blocker.',
    inputSchema: {
      type: z.enum(['decision', 'dead_end', 'state', 'next_step', 'blocker', 'implementation']),
      content: z.string(),
      tags: z.array(z.string()),
      project: z.string(),
      supersedes: z.string().optional(),
    },
  },
  async (input) => {
    const embedding = await embed(input.content);
    const id = saveMemory({ ...input, created_by: 'auto' }, embedding);
    logUsage({ event: 'trace_store', project: input.project, type: input.type });
    return { content: [{ type: 'text', text: `stored: ${id}` }] };
  }
);

// Process tool — triggered by /save command or [trace] wrapping up.
// session_id and project_path are optional — auto-detected from most recent JSONL if omitted.
server.registerTool(
  'trace_process',
  {
    description: 'Extract and store memories from the current session. Call this when the user runs /save or when wrapping up a topic. session_id and project_path are optional — auto-detected if not provided.',
    inputSchema: {
      session_id: z.string().optional(),
      project_path: z.string().optional(),
      project: z.string(),
    },
  },
  async ({ session_id, project_path, project }) => {
    const resolvedProjectPath = project_path ?? PROJECT_PATH;
    const resolvedSessionId = session_id ?? getLatestSessionId(resolvedProjectPath);
    if (!resolvedSessionId) {
      return { content: [{ type: 'text', text: '💾 trace — no session found for this project' }] };
    }
    const stored = await processSession(resolvedSessionId, resolvedProjectPath, project);
    logUsage({
      event: 'trace_process',
      project,
      memories_stored: stored.length,
      files_touched: stored.reduce((n, m) => n + (m.files_touched?.length ?? 0), 0),
    });
    if (!stored.length) {
      return { content: [{ type: 'text', text: '💾 trace — nothing new to store' }] };
    }
    const lines = ['💾 trace — memories saved', '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━'];
    for (const mem of stored) {
      lines.push(`✓ ${mem.type.padEnd(10)} ${mem.content.slice(0, 80)}`);
    }
    lines.push('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    return { content: [{ type: 'text', text: lines.join('\n') }] };
  }
);

// Import tool — bulk-ingest all past sessions for a project into trace memory.
// Run this once when first setting up trace on an existing project.
server.registerTool(
  'trace_import',
  {
    description: 'Bulk-ingest all past sessions for a project into trace memory. Run once when first setting up trace on an existing project.',
    inputSchema: {
      project_path: z.string().optional(),
      project: z.string(),
    },
  },
  async ({ project_path, project }) => {
    const resolvedPath = project_path ?? PROJECT_PATH;
    const result = await bulkIngest(resolvedPath, project);
    const inputCost  = (result.inputTokens  / 1_000_000) * 3.00;
    const outputCost = (result.outputTokens / 1_000_000) * 15.00;
    const lines = [
      '📦 trace — import complete',
      '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
      `Sessions processed: ${result.sessions}`,
      `Batches run:        ${result.batches}`,
      `Memories stored:    ${result.memories}`,
      `Tokens used:        ${(result.inputTokens + result.outputTokens).toLocaleString()}`,
      `Est. cost:          $${(inputCost + outputCost).toFixed(4)}`,
      '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
    ];
    return { content: [{ type: 'text', text: lines.join('\n') }] };
  }
);

// Status tool — returns memory count + 5 most recent entries for a project.
// Useful for debugging and verifying the server is working.
server.registerTool(
  'trace_status',
  {
    description: 'Return memory count and recent entries for debugging.',
    inputSchema: { project: z.string() },
  },
  async ({ project }) => {
    const status = getStatus(project);
    return { content: [{ type: 'text', text: JSON.stringify(status, null, 2) }] };
  }
);

// Formats retrieved memory chunks into a styled context block shown to the user.
function formatContext(chunks: any[]): string {
  if (!chunks.length) return '🧠 trace — no relevant memory found for this session';
  const lines = [
    '🧠 trace — memory loaded',
    '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
  ];
  for (const c of chunks) {
    const icon = typeIcon(c.type);
    lines.push(`${icon} ${c.type.toUpperCase().padEnd(10)} (${c.timestamp.slice(0, 10)}): ${c.content}`);
    if (c.reason) lines.push(`   ↳ ${c.reason}`);
  }
  lines.push('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  return lines.join('\n');
}

// Returns an emoji for each memory type for visual scanning.
function typeIcon(type: string): string {
  switch (type) {
    case 'decision':  return '✅';
    case 'dead_end':  return '🚫';
    case 'state':     return '📍';
    case 'next_step': return '➡️';
    case 'blocker':        return '🔴';
    case 'implementation': return '🔧';
    default:               return '•';
  }
}

const transport = new StdioServerTransport();
server.connect(transport);
