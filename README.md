# trace

> Every session leaves a trace.

**The first intent-aware memory layer for AI coding agents.**

Persistent project memory that plugs into Claude Code and Cursor via MCP. trace doesn't just remember what you did — it understands what it means. Every memory is typed (`decision`, `dead_end`, `state`, `next_step`, `blocker`, `implementation`), semantically indexed, and automatically retired when superseded. Your agent stops re-discovering dead ends.

## Setup

```bash
npm install
cp .env.example .env
# add ANTHROPIC_API_KEY and VOYAGE_API_KEY to .env
npm run dev
```

