import 'dotenv/config';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { initDB, saveMemory, getStatus } from './store.js';
import { retrieve } from './retrieval.js';
import { embed } from './embedder.js';
import { observeMessage, checkpoint, startInactivityTimer } from './session.js';

const server = new McpServer({ name: 'trace', version: '0.1.0' });

// Initialize DB on server start — creates trace.db and all tables if they don't exist.
initDB(process.env.TRACE_DB_PATH ?? './trace.db');

// Start the 30 min inactivity fallback timer.
startInactivityTimer();

// Session start tool — called automatically by the agent at the beginning of every session.
// Injects the most relevant past memories into context before the agent answers.
server.registerTool(
  'trace_load_context',
  {
    description: 'Load relevant memory context at the start of a session.',
    inputSchema: { query: z.string(), project: z.string() },
  },
  async ({ query, project }) => {
    const chunks = await retrieve(query, project);
    return { content: [{ type: 'text', text: formatContext(chunks) }] };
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
    const chunks = await retrieve(query, project);
    return { content: [{ type: 'text', text: formatContext(chunks) }] };
  }
);

// Store tool — saves a new memory to the DB.
// Called by /trace save (auto extraction) or /trace add (manual note).
server.registerTool(
  'trace_store',
  {
    description: 'Store a new memory entry — decision, dead end, state, next step, or blocker.',
    inputSchema: {
      type: z.enum(['decision', 'dead_end', 'state', 'next_step', 'blocker']),
      content: z.string(),
      tags: z.array(z.string()),
      project: z.string(),
      supersedes: z.string().optional(),
    },
  },
  async (input) => {
    const embedding = await embed(input.content);
    const id = saveMemory({ ...input, created_by: 'auto' }, embedding);
    return { content: [{ type: 'text', text: `stored: ${id}` }] };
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

// Observe tool — agent calls this on every message to feed the session buffer.
// Triggers auto-extraction when buffer hits 15 messages.
server.registerTool(
  'trace_observe',
  {
    description: 'Feed a conversation message into the session buffer for auto-extraction.',
    inputSchema: {
      role: z.enum(['user', 'assistant']),
      content: z.string(),
      project: z.string(),
    },
  },
  async ({ role, content, project }) => {
    await observeMessage(role, content, project);
    return { content: [{ type: 'text', text: 'observed' }] };
  }
);

// Checkpoint tool — agent calls this when user signals a new problem.
// Immediately extracts memories from the current buffer and resets it.
server.registerTool(
  'trace_checkpoint',
  {
    description: 'Flush the session buffer and extract memories — call when user starts a new problem.',
    inputSchema: { project: z.string() },
  },
  async ({ project }) => {
    await checkpoint(project);
    return { content: [{ type: 'text', text: 'checkpoint saved' }] };
  }
);

// Formats retrieved memory chunks into a context block injected before the agent answers.
function formatContext(chunks: any[]): string {
  if (!chunks.length) return '[trace] no relevant context found';
  const lines = ['[trace context]'];
  for (const c of chunks) {
    lines.push(`${c.type.toUpperCase()} (${c.timestamp.slice(0, 10)}): ${c.content}`);
  }
  lines.push('[end trace context]');
  return lines.join('\n');
}

const transport = new StdioServerTransport();
server.connect(transport);
