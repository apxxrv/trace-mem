# Trace v2 Schema Contract

All agents building on this schema MUST follow these rules. The migration is
`supabase/migration-v2.sql`. Tables are prefixed `trace_` to coexist with the
existing MCP memory server tables.

---

## Tables

### trace_memories

| Column | Type | Default | Notes |
|--------|------|---------|-------|
| id | text PK | — | `mem_` + 8-char UUID |
| content | text | — | what was learned |
| reason | text | `''` | why it matters |
| type | text | — | `decision` / `dead_end` / `pattern` / `know_how` |
| project | text | — | repo or project slug |
| team | text | — | team slug (solo = team of one) |
| owner | text | — | who created this memory |
| rank_score | float | epoch seconds | higher = more relevant. **Starts dumb (newest wins).** |
| supersedes | text FK | null | points to the older memory this replaces |
| active | boolean | true | **never delete — deactivate** |
| confidence | float | null | 0.0–1.0, null = unknown |
| scope_globs | text[] | `{}` | file/path patterns; empty = applies everywhere |
| tags | text[] | `{}` | free-form labels |
| embedding | vector(1024) | null | for future semantic recall |
| fts | tsvector | generated | auto-computed from content+reason |
| created_at | timestamptz | now() | |
| updated_at | timestamptz | now() | **must be set on any mutation** |

### trace_sources

| Column | Type | Notes |
|--------|------|-------|
| id | text PK | |
| memory_id | text FK → trace_memories | which memory this evidences |
| type | text | `session` / `git_commit` / `pr_comment` / `manual` / `incident` |
| ref | text | URL, commit SHA, session ID, etc. |
| context | text | excerpt/snippet from source |
| captured_at | timestamptz | when the source was captured |

### trace_rules

| Column | Type | Notes |
|--------|------|-------|
| id | text PK | `rule_` + 8-char UUID |
| memory_id | text FK → trace_memories | derived from memory (optional) |
| title | text | short human name |
| statement | text | the enforceable constraint |
| category | text | `security` / `architecture` / `maintainability` / `correctness` / `institutional_knowledge` / `agent_behavior` / `deployment` / `handoff` |
| severity | text | `info` / `warn` / `block` / `require_approval` / `audit_only` |
| scope_globs | text[] | where it applies; empty = everywhere |
| check_type | text | `deterministic` / `semantic` / `hybrid` |
| deterministic_pattern | text | regex or check spec (null for semantic-only) |
| good_example | text | |
| bad_example | text | |
| project | text | |
| team | text | |
| owner | text | |
| rank_score | float | same semantics as memories |
| active | boolean | |
| created_at | timestamptz | |
| updated_at | timestamptz | **must be set on any mutation** |

### trace_feedback

| Column | Type | Notes |
|--------|------|-------|
| id | text PK | |
| target_type | text | `memory` / `rule` / `violation` / `repair_attempt` |
| target_id | text | FK enforced by trigger (not a column-level FK) |
| signal | text | `useful` / `stale` / `wrong` / `ignored` / `overridden` / `fixed` / `false_positive` / `not_useful` |
| context | text | what happened when surfaced |
| given_by | text | who gave the feedback |
| project | text | |
| created_at | timestamptz | |

Referential integrity: a trigger (`trace_feedback_check_target`) rejects inserts/updates
where `target_id` doesn't exist in the corresponding table.

### trace_check_runs

| Column | Type | Notes |
|--------|------|-------|
| id | text PK | `run_` + 8-char UUID |
| project | text | repo/project slug |
| team | text | team slug |
| repo_path | text | local repo path or remote repo id when known |
| diff_hash | text | hash of reviewed diff |
| base_ref | text | reviewed base ref/range |
| head_ref | text | reviewed head ref |
| model_used | text | null for deterministic/local review |
| ruleset_version | int | highest rule version considered |
| total_rules_considered | int | active rules considered before scoping |
| total_rules_run | int | scoped rules actually checked |
| total_violations | int | violations found in this run |
| total_false_positives | int | reserved for feedback rollup |
| started_at | timestamptz | |
| completed_at | timestamptz | null if interrupted |

### trace_violations

| Column | Type | Notes |
|--------|------|-------|
| id | text PK | `vio_` + 8-char UUID |
| check_run_id | text FK → trace_check_runs | run that found it |
| rule_id | text | rule that fired |
| file_path | text | repo-relative file path |
| line_start | int | nullable |
| line_end | int | nullable |
| severity | text | `info` / `warn` / `block` / `require_approval` / `audit_only` |
| explanation | text | human-readable reason |
| suggested_fix | text | targeted fix guidance |
| confidence | float | 0.0–1.0 |
| status | text | `open` / `fixed` / `ignored` / `overridden` / `false_positive` / `useful` / `not_useful` / `stale` |
| created_at | timestamptz | |

### trace_repair_attempts

| Column | Type | Notes |
|--------|------|-------|
| id | text PK | `rep_` + 8-char UUID |
| violation_id | text FK → trace_violations | violation being repaired |
| model | text | repair engine/model id |
| prompt_hash | text | hash of repair prompt/input |
| patch | text | patch or patch summary |
| success | boolean | whether Trace marked the attempt successful |
| created_at | timestamptz | |

---

## Invariants

1. **Never delete a memory.** Set `active = false`. Old data may be superseded but is never removed.
2. **Superseded memories stay active.** The `supersedes` link is the signal. Recall *hides* superseded memories automatically (see below).
3. **Team-shared by default.** Every row has `team`. Solo user = a team of one.
4. **rank_score is dumb for now.** Default = `extract(epoch from now())`. There is ONE ranking seam: `trace_rank(p_created_at, p_type, p_confidence, p_feedback_useful, p_feedback_stale) → float`. Replace its body when a real formula exists. Callers never compute rank themselves.
5. **All user-facing queries use parameterized RPCs.** Never interpolate user input into SQL strings.
6. **updated_at must be set** on every UPDATE to memories or rules.

---

## Recall Semantics

`trace_recall_memories(p_project, p_team, p_files, p_limit)` returns memories that:
- Are `active = true`
- Match project + team
- Are NOT superseded (ID not in any other active memory's `supersedes` column)
- Match scope: `scope_globs` is empty (applies everywhere) OR overlaps with `p_files`
- Sorted by `rank_score DESC`, limited to `p_limit`

Same logic for `trace_recall_rules(...)`.

The `p_files` parameter uses PostgreSQL array overlap (`&&`). This means scope matching is
**exact string overlap**, not glob expansion. Agent 4 is responsible for expanding glob
patterns to actual file paths before calling the RPC, OR storing literal directory prefixes
in `scope_globs` that match path prefixes (e.g. `src/api/` instead of `src/api/**`).

Design decision: scope filtering happens in the RPC, not in application code after fetch.
If glob expansion at query time becomes necessary, add a `trace_scope_matches(globs, paths)`
SQL function — don't pull all memories and filter in JS.

---

## Ranking Seam

```sql
trace_rank(p_created_at, p_type, p_confidence, p_feedback_useful, p_feedback_stale) → float
```

Currently returns `extract(epoch from p_created_at)` (newest wins). This is the ONLY
function to change when a real ranking formula exists. All agents that set `rank_score`
should call this function or use the column default (which is equivalent for inserts).

---

## Local Cache (SQLite)

Same table structure as above, minus:
- `embedding` column (too large for local SQLite)
- `fts` column (SQLite FTS5 uses a different mechanism)

**KNOWN LIMIT:** Semantic recall (embedding similarity) does not work offline. Keyword + scope
matching works locally. Embeddings are cloud-only until a local model or sync strategy is built.

Local cache syncs through guarded CLI commands. `trace sync push --dry-run`
previews rows, and `trace sync push --yes` upserts to Supabase when credentials
and the remote schema are configured. Pull is not built yet.

---

## What's NOT built yet (don't fake it)

- Real ranking formula (rank_score = epoch seconds placeholder)
- Embedding-based semantic recall (embedding column exists, no query uses it yet)
- Cloud pull / conflict resolution for remote-to-local sync
- Remote smoke test fixture for `trace sync push --yes`
- Team admin/invite (team is a string slug, no auth)
- Feedback → rank_score feedback loop (feedback stored, not acted on)
