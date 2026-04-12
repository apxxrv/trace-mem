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
Before trying an approach you are unsure about, call trace_query first.
```
trace_query({ query: "have we tried X before", project: "<project-name>" })
```

---

## When wrapping up a topic
When a problem is resolved, a decision is made, or you are moving on to something new:

1. Write this line in your response:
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
- NEVER suggest anything stored as a dead_end unless the user explicitly asks
- ALWAYS call trace_load_context at session start — no exceptions
- Call trace_query before suggesting an approach involving past work
- Write [trace] wrapping up when moving on — this is how memories get saved
