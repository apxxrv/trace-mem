# trace — CLAUDE.md
## Single source of truth for building trace. Read before writing any code.

---

## 0. What is trace

trace is an MCP server that gives AI coding agents (Claude Code, Cursor) **shared, persistent
project memory** across sessions and across teammates.

Every AI coding session starts at zero — no memory of past decisions, dead ends, or current state.
trace fixes that. It watches sessions, extracts what matters, stores it in a shared DB, and injects
relevant context before the agent answers. Your agent stops re-discovering dead ends. Your teammates
stop solving problems you already solved.

**Tagline:** "Every session leaves a trace."

**Target users (14-day deadline):** Stiled, Lev, Githired

**Raising:** Pre-seed. Infrastructure decisions must reflect this.

---

## 1. Current state — what is built and working

### MCP server (fully working)
Location: `packages/mcp-server/src/`

| File | What it does | Status |
|---|---|---|
| `index.ts` | MCP server, registers 6 tools | ✅ Working |
| `schema.ts` | All types | ✅ Working |
| `store.ts` | Supabase read/write, tsvector FTS, supersedes, per-user/type breakdown | ✅ Working |
| `embedder.ts` | Voyage-3 API wrapper (direct HTTP, returns number[]) | ✅ Working |
| `retrieval.ts` | pgvector cosine similarity + tsvector FTS merge | ✅ Working |
| `extraction.ts` | Claude extraction pipeline (claude-sonnet-4-5) | ✅ Working |
| `process-session.ts` | Reads Claude Code JSONL, extracts + stores memories | ✅ Working |
| `logger.ts` | Appends usage events to usage.log | ✅ Working |

### MCP tools registered
| Tool | What it does |
|---|---|
| `trace_load_context` | Session start — injects top memories with attribution into context |
| `trace_query` | Mid-session — query specific topic |
| `trace_store` | Store a memory manually (accepts optional `stored_by`) |
| `trace_process` | Extract + store memories from current session JSONL |
| `trace_import` | Bulk-ingest all past sessions for a project |
| `trace_status` | Memory count, per-user counts, per-type counts, recent entries |

### Data model (schema.ts)
```typescript
MemoryType = 'decision' | 'dead_end' | 'state' | 'next_step' | 'blocker' | 'implementation'

MemoryEntry {
  id:            string        // 'mem_4f9a2b'
  created_at:    string        // ISO 8601 timestamptz
  type:          MemoryType
  content:       string        // dense 1-2 sentences
  reason:        string        // why this matters
  embedding:     vector(1024)  // stored in Postgres via pgvector
  tags:          string[]      // native Postgres text[]
  project:       string        // project scoping key
  layer1_refs:   string[]      // native Postgres text[]
  files_touched: string[]      // native Postgres text[]
  supersedes:    string | null // ID of older entry this replaces
  created_by:    'auto' | 'manual'
  stored_by:     string        // TRACE_USER — who stored this memory
}
```

### How retrieval works
1. Embed query via Voyage-3 (direct HTTP to api.voyageai.com) → `number[]`
2. pgvector cosine similarity via `match_memories` RPC (`<=>` operator in Postgres)
3. tsvector FTS via `websearch_to_tsquery` in parallel
4. Merge, deduplicate, filter superseded, return top 5
5. Format into styled context block with attribution: `✅ DECISION (apoorv, 2026-05-01): ...`

### How supersedes works
When a new memory overrides an old one, `supersedes` is set to the old entry's ID.
All queries filter: `id NOT IN (SELECT supersedes FROM memories WHERE supersedes IS NOT NULL)`
Old entry becomes invisible. Memory always reflects current truth.

### Environment variables
```bash
ANTHROPIC_API_KEY=        # required — used for extraction (Claude)
VOYAGE_API_KEY=           # required — used for embeddings (Voyage-3)
SUPABASE_URL=             # required — Supabase project URL
SUPABASE_SERVICE_KEY=     # required — service role key (bypasses RLS)
TRACE_PROJECT=            # optional, default 'default'
TRACE_PROJECT_PATH=       # optional, default cwd
TRACE_USER=               # required for attribution — who is storing memories (e.g. 'apoorv', 'ayush')
```

### Current DB
Supabase Postgres with pgvector. Shared cloud DB — all teammates write to the same instance.
RLS enabled on `memories` and `checkpoints`; service role key bypasses it for server use.
Schema in `supabase/migration.sql`.

---

## 2. Build plan — session by session

### SESSION 1 — Supabase migration + stored_by ✅ COMPLETE
**Goal:** Move DB from local SQLite to Supabase Postgres. Everything else unchanged.
Team memories are now stored in a shared cloud DB.

**What changes:**
- `store.ts` — full rewrite: better-sqlite3 → @supabase/supabase-js, sync → async, BLOB → vector(1024), FTS5 → tsvector/GIN
- `schema.ts` — add `stored_by: string` field
- `index.ts` — all store calls get `await`, pass `stored_by` from env
- `process-session.ts` — all store calls get `await`, pass `stored_by` from env
- `retrieval.ts` — `getAllEmbeddings` replaced with pgvector query (`<=>` operator), `ftsSearch` uses `tsvector`
- `.env` — add `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `TRACE_USER`
- `packages/mcp-server/package.json` — add `@supabase/supabase-js`, remove `better-sqlite3`

**What does NOT change:**
- `embedder.ts` — untouched
- `extraction.ts` — untouched
- `logger.ts` — untouched
- All 6 MCP tool signatures — untouched
- `process-session.ts` logic — untouched (only add await + stored_by)

**Tests for Session 1:**
1. Store a memory → confirm row appears in Supabase dashboard table
2. `trace_query` returns it correctly
3. Store two memories with different `TRACE_USER` values → both returned in query with attribution
4. FTS fallback → keyword search still works
5. Supersedes → store a state, store a new state superseding it → old one never returned
6. `trace_status` shows correct count

**Definition of done:**
- [ ] `npm run dev` starts, connects to Supabase, no errors
- [ ] All 6 tools respond correctly
- [ ] Row visible in Supabase dashboard after `trace_store`
- [ ] `trace_query` returns correct memory
- [ ] `stored_by` field populated on every row
- [ ] Local SQLite code fully removed

---

### SESSION 2 — Team identity flows end to end ✅ COMPLETE
**Goal:** Attribution visible everywhere. Teams are isolated. `stored_by` is first-class.

**What changes:**
- `trace_store` tool accepts optional `stored_by` param (falls back to `TRACE_USER` env)
- `trace_query` and `trace_load_context` output shows who stored each memory
- `trace_status` shows per-user memory counts + breakdown by type
- Supabase row-level security: project A memories never visible to project B queries
- `formatContext()` in `index.ts` updated to include attribution line

**Tests for Session 2:**
1. Two different `TRACE_USER` values store memories to same project → both surface in query
2. `trace_status` shows breakdown: `{ apoorv: 3, ayush: 2 }`
3. Project A memory never appears in Project B query
4. Attribution shows in formatted context: `✅ DECISION (apoorv, 2026-04-29): ...`

**Definition of done:**
- [x] Attribution visible in all query outputs
- [x] `trace_status` shows per-user counts
- [x] Project isolation verified (RLS in migration.sql)
- [x] `stored_by` flows through all 3 store paths: manual, auto-process, bulk-import

---

### SESSION 3 — Dashboard data API ← NEXT TO BUILD
**Goal:** Expose structured data endpoints so a frontend dashboard can be built.

**What to build:**
- New MCP tool `trace_analytics` returning:
  - total memories, active memories, superseded count
  - breakdown by type (decision/dead_end/state/next_step/blocker/implementation)
  - breakdown by user (stored_by)
  - token usage from usage.log
  - recent session summaries (last 5 sessions processed)
- Decide memory display format: simple list (default) or timeline grouped by session

**Tests for Session 3:**
1. `trace_analytics` returns all fields correctly
2. Type breakdown sums to total
3. User breakdown sums to total
4. Token usage matches usage.log

**Definition of done:**
- [ ] `trace_analytics` tool working
- [ ] All fields return correct data
- [ ] Memory display format decided and documented

---

### SESSION 4 — Real test on Stiled + polish
**Goal:** End-to-end test with real codebase and real teammates. Ship to first users.

**What to do:**
- Set up trace on Stiled repo with Supabase backend
- Two people use it — memories accumulate from both
- Verify cross-user memory surfacing works in practice
- Fix rough edges
- Update README for external users (Stiled, Lev, Githired)
- Add `TRACE_USER` to .mcp.json for each user

**Tests for Session 4:**
1. Person A stores a dead end in Stiled project
2. Person B opens new session, `trace_load_context` surfaces Person A's dead end
3. No false positives — unrelated queries don't surface noise
4. `trace_status` shows memories from both users

**Definition of done:**
- [ ] Two real users, one Supabase DB, memories shared
- [ ] README updated for external setup
- [ ] Given to Stiled, Lev, Githired

---

## 3. Tech stack (current + planned)

| Component | Current | After Session 1 |
|---|---|---|
| Language | TypeScript, Node.js, ESM | Same |
| MCP framework | @modelcontextprotocol/sdk | Same |
| Database | better-sqlite3 (local SQLite) | @supabase/supabase-js (Postgres) |
| Vector search | Cosine in JS | pgvector `<=>` operator in Postgres |
| Full-text search | SQLite FTS5 | Postgres tsvector + GIN index |
| Embeddings | Voyage-3 (direct HTTP) | Same |
| Extraction LLM | claude-sonnet-4-5 | Same |
| Build | tsx + tsc | Same |

---

## 4. Repo structure

```
trace/
  packages/
    mcp-server/
      src/
        index.ts          — MCP server entry, 6 tools
        schema.ts         — all types
        store.ts          — DB read/write (SQLite now, Supabase after Session 1)
        embedder.ts       — Voyage-3 wrapper
        retrieval.ts      — vector + FTS search
        extraction.ts     — Claude extraction pipeline
        process-session.ts — JSONL reader + session processor
        logger.ts         — usage event logger
      package.json
      tsconfig.json
      trace.db            — gitignored (SQLite, removed after Session 1)
  .mcp.json               — Claude Code MCP config (gitignored if contains keys)
  .env                    — API keys (gitignored)
  .env.example
  CLAUDE.md               — this file
  README.md
  usage.log               — gitignored
```

---

## 5. Critical rules — never skip

1. **All store functions are async after Session 1.** Always `await` them. Missing an await = silent data loss.
2. **Embeddings are Float32LE.** Use `floatsToBuffer()` and `bufferToFloats()`. Never raw arrays.
3. **Filter superseded in every query.** After Session 1 this is handled by pgvector query but verify.
4. **ESM only.** All imports need `.js` extension even for `.ts` files.
5. **Never commit `.env`.** Only `.env.example` with empty values.
6. **`stored_by` must be on every memory.** Default to `TRACE_USER` env or `'unknown'`. Never null.
7. **Extraction returns [] most of the time. That is correct.** Do not loosen the prompt.
8. **Test on a real codebase.** The before/after only lands if it's real.
9. **Supabase free tier pauses after 7 days inactivity.** Upgrade to $25/mo before giving to users.

---

## 6. Quick reference

### Start the server
```bash
npm run dev -w packages/mcp-server
```

### Environment variables (full list)
```bash
ANTHROPIC_API_KEY=sk-ant-...       # Claude extraction
VOYAGE_API_KEY=pa-...              # Voyage-3 embeddings
SUPABASE_URL=https://xxx.supabase.co  # After Session 1
SUPABASE_SERVICE_KEY=...           # After Session 1
TRACE_DB_PATH=./trace.db           # SQLite only, removed after Session 1
TRACE_PROJECT=myproject            # project scoping key
TRACE_PROJECT_PATH=/path/to/repo   # path to project being traced
TRACE_USER=apoorv                  # who is storing memories
```

### MCP tools (all 6)
| Tool | When |
|---|---|
| `trace_load_context` | Session start — injects top memories |
| `trace_query` | Mid-session — specific question |
| `trace_store` | Manual memory store |
| `trace_process` | Extract from current session JSONL |
| `trace_import` | Bulk-ingest all past sessions |
| `trace_status` | Debug — count + recent entries |

### How to check what was last built
Ask: "what was the last session completed?" — check section 2 above.
Each session marks its definition of done checkboxes when complete.
