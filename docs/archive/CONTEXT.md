> SUPERSEDED — content merged into TRACE.md on 2026-06-21. Kept for history.

# TRACE — CONTEXT v4
**Last updated:** June 10, 2026
**Owner:** Apoorv (sole founder)

**How to read this doc (for the model):** This file gives you identity, verified state, hard rules, and objectives. It does NOT prescribe implementation paths — find the best path yourself; the reference designs in §10 are prior art, not orders. If your judgment disagrees with a reference design, say so and propose better. The only non-negotiables are the INVARIANTS (§3) and each objective's verification criteria.

**Communication rule (always):** Explain in simple language, even for complex topics. After every technical report, add a short **"In plain English:"** section — what happened, why it matters, what's next — written for a smart non-engineer. Expand acronyms on first use. Apoorv wants to stay oriented without decoding dense output.

**Session protocol:** Read this file + CLAUDE.md, call trace_load_context. Default to high reasoning effort for architecture/debugging, medium for mechanical iteration. Work objective-by-objective; check in at objective boundaries, not sub-steps.

---

## 1. WHAT TRACE IS

Trace is a **verified team-judgment layer** for AI coding agents.

*In plain English: when an AI agent works on your code, it learns things — what works, what fails, why decisions were made. Normally all of that evaporates when the session ends. Trace captures it, checks it stays true, and makes sure every teammate's agent knows it too.*

**Why "memory" alone is a dead market:** Claude Code now has free built-in memory; claude-mem, MemPalace, and agentmemory are free open source; Supermemory/Mem0/Zep sell memory APIs. Trace does not compete on remembering. It competes on three things nobody else has:

1. **Truth maintenance.** Every new memory is checked against existing ones for contradictions before it's stored (live since June 9: 86.7% accuracy, 100% contradiction recall on a hand-labeled test set). Conflicts get flagged and shown as warnings — never silently served, never deleted. Every competitor stores claims and trusts them forever.
2. **Enforced team constraints.** A dead end one developer's agent discovers becomes a wall for every teammate's agent. Others store what worked; trace walls off what failed — and pairs every wall with its door (the unlock), so agents get the qualified answer, not just a prohibition.
3. **Provenance.** The store is append-only. What an agent knew, tried, rejected, and why — preserved at the moment of writing. This cannot be backfilled: every uncaptured session is judgment permanently lost.

**The problem, named:** the *judgment leak*. Headless agents (Devin, Cursor Background Agents, Copilot Coding Agent, OpenHands) are stateless and ephemeral — lessons learned through failure vanish at session end, so parallel agents repeat the same dead ends, silently burning token budget with nobody watching. Those teams are trace's sharpest customers.

**Economics (the honest paradox):** per-turn, trace COSTS tokens (+84% measured — injection isn't free). Per-task, trace should SAVE tokens massively, because the expensive thing is an unsupervised agent spending dozens of turns re-exploring a known dead end — one avoided loop pays for thousands of injections. "Should" stays unproven until O6 ships a measured full-session number. Token efficiency is not a later optimization; it IS the value prop, and it stacks: 900-token injection cap (done, O3) → AST-anchored retrieval replacing exploratory grep (O7) → prompt-cache-safe formatting (done, O3).

**Pitch:** "Claude Code remembers your sessions. Trace remembers what your TEAM's agents learned the hard way — verifies it's still true — and enforces it."

**Current ship target: Stiled only.** Lev/Githired are parked (external beta, after Stiled validates).

---

## 2. VERIFIED CURRENT STATE (June 10, 2026)

*In plain English: everything in this section is measured and real. Anything not here is aspiration, not fact.*

**Store:** 452+ memories, all embedded (Bedrock Titan V2, 1024-dim), proper supersedes chains, bi-temporal columns live (t_valid/t_invalid), conflict flagging live.

**Write path:** Claude Code JSONL (incl. thinking blocks) → Claude Sonnet 4.5 extraction (Bedrock, us-east-2) → Bedrock Titan V2 embed → contradiction pass (top-8 neighbors classified via GPT-4o Mini: consistent/duplicates/supersedes/contradicts; flag-and-demote, never delete) → Supabase.

**Read path:** 3-arm RRF retrieval (vector on original query, vector on rewritten query with project vocabulary, full-text search on both), k=60 fusion → filters (superseded, t_invalid) → **Format D injection**: Dead Ends WITH their unlocks first ("WALLS — do not repeat" + 🔓 resolution), then Decisions, Situation, Conflicts-as-warnings. ≤900-token budget (measured 420–593 actual), 30-min cooldown, stable prompt-cache-safe prefix. Arm 4 (graph) not built — see O7.

**Eval assets (permanent; rerun on any prompt/model/threshold change):**
- **Golden set** (truth maintenance): 30 hand-labeled pairs → 86.7% accuracy, 100% contradiction recall, 0 dangerous confusions. `npm run golden`
- **Cold/warm bench v2** (retrieval + injection quality): 5 positive tasks (store-only-answerable) + 3 negative controls (no hallucinated specifics), k=3 reps, LLM judge. `npm run bench`
- **Extraction eval** (write-path quality): recall/precision/type-accuracy scored against hand-labeled sessions. `npm run extraction-eval` — awaiting Apoorv's labels on 5 sessions.
- **Quick check** (CI-ready, 1 rep): `npm run evals` — golden set + bench-lite. Gate every PR touching retrieval/extraction/format/classify.
- **Full eval** (pre-merge to main, 5 reps): `npm run evals:full`

**Accretion rule:** every production classification mistake or retrieval failure becomes a permanent eval case. Golden set grows from real failures, not synthetic design. Bench answer keys are bi-temporal (Invariant #7).

**Bench task-design rule:** A positive task discriminates only if BOTH: (1) the model's default answer is *actively wrong* (a trap the model walks into cold), AND (2) the correct answer is store-only (specific to this project, not derivable from general engineering knowledge). Before shipping a new task, verify the supporting memory retrieves for the task's query and is formatted with sufficient salience (dead_ends as WALLs, not buried as next_steps). Pure-recall tasks (no trap, just an unknown value) are weak — they test memory, not judgment. Tasks where the store contains memories supporting both sides are invalid — the injected context must cleanly support only the correct answer.

**Bench history (the story in one table):**
| Stage | Warm project-specific | What changed |
|---|---|---|
| Flat injection (O1) | 3/5 | Retrieval healthy; bottleneck = injection salience |
| Format D (O3) | 4/5 | Dead-end prominence fixed embedding-failure |
| + Unlock pairing (O3) | **5/5** | Wall-with-door fixed dedup hedging |
| v2 first run (Jun 13) | warm 12/15, cold 4/15 P-S | 5 tasks × 3 reps + 3 neg controls; 2 tasks weak (deletion-incident, unlock-pairing — cold answers from general knowledge); neg-graphql judge prompt fixed (architectural reasoning ≠ hallucination) |
| v2 final (Jun 13) | **warm 15/15, cold 1/15 P-S** | Replaced leaky tasks (deletion-incident → contradiction-resolution, unlock-pairing → voyage-switch-back); stored dead_end for contradiction handling; cold 1/15 is judge noise (hallucinated specifics scored as P-S); neg 0/9 hallucinated |
| **NOTE:** neg-graphql judge fix (Jun 13) means pre-fix bench numbers are not strictly comparable. Re-baseline from this run forward. |



**Costs:** ~$0.001/store, ~$0.0002/retrieval.

**Quarantined numbers — never cite, never store:**
- Legacy claims: "100% accuracy lift / 52% token reduction / 24% latency reduction" — unreproduced.
- June 10 research report projections: "$40–80/mo per dev," "55–60% token reduction," "9.5x," "P95 300ms," "99.2% efficiency" (another tool's benchmark). Fabricated/circular. Only §2 and §11 numbers are citable.
- "GPT-4o Mini extraction migration (~20x cheaper, eval-validated)" — never happened. No code, no branch, no eval script ever existed. Doc drift from conflating the contradiction-pass model (GPT-4o Mini) with the extraction model (Claude Sonnet 4.5). Discovered June 11 audit.

**Open issues:** key rotation — Anthropic key (`sk-ant-a...`) to be revoked after Bedrock migration confirmed (done June 11); Supabase service role key rotation (was hardcoded in untracked init.ts, now removed); Voyage key revocation (provider deprecated, Bedrock Titan V2 is default). `match_memories_fts` RPC manual deploy — verify deployed.

**6 MCP tools:** trace_load_context · trace_query · trace_store · trace_process · trace_import · trace_status. **Memory types:** decision, dead_end, state, next_step, blocker, implementation. **Multi-user:** TRACE_USER → stored_by; project isolation via RLS.

---

## 3. INVARIANTS (non-negotiable; override any plan or instinct)

1. **NEVER DELETE from the memories table.** Flag-and-demote contradictions; supersede obsolete entries (supersedes + t_invalid). Deletion destroys provenance, which is the product. Sole exception: test fixtures, with explicit sign-off from Apoorv.
2. **Threshold registry is closed.** Sanctioned values only: vector candidate filter 0.20 (permissive; RRF ranks), supersede/dedup 0.88, RRF k=60, contradiction neighbors 8, injection budget 900 tokens, cooldown 30 min. Changes require updating this doc in the same commit.
3. **Every retrieval/classification/format change runs its eval before merge** (golden set and/or bench). This is how self-poisoning was caught. No exceptions.
4. **Secrets are env-only**, never committed; `.env.example` current.
5. **Conflicted memories are never injected as hard constraints** — demoted to warnings showing both sides.
6. **Dead ends are injected WITH their unlocks** when a resolution exists in the store. A wall without its door causes hedging (measured June 10).
7. **Bench answer keys are bi-temporal:** review them whenever a major decision lands — the store evolves, evals must not freeze.
8. **Phase gates:** no external user (incl. Stiled teammates) writes to the DB unless the golden set is passing AND keys are verified rotated. Capstone deadlines (Sprint 0: **June 16**) preempt all trace work.
9. **Dogfood:** dead ends hit during development get trace_store'd; planning sessions get trace_process'd.
10. **Plain-language rule:** every technical report ends with an "In plain English:" summary (see header).

---

## 4. OBJECTIVES (priority order — "done" + verification; path is yours)

### ✅ O1 — Canonical bench run (DONE June 10)
Cold 1/5 vs warm 3/5 project-specific on flat injection; traps 3→1; zero degraded. Demo artifact captured (voyage-retry injected block + cold/warm side-by-side in `demo/`). Key finding: bottleneck moved from retrieval to injection salience.

### ✅ O3 — Injection discipline (DONE June 10; intentionally jumped ahead of O2)
Format D in `format.ts`: dead ends first ("WALLS"), unlock pairing, 900-token budget (measured 420–593), 30-min cooldown, stable prefix. Bench: warm 3/5 → **5/5** project-specific. Findings: salience was the bottleneck; walls need doors; answer keys rot (bi-temporal evals → Invariant #7).

### O2 — `trace init`, simplified for Stiled (NOW)
**Done:** A Stiled teammate goes from nothing to first injected memory in under 5 minutes, ending with a magic moment.
**Scope (Stiled-only simplification):** shared join code or pre-provisioned config distributed directly is acceptable — NO invite-code edge-function backend yet (that stays documented as the external-user path, built later). Must: register MCP via `claude mcp add` (terminal + VS Code; consider `--scope project` so one init configures the repo for the team), set TRACE_USER, connectivity check, detect ~/.claude/projects history and offer import, finish by printing real extracted memories ("trace now knows N things about this codebase, including: …").
**Verify:** timed test on a fresh user account/VM; zero manual config edits.

### O5 — Ship to Stiled (gated)
**Done:** ≥2 Stiled developers installed, imported history, and trace injected at least one memory that changed an agent's behavior in a real session (their report or session evidence).
**Gates (all hard):** O2 done · golden set passing · key rotation VERIFIED · Voyage payment method added.
**Verify:** their memories in dashboard with correct attribution and RLS isolation (tested with their creds); zero conflicts served as hard constraints; one quote/screenshot each.

### O4 — Bench v2 (harder, fully discriminating)
**Done:** Replace contradiction-detection (cold answers it from general knowledge) and audit remaining tasks against current store state; tasks must be answerable ONLY from the store (specific implementations, dates, people's decisions — drawn from REAL memories, never synthetic).
**Verify:** cold 0/5 project-specific on the new set (if cold can answer, the task is bad); warm target ≥4/5; judge stays strict.

### O6 — Full-session A/B (THE company-defining number)
**Why it matters most:** every external claim currently rests on "should." O6 converts it to "measured" — simultaneously the published benchmark (token efficiency on long-horizon agent work), the pricing justification, and the answer to skeptics.
**Done:** Same real coding task in Claude Code with trace MCP disabled vs enabled (≥3 tasks): full-session tokens, turn count, dead-end repetition.
**Verify:** results in §11 with methodology; replaces retired claims everywhere; ships honestly even if modest. Note: run pre-O7 (arms 1–3), then re-run post-O7 — two proof points ("graph anchoring improved it further by X").

### O7 — Graph chain (moat; spike authorized out-of-order)
*In plain English: parse the codebase into a map of what calls what, pin memories to specific functions/files, and retrieve memories by "you're touching code with history" — not just by what the query says. Then watch for code changes that make memories stale, and warn on PRs that touch known dead ends.*
**Step 1 spike (authorized June 10, bounded):** tree-sitter (TS/JS) parse → local graph (SQLite/JSON, NOT Supabase yet) → CLI: `trace-graph build|callers|blast|stats`. Acceptance: ≥9/10 hand-checked call relationships correct on the trace repo; sensible 2-hop blast radius from store.ts; Stiled parses ≥90% clean; known-hard cases (dynamic imports, barrel re-exports, method dispatch) documented, not solved. NO changes to retrieval/store/extraction/schema in the spike.
**Full chain (strict order, each step dogfooded on Stiled):** parse → anchors emitted by extraction → BFS blast-radius as RRF arm 4 → staleness daemon → CI PR comments.
**External validation:** independent research confirms AST/structural queries cut exploration token burn by orders of magnitude vs grep, and vector-only stores rot silently. Confidence high; sequence unchanged.

### O8 — Self-verifying constraints (moat; after O7 underway)
**Done:** dead_ends carry falsification probes + constraint_class (environmental|capability); background runner (Bedrock sandbox2026, us-east-2) re-runs probes; failure demotes wall→warning with evidence; capability constraints auto-flag for retest on model upgrade.
**Verify:** a deliberately-falsified constraint demotes automatically with evidence; an environmental constraint survives a model bump.
*In plain English: memories that can prove they're still true. A dead end carries the command that would test it; a background worker re-runs it. If the world changed, the wall becomes a warning automatically. Nobody else has this.*

### Parked (design-only / later)
- **External beta (Lev, Githired)** — after Stiled validates. Invite-code edge-function exchange is the documented onboarding path for this.
- **Compliance/provenance enterprise wedge:** git logs show who committed, not what the agent knew/was told/rejected. SOC 2 CC8.1, ISO 42001, EU AI Act (enforcement Aug 2026) demand exactly the record trace's append-only store captures — and it can't be backfilled, so today's captured provenance becomes sellable compliance evidence later. Action NOW: one landing-page sentence ("audit-ready agent change logs") + keep schema provenance-complete. Product: Phase 3+.
- GitHub App capture surface (PR reviews, CI failures; zero-friction org install; wedge into async-SWE-agent teams).
- Constraint commons: keep `commons_form` anonymizable ({subject, version, conflicts_with, evidence}; no paths/org identifiers) in any schema work; build later.
- Repositioning ship (landing page/deck/README) — Apoorv-led. Use the "judgment leak" language.
- Desktop Extensions (.mcpb) distribution.
- `trace bench` productization (generalize O1/O6 harness into per-customer proof).

### Rejected (do not resurrect without new evidence)
- **x402/crypto micropayments:** 2028 problem, zero users today.
- **Chasing BEAM/LongMemEval:** rewards ~27K-token retrieval calls unusable in a coding hot path. Trace defines its own metrics: truth-maintenance accuracy (have it) + measured long-horizon token efficiency (O6).

---

## 5. WRITE PIPELINE

```
Session ends (or trace_process)
  → process-session.ts   JSONL read (incl. thinking blocks), checkpoints, chunking
  → extraction.ts        Claude Sonnet 4.5 via Bedrock (us-east-2) → typed memories
                         (+ anchors when inferable [O7]; + probe & constraint_class
                          for dead_ends [O8])
  → embedder.ts          Bedrock Titan V2 (default), 1024-dim, SHA cache, retry-after hardening
  → contradiction pass   top-8 fused neighbors → GPT-4o Mini:
                           consistent → store
                           duplicates → reject
                           supersedes → chain + t_invalid (any similarity)
                           contradicts → store BOTH, conflict_group_id, demote to warning
  → store.ts             stored_by, project, t_valid=now(), auto-supersede @0.88
```
*In plain English: read the session, decide what's worth remembering, check it against what's already known (agree / duplicate / replaces / conflicts), then store with full history preserved.*

## 6. READ PIPELINE

```
trace_load_context / trace_query
  → query rewrite (GPT-4o Mini, project vocabulary glossary, cached)
  → ARM 1 vector(original) ─┐
    ARM 2 vector(rewritten) ├─ RRF fusion k=60 → filters (superseded, t_invalid,
    ARM 3 FTS(both)        ─┤                    failed-probe demotion [O8])
    ARM 4 graph BFS [O7]   ─┘
  → Format D injection (format.ts):
      🚫 DEAD ENDS first, "WALLS — do not repeat", WHY line, 🔓 UNLOCK paired
      ✅ DECISIONS → 📍 SITUATION → ⚠️ CONFLICTS as warnings
      ≤900 tokens · 30-min cooldown · stable cache-safe prefix
```
**Arm blind-spots:** vector misses exact terms; FTS misses paraphrases; rewrite bridges vocabulary but can hallucinate; graph catches "code locality" relevance no text query sees. RRF needs only ranks, no score normalization.

*In plain English: four different search strategies run at once and vote; memories several strategies agree on rise to the top. Then the results are formatted so warnings are impossible to skim past — and every warning comes with its known fix.*

## 7. CODE GRAPH SUBSYSTEM (O7)

```
repo → tree-sitter parse → call graph (nodes: files/symbols; edges: calls/imports)
     → extraction emits anchors → memories pinned to nodes
     → session touches files → BFS k hops ("blast radius") → RRF arm 4
     → file-watcher daemon → anchor symbol changed → memory marked STALE
     → CI GitHub Action → PR touches dead-end/stale node → PR comment
```
Strict order; each step dogfoods on Stiled before the next. Spike status: step 1 authorized as bounded local-only build (see O7).

## 8. SELF-VERIFYING CONSTRAINTS (O8)

```
dead_end + probe + constraint_class
  → background runner (Bedrock) re-runs probes on schedule
  → pass: stays WALL · fail: demote to WARNING + evidence
  → capability-class: auto-flag retest on model upgrade · environmental: persists
```

---

## 9. DATA MODEL

```sql
memories (
  id uuid PK, project text, type text, content text,
  embedding vector(1024), fts tsvector, stored_by text, created_at timestamptz,
  -- truth maintenance (LIVE)
  supersedes uuid NULL, conflict_group_id uuid NULL,
  confidence float DEFAULT 1.0,
  t_valid timestamptz DEFAULT now(), t_invalid timestamptz NULL,
  -- code graph (O7)
  anchors jsonb, stale boolean DEFAULT false,
  -- self-verification (O8)
  probe text NULL, probe_status text DEFAULT 'unprobed',
  probe_last_run timestamptz NULL, constraint_class text NULL, model_version text NULL,
  -- commons-ready (parked; no paths, no org identifiers)
  commons_form jsonb NULL
)
checkpoints ( session_id, last_message_id, updated_at )
code_graph_nodes ( id, project, file_path, symbol, kind )   -- O7
code_graph_edges ( from_node, to_node, kind )               -- O7
```

**Threshold registry (closed — Invariant #2):**
| Name | Value | Used by |
|---|---|---|
| vector candidate filter | 0.20 | arms 1–2 (permissive; RRF ranks) |
| supersede/dedup | 0.88 | store.ts |
| RRF k | 60 | fusion |
| contradiction neighbors | 8 | write-time pass |
| injection budget | 900 tokens | format.ts |
| injection cooldown | 30 min | format.ts |

---

## 10. REFERENCE DESIGNS & COMPETITIVE MAP (prior art — useful, not binding)

**Lessons adopted from competitors:** ReasonBlocks (caps/cooldowns/cache-safe blocks, A/B harness idea), MemPalace (token budget), agentmemory (multi-strategy RRF — matched; their graph is memory-to-memory, ours is memory-to-code), Hindsight/Zep (bi-temporal — adopted), Factory (agent self-flags memories mid-work — future write path).

| Player | Threat | One-line read |
|---|---|---|
| Claude Code native memory | EXISTENTIAL for personal-memory positioning | Free auto-memory + "Dreaming"; do not compete on recall |
| claude-mem / MemPalace / agentmemory (OSS) | HIGH on friction & retrieval parity | Match install UX + retrieval; beat above it |
| Supermemory / Mem0 / Zep / Letta | MED-LOW | Conversational memory APIs; different axis |
| Hindsight | MEDIUM | Benchmark leader; ~27K tokens/retrieval — wrong for hot path |
| ReasonBlocks | LOW on our turf | Runtime steering dead on Claude Code |
| Factory.ai | LOW direct | Platform play; memory is their side dish |
| Devin / Cursor BG / Copilot Agent / OpenHands | **CUSTOMERS** | Headless agents = judgment leak = our buyer |

**Strategy:** match the convergent core adequately; pour everything else into the moat stack (thinking blocks, enforced dead ends + unlocks, truth maintenance, memory-to-code graph, self-verification, provenance, commons). Do NOT attempt "everything they do but better."

---

## 11. PROGRESS LOG

| Date | Shipped | Result |
|---|---|---|
| May 2026 | SQLite → Supabase (pgvector, FTS, RLS); team attribution | 6 MCP tools live; multi-user verified |
| Jun 9 | P0.2: 3-arm RRF + query rewrite (project vocab) | Vocabulary-mismatch bug fixed |
| Jun 9 | P0.4: hygiene; deletion incident + full restore | NEVER DELETE invariant (§12 incident) |
| Jun 9 | Voyage hardening: retry-after, SHA embed cache | Rate limits handled |
| Jun 9 | **P1.1: contradiction detection live** + golden set | **86.7% acc, 100% contradiction recall** |
| Jun 9 | DECISIONS.md: 13 ADRs + flow diagrams | Living record |
| Jun 10 | **O1: canonical bench** (all arms, 0 degraded) | Cold 1/5 vs warm 3/5; traps 3→1; warm faster despite +84% tokens |
| Jun 10 | **O3: Format D + unlock pairing** (format.ts) | **Warm 3/5 → 5/5 project-specific**; salience was the bottleneck; walls need doors; answer keys are bi-temporal |
| Jun 10 | CONTEXT v4: merged plan, plain-language rule, Stiled-only scope | This doc |
| Jun 11 | **Provider audit + Bedrock LLM migration** | extraction/bench now on Bedrock Sonnet 4.5 (us-east-2); ANTHROPIC_API_KEY no longer needed for production; init.ts defused (hardcoded creds removed → trace.env); golden set 86.7% unchanged, bench warm 5/5 unchanged |
| Jun 11 | Doc quarantine: "GPT-4o Mini extraction" was never real | §5 corrected; CONTEXT.md §2 corrected; dead_end stored |

**Next:** O2 (Stiled-simplified init) → O5 (ship to Stiled) → O4/O6 → O7 full chain. O7 step-1 spike authorized in parallel as bounded local-only build.

## 12. THE DELETION INCIDENT (canonical lesson, June 9)

During data hygiene, 8 memories were hard-deleted to "clean up contradictions." One (mem_afbab2a1, "0.88 alone is insufficient for dedup") was a TRUE dead_end — the rationale for the contradiction detector itself — misjudged as a contradiction. All 8 restored; 7 properly superseded; afbab2a1 kept active and is now the golden set's hard case (must classify CONSISTENT with the 0.88 standardization). Lessons encoded as Invariant #1 (never delete), flag-and-demote design, and §3 generally. The bench caught trace serving poisoned context within 5 tasks — the eval infrastructure is load-bearing.

*In plain English: we once deleted "contradictory" memories to clean up. One of them was actually true and important. Now nothing is ever deleted — old or conflicting memories are flagged and retired with history intact, and a permanent test makes sure the system never repeats this mistake.*
