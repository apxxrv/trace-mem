# Trace Documentation

## Canonical Source of Truth

[`TRACE.md`](../TRACE.md) (root) is the single canonical doc — product direction, core loop, status, objectives, invariants. Everything else defers to it.

## Active Docs (this directory)

- `DECISIONS.md` — architectural decision log (ADR-001 through ADR-018). Durable decisions belong here.
- `schema.md` — Trace v2 schema contract (tables, invariants, recall semantics).
- `examples/memory-hook.md` — copyable onboarding snippet for Claude Code and Codex.
- `research/` — research that may inform implementation, but is not build instruction.

## Archive

`archive/` contains historical/superseded docs. All are stamped as superseded. They preserve history and provenance but are NOT the source of truth for any current decision.

Contents:
- `CONTEXT.md` — CONTEXT v4 (June 10, 2026). Superseded; merged into TRACE.md.
- `CLAUDE_TRACE.md` — original long-form CLAUDE.md. Superseded; partially folded into TRACE.md.
- `TRACE-prev.md` — snapshot of TRACE.md before the June 21 reconciliation.
- `cli-benchmark-report.md` — benchmark build session report.
- `cli-build-report.md` — CLI architecture session report.
- `o1-bench-voyage-retry.md` — O1 demo artifact (cold vs warm).

## When docs disagree

Follow this order:

1. The code and tests in the repo.
2. `TRACE.md` for current product direction, objectives, and invariants.
3. `docs/DECISIONS.md` for why major architectural decisions exist.
4. `docs/schema.md` for the database contract.
5. Archived notes only as historical background.
