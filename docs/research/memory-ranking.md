# Memory Ranking, Staleness Detection, and Conflict Resolution

## RECOMMENDED rank() FORMULA (SUMMARY)

```sql
trace_rank(p_created_at, p_type, p_confidence, p_feedback_useful, p_feedback_stale) =
  recency_score * type_weight * confidence_factor * feedback_boost

WHERE:
  recency_score  = 1.0 / (1.0 + 0.02 * age_days)          -- hyperbolic decay, half-value at 50 days
  type_weight    = CASE type: decision=1.0, dead_end=0.95, implementation=0.9, state=0.7, blocker=0.6, next_step=0.5
  confidence_factor = 0.5 + 0.5 * COALESCE(p_confidence, 0.7)   -- maps [0,1] confidence to [0.5, 1.0]
  feedback_boost = (1 + 0.3 * p_feedback_useful) / (1 + 0.5 * p_feedback_stale)  -- useful lifts, stale suppresses
```

This produces a float in roughly [0.0, 5.0] range. Higher is better. No LLM call needed. Computable in SQL or application code. Tunable via 4 independent knobs.

---

## 1. STALENESS: How Production Systems Detect Invalid Memories

### 1.1 Graphiti (Zep) — Temporal Knowledge Graph

**What they actually do:**

Graphiti models memory as a temporal knowledge graph with two node types (episodic and semantic) connected by temporal edges. Their core innovation is temporal validity tracking:

- **Episodic nodes** store raw events with timestamps (when something happened).
- **Semantic nodes** (entities/facts) carry `valid_from` and `valid_to` fields — explicitly bounding when a fact is true.
- **Edges** between entities also carry temporal bounds: an edge like `team → uses → Firebase` has `valid_from=2024-01-01` and `valid_to=2024-06-15` (when they switched away).

**Staleness mechanism:**

1. **Write-time LLM resolution**: When a new fact arrives that contradicts an existing edge, Graphiti uses an LLM call at *write time* to determine if the new fact supersedes the old one. If yes, it sets `valid_to` on the old edge and creates a new edge with `valid_from = now`.
2. **Entity resolution**: Before creating new nodes, Graphiti runs entity resolution (embedding similarity + LLM confirmation) to detect if a "new" entity is actually an existing one. This prevents duplicate entities with contradicting facts.
3. **Temporal edge invalidation**: Old facts are never deleted — they get `valid_to` set, making them invisible to default queries but available for "what did we believe on date X?" queries.

**The hard case (high-relevance memory that's now wrong):**

Graphiti catches this *only at write time*. If someone stores "we migrated to Supabase auth," Graphiti's LLM detects the contradiction with "we use Firebase auth" and sets `valid_to` on the Firebase edge. But if no one stores the new fact, the old wrong fact persists indefinitely.

**Implication for Trace:** Write-time contradiction detection (which Trace already has via `classify.ts`) is necessary but not sufficient. Periodic staleness sweeps or read-time signals are also needed.

### 1.2 Mem0 — Update vs. Add Logic

**What they actually do:**

Mem0's core memory management uses a two-phase approach:

1. **Extraction**: An LLM extracts structured facts from new input.
2. **Search**: For each extracted fact, Mem0 searches existing memories by embedding similarity.
3. **Decision**: An LLM decides whether to ADD (new topic), UPDATE (same topic, new info), DELETE (explicitly negated), or NOOP (duplicate).

**Their update prompt (paraphrased from source):**

```
Given existing memory: "{old}"
And new information: "{new}"
Should I: UPDATE the existing memory, ADD as new, DELETE the old one, or do NOTHING?
If UPDATE, provide the merged text.
```

**Key design choices:**
- Mem0 does NOT use time decay. Memories don't get stale by age alone.
- Staleness is detected only when new conflicting information arrives.
- They rely entirely on the LLM to decide update-vs-add at write time.
- There's no periodic background staleness check.
- Memory deduplication uses a similarity threshold (typically cosine > 0.85) as a gate before asking the LLM.

**Weakness:** If a memory becomes stale but no new contradicting memory is stored, it stays active forever. Mem0 has no "this hasn't been accessed in 6 months, maybe it's stale" mechanism.

### 1.3 Letta (MemGPT) — Explicit Memory Management

**What they actually do:**

Letta takes a fundamentally different approach: the LLM agent *explicitly manages its own memory* using tools:

- **Core memory**: Small working context (personality, user info) that the agent can `core_memory_replace()` or `core_memory_append()` to.
- **Archival memory**: Large long-term store that the agent can `archival_memory_insert()` into and `archival_memory_search()` from.
- **Recall memory**: Conversation history, searchable but not manually editable.

**Staleness mechanism:**

- There is **no automatic staleness detection**. The agent must explicitly decide to update or replace core memory entries.
- Archival memory has no decay — it's append-only by design.
- The agent is instructed (via system prompt) to update core memory when it learns new information that contradicts what's stored.
- In practice, this means staleness depends entirely on the agent encountering contradicting info during conversation and choosing to act on it.

**Key insight:** Letta proves that explicit memory management (human or agent says "this replaces that") is the most reliable staleness signal. Automatic detection is fragile.

### 1.4 Cognee — Knowledge Graph Construction

**What they actually do:**

Cognee focuses on knowledge graph construction from documents. Their approach to staleness is minimal:

- They build knowledge graphs from source documents using LLM extraction.
- Retrieval uses graph traversal + embedding similarity.
- There's no explicit temporal validity tracking in their public implementation.
- Staleness is handled by re-ingesting updated source documents, which overwrites graph nodes.

**Relevant insight:** Cognee's approach works when you control the source documents. It doesn't work for ephemeral team memory where there's no "source document" to re-ingest.

### 1.5 Synthesis: What Actually Works for Staleness

| Signal | Reliability | Cost | Used by |
|--------|------------|------|---------|
| Write-time LLM contradiction detection | High (when triggered) | 1 LLM call per write | Graphiti, Mem0, Trace already |
| Temporal validity fields (valid_from/to) | High | Zero at read time | Graphiti, Trace already |
| Feedback signals ("stale" votes) | High | Zero (user-driven) | None in production yet |
| Time decay alone | Low (punishes valid old decisions) | Zero | HN/Reddit (for content, not facts) |
| Periodic re-validation sweeps | Medium | Expensive (batch LLM) | None in production |
| Access frequency (unused = maybe stale) | Low-medium | Cheap counter | None for memory systems |

**Recommendation for Trace:** Combine write-time detection (already built) + feedback signals (add to schema) + gentle time decay (only for ephemeral types like `state`/`blocker`/`next_step`). Do NOT aggressively decay `decision` or `dead_end` types — those are meant to be long-lived.

---

## 2. CONFLICT: When Two Memories Disagree

### 2.1 Signals Compared

| Signal | Pros | Cons | Production use |
|--------|------|------|----------------|
| **Recency** (newer wins) | Simple, often correct for state | Breaks for timeless patterns; wrong if junior overwrites senior decision | Universal fallback |
| **Author authority** | Respects team hierarchy | Hard to maintain weights; creates political problems; discourages contribution | Not used in any system I found |
| **Usage/feedback** | Directly measures value | Cold-start problem; popular != correct | Implicit in search ranking (more accessed = higher) |
| **Explicit supersede links** | Most reliable signal | Requires someone to assert the link | Graphiti (auto), Trace (auto + manual) |
| **Confidence scores** | Good tiebreaker | Only meaningful if calibrated | Mem0 (extraction confidence), Trace |
| **LLM resolution at write time** | Catches contradictions before they're stored | Adds latency to writes; can be wrong | Graphiti (primary), Mem0, Trace |

### 2.2 What Production Systems Actually Do

**Graphiti's approach (most sophisticated):**

1. At write time, detect contradiction via entity resolution + LLM.
2. LLM decides: "Does new fact X replace old fact Y, or are they alternatives?"
3. If replaces: set `valid_to` on old edge, create new edge with `valid_from = now`.
4. If alternatives: both edges remain valid (e.g., "team uses React" and "team uses Vue" might both be valid if they're different projects).
5. No read-time resolution — conflicts are resolved at write time.

**Mem0's approach:**

1. At write time, LLM decides UPDATE vs ADD.
2. UPDATE = merge/replace the existing memory text.
3. ADD = keep both (they're about different things).
4. No explicit conflict tracking — they just overwrite.

**Trace's current approach (classify.ts):**

1. At write time, find top-8 neighbors by cosine similarity.
2. LLM classifies each pair as consistent/duplicates/supersedes/contradicts.
3. Duplicates: reject the new memory.
4. Supersedes: store new, mark old as `t_invalid`.
5. Contradicts: store both, link via `conflict_group_id`.
6. Confidence threshold: 0.7 to act.

### 2.3 The Missing Piece: Read-Time Conflict Display

Trace currently **stores both conflicting memories** and links them. But it doesn't tell the reader which one to trust. The ranking formula must handle this:

**Proposed conflict resolution at read time (no LLM):**

When memories share a `conflict_group_id`, apply these tiebreakers in order:

1. **Feedback signals**: more `useful` votes wins.
2. **Recency**: newer wins (for `state`/`blocker`/`next_step` types).
3. **Confidence**: higher extraction confidence wins.
4. **Author**: if one is `created_by: manual` and other is `auto`, manual wins (human explicitly stated it).

The losing memory in a conflict group should get a 0.3x multiplier on its rank score (suppressed but not hidden).

### 2.4 Author Authority: Why NOT to Use It

Every system I researched avoids explicit author weighting. Reasons:

- It creates political tension ("why is my memory worth less?")
- It's hard to maintain (org charts change, roles change)
- It doesn't generalize (a junior dev might be THE expert on a specific subsystem)
- Feedback signals achieve the same goal without explicit hierarchy

**Recommendation:** Do NOT add author weight. Instead, let `created_by: manual` slightly outweigh `created_by: auto` (human deliberately stored it vs. auto-extracted). This is a quality signal, not a hierarchy signal.

---

## 3. RANKING FORMULA: Concrete Proposal

### 3.1 The Formula

```sql
CREATE OR REPLACE FUNCTION trace_rank(
  p_created_at  timestamptz,
  p_type        text,
  p_confidence  float,
  p_feedback_useful int,
  p_feedback_stale  int
) RETURNS float
LANGUAGE sql IMMUTABLE AS $$
  SELECT
    -- Term 1: Recency (hyperbolic decay)
    -- Half-value at 50 days, asymptotes to 0 not -inf
    (1.0 / (1.0 + 0.02 * GREATEST(0, EXTRACT(EPOCH FROM now() - p_created_at) / 86400.0)))

    -- Term 2: Type stability weight
    * CASE p_type
        WHEN 'decision'       THEN 1.00  -- decisions persist
        WHEN 'dead_end'       THEN 0.95  -- dead ends are nearly permanent
        WHEN 'implementation' THEN 0.90  -- implementations are stable
        WHEN 'state'          THEN 0.70  -- state is ephemeral
        WHEN 'blocker'        THEN 0.60  -- blockers resolve
        WHEN 'next_step'      THEN 0.50  -- next_steps are consumed quickly
        ELSE 0.80
      END

    -- Term 3: Confidence factor
    -- Maps [0,1] confidence to [0.5, 1.0] — low confidence halves score, not zeroes it
    * (0.5 + 0.5 * COALESCE(p_confidence, 0.7))

    -- Term 4: Feedback boost/suppress
    -- Each useful vote adds 30% (diminishing). Each stale vote suppresses by 50%.
    * (1.0 + 0.3 * COALESCE(p_feedback_useful, 0)::float)
    / (1.0 + 0.5 * COALESCE(p_feedback_stale, 0)::float)
$$;
```

### 3.2 Term-by-Term Explanation

**Term 1: Recency (hyperbolic decay)**

```
recency = 1 / (1 + 0.02 * age_days)
```

| Age | Score |
|-----|-------|
| 0 days (today) | 1.000 |
| 7 days | 0.877 |
| 30 days | 0.625 |
| 50 days | 0.500 (half-life) |
| 90 days | 0.357 |
| 180 days | 0.217 |
| 365 days | 0.120 |

Why hyperbolic, not exponential? Exponential decay (`e^(-lambda*t)`) drops too aggressively for old-but-valid decisions. Hyperbolic decay has a long tail — a 1-year-old decision still gets 12% of max recency, which when multiplied by type_weight=1.0 and strong feedback, can still rank high.

**Tuning knob:** The `0.02` constant controls half-life. `0.02` = 50-day half-life. Use `0.01` for 100-day half-life (slower decay, better for mature projects). Use `0.04` for 25-day half-life (faster decay, better for fast-moving projects).

**Term 2: Type stability weight**

Different memory types have different expected lifetimes:

- `decision` (1.0): Architectural decisions are meant to last months/years. "We use Supabase" shouldn't decay.
- `dead_end` (0.95): "Don't do X because Y" is nearly permanent knowledge.
- `implementation` (0.9): "Here's how X works" is stable but can change with refactors.
- `state` (0.7): "Currently, X is blocked on Y" — ephemeral, should decay faster.
- `blocker` (0.6): "Can't do X until Y" — should resolve and decay.
- `next_step` (0.5): "Next, do X" — consumed quickly, heavily penalized by age.

**Effect:** A 90-day-old `decision` scores `0.357 * 1.0 = 0.357`. A 90-day-old `next_step` scores `0.357 * 0.5 = 0.179`. The decision naturally stays relevant longer.

**Term 3: Confidence factor**

```
confidence_factor = 0.5 + 0.5 * confidence
```

Maps confidence [0, 1] to factor [0.5, 1.0]. This means:

- A memory with confidence=1.0 gets full weight.
- A memory with confidence=0.0 gets half weight (not zero — we still surface low-confidence memories, just ranked lower).
- A memory with no confidence (null) defaults to 0.7, giving factor 0.85.

**Why not zero-floor?** Low-confidence memories from auto-extraction might still be the only memory on a topic. Halving their score pushes them down, but doesn't bury them.

**Term 4: Feedback boost/suppress**

```
feedback = (1 + 0.3 * useful_count) / (1 + 0.5 * stale_count)
```

| Useful | Stale | Factor |
|--------|-------|--------|
| 0 | 0 | 1.00 (neutral) |
| 1 | 0 | 1.30 |
| 3 | 0 | 1.90 |
| 5 | 0 | 2.50 |
| 0 | 1 | 0.67 |
| 0 | 3 | 0.40 |
| 2 | 1 | 1.07 (useful outweighs 1 stale) |
| 1 | 2 | 0.65 (stale wins) |

**Design choice:** Stale votes are weighted more heavily (0.5) than useful votes (0.3) because a single "this is stale" signal is more informative than a single "this was useful" signal. Users are more likely to upvote casually but specifically report staleness.

**Tuning knob:** Increase `0.3` to make useful votes more powerful. Increase `0.5` to make stale votes more suppressive. If false staleness reports are a problem, reduce `0.5` to `0.3`.

**Optional cap:** With 10 useful votes and 0 stale, the boost is 4.0x. With 20 useful, it's 7.0x. This is fine for relative ordering (a universally-useful memory SHOULD dominate), but if you want bounded scores, cap the feedback term at 3.0: `LEAST(3.0, (1 + 0.3 * useful) / (1 + 0.5 * stale))`. Start without the cap — add it only if score distribution becomes problematic.

### 3.3 Worked Examples

**Example A: Fresh decision, no feedback**
```
created_at = 2 days ago, type = decision, confidence = 0.9, useful = 0, stale = 0
score = (1/(1+0.02*2)) * 1.0 * (0.5+0.5*0.9) * (1+0)/(1+0)
      = 0.962 * 1.0 * 0.95 * 1.0
      = 0.914
```

**Example B: Old decision, heavily upvoted**
```
created_at = 200 days ago, type = decision, confidence = 0.85, useful = 4, stale = 0
score = (1/(1+0.02*200)) * 1.0 * (0.5+0.5*0.85) * (1+0.3*4)/(1+0)
      = 0.200 * 1.0 * 0.925 * 2.2
      = 0.407
```

**Example C: Recent state, marked stale once**
```
created_at = 5 days ago, type = state, confidence = 0.7, useful = 0, stale = 1
score = (1/(1+0.02*5)) * 0.7 * (0.5+0.5*0.7) * (1+0)/(1+0.5*1)
      = 0.909 * 0.7 * 0.85 * 0.667
      = 0.361
```

**Example D: Ancient next_step, no engagement**
```
created_at = 120 days ago, type = next_step, confidence = 0.6, useful = 0, stale = 0
score = (1/(1+0.02*120)) * 0.5 * (0.5+0.5*0.6) * 1.0
      = 0.294 * 0.5 * 0.8 * 1.0
      = 0.118
```

This feels right: a heavily-upvoted old decision (0.407) beats a stale recent state (0.361) which beats an ancient next_step (0.118).

### 3.4 Integration with Existing RRF Retrieval

The rank formula should be used as a **post-RRF re-ranking multiplier**, not a replacement for semantic search:

```typescript
// After RRF fusion gives initial scores:
const finalScore = rrfScore * traceRank(memory.created_at, memory.type, memory.confidence, memory.feedback_useful, memory.feedback_stale);
```

This preserves semantic relevance (RRF) while adjusting for quality/freshness (trace_rank). A semantically irrelevant but high-quality memory won't surface. A semantically relevant but stale memory will be downranked.

### 3.5 Schema Changes Required

The formula requires two new columns not currently in the schema:

```sql
ALTER TABLE memories ADD COLUMN IF NOT EXISTS feedback_useful int NOT NULL DEFAULT 0;
ALTER TABLE memories ADD COLUMN IF NOT EXISTS feedback_stale int NOT NULL DEFAULT 0;
ALTER TABLE memories ADD COLUMN IF NOT EXISTS feedback_wrong int NOT NULL DEFAULT 0;

-- Optional: track last-accessed for future use
ALTER TABLE memories ADD COLUMN IF NOT EXISTS last_accessed_at timestamptz;
-- Optional: track total access count
ALTER TABLE memories ADD COLUMN IF NOT EXISTS access_count int NOT NULL DEFAULT 0;
```

The `feedback_wrong` column isn't used in the formula directly but is needed for the supersede trigger (Section 4) and future refinements.

---

## 4. SUPERSEDE TRIGGER: When to Auto-Link vs. Keep Both

### 4.1 The Decision Matrix

| Condition | Action |
|-----------|--------|
| Same scope + same type + high similarity (>0.85) + same conclusion | REJECT (duplicate) |
| Same scope + same type + high similarity (>0.85) + different conclusion | SUPERSEDES (new replaces old) |
| Same scope + different type + high similarity | CONSISTENT (complementary views) |
| Same topic + opposing conclusions + both are decisions | CONTRADICTS (flag both, let human resolve) |
| Low similarity (<0.65) | INDEPENDENT (no relationship) |
| Medium similarity (0.65-0.85) | UNCERTAIN (don't auto-link) |

### 4.2 Concrete Thresholds

Based on production embedding systems (Voyage-3 at 1024 dims):

| Cosine Similarity | Interpretation | Action |
|-------------------|---------------|--------|
| > 0.92 | Near-duplicate text | Likely duplicate or direct supersede |
| 0.85 - 0.92 | Same topic, different wording | Candidate for supersede (needs LLM) |
| 0.65 - 0.85 | Related topic | Maybe related, don't auto-link |
| < 0.65 | Different topics | Independent memories |

**The current Trace threshold of 0.20 for neighbor retrieval is correct** (it's a broad net for finding candidates). The supersede decision then requires the higher 0.85 bar plus LLM confirmation.

### 4.3 Proposed Supersede Detection Rule

```
SUPERSEDE if ALL of:
  1. cosine_similarity(new_embedding, old_embedding) > 0.85
  2. old.type IN ('state', 'blocker', 'next_step') OR (old.type == new.type)
  3. LLM classifies relationship as 'supersedes' with confidence >= 0.7
  4. old.t_invalid IS NULL (still active)

CONTRADICT if ALL of:
  1. cosine_similarity > 0.75
  2. Both are type 'decision'
  3. LLM classifies as 'contradicts' with confidence >= 0.7
  4. Both are active

DUPLICATE (reject) if ALL of:
  1. cosine_similarity > 0.90
  2. LLM classifies as 'duplicates' with confidence >= 0.7

Otherwise: STORE INDEPENDENTLY
```

### 4.4 The Line Between "Replaces" and "Alternative"

This is the hardest judgment. The rule:

**SUPERSEDES (replaces):**
- Same factual claim about the same entity, but values changed.
- Example: "Auth uses Firebase" → "Auth migrated to Supabase" = supersedes.
- Example: "Threshold is 0.82" → "Threshold tuned to 0.88" = supersedes.
- Example: "Next step: implement caching" → "Caching done, next: monitoring" = supersedes.

**CONTRADICTS (alternatives, both kept):**
- Two active decisions about the same topic by different people/agents.
- Example: Dev A stores "Use Redux for state" while Dev B stored "Use Zustand for state" — both are active decisions, neither explicitly says "migrated from X."
- Example: "API should use REST" vs "API should use GraphQL" — architectural disagreement, not state change.

**Key distinguisher:** Does the new memory *describe a transition* ("we moved from X to Y", "updated X to Y", "migrated from X") or does it *assert a competing preference* ("we should use Y" without acknowledging X)?

The LLM prompt in `classify.ts` already handles this distinction well. The critical thing is: **when in doubt, store both and flag as conflict**. False supersedes (hiding a valid alternative) is worse than false conflicts (showing both to the user).

### 4.5 Feedback-Driven Supersede

A memory should be auto-superseded (without a new memory arriving) when:

```
feedback_stale >= 3 AND feedback_useful == 0 AND age_days > 30
```

This means: multiple people said it's stale, no one found it useful, and it's not brand new. Action: set `t_invalid = now()` in a background job.

This handles the case where a fact becomes stale but no one bothered to store the new truth. The team just keeps marking it stale until it auto-retires.

---

## 5. CHEAP vs. SMART: Operation Cost Classification

### 5.1 Operations Matrix

| Operation | When | Cost | Method |
|-----------|------|------|--------|
| **Rank scoring** | Every read (recall) | CHEAP | SQL function, no LLM |
| **Time decay** | Every read | CHEAP | Arithmetic on timestamp |
| **Feedback aggregation** | Every read | CHEAP | Integer arithmetic |
| **Type weighting** | Every read | CHEAP | CASE statement |
| **Supersede candidate detection** | Every write | CHEAP | Cosine similarity (already computed) |
| **Supersede confirmation** | Every write (when candidate found) | SMART (cheap model) | GPT-4o-mini, ~128 tokens out |
| **Contradiction detection** | Every write | SMART (cheap model) | GPT-4o-mini, ~128 tokens out |
| **Conflict resolution display** | On conflict group read | CHEAP | Sort by rank within group |
| **Periodic staleness sweep** | Background (daily/weekly) | MEDIUM | Batch query + optional LLM |
| **Semantic staleness check** | Background (rare) | SMART (strong model) | "Is this still true given recent code changes?" |
| **Memory merge/rewrite** | On explicit supersede | SMART (strong model) | Combine two memories into one coherent text |

### 5.2 Model Tier Assignment

**Tier 1: No model (pure logic/SQL)**
- Rank computation
- Time decay
- Feedback scoring
- Active/superseded filtering
- Conflict group sorting
- Staleness threshold checks (feedback_stale >= 3)

**Tier 2: Cheap model (GPT-4o-mini, Haiku-class, < $0.001 per call)**
- Pairwise contradiction classification (current `classify.ts`)
- Supersede confirmation
- Duplicate detection
- Memory extraction from sessions (current `extraction.ts`)

**Tier 3: Strong model (GPT-4o, Sonnet-class, ~$0.01 per call)**
- Semantic staleness validation ("given this code diff, is memory X still valid?")
- Memory merge/rewrite (combining superseded chain into one coherent memory)
- Complex conflict resolution (when feedback signals are tied)
- Memory-to-rule promotion (deciding if a memory should become an enforced rule)

**Tier 4: Expensive/batch (Opus-class, or multi-call chains)**
- Full staleness audit ("review all active memories against current codebase")
- Knowledge graph construction
- Cross-memory consistency checking

### 5.3 The Critical Constraint: Read Path Must Be Cheap

The read path (trace_query / trace_load_context) is called on EVERY coding session start and potentially multiple times per session. It MUST NOT involve LLM calls.

Current read path:
```
query → embed → vector search (RPC) → FTS search (RPC) → RRF fusion → return top K
```

Proposed read path with ranking:
```
query → embed → vector search (RPC) → FTS search (RPC) → RRF fusion → trace_rank re-rank → return top K
```

The only addition is `trace_rank()` which is pure arithmetic. This adds < 1ms per memory scored.

### 5.4 Write Path Budget

The write path (trace_store) is called less frequently (once per extracted memory) and can afford more compute:

Current write path:
```
input → embed → find neighbors → classify (LLM) → store → mark superseded
```

Budget per write: ~500ms for the classify call is acceptable. This is already the case.

### 5.5 Background Job Budget

A nightly/weekly staleness sweep can afford more:

```
1. Query all active memories with (feedback_stale >= 2 AND feedback_useful == 0 AND age_days > 14)
2. For each candidate (expect < 50 per project): call cheap LLM "Is this memory likely still valid?"
3. Auto-set t_invalid for high-confidence stale memories.
4. Surface uncertain ones in a "review stale memories" UI/command.
```

Cost: ~50 GPT-4o-mini calls per week per project = < $0.05/week.

---

## Appendix A: Comparison Table

| Feature | Graphiti | Mem0 | Letta | Trace (proposed) |
|---------|----------|------|-------|------------------|
| Temporal validity fields | Yes (valid_from/to) | No | No | Yes (t_valid/t_invalid) |
| Write-time LLM resolution | Yes | Yes | No (agent manages) | Yes |
| Time decay | No | No | No | Yes (hyperbolic) |
| Feedback signals | No | No | No | Yes (proposed) |
| Explicit supersede links | Yes (temporal edges) | No (overwrites) | No | Yes |
| Conflict groups | No (resolves at write) | No (overwrites) | No | Yes |
| Read-time ranking | Graph traversal | Embedding similarity | Embedding similarity | RRF + trace_rank |
| Background staleness | No | No | No | Yes (proposed) |
| Memory deletion | Never (temporal edges) | Yes (LLM can delete) | Yes (agent can delete) | Never (t_invalid only) |

## Appendix B: Future Schema Fields to Consider

These are NOT needed for v1 of the ranking formula but may be needed later:

| Field | Purpose | When to add |
|-------|---------|-------------|
| `feedback_wrong` int | "This memory is factually incorrect" signal | Add now (cheap), use later |
| `last_accessed_at` timestamptz | Track when memory was last surfaced | Add now, populate passively |
| `access_count` int | How often memory is retrieved | Add now, populate passively |
| `scope_globs` text[] | File patterns this memory applies to | Already in CLAUDE.md spec, not in migration yet |
| `team` text | Team ownership for conflict resolution | Add when multi-team support needed |
| `owner` text | Specific owner (for conflict escalation) | Add when needed |
| `rank_score` float | Materialized rank for index-based sorting | Add if query perf needs it (precompute hourly) |
| `decay_rate` float | Per-memory decay override (fast for blockers) | Only if type-based decay is too coarse |

## Appendix C: Implementation Order

1. **Now (< 1 day):** Add `feedback_useful`, `feedback_stale`, `feedback_wrong` columns. Create `trace_rank()` SQL function. Add post-RRF re-ranking in `retrieval.ts`.

2. **This week:** Add MCP tool for feedback (`trace_feedback` with memory_id + signal). Wire `trace_rank` into the RRF fusion step. Add `last_accessed_at` tracking.

3. **Next week:** Implement feedback-driven auto-invalidation (background sweep). Add `trace_rank` to the `match_memories` RPC so sorting happens in Postgres.

4. **Later:** Tune weights based on actual feedback data. Add scope_globs matching to rank boost. Materialized rank_score column if query perf needs it.
