# TRACE — Canonical Context & Idea Repository

> This file is the single source of truth for what Trace is, why it exists, and where it's going.
> It is BOTH a build context for the coding agent AND a permanent repository of ideas.
> Nothing in here is deleted because it isn't buildable yet. Ideas are kept and tagged, not trimmed.
>
> Save this as both `AGENTS.md` (Codex) and `CLAUDE.md` (Claude Code), kept identical.
> The doc is written agent-neutral on purpose — divergent copies are what caused past find-replace bugs.

## Legend

- **[NOW]** — building this week, or already shipped. The agent should act on these.
- **[NEXT]** — soon, after the first proof lands.
- **[VISION]** — the real ceiling. Kept on purpose. Do not build yet; do not forget.
- **[RESEARCH]** — outside work (papers, competitors) that informs design.
- **[COMPETITIVE]** — landscape notes.
- **[SUPERSEDED]** — replaced by a later decision; kept for provenance.

> Note: the original instruction was "keep this file short." That is now superseded. This is the
> canonical idea repository. The buildable subset is tagged **[NOW]** — the agent reads those first.

---

## Operating model [NOW]

This doc is built and maintained by a small team of roles:

- **Scribe** — the only role that edits this file. Keeps it current, moves ideas between [NOW]/[NEXT]/[VISION], and logs every decision in the Decision Log below.
- **Builder** — implements [NOW] items only.
- **Skeptic** — attacks claims and watches for kill criteria. Fires at checkpoints, not constantly.
- **Scout** — feeds the Skeptic specific facts about what competitors/papers actually do and *where they stop*.
- **Evaluator** — owns the benchmark; settles Builder-vs-Skeptic disputes with numbers.
- **Decider (Apoorv)** — the human. Makes the call when roles conflict. Not automated.

This is Trace's own loop applied to building Trace: capture the reasoning, challenge it, catch when the build drifts from it.

---

## Decision log

The canonical ADR log (ADR-001 through ADR-013) lives in [`docs/DECISIONS.md`](./docs/DECISIONS.md). All new architectural decisions go there. Do not duplicate ADR content here.

---

## How the coding agent should use this file [NOW]

This is the canonical operating context for building Trace.

When uncertain, follow this order:

1. Strengthen the core loop that proves the thesis: capture a lesson, catch when it's about to be repeated, prove it beats a static rules file.
2. Prefer concrete repo behavior over abstract platform ideas.
3. Reduce context loss and stop repeated mistakes.
4. Preserve **why** decisions exist — the "why" is the load-bearing data, not the symptom.
5. Keep the data model domain-agnostic, but build and prove catch-and-surface in code first.
6. Do not build broad enterprise infrastructure before the core loop is trusted.

---

## Trace in one sentence

**Working definition [NOW]:**
Trace is the layer that remembers your team's hard-won lessons and catches you — or the AI — before you repeat them, surfacing the stored fix so a human can apply it.

Code is the first domain Trace proves this in, because code is the one place today where the full loop can be closed and measured. **It is the wedge, not the ceiling.**

**Team pitch:** "Claude Code remembers your sessions. Trace remembers what your TEAM's agents learned the hard way — verifies it's still true — and catches you before you repeat a known mistake."

**Original definition [SUPERSEDED — kept for provenance]:**
"Trace is the institutional-knowledge layer that captures how a team works and why, then enforces that knowledge wherever an agent acts. Memory is the input. Enforcement is the product." This framing implied autonomous repair; the corrected framing is above. "Enforcement" in this doc now means catch-and-flag, not auto-fix.

**Engineering-domain framing (kept, still valid):**
Trace is the engineering memory and reinforcement layer for AI-assisted software teams. It captures what a team learns — decisions, mistakes, incidents, rules, handoffs, agent runs, and production context — then turns that memory into usable context and guardrails that catch humans and coding agents before they repeat a known mistake.

---

## What Trace is — and is not [NOW]

Trace is a **tool**, not an agent and not a black box. It sits alongside the coding agent (Codex, Cursor, Claude Code, Copilot) and the humans on the team. It feeds them the team's accumulated judgment, then catches when the output is about to repeat a known mistake — surfacing the stored lesson so a human applies the fix.

- Not a code reviewer. "Reviewer" undersells it and is the wrong frame. Catching a known mistake on a diff is one step of a longer loop.
- Not a static rules file. A static file cannot scope, catch, or learn.
- Not generic memory. Generic memory stores and retrieves. Trace stores, retrieves, **and catches repeat mistakes before they ship**.
- Not an observability/telemetry tool (see "Trace vs observability").
- Not a personal-memory tool. Claude Code now has free built-in memory; the market for personal session recall is commoditizing. Trace's differentiation is team-scoped, truth-maintained, provenance-backed judgment — not individual recall.
- **Not an auto-fixer.** Trace surfaces the stored lesson and the stored fix so a human can apply it. It does not autonomously patch code.

**Shape: horizontal vision, vertical wedge.**
- Horizontal in what it can hold: any domain where an agent acts and can get something wrong.
- Vertical in how hard it catches: deterministic checks can block outright; semantic checks flag for human review. The catch loop goes deepest in code first, because code has diffs, deterministic checks, and tests to measure against.

---

## Core problem [NOW]

Software teams lose engineering knowledge.

Critical know-how is scattered across:

- people's heads
- KT calls
- Slack threads
- PR comments
- incidents
- docs
- Linear/Jira tickets
- Claude / Codex / Cursor sessions
- deployment notes
- code review feedback

AI makes this worse because agents are often stateless. They generate code fast, but they do not inherit the codebase's history, standards, failed attempts, deployment constraints, or team judgment. Long sessions degrade after compaction precisely because the model throws away the "why" threads first — they read like old chatter.

**The judgment leak [CONTEXT.md framing, NOW]:** Headless agents (Devin, Cursor Background Agents, Copilot Coding Agent, OpenHands) are stateless and ephemeral — lessons learned through failure vanish at session end, so parallel agents repeat the same dead ends, silently burning token budget with nobody watching. Those teams are Trace's sharpest customers.

Trace exists because engineering work should compound instead of reset.

### Canonical real example (keep this — it's the clearest proof the problem is real)

A teammate posts a full engineering audit into an iMessage/Slack thread, tied to a ticket: a vendor's bot-detection returns empty shell pages to headless browsers, images load via JS so the first HTML is blank, and a failed scrape silently ships recommendations with no image — including the exact file and line numbers of the fallback handler. In two weeks nobody can find that message. The next person hits the same wall and re-investigates from scratch. That is knowledge loss happening live, in a chat app. Trace is the place that audit should have lived — structured, scoped, and surfaced the next time anyone touched that part of the code.

---

## What Trace solves first [NOW]

1. Knowledge loss across people, sessions, and time.
2. Repeated mistakes caused by agents and humans missing project-specific context.

Handoffs, deployment continuity, and safer agent swarms are downstream results of solving those two.

Do not frame Trace as: only a PR reviewer, only a static rules file, or generic memory with no consequences. **Trace is memory that catches.**

---

## Trace vs observability — proactive, not diagnostic [NOW positioning]

Observability tools (Sentry, PostHog, and similar) are **reactive and diagnostic**. They capture what broke — error, stack trace, session — and help you look backward to find the cause. Modern versions add root-cause analysis and pattern grouping, but they still live in "what happened and why."

Trace is **proactive and prescriptive**. It does not stop at "this broke on line 529." It stores the lesson and the reason, then surfaces it the next time anyone is about to repeat the same mistake — so a human can apply the known fix before it ships.

- Observability answers: *why did this error happen?*
- Trace answers: *how do we make sure this exact mistake never happens again?*

Trace produces structured, institutional event data (what happened, why, where, who, when) — so it is telemetry-like — but it is **forward-facing telemetry**: every captured event can become a scoped lesson that gets surfaced at the moment it's relevant. Observability is a log. Trace is a feedback loop. They are complementary: observability catches runtime failures in production; Trace catches known-mistake patterns before they ship.

---

## What is worth remembering — the "why" is the asset [NOW principle]

A solved problem has three parts:

- **Symptom** — "images were missing." Nearly worthless to store; no action follows.
- **Fix** — "added a curl-first fallback." Dangerous to store alone; without the reason it looks like arbitrary complexity that someone (or an agent) will "clean up" and re-break.
- **Reason** — "the vendor blocks headless browsers, so the asset only exists after JS runs." The load-bearing part. It tells an agent "this strange code is on purpose, leave it alone," and it is the only part reusable on another project.

A lesson earns a place in Trace if it is one of:

- a fix that looks wrong but is right
- a dead end someone will likely retry
- a constraint from outside the code (vendor, customer, platform)
- a mistake that has already happened more than once

Skip one-off, cleanly-fixed errors. Storing noise pollutes retrieval and recreates the context-loss problem Trace exists to solve.

---

## Product package

**V1 package [NOW — shipped as MCP memory server]:**
- MCP server with 6 tools: `trace_load_context`, `trace_query`, `trace_store`, `trace_process`, `trace_import`, `trace_status`
- Supabase Postgres store (pgvector + tsvector + GIN indexes, RLS project isolation)
- Bedrock Titan V2 embeddings (1024-dim, SHA cache, retry-after hardening)
- 3-arm RRF retrieval (vector original, vector rewritten with project vocabulary, full-text search)
- Contradiction detection at write time (86.7% accuracy, 100% contradiction recall on golden set)
- Format D injection: dead ends (WALLS) with unlocks first, then decisions, situation, conflicts-as-warnings
- ≤900-token injection budget, 30-min cooldown, stable prompt-cache-safe prefix
- Multi-user attribution via TRACE_USER + stored_by; project isolation via RLS
- CLI (`trace init`, memory/decision/rule CRUD — see CLI section for full command set)
- Session readers (Claude Code JSONL incl. thinking blocks, Codex)

**Also built, status varies [NOW/NEXT]:**
- Benchmark harness (bench v2: 5 tasks × 3 reps + 3 negative controls, LLM judge, golden set)
- Next.js dashboard
- Supabase cloud sync
- Code graph package (O7 spike)
- Hooks integration
- Starter packs

**Later package [NEXT / VISION]:**
- Trace Cloud for shared team/org knowledge (Stiled is first external team)
- GitHub/CI integrations
- Slack/Linear/Jira/GitHub ingestion
- Deployment and handoff briefs
- Team dashboard
- API for agents and internal tools
- Enterprise/VPC deployment
- Agent swarm runtime with humans in the loop

The wedge is local. The business is shared team knowledge. The company is the control plane for AI-assisted work.

---

## First user [NOW]

- Current ship target: **Stiled only** (external beta gated on O5)
- Lev/Githired parked after Stiled validates
- Startup or pilot company with ~10–100 engineers/users
- AI-heavy founder or small engineering team
- Team using Claude Code, Cursor, Codex, Copilot, or similar agents
- Team with repeated KT, review, deployment, or agent-context problems

---

## Core Trace objects [NOW + schema notes]

See [`docs/schema.md`](./docs/schema.md) for the full column-level schema contract.

**Memory types (live, in use):** `decision`, `dead_end`, `state`, `next_step`, `blocker`, `implementation`

> **State note (2026-06-21):** the rules engine below is BUILT in the **CLI surface** (`packages/cli/`: 24 wired commands incl. `rule add/list/view`, `review`, `rules relevant`, `gen`, `packs`, `repair`, `learn`). It is NOT yet first-class in the **MCP server** (mcp-server is still memory-only; `trace_rules_relevant` shells out to the CLI). So "[CLI BUILT]" = shipped in the CLI; "[NEXT — MCP]" = not yet a server-side surface. The remaining gap is proof + tests, not implementation.

Trace owns these objects:
- Memory [NOW — primary live object; typed: decision/dead_end/state/next_step/blocker/implementation]
- Decision [NOW — as a memory type]
- Rule [CLI BUILT — `trace rule add/list/view`; schema in docs/schema.md. NEXT — MCP: rule-as-primary injection surface server-side]
- Rule scope [CLI BUILT — glob scope matching in diff/scope-matcher.ts]
- Diff [CLI BUILT — diff/parser.ts parses git diff; `trace review` runs checks against it]
- Violation [CLI BUILT — deterministic checks + persisted violations; semantic checks PARTIAL (on OpenAI, not the model.ts seam)]
- Feedback signal [NOW — stored via trace_record_feedback]
- Agent run [NOW — sessions captured via trace_process]

Retired object names: "Repair attempt" — removed. Trace does not perform autonomous repair. The stored lesson (including the known fix) is surfaced; a human applies it. This object is kept in docs/schema.md as `trace_repair_attempts` for historical provenance of what was tried.

Parked objects — define the schema, don't build the workflows yet **[NEXT]**: Handoff, Deployment/risk brief.

**Domain-agnostic design constraint [NOW]:** every Rule and Memory is typed by **domain** and carries an optional **catch mode**. Code lessons get a real check (deterministic or semantic). Lessons in domains where output is not yet programmatically checkable are captured and injected as context with catch mode `none`. Same object, same store, same interface — so widening to new domains later does not require a rebuild.

---

## Core loop

**Built surface [NOW — injection]:**
1. **Capture**: a decision, mistake, correction, review comment, incident, or agent run happens.
2. **Store the lesson with its WHY**: Trace turns it into a typed memory — keeping the reason, not just the fix. Contradiction pass at write time; append-only; never deleted.
3. **Scope**: attach to files, services, risk areas, change types, repos, or domains.
4. **Retrieve**: surface only the relevant lessons (3-arm RRF — see retrieval strategy).
5. **Inject**: feed the relevant memories to the agent before it writes, formatted so dead ends are impossible to miss (Format D).
6. **Learn**: record whether the injected lesson was useful, stale, or ignored (feedback signal).

**Catch-on-diff surface [CLI BUILT via `trace review`; NEXT — MCP server surface + proof it beats static]:**
7. **Catch**: when the agent's diff is done, check it against stored lessons to detect when a known mistake is about to ship.
8. **Surface**: show the caught violation with provenance — what the stored lesson says, where it came from, why it matters. A human decides whether to apply the fix.
9. **Learn**: record whether the catch was a real hit or a false positive.

The product is not a comment. The product is this loop.

**What Trace does NOT do:** Trace does not autonomously fix, patch, or correct code. It catches and surfaces the stored lesson (including the known fix). A human applies the fix.

---

## Product thesis [NOW]

Trace makes humans and agents inherit the team's accumulated judgment.

Generic models know general patterns. They do not know: this team's auth pattern, this repo's fragile APIs, this migration plan, this customer's integration constraint, this team's banned shortcuts, this service's production risks, which previous attempt failed and why, which rules apply to the touched files, what the handoff/deployment owner needs to know.

Trace supplies that missing state, then catches the moment it's about to be violated — surfacing the stored lesson so a human applies the fix.

**Why "memory" alone is not sufficient [NOW]:** Claude Code now has free built-in memory; claude-mem, MemPalace, and agentmemory are free open source; Supermemory/Mem0/Zep sell memory APIs. Trace's differentiation is three things nobody else has:
1. **Truth maintenance** — every new memory checked against existing ones at write time (live: 86.7% accuracy, 100% contradiction recall). Conflicts flagged and shown as warnings — never silently served, never deleted.
2. **Caught dead ends** — a dead end one developer's agent discovers becomes a wall for every teammate's agent, paired with its unlock. The wall is surfaced; a human decides whether to proceed.
3. **Provenance** — append-only store; what an agent knew, tried, rejected, and why, preserved at the moment of writing. Cannot be backfilled.

---

## Retrieval and review strategy — hybrid retrieval [NOW core, NEXT hardening]

No single retrieval method is sufficient; each has a different blind spot. Trace uses **hybrid retrieval** — multiple retrievers run together, and their agreement is the confidence signal.

### Retrievers (as built — June 2026)

- **Arm 1 — Semantic (original query)**: pgvector cosine on Bedrock Titan V2 embeddings. Meaning-aware; weak on exact terms.
- **Arm 2 — Semantic (rewritten query)**: GPT-4o Mini expands the query using a project-specific vocabulary glossary, then re-embeds. Bridges vocabulary gaps between query and corpus.
- **Arm 3 — Full-text search (FTS)**: tsvector websearch on original + rewritten query. Fast, exact. Catches exact terms, error codes, function names, constants.
- **Arm 4 — Code graph BFS [O7, not yet built]**: blast-radius traversal from touched files/symbols. Catches "code locality" relevance no text query sees.

**Arm blind-spots:** vector misses exact terms; FTS misses paraphrases; rewrite bridges vocabulary but can hallucinate; graph catches structural relevance. RRF needs only ranks, not score normalization.

Merge with **Reciprocal Rank Fusion (RRF, k=60)**: combine ranked lists without hand-tuned weights. Memories flagged by multiple retrievers rank highest.

### Threshold registry (closed — Invariant #2)

| Name | Value | Used by |
|---|---|---|
| vector candidate filter | 0.20 | Arms 1–2 (permissive; RRF ranks) |
| supersede/dedup | 0.88 | store.ts auto-supersede |
| RRF k | 60 | fusion |
| contradiction neighbors | 8 | write-time pass |
| injection budget | 900 tokens | format.ts |
| injection cooldown | 30 min | format.ts |

Changes to any threshold require updating this table in the same commit.

### Injection format (Format D) [NOW]

After retrieval and fusion:
1. 🚫 **WALLS (dead ends) first** — "do not repeat," WHY line, 🔓 UNLOCK paired if it exists
2. ✅ **DECISIONS** — active decisions with provenance
3. 📍 **SITUATION** — current state memories
4. ⚠️ **CONFLICTS as warnings** — conflicted memories shown as warnings, never hard constraints

≤900-token budget (measured 420–593 actual in practice). 30-min cooldown. Stable prompt-cache-safe prefix.

**Diff-catch process [NEXT — CLI `trace review` exists; not the MCP product surface yet]:** always scope first; do not run every rule against every diff; deterministic checks before semantic; structured output with file/line/evidence/rationale/stored-fix; surface to human; record feedback. When this surface ships as MCP, it uses the same RRF retrieval above.

---

## Rule model [CLI BUILT — full rule CRUD, scope, checks, generators shipped in packages/cli/; NEXT — MCP server surface + proof vs static AGENTS.md]

A rule includes: id, title, statement, domain, category, severity, enforcement mode, scope, rationale/why, source (provenance), good example, bad example, active status, version.

- Categories: security, architecture, maintainability, correctness, institutional_knowledge, agent_behavior, deployment, handoff.
- Severities: info, warn, block, require_approval, audit_only.
- Check types: deterministic, semantic, hybrid, manual.
- Enforcement modes: block, warn, inject_only, none.

### Example rule

```yaml
id: rule_no_localstorage_tokens
title: Do not store auth tokens in localStorage
domain: code
category: security
statement: Auth tokens must not be stored in localStorage or sessionStorage. Use the project's secure httpOnly cookie flow.
scope_glob:
  - apps/web/**
severity: block
enforcement_mode: block
check_type: hybrid
deterministic_check:
  type: regex
  pattern: "localStorage\\.setItem\\((['\"])(token|authToken|accessToken|refreshToken)"
rationale: localStorage tokens are vulnerable to XSS token theft. This project uses server-set httpOnly cookies.
source:
  type: decision
  ref: auth-architecture-001
good_example: auth/session.ts sets cookies server-side.
bad_example: localStorage.setItem("token", accessToken)
active: true
```

---

## Memory model [NOW — primary object in built system]

A memory captures: what happened; **why it matters (required — this is the asset)**; where it applies; who/what created it; source link or run id; confidence; whether it should become a rule; scope level (repo-specific, team-specific, or org-wide).

Memory types (live): `decision`, `dead_end`, `state`, `next_step`, `blocker`, `implementation`

Full schema (column-level): see [`docs/schema.md`](./docs/schema.md).

> The scope-level field (repo / team / org) is the seed of the multi-repo design below. Keep it; don't act on it in the MVP.

---

## Write pipeline [NOW — as built]

```
Session ends (or trace_process / manual trace_store)
  → process-session.ts   JSONL read (incl. thinking blocks), checkpoints, chunking
  → extraction.ts        Claude Sonnet 4.5 via Bedrock (us-east-2) → typed memories
                         (+ anchors when inferable [O7]; + probe & constraint_class
                          for dead_ends [O8])
  → embedder.ts          Bedrock Titan V2 (default), 1024-dim, SHA cache, retry-after hardening
  → contradiction pass   top-8 fused neighbors → GPT-4o Mini:
                           consistent → store
                           duplicates → reject (don't store)
                           supersedes → chain + t_invalid
                           contradicts → store BOTH, conflict_group_id, demote to warning
  → store.ts             stored_by, project, t_valid=now(), auto-supersede @0.88
```

**Costs:** ~$0.001/store, ~$0.0002/retrieval.

---

## Invariants [NOW — non-negotiable; override any plan or instinct]

1. **NEVER DELETE from the memories table.** Flag-and-demote contradictions; supersede obsolete entries (supersedes + t_invalid). Deletion destroys provenance, which is the product. Sole exception: test fixtures, with explicit sign-off from Apoorv.
2. **Threshold registry is closed.** Sanctioned values only (see table above). Changes require updating this doc in the same commit.
3. **Every retrieval/classification/format change runs its eval before merge** (golden set and/or bench). This is how self-poisoning was caught. No exceptions.
4. **Secrets are env-only**, never committed; `.env.example` current.
5. **Conflicted memories are never injected as hard constraints** — demoted to warnings showing both sides.
6. **Dead ends are injected WITH their unlocks** when a resolution exists in the store. A wall without its door causes hedging (measured June 10, 2026).
7. **Bench answer keys are bi-temporal:** review them whenever a major decision lands — the store evolves, evals must not freeze.
8. **Phase gates:** no external user (incl. Stiled teammates) writes to the DB unless the golden set is passing AND keys are verified rotated.
9. **Dogfood:** dead ends hit during development get trace_store'd; planning sessions get trace_process'd.

---

## Handoff model [NEXT]

A handoff should answer: what changed; why; what files/services are affected; what risks exist; what decisions were made; what tests were run; what remains uncertain; what production/deployment should know; what rollback path exists; what the next human or agent should do.

Trace should make KT persistent instead of a 40-minute lossy meeting.

---

## Generated agent instructions [NOW]

Trace can generate: `AGENTS.md`, `CLAUDE.md`, `.cursor/rules/trace-generated.mdc`, prompt blocks, MCP responses.

Generated files are **outputs**, not source of truth. The Trace DB is the source of truth. Each generated file must say:

```text
This file is generated by Trace. Do not edit manually. Edit Trace memories/rules instead.
```

---

## Trust model [NOW]

Trace must always show: what it remembered; why it surfaced this rule; where the source came from; whether the rule is active; whether it was useful before; who approved or overrode it; how to edit or disable it. Never a black box.

---

## Human role [NOW]

Trace does not replace senior engineers.

Humans: architect, approve important decisions, review risky changes, handle exceptions, provide final judgment.
Trace: preserve knowledge, retrieve context, catch repeat mistakes before they ship, surface stored lessons, support continuity.

Future agent swarms operate inside Trace's knowledge and guardrail system, with humans as architects, reviewers, approvers, and escalation points.

---

## Status [NOW — verified facts only; quarantined numbers listed separately]

**Store:** 452+ memories, all embedded (Bedrock Titan V2, 1024-dim), proper supersedes chains, bi-temporal columns live (t_valid/t_invalid), conflict flagging live (as of June 10, 2026).

**Write path:** Claude Code JSONL (incl. thinking blocks) → Claude Sonnet 4.5 extraction (Bedrock, us-east-2) → Bedrock Titan V2 embed → contradiction pass → Supabase.

**Read path:** 3-arm RRF → Format D injection → ≤900-token budget. Arm 4 (graph) not built — see O7.

**6 MCP tools:** trace_load_context · trace_query · trace_store · trace_process · trace_import · trace_status.

**Eval assets (permanent; rerun on any prompt/model/threshold change):**
- **Golden set** (truth maintenance): 30 hand-labeled pairs → 86.7% accuracy, 100% contradiction recall, 0 dangerous confusions. `npm run golden`
- **Cold/warm bench v2** (retrieval + injection quality): 5 positive tasks + 3 negative controls, k=3 reps, LLM judge. `npm run bench`
- **Extraction eval**: recall/precision/type-accuracy. `npm run extraction-eval` — awaiting Apoorv's labels on 5 sessions.
- **Quick check** (CI-ready, 1 rep): `npm run evals`
- **Full eval** (pre-merge to main, 5 reps): `npm run evals:full`

**Bench history:**
| Stage | Warm project-specific | What changed |
|---|---|---|
| Flat injection (O1) | 3/5 | Retrieval healthy; bottleneck = injection salience |
| Format D (O3) | 4/5 | Dead-end prominence fixed embedding-failure |
| + Unlock pairing (O3) | **5/5** | Wall-with-door fixed dedup hedging |
| v2 first run (Jun 13) | warm 12/15, cold 4/15 P-S | 5 tasks × 3 reps + 3 neg controls |
| v2 final (Jun 13) | **warm 15/15, cold 1/15 P-S** | Leaky tasks replaced; cold 1/15 is judge noise; neg 0/9 hallucinated |

Note: neg-graphql judge fix (Jun 13) means pre-fix numbers are not strictly comparable. Re-baseline from v2 final forward.

**Accretion rule:** every production classification mistake or retrieval failure becomes a permanent eval case.

**Costs:** ~$0.001/store, ~$0.0002/retrieval.

### Progress log

| Date | Shipped | Result |
|---|---|---|
| May 2026 | SQLite → Supabase (pgvector, FTS, RLS); team attribution | 6 MCP tools live; multi-user verified |
| Jun 9 | 3-arm RRF + query rewrite (project vocab) | Vocabulary-mismatch bug fixed |
| Jun 9 | Data hygiene deletion incident + full restore | NEVER DELETE invariant established |
| Jun 9 | Voyage hardening: retry-after, SHA embed cache | Rate limits handled |
| Jun 9 | **Contradiction detection live** + golden set | **86.7% acc, 100% contradiction recall** |
| Jun 9 | DECISIONS.md: 13 ADRs + flow diagrams | Living record |
| Jun 10 | **O1: canonical bench** | Cold 1/5 vs warm 3/5; traps 3→1; warm faster despite +84% tokens |
| Jun 10 | **O3: Format D + unlock pairing** | **Warm 3/5 → 5/5 project-specific** |
| Jun 11 | Bedrock migration | extraction/bench on Bedrock Sonnet 4.5; ANTHROPIC_API_KEY no longer needed; golden set 86.7% unchanged, bench warm 5/5 unchanged |
| Jun 11 | Doc quarantine: "GPT-4o Mini extraction" was never real | dead_end stored; §2 corrected |

### Quarantined numbers — never cite, never store

- Legacy claims: "100% accuracy lift / 52% token reduction / 24% latency reduction" — unreproduced.
- June 10 research report projections: "$40–80/mo per dev," "55–60% token reduction," "9.5x," "P95 300ms," "99.2% efficiency" — fabricated/circular. Only the verified numbers above are citable.
- "GPT-4o Mini extraction migration (~20x cheaper, eval-validated)" — never happened. No code, no branch, no eval script ever existed. Doc drift from conflating the contradiction-pass model (GPT-4o Mini) with the extraction model (Claude Sonnet 4.5). Discovered June 11 audit.

### The deletion incident (canonical lesson, June 9, 2026)

During data hygiene, 8 memories were hard-deleted to "clean up contradictions." One (`mem_afbab2a1`, "0.88 alone is insufficient for dedup") was a TRUE dead_end — the rationale for the contradiction detector itself — misjudged as a contradiction. All 8 restored; 7 properly superseded; `mem_afbab2a1` kept active and is now the golden set's hard case (must classify CONSISTENT with the 0.88 standardization). The bench caught Trace serving poisoned context within 5 tasks — the eval infrastructure is load-bearing.

---

## Objectives [NOW — current priority order]

### ✅ O1 — Canonical bench run (DONE June 10)
Cold 1/5 vs warm 3/5 project-specific on flat injection; traps 3→1; zero degraded. Key finding: bottleneck moved from retrieval to injection salience.

### ✅ O3 — Injection discipline (DONE June 10)
Format D: dead ends first ("WALLS"), unlock pairing, 900-token budget (measured 420–593), 30-min cooldown, stable prefix. Bench: warm 3/5 → **5/5** project-specific.

### O2 — `trace init`, simplified for Stiled [NOW]
**Done when:** A Stiled teammate goes from nothing to first injected memory in under 5 minutes.
**Scope:** shared join code or pre-provisioned config is acceptable — NO invite-code edge-function backend yet. Must: register MCP via `claude mcp add`, set TRACE_USER, connectivity check, detect ~/.claude/projects history and offer import, finish by printing real extracted memories.
**Verify:** timed test on a fresh user account/VM; zero manual config edits.

### O5 — Ship to Stiled (gated on O2 + golden set passing + key rotation verified) [NOW]
**Done when:** ≥2 Stiled developers installed, imported history, and Trace injected at least one memory that changed an agent's behavior in a real session.
**Verify:** their memories in dashboard with correct attribution and RLS isolation; zero conflicts served as hard constraints; one quote/screenshot each.

### O4 — Bench v2 (harder, fully discriminating) [NEXT]
Replace leaky tasks (cold answers from general knowledge). Tasks must be answerable ONLY from the store.
**Verify:** cold 0/5 project-specific on the new set; warm ≥4/5; judge stays strict.

### O6 — Cross-session & staleness A/B (THE company-defining number) [NEXT]
**Re-aimed June 21, 2026.** Original framing measured within-session tokens/turns; log replay (68 sessions, 799 reads) killed that axis — true re-reads are 3% and 90%+ of input is prompt-cache hits, so Claude Code's cache already owns within-session efficiency. O6 no longer chases within-session tokens.

O6 now measures the two things the cache structurally cannot do, both with Trace MCP disabled vs enabled (≥3 tasks):
1. **Cross-session dead-end repetition** — a fresh session starts cache-empty and re-derives lessons learned in a prior session. Count how often the agent re-hits a known, stored dead end with Trace off vs on.
2. **Static-file staleness** — the real Proof 2. Compare a strong, hand-written static `AGENTS.md` against Trace on a task whose key lesson postdates the file's last hand-edit, at a store size where pasting everything into one cached static file is no longer realistic. This is where automatic scoping beats human curation and a static file structurally can't keep up.

The cache owns within-session; Trace owns across-session and across-staleness. Report quality (did it hit the dead end / respect the planted constraint) jointly with cost, not cost alone.
**Do NOT build** the agentic within-session re-read counter (would-be "rung 3") — it measures a 3%-at-0.1× effect.
**Note:** run pre-O7 (arms 1–3), then re-run post-O7 for two proof points.

### O7 — Code graph chain (moat; spike authorized out-of-order) [NEXT]
Parse codebase into call graph → pin memories to nodes → retrieve by code locality → staleness daemon → CI PR comments.
**Spike (bounded):** tree-sitter (TS/JS) parse → local graph (SQLite/JSON, NOT Supabase) → CLI: `trace-graph build|callers|blast|stats`. Acceptance: ≥9/10 hand-checked call relationships correct; known-hard cases documented, not solved. NO changes to retrieval/store/extraction/schema in the spike.

### O8 — Self-verifying constraints (moat; after O7 underway) [NEXT]
dead_ends carry falsification probes + constraint_class (environmental|capability); background runner re-runs probes; failure demotes wall→warning with evidence; capability constraints auto-flag for retest on model upgrade.

### Parked (design-only / later)
- External beta (Lev, Githired) — after Stiled validates
- Compliance/provenance enterprise wedge (SOC 2 CC8.1, ISO 42001, EU AI Act Aug 2026)
- GitHub App capture surface
- Constraint commons (anonymizable `commons_form`)
- Repositioning ship (landing page/deck/README) — use the "judgment leak" language
- Desktop Extensions (.mcpb) distribution
- `trace bench` productization (generalize O1/O6 harness into per-customer proof)

### Rejected (do not resurrect without new evidence)
- x402/crypto micropayments: 2028 problem, zero users today.
- Chasing BEAM/LongMemEval: rewards ~27K-token retrieval calls unusable in a coding hot path.

---

## First proof [NOW — the thing that matters most]

There are two proofs. Both matter. Only Proof 1 is done.

### Proof 1 [DONE] — injection improves retrieval recall

> Trace-injected context causes an agent to give project-specifically correct answers that it gets wrong cold.

**Evidence (as of June 2026):**
- Warm 15/15 project-specific on bench v2 vs 1/15 cold — the gap IS the product
- O1 → Format D → v2 bench history shows the progression (see Status section)
- Truth maintenance: 86.7% accuracy, 100% contradiction recall on 30-pair golden set
- Format D measured at 420–593 tokens in practice (within 900-token budget)
- +84% per-turn token cost measured — honest tradeoff. (Note: net *within-session* cost is no longer Proof 2's question — log replay June 21 showed the prompt cache already owns within-session economics; see Proof 2 finding. Proof 2 now tests cross-session repetition and static-file staleness.)

### Proof 2 [PENDING — not yet built or measured]

> Trace catches project-specific mistakes better than a strong static rules file, and prevents more repeated mistakes than no context at all.

This is the company-defining number. It requires:
- O6: cross-session & staleness A/B (Trace MCP disabled vs enabled, ≥3 real tasks): cross-session dead-end repetition, not within-session tokens (see O6 — re-aimed June 21; the cache owns within-session)
- The comparison-vs-static-markdown benchmark: (1) model alone, (2) model + static markdown instructions, (3) model + Trace injection, (4) model + Trace injection + diff catch — measured on a task whose key lesson postdates the static file's last hand-edit, so staleness is the discriminator

**Status:** no test harness exists for the static-markdown comparison yet. Every external efficiency claim currently rests on "should." Run O6 before citing any efficiency number externally. Ship honestly even if the first number is modest.

**Finding (June 21, 2026 — log replay, 68 real sessions, 799 reads):** the *within-session* token-efficiency framing is dead. True re-reads (same file, same region, no edit between) are 3.0% of reads; 90–92% of input tokens are prompt-cache hits (~0.10× cost). Claude Code's cache already eliminates within-session re-read waste — Trace adds ~nothing there. Re-aim O6 away from within-session tokens toward (a) cross-session dead-end repetition and (b) static-file *staleness*: a strong static AGENTS.md vs Trace on a task whose key lesson postdates the file's last hand-edit, at a store size where pasting everything into one cached file is no longer realistic. The cache owns within-session; Trace owns across-session and across-staleness.

---

## What is actually defensible — the moat [NOW positioning]

The retrieval techniques are **not** the moat. BM25, embeddings, knowledge graphs, file-based hierarchies, RRF — all public research (GraphRAG, ByteRover, PlugMem, classic IR). A competitor can copy a retrieval method from a paper in a weekend. Do not compete on "whose retrieval trick is newest" — that is a treadmill where memory tools leapfrog each other and customers build abstraction layers to swap them out.

The moat is things competitors cannot lift from a paper:

1. **The team's owned institutional knowledge** — the actual accumulated "what broke here and why," proprietary, compounding over time. Every uncaptured session is judgment permanently lost.
2. **The catching layer** — detecting when a known mistake is about to repeat, surfacing the stored lesson so a human can act. The "remembering" half is commoditizing across Supermemory, Mem0, Hermes, GBrain. Almost no one catches repeat mistakes before they ship and surfaces the stored fix.
3. **Truth maintenance** — write-time contradiction detection, append-only provenance, conflict flagging. Nobody else verifies truth; every competitor stores claims and trusts them forever.
4. **Dead ends with unlocks** — a wall without a door causes hedging (measured June 10, 2026). Pairing every dead end with its qualified resolution is a design choice no static tool can replicate.
5. **Memory-to-code graph (O7)** — pinning memories to AST nodes, not just text queries. Structural retrieval catches code-locality relevance no text query sees.
6. **Self-verifying constraints (O8)** — memories that carry falsification probes and auto-demote when the world changes. Nobody has this.

Keep the verb load-bearing in every description. The moment Trace sounds like "store and retrieve knowledge," it becomes interchangeable with the memory crowd.

---

## Competitive landscape [COMPETITIVE]

See CONTEXT.md §10 for the detailed competitive map. Summary:

| Player | Threat | One-line read |
|---|---|---|
| Claude Code native memory | EXISTENTIAL for personal-memory positioning | Free auto-memory + "Dreaming"; do not compete on recall |
| claude-mem / MemPalace / agentmemory (OSS) | HIGH on friction & retrieval parity | Match install UX + retrieval; beat above it |
| Supermemory / Mem0 / Zep / Letta | MED-LOW | Conversational memory APIs; different axis |
| Company Brain (Tom Blomfield / YC) | — | Broad thesis: "executable skills file for AI." Trace is the code vertical plus enforcement step |
| GBrain (Garry Tan) | — | Personal/everything version of same idea |
| Hermes (Nous Research) | — | Full autonomous agent; Hermes is the player, Trace is the referee |
| ReasonBlocks (YC) | LOW on our turf | Runtime steering; closest on rule/runtime-injection side |
| CodeRabbit / Qodo / Greptile / Copilot Code Review | — | PR-review red ocean. Trace is NOT a PR reviewer; avoid this framing |
| Devin / Cursor BG / Copilot Agent / OpenHands | **CUSTOMERS** | Headless agents = judgment leak = our buyer |

**Strategy (CONTEXT.md):** match the convergent core adequately; pour everything into the moat stack (truth maintenance, dead ends + unlocks, memory-to-code graph, self-verification, provenance). Do NOT attempt "everything they do but better."

---

## Research informing design [RESEARCH]

**ByteRover — Agent-Native Memory through LLM-Curated Hierarchical Context** (arXiv 2604.01599). Closest published work to Trace.
- Inverts the memory pipeline: the same LLM that does the task also curates/structures/retrieves knowledge.
- Context Tree: file-based knowledge graph, Domain > Topic > Subtopic > Entry; each entry carries explicit relations, provenance, and an Adaptive Knowledge Lifecycle (importance scoring, maturity tiers, recency decay).
- 5-tier progressive retrieval; resolves most queries sub-100ms without LLM calls.
- Zero external infra — no vector DB, no graph DB, no embedding service — knowledge as human-readable markdown.
- **Where ByteRover stops:** retrieves and structures; does **not** catch repeat mistakes or maintain truth. That gap is Trace's line.

**Lessons adopted from competitors (CONTEXT.md):** ReasonBlocks (caps/cooldowns/cache-safe blocks, A/B harness idea), MemPalace (token budget), agentmemory (multi-strategy RRF), Hindsight/Zep (bi-temporal columns adopted), Factory (agent self-flags memories mid-work — future write path).

**Lineage of "no-vectors / structured" retrieval:** classic keyword search/BM25 (1990s); Microsoft GraphRAG; knowledge-graph memory (Graphiti/Zep, Cognee); knowledge-centric memory (PlugMem, AriGraph); Codebase-Memory (Tree-Sitter code graphs over MCP).

**Learning method (founder note):** the fastest way to understand these is to build the smallest broken version of each on real data — BM25, then embeddings, then a ByteRover-style markdown tree, then a tiny hand-built knowledge graph — one evening each. Feel beats summaries.

---

## Multi-repo and shared knowledge [NEXT design note / VISION end-state]

Going multi-repo is a **sorting problem**, not one big feature. A captured lesson is one of two kinds:

- **Local** — references this repo's exact files/symbols/paths. Stays locked to the repo. Never leaks.
- **Portable** — a general lesson about a technique, vendor, or pattern with no repo-specific paths. Can travel.

Three pieces make it work without repos interfering:

1. **Default to local.** Every rule/memory is born scoped to one repo. That is the isolation.
2. **Scope, not "applies everywhere."** Shared rules carry tags (stack, vendor, change type). A repo only pulls shared rules whose scope matches its own stack.
3. **Promotion path.** When a local lesson is clearly general (no repo-specific refs, seen in more than one place), promote it to a shared layer. That's the "learn from each other" part.

End-state vision: Trace sits **outside** any single codebase, holds knowledge across many repos and teams, keeps them isolated by default, and lets portable lessons flow between them.

---

## The universal layer [VISION]

Trace's ceiling is not code. The same primitive — a captured lesson bound to where it applies, that any agent doing that kind of work inherits — applies anywhere an agent acts and can get it wrong:

- image-generation pipelines (prompt structures, negative prompts, model quirks)
- creative tooling like Blender (modifier order, bake-before-export, node setups that crash renders)
- any MCP-driven workflow with a hard-won right way and an easy wrong way

In these domains today, output usually isn't programmatically checkable, so Trace captures and injects the lesson (catch mode `none`) rather than checking after. When tool outputs in a domain become checkable, those lessons flip from advisory injection to active catching — no rebuild, because the object model is domain-agnostic from day one.

**Universal in what it holds; vertical in how hard it enforces. Proven in code first.**

---

## Vision anchor — human capital → token capital [VISION] [the macro thesis]

**The thesis (Nadella framing):** every company's future in AI depends on whether it can build a **compounding learning loop between human capital and token capital.**

- **Human capital** = people's expertise, judgment, workflows, domain knowledge, decision-making.
- **Token capital** = AI/model usage — prompts, agents, evals, generated code, outputs, and the knowledge captured through AI systems.

**The warning:** if companies only "use AI" as a layer on top of existing workflows, the real gains get captured by the model/infrastructure companies. The analogy is globalization: GDP went up, but many local economies got hollowed out because value was captured by whoever controlled the infrastructure. In the AI version, the company does the work and generates the tokens, but the platform captures the compounding value — unless the company converts its own expertise into a reusable, compounding asset it owns.

**Where Trace fits:** Trace is the infrastructure that helps teams **convert human capital into token capital.** The captured, verified knowledge is an asset the company owns and compounds, not value that leaks to the model provider. The loop (capture → catch → learn) is the human-capital-to-token-capital conversion, running continuously.

This is why the *catching* layer matters at the macro scale: a pure memory/retrieval tool helps the model provider's tokens go further. A layer that catches repeat mistakes — owned by the team, compounding with every lesson stored — keeps the value inside the company. The moat and the macro thesis are the same fact seen from two distances.

**Clean version (for pitches / writing):**

> The future should not be AI replacing human expertise. It should be AI compounding it. Every company has hidden knowledge inside its engineers, workflows, incidents, and code reviews. The companies that win will be the ones that turn that human capital into token capital: reusable, enforceable knowledge that AI agents can use every time work happens. That is the loop I want to help build.

---

## Non-goals for now [NOW]

Do not build before the loop is trusted: full cloud platform, enterprise dashboard, billing, team admin, complex knowledge-graph UI, full GitHub App, full CI product, agent swarm runtime, sandbox execution, compliance suite, automatic org-wide ingestion, public benchmark leaderboard, multi-repo promotion workflows.

(These are **not-yet**, not **never**. Several are [NEXT] or [VISION] above.)

---

## Success criteria [NOW]

Trace is working if: it catches mistakes static instructions miss; it reduces project-specific violations; false positives stay low; users understand why a rule exists; users keep rules after they fire; users run Trace again on the next diff; the "why" survives across sessions and compaction; teams use it for coding, review, handoff, and deployment continuity.

**In numbers (current evidence):** warm 15/15 project-specific on bench v2; 86.7% truth-maintenance accuracy; 100% contradiction recall; +84% per-turn token cost is the honest cost; O6 will prove whether net session cost is lower.

---

## Kill criteria [NOW]

Reframe or stop if: a strong static `AGENTS.md` performs just as well (O4/O6 settle this); Trace mostly produces generic review comments; false positives are too high; users don't care about provenance; users refuse to maintain/approve rules; Trace doesn't improve weak-model constraint adherence; no external team wants to run it after a demo.

---

## MVP commands [NOW — reference]

```bash
trace init
trace memory add
trace decision add
trace rule add
trace rule list
trace rule view <id>
trace gen
trace rules relevant --diff HEAD~1
trace review HEAD~1         # catch known-mistake patterns on a diff [NEXT surface]
trace repair <violation-id>  # surfaces the stored fix for a caught violation; human applies it [NEXT]
trace learn
trace handoff        # [NEXT]
trace deploy-brief   # [NEXT] (may merge into handoff)
trace bench run
```

**MCP tools:** trace_load_context · trace_query · trace_store · trace_process · trace_import · trace_status

---

## Local-first storage [NOW]

```text
.trace/
  trace.db
  config.json
  generated/
  runs/
  handoffs/
  briefs/
  benchmarks/
```

SQLite for local/CLI. Supabase Postgres (pgvector + tsvector + RLS) for shared team memory. Local-first matters because teams won't immediately trust a new tool with proprietary code, traces, incidents, and knowledge.

---

## Next priorities (in order) [NEXT]

1. **O2: Stiled-simplified init.** Until Stiled can onboard unassisted, no external proof exists.
2. **O5: Ship to Stiled** (gated on O2 + golden set passing + key rotation verified).
3. **O4/O6: Harden the benchmark** and run the full-session A/B. Until O6, every efficiency claim is "should," not "measured."
4. **O7 spike: code graph** — authorized as bounded local-only build in parallel.

---

## Seven-day build order [NOW — historical record, completed]

- Day 1: `trace init`, SQLite schema, `.trace/` structure, rule CRUD. ✅
- Day 2: rule compiler, generate agent instruction files. ✅
- Day 3: git diff parser, changed-file detection, scope matching, relevant-rule output. ✅
- Day 4: deterministic checks, regex checks, import-boundary checks, file length/dependency checks. ✅
- Day 5: semantic LLM review, structured JSON output, violation rendering. ✅
- Day 6: surface-stored-fix command (surfaces the known fix for a caught violation; human applies), feedback commands, rule/memory proposal from violation. ✅
- Day 7: minimal benchmark harness, 3–5 realistic tasks, compare static markdown vs Trace. ✅

---

## Product language [NOW]

Use: institutional knowledge, verified team-judgment layer, catches you before you repeat a known mistake, reusable engineering judgment, persistent context, project-specific lessons, handoff continuity, reduce repeated mistakes, preserve why decisions exist, surfaces the stored fix, judgment leak, truth maintenance, dead ends with unlocks, catch-and-surface.

Avoid: "repair," "auto-fix," "autonomously corrects," "perfect code," "replace senior engineers," "just an AI PR reviewer," "AI code reviewer," "just an MCP tool," "generic memory," "quality is never compromised," "blackbox coding platform," "enforcement" as the headline word (it can appear as supporting term meaning catch-and-flag, not auto-fix). Also avoid any of the quarantined numbers listed in the Status section.

---

## Best positioning lines

- Trace is the layer that remembers your team's hard-won lessons and catches you — or the AI — before you repeat them, surfacing the stored fix so a human can apply it.
- Trace captures how your team works and why, then catches it when an agent is about to ignore that.
- Trace turns hard-won lessons into guardrails that catch repeat mistakes before they ship.
- Trace makes every developer and AI agent inherit what the team already learned.
- Trace is where your codebase remembers why it works the way it does.
- Observability tells you what broke. Trace makes sure it never breaks the same way again.
- Universal by design, proven in code first.
- "Claude Code remembers your sessions. Trace remembers what your TEAM's agents learned the hard way — verifies it's still true — and catches you before you repeat it."
- (kept) Trace solves engineering memory loss. / Trace is the operating memory for software teams. / Trace replaces lossy handoffs with persistent engineering context. / Trace is the memory and catch layer for AI-assisted software work.

---

## Final working definition

Trace is the layer that remembers your team's hard-won lessons and catches you — or the AI — before you repeat them, surfacing the stored fix so a human can apply it.

It is horizontal in what it can hold and vertical in how hard it catches — from advisory injection at write time to blocking deterministic checks on diffs — proven first in code.
