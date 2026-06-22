import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { initDB, saveMemory, getStatus } from './store.js';
import { retrieve, getRetrievalHealth } from './retrieval.js';
import { embed, getEmbeddingProvider } from './embedder.js';
import { processSession, checkInactivity, checkMessageCount, getLatestSessionId, bulkIngest } from './process-session.js';
import { logUsage } from './logger.js';
import { formatContext, typeIcon } from './format.js';

const server = new McpServer({ name: 'trace', version: '0.1.0' });

initDB();

if (!process.env.OPENAI_API_KEY) {
  console.error('[trace] ⚠️  OPENAI_API_KEY missing — retrieval arm 2 (query rewriting) DISABLED');
}

import { getLLMProvider } from './llm.js';
const llmProv = getLLMProvider();
console.error(`[trace] LLM provider: ${llmProv}`);
const embProvider = getEmbeddingProvider();
console.error(`[trace] Embedding provider: ${embProvider}`);
if (embProvider === 'voyage' && !process.env.VOYAGE_API_KEY) {
  console.error('[trace] ⚠️  VOYAGE_API_KEY missing — embeddings DISABLED');
} else if (embProvider === 'openai' && !process.env.OPENAI_API_KEY) {
  console.error('[trace] ⚠️  OPENAI_API_KEY missing — embeddings DISABLED');
}

const PROJECT_PATH = process.env.TRACE_PROJECT_PATH ?? process.cwd();
const PROJECT      = process.env.TRACE_PROJECT ?? 'default';
const TRACE_CLI_COMMAND = process.env.TRACE_CLI_COMMAND ?? 'trace';

setInterval(() => checkInactivity(PROJECT_PATH, PROJECT), 30 * 60 * 1000);
setInterval(() => checkMessageCount(PROJECT_PATH, PROJECT), 5 * 60 * 1000);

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

server.registerTool(
  'trace_store',
  {
    description: 'Store a new memory entry — decision, dead end, state, next step, or blocker.',
    inputSchema: {
      type:       z.enum(['decision', 'dead_end', 'state', 'next_step', 'blocker', 'implementation']),
      content:    z.string(),
      tags:       z.array(z.string()),
      project:    z.string(),
      supersedes: z.string().optional(),
      stored_by:  z.string().optional(),
    },
  },
  async (input) => {
    const embedding = await embed(input.content);
    const id = await saveMemory({ ...input, created_by: 'manual' }, embedding);
    logUsage({ event: 'trace_store', project: input.project, type: input.type });
    if (id === 'REJECTED_INJECTION') {
      return { content: [{ type: 'text', text: 'not stored — content resembles agent-directed instructions and was blocked by the injection screen. Rephrase as a factual project note (what/why) and try again.' }] };
    }
    if (id.startsWith('REJECTED_DUP')) {
      return { content: [{ type: 'text', text: `not stored — duplicate of existing memory (${id.split(':')[1] ?? 'unknown'})` }] };
    }
    const suffix = embedding ? '' : ' (embedding failed — marked for retry)';
    return { content: [{ type: 'text', text: `stored: ${id}${suffix}` }] };
  }
);

server.registerTool(
  'trace_process',
  {
    description: 'Extract and store memories from the current session. Call this when the user runs /save or when wrapping up a topic.',
    inputSchema: {
      session_id:   z.string().optional(),
      project_path: z.string().optional(),
      project:      z.string(),
    },
  },
  async ({ session_id, project_path, project }) => {
    const resolvedProjectPath = project_path ?? PROJECT_PATH;
    const resolvedSessionId   = session_id ?? getLatestSessionId(resolvedProjectPath);
    if (!resolvedSessionId) {
      return { content: [{ type: 'text', text: '💾 trace — no session found for this project' }] };
    }
    const stored = await processSession(resolvedSessionId, resolvedProjectPath, project);
    logUsage({
      event:           'trace_process',
      project,
      memories_stored: stored.length,
      files_touched:   stored.reduce((n, m) => n + (m.files_touched?.length ?? 0), 0),
    });
    if (!stored.length) {
      return { content: [{ type: 'text', text: '💾 trace — nothing new to store' }] };
    }
    const lines = ['💾 trace — memories saved', '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━'];
    for (const mem of stored) {
      lines.push(`✓ ${mem.type.padEnd(14)} ${mem.content.slice(0, 80)}`);
    }
    lines.push('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    return { content: [{ type: 'text', text: lines.join('\n') }] };
  }
);

server.registerTool(
  'trace_import',
  {
    description: 'Bulk-ingest all past sessions for a project into trace memory. Run once when first setting up trace on an existing project.',
    inputSchema: {
      project_path: z.string().optional(),
      project:      z.string(),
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

server.registerTool(
  'trace_status',
  {
    description: 'Return memory count and recent entries for debugging.',
    inputSchema: { project: z.string() },
  },
  async ({ project }) => {
    const status = await getStatus(project);
    const health = getRetrievalHealth();
    const healthLines: string[] = [];
    if (health.arm1_vector !== 'ok') healthLines.push(`  ⚠️  Arm 1 (vector): ${health.arm1_vector}`);
    if (health.arm2_rewrite !== 'ok') healthLines.push(`  ⚠️  Arm 2 (rewrite): ${health.arm2_rewrite}`);
    if (health.arm3_fts !== 'ok') healthLines.push(`  ⚠️  Arm 3 (FTS): ${health.arm3_fts}`);

    const lines = [
      '🧠 trace — status',
      '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
      `Total:      ${status.count}`,
      `Active:     ${status.active}`,
      `Superseded: ${status.superseded}`,
      '',
      'Retrieval health:',
      ...(healthLines.length ? healthLines : ['  ✅ All 3 arms operational']),
      '',
      'By user:',
      ...Object.entries(status.by_user).map(([u, n]) => `  ${u}: ${n}`),
      '',
      'By type:',
      ...Object.entries(status.by_type).map(([t, n]) => `  ${t}: ${n}`),
      '',
      'Recent:',
      ...status.recent.map(m =>
        `  ${typeIcon(m.type)} ${m.type.padEnd(14)} (${m.stored_by}, ${m.created_at.slice(0, 10)}): ${m.content.slice(0, 70)}`
      ),
      '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
    ];
    return { content: [{ type: 'text', text: lines.join('\n') }] };
  }
);

server.registerTool(
  'trace_recall_files',
  {
    description: 'Recall local Trace memories scoped to files or a git diff. Use before editing files to load only relevant project memory.',
    inputSchema: {
      files: z.array(z.string()).optional(),
      diff: z.string().optional(),
      query: z.string().optional(),
      limit: z.number().optional(),
      project_path: z.string().optional(),
    },
  },
  async ({ files, diff, query, limit, project_path }) => {
    const args = ['recall'];
    if (query) args.push('--query', query);
    if (diff) args.push('--diff', diff);
    if (limit) args.push('--limit', String(limit));
    if (files?.length) args.push('--files', ...files);

    const text = runTraceCli(args, project_path);
    logUsage({ event: 'trace_recall_files', project: PROJECT, chunks: files?.length ?? 0, inject_chars: text.length });
    return { content: [{ type: 'text', text }] };
  }
);

server.registerTool(
  'trace_rules_relevant',
  {
    description: 'Show Trace rules relevant to a git diff before editing or reviewing.',
    inputSchema: {
      diff: z.string(),
      project_path: z.string().optional(),
    },
  },
  async ({ diff, project_path }) => {
    const text = runTraceCli(['rules', 'relevant', '--diff', diff], project_path);
    logUsage({ event: 'trace_rules_relevant', project: PROJECT, inject_chars: text.length });
    return { content: [{ type: 'text', text }] };
  }
);

server.registerTool(
  'trace_review',
  {
    description: 'Run Trace review on a git diff or staged changes and return rule violations with reasons and suggested fixes.',
    inputSchema: {
      ref: z.string().optional(),
      staged: z.boolean().optional(),
      project_path: z.string().optional(),
    },
  },
  async ({ ref, staged, project_path }) => {
    const args = ['review'];
    if (staged) {
      args.push('--staged');
    } else {
      args.push(ref ?? 'HEAD~1');
    }

    const text = runTraceCli(args, project_path);
    logUsage({ event: 'trace_review', project: PROJECT, inject_chars: text.length });
    return { content: [{ type: 'text', text }] };
  }
);

server.registerTool(
  'trace_prepare_context',
  {
    description: 'Prepare scoped Trace memories, rules, and recent review history for an agent before editing.',
    inputSchema: {
      diff: z.string().optional(),
      files: z.array(z.string()).optional(),
      query: z.string().optional(),
      limit: z.number().optional(),
      project_path: z.string().optional(),
    },
  },
  async ({ diff, files, query, limit, project_path }) => {
    const args = ['prepare-context'];
    if (diff) args.push('--diff', diff);
    if (query) args.push('--query', query);
    if (limit) args.push('--limit', String(limit));
    if (files?.length) args.push('--files', ...files);

    const text = runTraceCli(args, project_path);
    logUsage({ event: 'trace_prepare_context', project: PROJECT, chunks: files?.length ?? 0, inject_chars: text.length });
    return { content: [{ type: 'text', text }] };
  }
);

server.registerTool(
  'trace_record_feedback',
  {
    description: 'Record feedback for a Trace violation, rule, or repair attempt after review.',
    inputSchema: {
      target: z.string(),
      feedback: z.enum(['useful', 'not_useful', 'false_positive', 'ignored', 'stale', 'fixed']),
      note: z.string().optional(),
      project_path: z.string().optional(),
    },
  },
  async ({ target, feedback, note, project_path }) => {
    const args = ['learn', target, '--feedback', feedback];
    if (note) args.push('--note', note);
    const text = runTraceCli(args, project_path);
    logUsage({ event: 'trace_record_feedback', project: PROJECT, inject_chars: text.length });
    return { content: [{ type: 'text', text }] };
  }
);

server.registerTool(
  'trace_capture_memory',
  {
    description: 'Store a local Trace memory from agent-observed project knowledge.',
    inputSchema: {
      content: z.string(),
      project_path: z.string().optional(),
    },
  },
  async ({ content, project_path }) => {
    const text = runTraceCli(['capture', 'manual', content], project_path);
    logUsage({ event: 'trace_capture_memory', project: PROJECT, inject_chars: text.length });
    return { content: [{ type: 'text', text }] };
  }
);

function runTraceCli(args: string[], projectPath?: string): string {
  try {
    return execFileSync(TRACE_CLI_COMMAND, args, {
      cwd: projectPath ?? PROJECT_PATH,
      encoding: 'utf-8',
      env: { ...process.env, FORCE_COLOR: '0' },
      maxBuffer: 1024 * 1024 * 5,
    });
  } catch (error: unknown) {
    const err = error as { status?: number; stdout?: Buffer | string; stderr?: Buffer | string; message?: string };
    const stdout = Buffer.isBuffer(err.stdout) ? err.stdout.toString('utf-8') : err.stdout ?? '';
    const stderr = Buffer.isBuffer(err.stderr) ? err.stderr.toString('utf-8') : err.stderr ?? '';
    const body = `${stdout}${stderr}`.trim();
    const status = err.status ?? 1;
    return [`[trace cli exited ${status}]`, body || err.message || 'Trace CLI command failed.'].join('\n');
  }
}

const transport = new StdioServerTransport();
server.connect(transport);
