# trace — CLAUDE.md
## Persistent project memory for AI coding agents

This is the single source of truth for building trace. Read every section before writing code.
The cookbook and this file are identical in content. This file is what you load into context.

---

## 0. Read this first

**What we are building:** An MCP server that gives AI coding agents (Claude Code, Cursor) persistent
project memory across sessions. Two layers — structural context from an open source tool we install,
contextual memory (decisions, dead ends, state, next steps) from what we build.

**The demo story:** Show Claude Code answering a question WITHOUT trace (generic, re-discovers old
dead ends). Then WITH trace (references past decisions, knows current state, gives a directly useful
answer). That delta is the product.

**Team:** 3 developers, 12-hour hackathon.

**Name:** trace. Tagline: "Every session leaves a trace."

---

## 1. The problem

Every AI coding session starts at zero. Claude Code, Cursor, every agent re-reads the codebase from
scratch and has zero memory of what happened before. You pay a re-briefing tax — 5 to 10 messages
at session start just getting the agent back up to speed.

Worse: mid-session you hit a bug, ask the agent for help, and it reasons from generic knowledge —
unaware you already tried this two sessions ago and it failed for a specific reason.

### Real usage data proving this

From a real Claude Code session on a production codebase:

| Metric | Session 1 | Session 2 |
|---|---|---|
| Turns | 2,802 | 458 |
| Input tokens | 19,779 | 796 |
| Output tokens | 386,971 | 234,320 |
| Cache read | 249,931,892 | 43,324,539 |
| Cache write | 11,093,048 | 2,962,206 |

Cache write in Session 1 is 11M tokens — the entire codebase loaded into context.
Cache read is 250M — that codebase re-injected on every turn within the session (cheaply, from cache).

**The problem:** when Session 1 ends, the cache is wiped. Session 2 starts cold. All decisions made,
all dead ends hit, all context built across 2,802 turns — gone. Session 2 cache write drops to 2.9M,
meaning the developer reloaded a smaller, incomplete context. Working blind.

### What existing tools solve and what they don't

| Tool | Solves | Misses |
|---|---|---|
| code-review-graph | Structural navigation — file map, call graph, blast radius | Decisions, dead ends, current state |
| Graphify | God nodes, community clusters | Same — structural only |
| Clean (tryclean.ai) | Token reduction via pre-indexed codebase | No memory of what happened |
| CLAUDE.md | Project rules at session start | Static, manual, doesn't evolve |
| **trace (us)** | **Persistent contextual memory** | **This is the gap. This is what we build.** |

---

## 2. What we are building

trace is a persistent, queryable project memory layer that plugs into Claude Code and Cursor via MCP.
It watches sessions, stores what matters when triggered, and silently injects relevant context before
the agent answers — so the agent always knows where you left off.

This is NOT a documentation tool, NOT a code indexer, NOT a RAG system.
It is a project brain — persistent, context-aware, trigger-based.

### Two layers

| Layer | Name | What it stores | How we get it |
|---|---|---|---|
| Layer 1 | Structure | File map, functions, imports, call graph, blast radius | code-review-graph — open source, we INSTALL it, we do NOT build it |
| Layer 2 | Context | Decisions, dead ends, current state, next steps | We build this — the novel part of trace |

**Layer 1 is a one-liner:**
```bash
pip install code-review-graph && code-review-graph install
```
Do this at hackathon start and move on. All build time goes into Layer 2.

### Layer 2 data model

```typescript
interface MemoryEntry {
  id:          string          // 'mem_4f9a2b'
  timestamp:   string          // ISO 8601
  type:        MemoryType      // 'decision' | 'dead_end' | 'state' | 'next_step'
  content:     string          // dense single sentence
  embedding:   Buffer          // Float32Array x 1024 floats serialized as Buffer
  tags:        string          // JSON.stringify(string[])
  project:     string          // project scoping key
  layer1_refs: string          // JSON.stringify(string[]) — optional file/node refs
  supersedes:  string | null   // ID of older entry this replaces
  created_by:  'auto' | 'manual'
}
```

### Memory types

| Type | What it captures | Example |
|---|---|---|
| decision | Why a choice was made | Switched to CatVTON — IDM-VTON had 8s inference latency, unacceptable for real-time |
| dead_end | What failed and why — never revisit | LoRA fp16 weights fail on bf16 base model — do not retry fp16 weights |
| state | Current status of a piece of work | CatVTON pipeline working end to end. LoRA fine-tuning not yet resolved. |
| next_step | Agreed next action | Test weight cast on load (fp16 to bf16). Then benchmark on 50 Uniqlo images. |

### The supersedes field — how memory stays fresh

When new information overrides old, the new memory sets `supersedes` to the old entry's ID.
At retrieval time, any entry whose ID appears in another entry's `supersedes` field is filtered out.
The memory store always returns current truth, not stale history.

Example: store state "LoRA not loading yet". Two sessions later fix it, store new state
"LoRA loading correctly, tested on 50 images", set `supersedes` to old entry ID. Old entry
is now invisible to retrieval.

### How retrieval works

When the agent asks something, the MCP server:
1. Embeds the query using Voyage-3 (Anthropic API)
2. Cosine similarity against all stored embeddings in SQLite
3. FTS5 full-text search as parallel fallback for keyword-heavy queries
4. Merges results, filters superseded entries, returns top 3-5 chunks
5. Prepends those chunks to agent context before it generates a response

Context block injected before agent answers:
```
[trace context]
DECISION (2026-04-08): Switched to CatVTON. IDM-VTON rejected — 8s latency.
DEAD END (2026-04-09): fp16 LoRA weights fail on bf16 base. Do not retry.
STATE (2026-04-10): CatVTON pipeline working. LoRA weight loading unresolved.
NEXT STEP (2026-04-10): Test fp16 to bf16 cast on load. Benchmark 50 Uniqlo images.
[end trace context]
```

### How memories get stored — trigger-based, not auto

Extraction is trigger-based by design. Not every conversation deserves to be remembered.
A 20-message debugging spiral produces one useful conclusion, not 20 memories.

Three ways to trigger:
- `/trace save` — slash command in Claude Code. Fire at end of a meaningful work block.
- **Session end auto-trigger** — MCP server detects 10 min inactivity, auto-runs extraction as safety net.
- `/trace add "..."` — manual escape hatch. Store a note directly without extraction.

### How Layer 1 and Layer 2 connect

They do NOT connect directly. Both connect to the agent independently.
When a query comes in, MCP server fires two calls in parallel:
- code-review-graph tools → structural context (files, blast radius, call graph)
- trace retrieval → contextual memory (decisions, dead ends, state)

Both results merge into one context block injected before the agent answers.

The one bridge: when storing a memory, optionally tag it with file/node IDs from Layer 1
via `layer1_refs`. A memory about LoRA loading gets `layer1_refs: ['fitting/loraLoader.ts']`.
If Layer 1 blast-radius later flags that file, the tag acts as additional retrieval signal.

---

## 3. Tech stack

| Component | Technology | Why |
|---|---|---|
| Language | TypeScript, Node.js, ESM | MCP SDK is native TS. Claude Code + Cursor expect Node MCP servers. |
| MCP framework | @modelcontextprotocol/sdk | Official Anthropic SDK. Tool registration, transport, schema validation. |
| Layer 1 | code-review-graph (Python) | Open source, 5.3k stars, MIT. Tree-sitter AST, 22 MCP tools, blast-radius. |
| Database | better-sqlite3 | Zero infrastructure. Ships with repo. Works offline. FTS5 built in. |
| Embeddings | Voyage-3 via Anthropic API | One API key. 1024-dim vectors. Best retrieval quality. No extra deps. |
| Similarity search | Cosine in JS | Manual Float32 dot product. Fast enough at hackathon scale (<10k memories). |
| Full-text search | SQLite FTS5 | Built into SQLite. Fallback for keyword queries. Zero setup. |
| Extraction LLM | claude-sonnet-4-5 | Structured JSON output. Ruthless signal filter. |
| Build | tsx | Runs TypeScript directly. No compile step during hackathon. |
| Monorepo | npm workspaces | Root package.json with workspaces: ["packages/*", "cli"] |

---

## 4. Repo structure

```
trace/
  packages/
    mcp-server/
      src/
        index.ts        <- MCP server entry, registers 4 tools         [Person 1]
        schema.ts       <- all types + DB schema SQL                   [Person 1]
        store.ts        <- SQLite read/write, FTS5, supersedes         [Person 1]
        embedder.ts     <- Voyage-3 API wrapper                        [Person 2]
        retrieval.ts    <- cosine similarity + FTS5 merge              [Person 2]
        extraction.ts   <- Claude API extraction pipeline              [Person 3]
      package.json
      tsconfig.json
      trace.db          <- gitignored
    cli/
      src/
        init.ts                                                        [Person 1]
        save.ts         <- /trace save trigger                         [Person 3]
        add.ts          <- manual note escape hatch                    [Person 3]
      package.json
  CLAUDE.md
  README.md
  .gitignore
  .env                  <- ANTHROPIC_API_KEY (gitignored)
  .env.example
  package.json          <- root monorepo
```

### Root package.json
```json
{
  "name": "trace",
  "private": true,
  "workspaces": ["packages/*", "cli"],
  "scripts": {
    "build": "npm run build --workspaces",
    "dev": "npm run dev -w packages/mcp-server"
  }
}
```

### .gitignore
```
node_modules/
*.db
.env
dist/
.code-review-graph/
```

---

## 5. Person 1 — MCP server skeleton, schema, store, repo scaffold

You are the foundation. Everything Person 2 and 3 build depends on your schema.ts and store.ts
being done and stable. Finish those two files before anything else. Push and tell teammates
"schema is stable" before they start writing retrieval or extraction.

### Tasks in order
1. Initialize repo and monorepo structure
2. Write schema.ts — all types, DB schema, SQL
3. Write store.ts — all read/write operations
4. Write index.ts — MCP server skeleton with 4 tools registered (stubs OK for retrieval/extraction)
5. Write package.json and tsconfig.json
6. Test: server starts, tools appear in MCP inspector
7. Push to main, announce schema is stable

### Task 1: repo scaffold
```bash
mkdir trace && cd trace
git init
npm init -y
mkdir -p packages/mcp-server/src packages/cli/src
touch .gitignore .env.example CLAUDE.md README.md
# edit root package.json to add workspaces (see above)
cd packages/mcp-server && npm init -y
npm install @modelcontextprotocol/sdk better-sqlite3 dotenv zod
npm install -D typescript tsx @types/node @types/better-sqlite3
```

### Task 2: schema.ts
```typescript
// packages/mcp-server/src/schema.ts

export type MemoryType = 'decision' | 'dead_end' | 'state' | 'next_step';

export interface MemoryEntry {
  id:          string;
  timestamp:   string;
  type:        MemoryType;
  content:     string;
  embedding:   Buffer;
  tags:        string;       // JSON stringified string[]
  project:     string;
  layer1_refs: string;       // JSON stringified string[]
  supersedes:  string | null;
  created_by:  'auto' | 'manual';
}

export interface MemoryChunk {
  id:         string;
  type:       MemoryType;
  content:    string;
  tags:       string[];
  timestamp:  string;
  similarity: number;
}

export interface StoreMemoryInput {
  type:         MemoryType;
  content:      string;
  tags:         string[];
  project:      string;
  layer1_refs?: string[];
  supersedes?:  string;
  created_by?:  'auto' | 'manual';
}

export const CREATE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS memories (
    id          TEXT PRIMARY KEY,
    timestamp   TEXT NOT NULL,
    type        TEXT NOT NULL,
    content     TEXT NOT NULL,
    embedding   BLOB NOT NULL,
    tags        TEXT NOT NULL DEFAULT '[]',
    project     TEXT NOT NULL,
    layer1_refs TEXT NOT NULL DEFAULT '[]',
    supersedes  TEXT,
    created_by  TEXT NOT NULL DEFAULT 'auto'
  );
  CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
    content, tags, content=memories, content_rowid=rowid
  );
  CREATE INDEX IF NOT EXISTS idx_project ON memories(project);
  CREATE INDEX IF NOT EXISTS idx_supersedes ON memories(supersedes);
`;
```

### Task 3: store.ts
```typescript
// packages/mcp-server/src/store.ts
import Database from 'better-sqlite3';
import { randomUUID } from 'crypto';
import { CREATE_TABLE_SQL, MemoryEntry, StoreMemoryInput } from './schema.js';

let db: Database.Database;

export function initDB(path: string = './trace.db') {
  db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.exec(CREATE_TABLE_SQL);
}

export function saveMemory(input: StoreMemoryInput, embedding: Buffer): string {
  const id = 'mem_' + randomUUID().slice(0, 8);
  db.prepare(`
    INSERT INTO memories
    (id, timestamp, type, content, embedding, tags, project, layer1_refs, supersedes, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, new Date().toISOString(), input.type, input.content,
    embedding, JSON.stringify(input.tags || []),
    input.project, JSON.stringify(input.layer1_refs || []),
    input.supersedes || null, input.created_by || 'auto'
  );
  db.prepare(
    `INSERT INTO memories_fts(rowid, content, tags)
     SELECT rowid, content, tags FROM memories WHERE id = ?`
  ).run(id);
  return id;
}

export function getAllEmbeddings(project: string): { id: string; embedding: Buffer }[] {
  return db.prepare(`
    SELECT id, embedding FROM memories
    WHERE project = ?
    AND id NOT IN (SELECT supersedes FROM memories WHERE supersedes IS NOT NULL)
  `).all(project) as any[];
}

export function getMemoriesByIds(ids: string[]): MemoryEntry[] {
  const placeholders = ids.map(() => '?').join(',');
  return db.prepare(
    `SELECT * FROM memories WHERE id IN (${placeholders})`
  ).all(...ids) as MemoryEntry[];
}

export function ftsSearch(query: string, project: string, limit = 5): MemoryEntry[] {
  return db.prepare(`
    SELECT m.* FROM memories m
    JOIN memories_fts f ON m.rowid = f.rowid
    WHERE memories_fts MATCH ?
    AND m.project = ?
    AND m.id NOT IN (SELECT supersedes FROM memories WHERE supersedes IS NOT NULL)
    LIMIT ?
  `).all(query, project, limit) as MemoryEntry[];
}

export function getStatus(project: string) {
  const count = (db.prepare(
    `SELECT COUNT(*) as n FROM memories WHERE project = ?`
  ).get(project) as any).n;
  const recent = db.prepare(
    `SELECT type, content, timestamp FROM memories
     WHERE project = ? ORDER BY timestamp DESC LIMIT 5`
  ).all(project);
  return { count, recent };
}
```

### Task 4: index.ts
```typescript
// packages/mcp-server/src/index.ts
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { initDB, saveMemory, getStatus } from './store.js';
import { retrieve } from './retrieval.js';
import { embed } from './embedder.js';

const server = new McpServer({ name: 'trace', version: '0.1.0' });

initDB();

server.tool('trace_load_context',
  { query: z.string(), project: z.string() },
  async ({ query, project }) => {
    const chunks = await retrieve(query, project);
    return { content: [{ type: 'text', text: formatContext(chunks) }] };
  }
);

server.tool('trace_query',
  { query: z.string(), project: z.string() },
  async ({ query, project }) => {
    const chunks = await retrieve(query, project);
    return { content: [{ type: 'text', text: formatContext(chunks) }] };
  }
);

server.tool('trace_store',
  {
    type: z.enum(['decision', 'dead_end', 'state', 'next_step']),
    content: z.string(),
    tags: z.array(z.string()),
    project: z.string(),
    supersedes: z.string().optional(),
  },
  async (input) => {
    const embedding = await embed(input.content);
    const id = saveMemory(input, embedding);
    return { content: [{ type: 'text', text: `stored: ${id}` }] };
  }
);

server.tool('trace_status',
  { project: z.string() },
  async ({ project }) => {
    const status = getStatus(project);
    return { content: [{ type: 'text', text: JSON.stringify(status, null, 2) }] };
  }
);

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
```

### Task 5: package.json + tsconfig
```json
{
  "name": "@trace/mcp-server",
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "tsx src/index.ts",
    "build": "tsc"
  },
  "dependencies": {
    "@anthropic-ai/sdk": "latest",
    "@modelcontextprotocol/sdk": "latest",
    "better-sqlite3": "^9.4.3",
    "dotenv": "^16.0.0",
    "zod": "^3.22.0"
  },
  "devDependencies": {
    "tsx": "^4.7.0",
    "typescript": "^5.3.0",
    "@types/node": "^20.0.0",
    "@types/better-sqlite3": "^7.6.8"
  }
}
```

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "outDir": "dist",
    "strict": true,
    "esModuleInterop": true
  },
  "include": ["src/**/*"]
}
```

### Person 1 definition of done
- [ ] `npm run dev` starts without errors
- [ ] All 4 tools appear in MCP inspector
- [ ] `saveMemory()` and `getStatus()` work in a manual test
- [ ] schema.ts committed and stable — no breaking changes after this
- [ ] Teammates can pull and `npm install` successfully

---

## 6. Person 2 — embedder, cosine similarity, retrieval pipeline

You own the search layer. Start embedder.ts immediately — it has no dependency on Person 1.
Wait for Person 1 to commit schema.ts before writing retrieval.ts.

### Tasks in order
1. Write embedder.ts — Voyage-3 wrapper
2. Write retrieval.ts — cosine similarity + FTS5 merge
3. Tune similarity threshold (start 0.72, adjust with real data)
4. Test: store a memory, query, get it back
5. Integrate with index.ts stubs Person 1 left

### Task 1: embedder.ts
```typescript
// packages/mcp-server/src/embedder.ts
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

export async function embed(text: string): Promise<Buffer> {
  const response = await client.embeddings.create({
    model: 'voyage-3',
    input: text,
  });
  const floats = response.data[0].embedding as number[];
  return floatsToBuffer(floats);
}

export async function embedBatch(texts: string[]): Promise<Buffer[]> {
  const response = await client.embeddings.create({
    model: 'voyage-3',
    input: texts,
  });
  return response.data.map(d => floatsToBuffer(d.embedding as number[]));
}

export function floatsToBuffer(floats: number[]): Buffer {
  const buf = Buffer.allocUnsafe(floats.length * 4);
  floats.forEach((f, i) => buf.writeFloatLE(f, i * 4));
  return buf;
}

export function bufferToFloats(buf: Buffer): number[] {
  const floats: number[] = [];
  for (let i = 0; i < buf.length; i += 4) {
    floats.push(buf.readFloatLE(i));
  }
  return floats;
}
```

NOTE: if you hit type errors on `client.embeddings`, run `npm install @anthropic-ai/sdk@latest`

### Task 2: retrieval.ts
```typescript
// packages/mcp-server/src/retrieval.ts
import { getAllEmbeddings, getMemoriesByIds, ftsSearch } from './store.js';
import { embed, bufferToFloats } from './embedder.js';
import type { MemoryChunk } from './schema.js';

const SIMILARITY_THRESHOLD = 0.72;
const TOP_K = 5;

export async function retrieve(query: string, project: string): Promise<MemoryChunk[]> {
  const queryBuf = await embed(query);
  const queryVec = bufferToFloats(queryBuf);

  const allEmbeddings = getAllEmbeddings(project);
  const scored = allEmbeddings
    .map(({ id, embedding }) => ({ id, score: cosine(queryVec, bufferToFloats(embedding)) }))
    .filter(x => x.score >= SIMILARITY_THRESHOLD)
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP_K);

  const ftsResults = ftsSearch(query, project, TOP_K);

  const allIds = [...new Set([
    ...scored.map(x => x.id),
    ...ftsResults.map(r => r.id)
  ])].slice(0, TOP_K);

  if (!allIds.length) return [];

  const entries = getMemoriesByIds(allIds);
  const scoreMap = new Map(scored.map(x => [x.id, x.score]));

  return entries
    .map(e => ({
      id: e.id,
      type: e.type,
      content: e.content,
      tags: JSON.parse(e.tags),
      timestamp: e.timestamp,
      similarity: scoreMap.get(e.id) ?? 0.5,
    }))
    .sort((a, b) => b.similarity - a.similarity);
}

function cosine(a: number[], b: number[]): number {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]; normA += a[i] * a[i]; normB += b[i] * b[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
```

### Person 2 definition of done
- [ ] `embed('test')` returns Buffer of length 4096 (1024 floats x 4 bytes)
- [ ] `retrieve()` returns `[]` for unrelated query
- [ ] `retrieve()` returns correct chunk for semantically similar query
- [ ] FTS5 fallback works for exact keyword match
- [ ] Cosine math verified manually on a tiny example

---

## 7. Person 3 — extraction pipeline, CLI, demo

You own the intelligence layer and the demo. The extraction prompt is the most important
thing you will write in this hackathon. You also own the story told on stage.

### Tasks in order
1. Write extraction.ts — Claude API extraction pipeline
2. Write cli/src/save.ts — /trace save trigger
3. Write cli/src/add.ts — manual note escape hatch
4. Write CLAUDE.md for the demo project (separate file, goes in target repo root)
5. Build and run demo on real codebase
6. Write and rehearse before/after demo script — under 3 minutes

### Task 1: extraction.ts
```typescript
// packages/mcp-server/src/extraction.ts
import Anthropic from '@anthropic-ai/sdk';
import type { StoreMemoryInput } from './schema.js';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

export interface ConversationTurn {
  role: 'user' | 'assistant';
  content: string;
}

export async function extract(
  turns: ConversationTurn[],
  project: string
): Promise<StoreMemoryInput[]> {
  const conversation = turns
    .map(t => `${t.role.toUpperCase()}: ${t.content}`)
    .join('\n\n');

  const response = await client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 1024,
    system: EXTRACTION_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: conversation }]
  });

  const text = response.content
    .filter(b => b.type === 'text')
    .map(b => (b as any).text)
    .join('');

  try {
    const cleaned = text.replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(cleaned) as StoreMemoryInput[];
    return parsed.map(m => ({ ...m, project }));
  } catch {
    return [];
  }
}

const EXTRACTION_SYSTEM_PROMPT = `
You are a project memory extractor. Read a conversation between a developer and an AI
coding agent. Extract ONLY information genuinely worth remembering across future sessions.

Return a JSON array of memory objects. Each object has:
- type: 'decision' | 'dead_end' | 'state' | 'next_step'
- content: single dense sentence capturing the memory
- tags: array of 2-5 relevant keywords

RULES — follow strictly:
1. Return [] if nothing genuinely new was decided or learned. Most conversations produce
   zero memories. That is correct behavior.
2. Only extract CONCLUSIONS not process. 5 attempts then 1 solution = 1 memory, not 5.
3. dead_end must include WHY it failed, not just that it failed.
4. state must reflect state at END of conversation, not mid-debugging.
5. Content under 2 sentences. Dense, specific, no filler words.
6. Only project-specific knowledge. Never general programming facts.
7. Return ONLY the JSON array. No preamble, no markdown fences, nothing else.

Examples of what TO extract:
{"type":"dead_end","content":"IDM-VTON rejected for real-time try-on. Inference latency is 8s/image on T4. CatVTON is the replacement.","tags":["IDM-VTON","CatVTON","latency"]}
{"type":"decision","content":"Uniqlo tops use sleeve_length_center_back_ as fallback when sleeve_length key is missing.","tags":["Uniqlo","sleeve","fallback"]}

Examples of what NOT to extract:
- Generic debugging steps (checked the console logs)
- Questions without answers (wondering if X might work)
- Things immediately undone
- General language or framework knowledge
`;
```

### Task 2: cli/src/save.ts
```typescript
// cli/src/save.ts
import { extract } from '../../packages/mcp-server/src/extraction.js';
import { saveMemory, initDB } from '../../packages/mcp-server/src/store.js';
import { embed } from '../../packages/mcp-server/src/embedder.js';

export async function saveSession(
  turns: { role: 'user' | 'assistant'; content: string }[],
  project: string
) {
  initDB();
  const memories = await extract(turns, project);
  if (!memories.length) {
    console.log('[trace] nothing worth storing in this session');
    return;
  }
  for (const mem of memories) {
    const embedding = await embed(mem.content);
    const id = saveMemory(mem, embedding);
    console.log(`[trace] stored ${mem.type}: ${id}`);
  }
}
```

### Task 3: cli/src/add.ts
```typescript
// cli/src/add.ts
import { initDB, saveMemory } from '../../packages/mcp-server/src/store.js';
import { embed } from '../../packages/mcp-server/src/embedder.js';
import type { MemoryType } from '../../packages/mcp-server/src/schema.js';

export async function addManual(
  type: MemoryType,
  content: string,
  tags: string[],
  project: string
) {
  initDB();
  const embedding = await embed(content);
  const id = saveMemory({ type, content, tags, project, created_by: 'manual' }, embedding);
  console.log(`[trace] stored manually: ${id}`);
}
```

### Task 4: CLAUDE.md for the demo project
This goes in the root of the project being traced (e.g. STILED fit engine), NOT this repo.

```markdown
# trace — project memory active

This project has persistent memory via the trace MCP server.

## At the start of every session
Call trace_load_context with a brief description of what you are working on.
Example: trace_load_context({ query: "working on LoRA fitting pipeline", project: "stiled" })

## Mid-session
Before trying something you are unsure about, call trace_query first.
Example: trace_query({ query: "IDM-VTON latency issues", project: "stiled" })

## Memory types
- decision: why a choice was made
- dead_end: what failed and why — NEVER suggest these again without explicit user request
- state: current status of a piece of work
- next_step: agreed next action

## Rules
- Never suggest anything tagged as dead_end without explicit user request
- Do not store memories manually — user triggers /trace save at end of session
- Always check trace context before suggesting an approach that involves past work
```

### Task 5: Demo script

**Scene 1 — WITHOUT trace (60 seconds)**
1. Open fresh Claude Code session on STILED fit engine
2. Ask: "We're having issues with the LoRA weights not loading correctly. What should I check?"
3. Claude gives generic answer — probably suggests fp16 weights, standard debugging steps
4. Say: "It just suggested fp16 weights. We already know fp16 fails on our bf16 base model.
   Two sessions of work, completely ignored."

**Scene 2 — WITH trace (60 seconds)**
1. New session, same codebase, trace MCP server connected
2. Claude Code auto-calls trace_load_context at session start
3. Ask exact same question: "We're having issues with the LoRA weights not loading correctly."
4. Claude opens with the trace context block showing the dead end and current state
5. Claude gives directly useful answer — bf16 cast on load, skips fp16 entirely
6. Say: "Same model. Same codebase. The only difference is trace. Three sessions of project
   history, instantly available."

**Closing line:**
"Every developer has felt this. You spend two sessions solving a problem, then three weeks
later you or your teammate solves it again from scratch. trace makes that impossible."

### Person 3 definition of done
- [ ] `extract()` returns `[]` for a generic conversation
- [ ] `extract()` returns correct memories for a real decision conversation
- [ ] Tested on at least 3 real conversation chunks
- [ ] `/trace save` stores memories end to end
- [ ] `/trace add` works for manual notes
- [ ] CLAUDE.md written for the demo project
- [ ] Demo rehearsed at least twice, under 3 minutes

---

## 8. Integration checklist

### Layer 1 setup — everyone runs this
```bash
pip install code-review-graph
code-review-graph install
cd your-demo-repo
code-review-graph build
```

### trace MCP server
```bash
git clone <trace-repo>
npm install
cp .env.example .env
# add ANTHROPIC_API_KEY to .env
npm run dev -w packages/mcp-server
```

### Claude Code MCP config
Add to ~/.config/claude-code/mcp.json:
```json
{
  "mcpServers": {
    "trace": {
      "command": "node",
      "args": ["path/to/trace/packages/mcp-server/dist/index.js"],
      "env": { "ANTHROPIC_API_KEY": "your-key-here" }
    },
    "code-review-graph": {
      "command": "uvx",
      "args": ["code-review-graph", "serve"]
    }
  }
}
```

### Smoke test — run before demo
1. Start trace MCP server
2. Open Claude Code on demo repo
3. Verify `trace_load_context` appears in tool list
4. Manually store a test memory via `trace_store`
5. Query it back via `trace_query` — confirm it returns
6. Run `/trace save` on a real conversation — confirm extraction fires
7. Start new session — confirm `trace_load_context` surfaces the stored memory

---

## 9. 12-hour timeline

| Hour | Person 1 | Person 2 | Person 3 |
|---|---|---|---|
| 0–1 | Repo scaffold, install deps, push skeleton | Pull repo, read schema, start embedder.ts | Read cookbook, set up demo codebase |
| 1–3 | schema.ts complete + committed | embedder.ts working, embed() tested | extraction.ts prompt engineering |
| 3–5 | store.ts complete, all functions tested | retrieval.ts cosine + FTS5 working | extraction.ts tested on 3 real chunks |
| 5–7 | index.ts tools wired to retrieval + store | Integration test: store to embed to retrieve | save.ts + add.ts CLI working |
| 7–9 | MCP server runs, all 4 tools respond | Threshold tuning, edge case fixes | CLAUDE.md written, end-to-end test |
| 9–10 | Buffer: fix integration issues | Buffer: fix integration issues | Full demo run-through |
| 10–12 | All hands: demo polish, README | All hands: demo polish, README | Rehearse demo x2, time it |

---

## 10. Critical rules — do not skip

1. **Never change schema.ts after hour 3.** Breaking changes break everyone. Discuss first.
2. **Always call `initDB()` before any store operation.** Missing this = "no such table" crash.
3. **WAL mode is mandatory.** `db.pragma('journal_mode = WAL')` is in store.ts. Do not remove.
4. **Embeddings are Buffer (Float32LE).** Use `floatsToBuffer()` and `bufferToFloats()`. Never raw arrays.
5. **Filter superseded in every query.** Pattern: `AND id NOT IN (SELECT supersedes FROM memories WHERE supersedes IS NOT NULL)`
6. **Extraction returns [] most of the time. That is correct.** Do not loosen the prompt.
7. **ESM only.** All imports need `.js` extension even for `.ts` files. E.g. `import from './store.js'`
8. **Never commit `.env`.** Only `.env.example` with empty values.
9. **Demo on a REAL codebase.** The before/after only lands if it's real.

---

## 11. Quick reference

### Commands
```bash
npm run dev -w packages/mcp-server     # start MCP server
code-review-graph build                # rebuild Layer 1 graph
code-review-graph status               # Layer 1 stats
npx trace save                         # trigger extraction on last session
npx trace add --type state --content "..." --project myproject
```

### MCP tools
| Tool | When called |
|---|---|
| `trace_load_context` | Session start — top memories for current context |
| `trace_query` | Mid-session — specific question, returns matching chunks |
| `trace_store` | Save trigger — stores new memory with type, content, tags |
| `trace_status` | Debugging — memory count + recent entries |

### Environment variables
```bash
ANTHROPIC_API_KEY=sk-ant-...    # required
TRACE_DB_PATH=./trace.db        # optional, default ./trace.db
TRACE_PROJECT=myproject         # optional, default 'default'
```

### Full system definition of done
- [ ] `npm run dev` starts, all 4 tools visible in MCP inspector
- [ ] `embed()` returns Buffer length 4096
- [ ] `retrieve()` returns correct chunk for similar query
- [ ] `retrieve()` returns `[]` for unrelated query
- [ ] `extract()` returns `[]` for generic conversation
- [ ] `extract()` returns correct memories for real decision conversation
- [ ] End-to-end: store memory, new session, trace_load_context surfaces it
- [ ] Demo works on real codebase, under 3 minutes, before/after lands clearly
