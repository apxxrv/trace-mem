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

> Note: the original instruction was "keep this file short." That is now superseded. This is the
> canonical idea repository. The buildable subset is tagged **[NOW]** — the agent reads those first.

## Operating model

This doc is built and maintained by a small team of roles (see `AGENT_TEAM.md`):

- **Scribe** — the only role that edits this file. Keeps it current, moves ideas between [NOW]/[NEXT]/[VISION], and logs every decision in the Decision Log below.
- **Builder** — implements [NOW] items only.
- **Skeptic** — attacks claims and watches for kill criteria. Fires at checkpoints, not constantly.
- **Scout** — feeds the Skeptic specific facts about what competitors/papers actually do and *where they stop*.
- **Evaluator** — owns the benchmark; settles Builder-vs-Skeptic disputes with numbers.
- **Decider (Apoorv)** — the human. Makes the call when roles conflict. Not automated.

This is Trace's own loop applied to building Trace: capture the reasoning, challenge it, enforce the source of truth.

## Decision log

Append-only. Newest at top. The Scribe owns this. Format: `YYYY-MM-DD — decision — why — who raised it`.

- _(none yet — first entry goes here)_

---

## How the coding agent should use this file [NOW]

This is the canonical operating context for building Trace.

When uncertain, follow this order:

1. Strengthen the core loop that proves the thesis: capture a lesson, enforce it, prove it beats a static rules file.
2. Prefer concrete repo behavior over abstract platform ideas.
3. Reduce context loss and stop repeated mistakes.
4. Preserve **why** decisions exist — the "why" is the load-bearing data, not the symptom.
5. Keep the data model domain-agnostic, but build and prove enforcement in code first.
6. Do not build broad enterprise infrastructure before the core loop is trusted.

---

## Trace in one sentence

**Working definition [NOW]:**
Trace is the institutional-knowledge layer that captures how a team works and why, then enforces that knowledge wherever an agent acts.

It does not just remember. It acts on what it remembers — feeding the right rules in before work happens, checking the result, explaining violations, and repairing them. **Memory is the input. Enforcement is the product.**

Code is the first domain Trace proves this in, because code is the one place today where the full loop can be closed and measured. **It is the wedge, not the ceiling.**

**Original definition (kept, still valid as the engineering-domain framing):**
Trace is the engineering memory and reinforcement layer for AI-assisted software teams. It captures what a team learns — decisions, mistakes, incidents, rules, handoffs, agent runs, and production context — then turns that memory into usable context and enforceable guardrails for humans and coding agents.

---

## What Trace is — and is not [NOW]

Trace is a **tool**, not an agent and not a black box. It sits alongside the coding agent (Codex, Cursor, Claude Code, Copilot) and the humans on the team. It feeds them the team's accumulated judgment, then verifies the output against it.

- Not a code reviewer. "Reviewer" undersells it and is the wrong frame. Reviewing a diff is one step of a longer loop.
- Not a static rules file. A static file cannot scope, verify, repair, or learn.
- Not generic memory. Generic memory stores and retrieves. Trace stores, retrieves, **and enforces**.
- Not an observability/telemetry tool (see "Trace vs observability").

**Shape: horizontal vision, vertical wedge.**
- Horizontal in what it can hold: any domain where an agent acts and can get something wrong.
- Vertical in how hard it enforces: the verify-and-repair loop goes deepest in code first, because code has diffs, deterministic checks, and tests to measure against.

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

Trace exists because engineering work should compound instead of reset.

### Canonical real example (keep this — it's the clearest proof the problem is real)

A teammate posts a full engineering audit into an iMessage/Slack thread, tied to a ticket: a vendor's bot-detection returns empty shell pages to headless browsers, images load via JS so the first HTML is blank, and a failed scrape silently ships recommendations with no image — including the exact file and line numbers of the fallback handler. In two weeks nobody can find that message. The next person hits the same wall and re-investigates from scratch. That is knowledge loss happening live, in a chat app. Trace is the place that audit should have lived — structured, scoped, and enforced forward.

---

## What Trace solves first [NOW]

1. Knowledge loss across people, sessions, and time.
2. Repeated mistakes caused by agents and humans missing project-specific context.

Handoffs, deployment continuity, and safer agent swarms are downstream results of solving those two.

Do not frame Trace as: only a PR reviewer, only a static rules file, or generic memory with no consequences. **Trace is memory that acts.**

---

## Trace vs observability — proactive, not diagnostic [NOW positioning]

Observability tools (Sentry, PostHog, and similar) are **reactive and diagnostic**. They capture what broke — error, stack trace, session — and help you look backward to find the cause. Modern versions add root-cause analysis and pattern grouping, but they still live in "what happened and why."

Trace is **proactive and prescriptive**. It does not stop at "this broke on line 529." It stores the lesson and the reason, then feeds it forward so the next agent does not attempt the mistake at all.

- Observability answers: *why did this error happen?*
- Trace answers: *how do we make sure this exact mistake never happens again?*

Trace produces structured, institutional event data (what happened, why, where, who, when) — so it is telemetry-like — but it is **forward-facing telemetry**: every captured event can become a scoped, enforceable rule. Observability is a log. Trace is a feedback loop. They are complementary: observability catches runtime failures in production; Trace catches rule violations before they ship.

This is also Trace's own institutional telemetry — owned by the team, structured, shareable — distinct from passive usage telemetry that just records "person X ran command Y."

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

**V1 package [NOW — shipped]:**
- local-first CLI
- local repo memory store (SQLite)
- MCP server for AI coding tools (embedder, retrieval, extraction, LLM, readers)
- generated instruction files for Codex / Cursor / Claude Code / Copilot-style agents
- diff review and repair loop

**Later package [NEXT / VISION]:**
- Trace Cloud for shared team/org knowledge
- GitHub/CI integrations
- Slack/Linear/Jira/GitHub ingestion
- deployment and handoff briefs
- team dashboard
- API for agents and internal tools
- enterprise/VPC deployment
- agent swarm runtime with humans in the loop

The wedge is local. The business is shared team knowledge. The company is the control plane for AI-assisted work.

---

## First user [NOW]

- startup or pilot company with ~10–100 engineers/users
- AI-heavy founder or small engineering team
- team using Claude Code, Cursor, Codex, Copilot, or similar agents
- team with repeated KT, review, deployment, or agent-context problems

---

## Core Trace objects [NOW + schema notes]

Trace owns these objects:

- Memory
- Decision
- Rule
- Rule scope
- Diff
- Violation
- Repair attempt
- Feedback signal
- Agent run

Parked objects — define the schema, don't build the workflows yet **[NEXT]**: Handoff, Deployment/risk brief.

**Domain-agnostic rule [NOW design constraint]:** every Rule and Memory is typed by **domain** and carries an optional **enforcement** mode. Code lessons get a real check. Lessons in domains where output is not yet programmatically checkable are captured and injected as context with enforcement `none`. Same object, same store, same interface — so widening to new domains later does not require a rebuild.

---

## Core loop [NOW — all 9 implemented]

1. **Capture**: a decision, mistake, correction, review comment, incident, or agent run happens.
2. **Structure**: Trace turns it into a memory, decision, or rule — keeping the reason, not just the fix.
3. **Scope**: attach to files, services, risk areas, change types, repos, or domains.
4. **Retrieve**: surface only the relevant lessons (see retrieval strategy).
5. **Instruct**: feed the relevant rules/context to the agent before it writes.
6. **Verify**: check the resulting diff.
7. **Explain**: explain violations with provenance and why they matter.
8. **Repair**: produce a minimal fix.
9. **Learn**: record whether the rule was useful, stale, ignored, fixed, or overridden.

The product is not a comment. The product is this loop.

---

## Product thesis [NOW]

Trace makes humans and agents inherit the team's accumulated judgment.

Generic models know general patterns. They do not know: this team's auth pattern, this repo's fragile APIs, this migration plan, this customer's integration constraint, this team's banned shortcuts, this service's production risks, which previous attempt failed and why, which rules apply to the touched files, what the handoff/deployment owner needs to know.

Trace supplies that missing state, then enforces it.

---

## Retrieval and review strategy — hybrid retrieval [NOW core, NEXT hardening]

No single retrieval method is sufficient; each has a different blind spot. Trace uses **hybrid retrieval** — multiple retrievers run together, and their agreement is the confidence signal.

Retrievers:
- **Keyword (BM25)** — fast, exact. Catches exact terms, error codes, function names, constants. Blind to meaning.
- **Semantic (embeddings)** — meaning-aware. Catches conceptually related rules under different wording. Weak on exact terms, slower on cold queries.
- **Scoped (glob / path / domain)** — pulls every rule whose scope matches the touched files. Cheap, precise to location, blind to cross-domain lessons.

Merge with **Reciprocal Rank Fusion (RRF)**: combine the ranked lists into one without hand-tuned weights. Rules flagged by multiple retrievers rank highest. If keyword, semantic, and scope all return the same rule, relevance is not in question.

Review runs as a **funnel** — cheap filters before expensive ones, so cost stays low:

1. Parse changed files.
2. Run keyword + scope (near-free) in parallel → candidate set.
3. Run semantic search over that small set, not the whole corpus.
4. Merge via RRF → ranked shortlist (typically 5–10 rules).
5. Run deterministic checks (regex, import boundaries, AST) on the shortlist — zero hallucination, exact yes/no.
6. Run **one** batched semantic LLM review only on what remains.
7. Return structured violations: file, line, evidence, rationale, suggested fix.
8. Record feedback.

Performance notes:
- The single batched LLM call is the only expensive step. Hybrid is **cheaper** than semantic-only, because filtering shrinks how often the LLM runs.
- Keep a warm cache of frequently-used rules per file/change-type so live diff review never pays cold-query latency. Invalidate on rule edits.
- Output must be useful, not noisy. False positives kill trust faster than missed catches.

**Original diff-review process (kept):** always scope first; do not run every rule against every diff; deterministic checks before semantic; structured violations with file/line/evidence/rationale/fix; record feedback.

---

## Rule model [NOW]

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

## Memory model [NOW]

A memory captures: what happened; **why it matters (required — this is the asset)**; where it applies; who/what created it; source link or run id; confidence; whether it should become a rule; scope level (repo-specific, team-specific, or org-wide).

Memory types: decision, incident, failed attempt, accepted pattern, rejected approach, deployment note, review correction, team preference, customer constraint, agent observation.

> The scope-level field (repo / team / org) is the seed of the multi-repo design below. Keep it; don't act on it in the MVP.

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
Trace: preserve knowledge, retrieve context, reduce repeated mistakes, enforce known rules, support continuity.

Future agent swarms operate inside Trace's knowledge and guardrail system, with humans as architects, reviewers, approvers, and escalation points.

---

## What is actually defensible — the moat [NOW positioning]

The retrieval techniques are **not** the moat. BM25, embeddings, knowledge graphs, file-based hierarchies, RRF — all public research (GraphRAG, ByteRover, PlugMem, classic IR). A competitor can copy a retrieval method from a paper in a weekend. Do not compete on "whose retrieval trick is newest" — that is a treadmill where memory tools leapfrog each other and customers build abstraction layers to swap them out.

The moat is two things competitors cannot lift from a paper:

1. **The team's owned institutional knowledge** — the actual accumulated "what broke here and why," proprietary, compounding over time.
2. **The acting layer** — verify the output, explain with provenance, repair. The "remembering" half is commoditizing across Supermemory, Mem0, Hermes, GBrain. Almost no one is doing the enforce-and-repair half.

Keep the verb load-bearing in every description. The moment Trace sounds like "store and retrieve knowledge," it becomes interchangeable with the memory crowd.

---

## Competitive landscape [COMPETITIVE]

- **Company Brain (Tom Blomfield / YC)** — the broad thesis: pull scattered company knowledge into an "executable skills file for AI." Trace is the engineering/code vertical of exactly this, plus the enforcement step Company Brain (as described) skips. A YC partner publishing this is a tailwind for the category.
- **GBrain (Garry Tan)** — the personal/everything version of the same idea.
- **Supermemory** — strong young company (elite angels, real customers, fast iteration), but it's a store/extract/profile/retrieve layer — the commoditizing half. Tell: customers build backend-agnostic layers to swap providers. Respect them; never sit in their swappable bucket.
- **Hermes (Nous Research)** — a full autonomous agent that remembers and self-improves skills across sessions. Hermes is the **player**; Trace is the **referee**. Overlap on "stop repeating mistakes"; difference is Trace verifies and repairs the output, Hermes just carries lessons forward.
- **Mem0 / Letta / Zep (Graphiti)** — funded memory competitors, ahead on pure memory. Same commoditization point.
- **CodeRabbit / Qodo / Greptile / Copilot Code Review** — PR-review red ocean. Trace is NOT a PR reviewer; avoid this framing entirely.
- **ReasonBlocks (YC)** — closest studied competitor on the rule/runtime-injection side.

---

## Research informing design [RESEARCH]

**ByteRover — Agent-Native Memory through LLM-Curated Hierarchical Context** (arXiv 2604.01599). Closest published work to Trace.
- Inverts the memory pipeline: the same LLM that does the task also curates/structures/retrieves knowledge ("the system that stores knowledge should understand it").
- **Context Tree**: file-based knowledge graph, Domain > Topic > Subtopic > Entry; each entry carries explicit relations, provenance, and an Adaptive Knowledge Lifecycle (importance scoring, maturity tiers, recency decay).
- 5-tier progressive retrieval; resolves most queries sub-100ms without LLM calls, escalates to reasoning only for novel queries.
- Zero external infra — no vector DB, no graph DB, no embedding service — knowledge as human-readable markdown on the local filesystem.
- **Honest tradeoffs** (and how they map to Trace):
  - LLM write path is slow/expensive → fine for Trace (low write volume; you write a rule when something breaks, not constantly).
  - Novel queries slower than vector search on cache misses → the one real risk for live diff review; mitigate with the warm cache.
  - Quality depends on backbone model → argues for keeping deterministic checks for anything checkable exactly; don't make the whole system model-dependent.
  - File-based system strains past ~10K entries without sharding → irrelevant at MVP (50–200 rules), but a ceiling to design around, not into.
- Where ByteRover stops: it retrieves and structures; it does **not** enforce or repair. That gap is Trace's line.

**Lineage of "no-vectors / structured" retrieval** (so we don't think any of it is secret sauce): classic keyword search/BM25 (1990s); Microsoft GraphRAG (extract entities/relations into a graph); knowledge-graph memory (Graphiti/Zep, Cognee); knowledge-centric memory (PlugMem, AriGraph); Codebase-Memory (Tree-Sitter code graphs over MCP — directly relevant to the code vertical).

**Learning method (founder note):** the fastest way to understand these is to build the smallest broken version of each on real data — BM25, then embeddings, then a ByteRover-style markdown tree, then a tiny hand-built knowledge graph — one evening each. Feel beats summaries. Keep experiments tiny so they don't compete with the build.

---

## Multi-repo and shared knowledge [NEXT design note / VISION end-state]

Going multi-repo is a **sorting problem**, not one big feature. A captured lesson is one of two kinds:

- **Local** — references this repo's exact files/symbols/paths. Stays locked to the repo. Never leaks.
- **Portable** — a general lesson about a technique, vendor, or pattern with no repo-specific paths. Can travel.

(Example: "line 529–541 of productExtractor.js" is local; "this vendor blocks headless browsers, images load via JS" is portable.)

Three pieces make it work without repos interfering:

1. **Default to local.** Every rule/memory is born scoped to one repo. That is the isolation.
2. **Scope, not "applies everywhere."** Shared rules carry tags (stack, vendor, change type). A repo only pulls shared rules whose scope matches its own stack — so a rule from repo A never fires on unrelated repo B.
3. **Promotion path.** When a local lesson is clearly general (no repo-specific refs, seen in more than one place), promote it to a shared layer above the repos. That's the "learn from each other" part.

End-state vision: Trace sits **outside** any single codebase, holds knowledge across many repos and teams, keeps them isolated by default, and lets portable lessons flow between them — structured so they don't interfere but do compound.

---

## The universal layer [VISION]

Trace's ceiling is not code. The same primitive — a captured lesson (what works, what fails, why) bound to where it applies, that any agent doing that kind of work inherits — applies anywhere an agent acts and can get it wrong:

- image-generation pipelines (prompt structures that work / fail for a given model, negative prompts, model quirks)
- creative tooling like Blender (modifier order that breaks the mesh, bake-before-export, node setups that crash renders)
- any MCP-driven workflow with a hard-won right way and an easy wrong way

In these domains today, output usually isn't programmatically checkable, so Trace captures and injects the lesson (enforcement `none`) rather than verifying after. When tool outputs in a domain become checkable (render diffs, image QA models), those lessons flip from advice to enforced — no rebuild, because the object model is domain-agnostic from day one.

**Universal in what it holds; vertical in how hard it enforces. Proven in code first.**

---

## Vision anchor — human capital → token capital [VISION] [the macro thesis]

This is the why-it-matters-at-the-largest-scale layer for Trace. Everything above is in service of this.

**The thesis (Nadella framing):** every company's future in AI depends on whether it can build a **compounding learning loop between human capital and token capital.**

- **Human capital** = people's expertise, judgment, workflows, domain knowledge, decision-making.
- **Token capital** = AI/model usage — prompts, agents, evals, generated code, outputs, and the knowledge captured through AI systems.

**The warning:** if companies only "use AI" as a layer on top of existing workflows, the real gains get captured by the model/infrastructure companies (OpenAI, Anthropic, Microsoft). The analogy is globalization: GDP went up, but many local economies got hollowed out because value was captured by whoever controlled the infrastructure, trade routes, finance, and distribution. In the AI version, the company does the work and generates the tokens, but the platform captures the compounding value — unless the company converts its own expertise into a reusable, compounding asset it owns.

**The strategic lesson:** companies need to turn internal expertise into **AI-readable, reusable, compounding systems** — otherwise AI is just an external productivity layer where the platform keeps most of the upside.

**Where Trace fits:** Trace is the infrastructure that helps teams **convert human capital into token capital.** It captures what developers, reviewers, incidents, architecture decisions, and past mistakes teach the codebase — then enforces that knowledge every time an AI agent or engineer makes a change. The captured, enforceable knowledge is an asset the company owns and compounds, not value that leaks to the model provider. The loop (capture → enforce → learn) is literally the human-capital-to-token-capital conversion, running continuously.

This is why the *acting* layer matters at the macro scale, not just the product scale: a pure memory/retrieval tool helps the model provider's tokens go further. An enforcement layer that owns the team's compounding knowledge keeps the value inside the company. The moat and the macro thesis are the same fact seen from two distances.

**Clean version (for pitches / writing):**

> The future should not be AI replacing human expertise. It should be AI compounding it. Every company has hidden knowledge inside its engineers, workflows, incidents, and code reviews. The companies that win will be the ones that turn that human capital into token capital: reusable, enforceable knowledge that AI agents can use every time work happens. That is the loop I want to help build.

---

## First proof [NOW — the thing that matters most]

The first proof is not "Trace becomes a platform." It is:

> Trace catches or prevents project-specific mistakes better than a good static rules file.

Benchmark compares:
1. model alone
2. model + static markdown instructions
3. model + Trace-selected rules
4. model + Trace-selected rules + diff verification/repair

Primary metric: project-specific violations decrease without reducing task completion.

---

## Status [NOW]

MVP / V1: **shipped.** All 9 core-loop steps implemented. CLI with full command set (~20 commands), SQLite store, MCP server (embedder, retrieval, extraction, LLM, readers), generated instruction files (AGENTS.md, CLAUDE.md, cursor rules), diff review + repair, benchmark harness with 9+ saved runs. Some "later package" work already done: Next.js dashboard, Supabase cloud sync, code graph package, Codex + Claude Code session readers, hooks integration, starter packs.

Against the full vision (incl. enterprise/platform): ~60–65%. Against MVP/V1: ~95–100%.

### MVP commands [NOW — reference]

```bash
trace init
trace memory add
trace decision add
trace rule add
trace rule list
trace rule view <id>
trace gen
trace rules relevant --diff HEAD~1
trace review HEAD~1
trace repair <violation-id>
trace learn
trace handoff        # [NEXT]
trace deploy-brief   # [NEXT] (may merge into handoff)
trace bench run
```

### Local-first storage [NOW]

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

SQLite for MVP. No cloud required for V1. Local-first matters because teams won't immediately trust a new tool with proprietary code, traces, incidents, and knowledge.

### Next priorities (in order) [NEXT]

1. **Win the benchmark cleanly and document the method.** Until configs (3)/(4) beat (1)/(2) on the primary metric, nothing else matters.
2. **Harden retrieval** toward hybrid + RRF + warm-cache; confirm live diff review stays fast on cold queries.
3. **Tighten what gets stored** — enforce "reason, not symptom" so the corpus stays high-signal as it grows.
4. **Capture, don't build, the multi-repo + universal-layer design** so they stop pulling focus.

---

## Seven-day build order [NOW — historical record, completed]

- Day 1: `trace init`, SQLite schema, `.trace/` structure, rule CRUD. ✅
- Day 2: rule compiler, generate agent instruction files. ✅
- Day 3: git diff parser, changed-file detection, scope matching, relevant-rule output. ✅
- Day 4: deterministic checks, regex checks, import-boundary checks, file length/dependency checks. ✅
- Day 5: semantic LLM review, structured JSON output, violation rendering. ✅
- Day 6: one-pass repair, feedback commands, rule/memory proposal from violation. ✅
- Day 7: minimal benchmark harness, 3–5 realistic tasks, compare static markdown vs Trace. ✅

---

## Non-goals for now [NOW]

Do not build before the loop is trusted: full cloud platform, enterprise dashboard, billing, team admin, complex knowledge-graph UI, full GitHub App, full CI product, agent swarm runtime, sandbox execution, compliance suite, automatic org-wide ingestion, public benchmark leaderboard, multi-repo promotion workflows.

(These are **not-yet**, not **never**. Several are [NEXT] or [VISION] above.)

---

## Success criteria [NOW]

Trace is working if: it catches mistakes static instructions miss; it reduces project-specific violations; false positives stay low; users understand why a rule exists; users keep rules after they fire; users run Trace again on the next diff; the "why" survives across sessions and compaction; teams use it for coding, review, handoff, and deployment continuity.

---

## Kill criteria [NOW]

Reframe or stop if: a strong static `AGENTS.md` performs just as well; Trace mostly produces generic review comments; false positives are too high; users don't care about provenance; users refuse to maintain/approve rules; Trace doesn't improve weak-model constraint adherence; no external team wants to run it after a demo.

---

## Product language [NOW]

Use: institutional knowledge, memory that acts, reusable engineering judgment, persistent context, executable guardrails, project-specific constraint adherence, handoff continuity, reduce repeated mistakes, preserve why decisions exist, proactive enforcement, the layer that acts on what it knows.

Avoid: "perfect code," "replace senior engineers," "just an AI PR reviewer," "AI code reviewer," "just an MCP tool," "generic memory," "quality is never compromised," "blackbox coding platform."

---

## Best positioning lines

- Trace is the institutional-knowledge layer that acts on what it knows.
- Trace captures how your team works and why, then enforces it wherever an agent acts.
- Trace turns hard-won lessons into executable guardrails.
- Trace makes every developer and AI agent inherit what the team already learned.
- Trace is where your codebase remembers why it works the way it does.
- Observability tells you what broke. Trace makes sure it never breaks the same way again.
- Universal by design, proven in code first.
- (kept) Trace solves engineering memory loss. / Trace is the operating memory for software teams. / Trace replaces lossy handoffs with persistent engineering context. / Trace is the memory and control layer for AI-assisted software work.

---

## Final working definition

Trace is the institutional-knowledge layer that captures how a team works and why, then enforces that knowledge wherever an agent acts — feeding the right rules in before work happens, verifying the result, explaining violations with provenance, and repairing them. It is horizontal in what it can hold and vertical in how hard it enforces, proven first in code.
