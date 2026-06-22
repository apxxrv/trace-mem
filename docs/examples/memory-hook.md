# trace — project memory active

This project has persistent memory via the trace MCP server.
Every session leaves a trace. You have access to past decisions, dead ends, state, and next steps.

---

## Session start
At the start of every session, call trace_load_context before doing anything else.
```
trace_load_context({ query: "what was I working on last session", project: "<project-name>" })
```
This injects relevant memories from past sessions into your context.

---

## During a session
Call trace_query when ANY of these are true:
- You are about to suggest an implementation approach or fix
- The user mentions a feature, bug, or component by name
- The user uses phrases like "remember", "last time", "we tried", "again", "still"
- You are unsure whether something has been attempted before
- You are about to recommend a library, model, or tool

Do NOT call trace_query for:
- Explaining syntax or language features
- Reading or summarizing existing code
- Writing boilerplate (tests, types, imports)

Example:
```
trace_query({ query: "auth token refresh approach", project: "<project-name>" })
```

---

## When wrapping up a topic
Trigger a wrap-up when ANY of these happen:
- The user confirms something worked ("works", "done", "ok let's move on")
- The user introduces a NEW problem or topic — wrap the previous one before engaging the new one
- A decision was made and the conversation moved past it

Do NOT trigger on:
- Your own summary at the end of a fix ("here's what I did") — wait for user reaction
- Mid-debugging (the problem isn't resolved yet)

1. Write this line in your response (BEFORE addressing the new topic):
   `[trace] wrapping up: <one sentence summary of what was just resolved>`

2. Then immediately call trace_process:
```
trace_process({
  session_id: "<current session ID>",
  project_path: "<absolute path to this project>",
  project: "<project-name>"
})
```

Example:
`[trace] wrapping up: fixed LoRA weight loading by casting fp16 to bf16 on load`

---

## Memory types — what trace stores
| Type | Meaning |
|---|---|
| decision | Why a choice was made |
| dead_end | What failed and why — NEVER suggest these again |
| state | Current status of a piece of work |
| next_step | Agreed next action |
| blocker | What is blocking progress and what is needed |

---

## Rules
- ALWAYS call trace_load_context at session start — no exceptions
- NEVER suggest anything stored as a dead_end unless the user explicitly asks to retry it
- If trace context contains a dead_end relevant to what you were about to suggest, say so before giving your answer
- Write [trace] wrapping up when moving on — this is how memories get saved

---

## Claude Code

Add this file's contents to your project's `CLAUDE.md` or include it via MCP configuration:
```bash
claude mcp add trace -- npx @trace/mcp-server
```

---

## Codex

Paste this file's contents into `.codex/config.toml` under `developer_instructions = """..."""`.
