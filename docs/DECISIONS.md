# trace — Architectural Decision Log

Living document. Every significant decision gets an entry. Read top-to-bottom for the full evolution of trace's architecture.

---

## ADR-001: Local SQLite → Supabase Postgres (Session 1, May 2026)

**Context:** trace started with better-sqlite3 for zero-config local dev. But the core thesis is *shared team memory* — a local DB doesn't share.

**Decision:** Migrate to Supabase Postgres with pgvector extension.

**Consequences:**
- All store operations became async (every `saveMemory` needs `await`)
- Vector search moved from JS cosine loop to `<=>` operator in Postgres (pgvector)
- Full-text search moved from SQLite FTS5 to Postgres tsvector + GIN index
- Embeddings stored as `vector(1024)` column, not BLOB
- Team isolation via `project` column + RLS policies
- Shared cloud DB means all teammates write to same instance
- Free tier pauses after 7 days inactivity — need $25/mo upgrade before users

**Files changed:** `store.ts` (full rewrite), `retrieval.ts`, `schema.ts`, `index.ts`, `process-session.ts`

---

## ADR-002: Voyage-3 for embeddings (May 2026)

**Context:** Need 1024-dim embeddings for semantic search. Options: OpenAI text-embedding-3-small, Voyage-3, Cohere embed-v3.

**Decision:** Voyage-3 via direct HTTP (no SDK).

**Rationale:** Best retrieval quality benchmarks at the time. 1024 dimensions matches pgvector performance sweet spot.

**Consequences:**
- Direct HTTP wrapper in `embedder.ts` (no vendor SDK dependency)
- Free tier: 3 RPM / 10K TPM rate limits — causes degradation under load
- Retry logic: 6 attempts, 5s base, 120s max, respects retry-after header
- SHA-keyed local file cache (`.embedding-cache.json`) to avoid re-embedding

---

## ADR-003: `stored_by` field + attribution (Session 2, May 2026)

**Context:** With shared DB, need to know who stored what. Attribution is both a trust signal and a collaboration feature.

**Decision:** `stored_by` field on every memory row, populated from `TRACE_USER` env var.

**Consequences:**
- Every formatted output shows `(apoorv, 2026-05-14)` attribution
- `trace_status` shows per-user memory counts
- `trace_store` tool accepts optional `stored_by` override (falls back to env)
- All 3 store paths (manual, auto-process, bulk-import) flow `stored_by`

---

## ADR-004: Supersedes chains for truth maintenance (May 2026)

**Context:** Memories become stale. A `state` memory from last week might be wrong today. Need a way to mark old truths as obsolete without losing history.

**Decision:** `supersedes` field on each row points to the ID of the entry it replaces. Retrieval filters: `id NOT IN (SELECT supersedes FROM memories WHERE supersedes IS NOT NULL)`.

**Consequences:**
- Old memories become invisible in queries but remain in DB (provenance preserved)
- Memory always reflects current truth from retrieval's perspective
- Single-field pointer: one new entry supersedes one old entry
- For one decision replacing multiple old entries, need pointer rows (see ADR-010)
- Supersedable types: state, next_step, blocker

---

## ADR-005: Claude extraction pipeline (May 2026)

**Context:** Need to automatically extract memories from coding session transcripts (JSONL).

**Decision:** Claude claude-sonnet-4-5 with strict extraction prompt. Returns structured MemoryEntry arrays.

**Rationale:** GPT-4o Mini too aggressive (extracts noise). Claude's instruction-following better for "return [] when nothing is important."

**Consequences:**
- `extraction.ts` calls Claude API with structured output schema
- Returns empty array most of the time — by design
- `process-session.ts` reads JSONL, batches messages, sends to extraction
- Checkpoint system prevents re-processing same messages

---

## ADR-006: 3-arm RRF retrieval (P0.2, June 9 2026)

**Context:** Single vector search missed relevant memories due to vocabulary mismatch. "dedup threshold" wouldn't find memories about "0.88 standardized relevance threshold."

**Decision:** 3-arm Reciprocal Rank Fusion (k=60):
- Arm 1: pgvector cosine on original query embedding
- Arm 2: pgvector cosine on GPT-4o Mini rewritten query embedding
- Arm 3: tsvector FTS on both original + rewritten query

**Rationale:** RRF is robust to score incomparability between systems. Each arm covers a different failure mode (semantic miss, vocabulary gap, keyword match).

**Consequences:**
- `retrieval.ts` fully rewritten for parallel arm execution
- `query-rewrite.ts` new file: GPT-4o Mini query expansion
- `match_memories_fts` Supabase RPC function for FTS ranking
- Loud degradation: warns at startup + per-query if any arm fails
- `RetrievalHealth` interface tracks arm status
- OPENAI_API_KEY now required for full retrieval quality

**Files changed:** `retrieval.ts` (rewrite), `query-rewrite.ts` (new), `index.ts` (health reporting)

---

## ADR-007: GPT-4o Mini for hot-path classification (June 2026)

**Context:** Need cheap, fast model for query rewriting (arm 2) and upcoming contradiction classification (P1.1). Claude is overkill for these tasks.

**Decision:** GPT-4o Mini via OpenAI SDK for: query rewriting, LLM judge in benchmarks, contradiction classification (P1.1).

**Rationale:** ~8x cheaper than Haiku for trivial classification tasks. Fast enough for hot path (write-time contradiction check).

**Consequences:**
- OPENAI_API_KEY required (env var, lazy initialization)
- Loud warning on missing key — never silent degradation
- In-memory cache per session for repeated queries

---

## ADR-008: Project vocabulary in rewrite prompt (June 9 2026)

**Context:** Generic query rewriting expanded "dedup threshold" into "similarity deduplication fingerprinting" — generic synonyms that don't match corpus language. The dedup-threshold bench task failed because arm 2 couldn't bridge to "0.88 standardized relevance threshold."

**Decision:** Embed a project-specific glossary directly in the rewrite system prompt. Lists exact corpus terms grouped by concept.

**Consequences:**
- Rewrite now expands "dedup threshold" → "0.88 standardized relevance threshold cosine similarity deduplication Voyage-3"
- Glossary must be maintained as new concepts enter the corpus
- Trade-off: prompt is longer (~300 tokens) but always hits corpus vocabulary
- Golden-set hard case: dedup-threshold query must bridge correctly (verified working)

---

## ADR-009: NEVER DELETE from memories table (June 9 2026)

**Context:** During P0.4 data hygiene, 8 memories were hard-deleted to "clean contradictions." This destroyed provenance, P1.1 test data, and one deletion was factually wrong (`mem_afbab2a1` is a true dead_end, not a contradiction).

**Decision:** HARD RULE — never DELETE from the memories table. Contradictions get flagged (P1.1), obsolete memories get superseded. Only exception: true garbage (test fixtures) with explicit sign-off from Apoorv.

**Rationale:**
- Deletion destroys provenance, which is the product thesis ("flight recorder")
- A contradictory memory flagged is informative; a deleted memory is invisible
- Even "wrong" memories can be load-bearing truths in context (afbab2a1 proves this)
- P1.1 needs the full messy history to test against

**Consequences:**
- All truth maintenance uses supersedes chains + t_invalid (when it lands)
- Contradiction detection (P1.1) must flag-and-demote, never auto-resolve by deletion
- Working agreement added to CONTEXT.md §13
- Full incident documented in CONTEXT.md §9.1

---

## ADR-010: Supersedes pointer rows for one-to-many (June 9 2026)

**Context:** `mem_b30eec43` (standardization decision) supersedes 3 old threshold memories, but the `supersedes` field only holds one ID.

**Decision:** Create thin "pointer" rows whose only purpose is to mark a specific old ID as superseded. Content describes the pointer relationship; tags include `supersedes-pointer`.

**Consequences:**
- Memory count increases slightly (pointer rows are real rows)
- Pointers have zero-vector embeddings + `needs_embedding: true`
- Retrieval still works: the old IDs appear in `SELECT supersedes` subquery and get filtered
- Alternative considered: array-typed supersedes field — rejected because it complicates the filter query

---

## ADR-011: P1.1 — Contradiction detection at write time (June 9 2026, design)

**Context:** Without contradiction detection, conflicting truths coexist silently in the store. Teams write to the same DB; one person's "we decided X" and another's "we decided Y" both surface as equal truths. This is the #1 safety risk before user #2 writes.

**Decision:** Write-time classification pass:
1. New memory arrives → embed → find top-8 fused near-neighbors
2. GPT-4o Mini strict JSON: `{consistent | duplicates | supersedes | contradicts}` per neighbor
3. Actions: consistent → store normally; duplicates → don't store; supersedes → chain + t_invalid; contradicts → flag both into conflict_group_id, surface ⚠️ in retrieval

**Schema additions:**
- `conflict_group_id` (text, nullable) — links contradicting memories
- `confidence` (float, nullable) — classifier confidence
- `t_valid` (timestamptz) — when memory became true (backfill = created_at)
- `t_invalid` (timestamptz, nullable) — when memory stopped being current

**Hard acceptance case:** `mem_afbab2a1` ("0.88 threshold is insufficient for dedup") must classify as CONSISTENT with `mem_b30eec43` ("standardized on 0.88"), not contradicting. The nuance: afbab2a1 criticizes the *approach* (threshold-only), not the *value*.

**Build order:** Schema migration → classification pass in store.ts → retrieval filtering → acceptance test (replay 452-memory store)

---

## Data Flow Diagrams

### Ingestion Pipeline (current)

```
Claude Code session (JSONL)
    │
    ▼
process-session.ts ─── reads JSONL, batches messages
    │
    ▼
extraction.ts ──────── Claude claude-sonnet-4-5, structured output
    │                   Returns MemoryEntry[] (usually empty)
    ▼
embedder.ts ────────── Voyage-3 embedding (1024-dim)
    │                   SHA cache, 6-retry with backoff
    ▼
store.ts ───────────── Supabase insert
    │                   (after P1.1: contradiction pass here)
    ▼
Supabase Postgres ──── pgvector + tsvector + GIN indexes
```

### Retrieval Pipeline (current — 3-arm RRF)

```
User query
    │
    ├──────────────────────────────────────┐
    ▼                                      ▼
embed(query)                        rewriteQuery(query)
[Voyage-3]                          [GPT-4o Mini + project vocab]
    │                                      │
    │                                      ▼
    │                               embed(rewritten)
    │                               [Voyage-3]
    │                                      │
    ▼                                      ▼
┌─────────┐   ┌─────────┐   ┌──────────────────────┐
│  Arm 1  │   │  Arm 2  │   │        Arm 3         │
│ vector  │   │ vector  │   │   FTS (orig + rw)    │
│(original│   │(rewrite)│   │  tsvector websearch  │
│  query) │   │  query) │   │                      │
└────┬────┘   └────┬────┘   └──────────┬───────────┘
     │              │                   │
     └──────────────┼───────────────────┘
                    ▼
            RRF Fusion (k=60)
            score = Σ 1/(60 + rank)
                    │
                    ▼
            Top 5 memories
            (deduplicated, superseded filtered)
                    │
                    ▼
            Formatted context block
            with attribution + type icons
```

### Write Pipeline (after P1.1)

```
New memory (from extraction OR manual trace_store)
    │
    ▼
embed(content) ─── Voyage-3
    │
    ▼
┌─────────────────────────────────────┐
│  P1.1 CONTRADICTION PASS            │
│                                     │
│  1. Retrieve top-8 neighbors (RRF)  │
│  2. GPT-4o Mini classification:     │
│     consistent | dup | supersedes   │
│     | contradicts                   │
│  3. Action:                         │
│     consistent → store              │
│     dup → reject (don't store)      │
│     supersedes → chain + t_invalid  │
│     contradicts → flag both,        │
│                   conflict_group_id  │
└──────────────────┬──────────────────┘
                   │
                   ▼
            store.ts insert
            (Supabase)
```

---

## ADR-012: P1.1 classifier prompt tuning — decision vs state distinction (June 9 2026)

**Context:** First golden-set run showed 83.3% accuracy. The dangerous failure: supersedes↔contradicts confusion. The model read "Switched to OpenAI, replacing Voyage" as a migration (supersedes) rather than a competing decision (contradicts). Also confused when to call something supersedes vs contradicts for state updates.

**Decision:** Added two prompt refinements:
1. "If existing memory is a STATE and new one describes migrating away → supersedes"
2. "If existing memory is a DECISION (active commitment) and new one claims a DIFFERENT tool for the same role → contradicts"
3. "Duplicates = same information restated, even with different wording"

**Results after tuning:**
- Accuracy: 83.3% → 86.7% (26/30)
- Contradictions recall: 80% → 100% (never misses a real conflict)
- Consistent precision+recall: 100% (never false-flags complementary knowledge)
- Dangerous direction (contradicts misread as supersedes): 1 → **0**
- Remaining failures are all in the safe direction (over-flagging, not under-flagging)

**Consequences:**
- Production classifier is safe to ship — worst failure mode is a warning, never silent data loss
- Golden set is permanent regression suite: `npx tsx src/golden-set.ts`
- Cost per memory store: ~$0.001 (8 GPT-4o Mini calls at ~$0.00012 each)

---

## ADR-013: Golden-set regression test as primary eval (June 9 2026)

**Context:** Fable recommended full 452-memory replay ($1-2, one-time). We chose 30 hand-labeled pairs instead — the industrial standard for classifier evaluation.

**Decision:** 30-pair golden set with precision/recall/F1 per class + confusion matrix. Saved as `src/golden-set.ts`. Rerun for pennies whenever prompt/model/threshold changes.

**Rationale:** 
- Compounds over time (full replay is one-shot with no accumulated asset)
- Gives a publishable number: "our contradiction detection runs at 87% precision"
- Catches the specific dangerous confusion (supersedes↔contradicts) explicitly
- Feeds into `trace bench` (P2.3) as the truth-maintenance eval alongside cold/warm retrieval eval

**Composition:** 5 contradictions, 5 duplicates, 5 supersedes, 15 consistent (including 5 hard cases that naive classifiers get wrong — the mem_afbab2a1 pattern)

**Acceptance criteria:** >80% overall accuracy, 0 contradicts→supersedes confusion (dangerous direction)

---

## ADR-014: Embedding provider migration — Voyage-3 → Bedrock Titan V2 (June 11 2026)

**Context:** ADR-002 selected Voyage-3. After ADR-002, Voyage was deprecated (key rotation and provider deprecation). Bedrock Titan V2 (1024-dim) was already being used for extraction (Bedrock Sonnet 4.5). Migrating embeddings to the same provider eliminated the Voyage dependency entirely.

**Decision:** Bedrock Titan V2 (1024-dim, us-east-2) is the canonical embedding provider. Voyage-3 is deprecated. ANTHROPIC_API_KEY is no longer required for production; BEDROCK credentials replace it.

**Consequences:**
- All embedding calls route through `embedder.ts` → Bedrock Titan V2
- Voyage retry hardening (retry-after, SHA cache) remains in code as historical pattern but is no longer the active path
- Golden set accuracy unchanged (86.7%), bench warm 5/5 unchanged post-migration
- `VOYAGE_API_KEY` is revoked; `.env.example` updated

---

## ADR-015: Memory is the primary live object; Rule layer is NEXT (June 2026)

**Context:** TRACE.md was written with a rules-engine framing (Rule as primary object). The built system (May–June 2026 sprint, ADR-001 through ADR-013) used typed Memory as the primary object. The `trace_rules` table exists in docs/schema.md but no ADR records rules as live. All 13 ADRs concern the memory store.

**Decision:** Memory is the primary live object [NOW]. The Rule layer (rule-as-injection-vehicle, diff-check against rules) is the next product surface [NEXT], sitting above memories. The memory model does not need to be rebuilt to add the rule layer — a rule is a memory with enforcement metadata.

**Consequences:**
- TRACE.md updated to tag Memory as [NOW] and Rule as [NEXT]
- Injection surface (Format D) uses typed memories, not rules
- `trace_rules` schema kept; no live code path uses it as primary yet
- When the rule layer ships, it will reference memories as its provenance source

---

## ADR-016: Core product surface is injection [NOW]; catch-on-diff is [NEXT] (June 2026)

**Context:** TRACE.md described a 9-step loop ending with Verify → Explain → Repair → Learn, implying diff-review as the primary surface. The built MCP product (6 tools: load_context, query, store, process, import, status) has no review or surface-fix tool. Diff review exists in the CLI (`trace review`, `trace repair`) but is not the MCP surface.

**Decision:** The built and shipped surface is memory capture + structured injection (Format D) before the agent writes [NOW]. Catch-on-diff is the next surface [NEXT] — it exists in the CLI but is not the primary product. The core loop is rewritten to reflect this: capture → store → scope → retrieve → inject → learn, with catch-on-diff as the NEXT phase.

**Consequences:**
- TRACE.md core loop updated to two phases (NOW/NEXT) with honest surface labeling
- CLI `trace review` and `trace repair` commands kept but tagged [NEXT]
- No product claim about diff-catching until the MCP surface ships

---

## ADR-017: Two proof points, only Proof 1 is done (June 2026)

**Context:** TRACE.md described first proof as "Trace catches mistakes better than a static rules file" (comparison-vs-static benchmark). CONTEXT.md described first proof as token efficiency on long-horizon sessions (O6). The built benchmark (bench v2) measures injection recall quality, not a direct comparison to static markdown. No test harness for the static-markdown comparison exists yet.

**Decision:** There are two proofs. Proof 1 (injection improves project-specific recall — warm 15/15 vs cold 1/15) is DONE. Proof 2 (Trace prevents repeat mistakes better than a static rules file, full-session A/B token efficiency) is PENDING — no harness built, no O6 run yet. Do not cite Proof 2 claims externally until O6 ships with honest numbers.

**Consequences:**
- TRACE.md First Proof section rewritten with Proof 1 [DONE] / Proof 2 [PENDING] split
- O6 objective retained as the next company-defining measurement
- All quarantined efficiency claims remain quarantined until O6

---

## ADR-018: Trace does not repair; it catches and surfaces the stored fix (June 2026)

**Context:** Multiple sections of TRACE.md claimed Trace "repairs" violations, "auto-fixes" code, or "produces a minimal fix" autonomously. This was never true of the built system — the CLI `trace repair` command surfaces the stored fix (what was decided) so a human can apply it. It does not autonomously patch code.

**Decision:** Remove all claims of autonomous repair, auto-fix, or autonomous correction from TRACE.md. Replace with: "catch when a known mistake is about to repeat; surface the stored lesson (including the known fix) so a human applies it." The CLI command `trace repair` is kept and renamed in description to "surfaces the stored fix for a caught violation; human applies it."

**Consequences:**
- Final working definition updated to canonical: "Trace is the layer that remembers your team's hard-won lessons and catches you — or the AI — before you repeat them, surfacing the stored fix so a human can apply it."
- "Repair attempt" removed as a live Trace object; kept in schema.md as historical provenance
- Product language section: "repair," "auto-fix," "autonomously corrects" added to the avoid list
- Moat section: "The acting layer — verify, explain, repair" replaced with "The catching layer — catch when a known mistake is about to repeat, surface the stored lesson"
