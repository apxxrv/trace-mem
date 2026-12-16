# Trace

Trace is the layer that remembers your team's hard-won lessons and catches you — or the AI — before you repeat them, surfacing the stored fix so a human can apply it.

## Try the local CLI

For example, a reviewer spots a team-specific mistake and explains the fix. Trace stores the explanation with its scope. The next time a change matches, the developer can see the earlier decision and act on it.

From the repository root, using Node.js 24 and npm:

```sh
npm ci
npm run build:cli
npm run demo:local-mvp
```

The demo runs locally. To explore the commands, run `npm run trace -- --help`. Run `npm test -w packages/cli` for unit tests and `npm run verify:local` for the workspace build, demo and regression scenarios.

## What's in this repository

- [`packages/cli`](packages/cli): local checks, stored lessons and the regression scenarios.
- [`packages/mcp-server`](packages/mcp-server): tools for connected coding agents.
- [`packages/dashboard`](packages/dashboard): a Next.js interface to shared memories and rules. For local use with your own database, set `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` in `packages/dashboard/.env.local`, then run `npm run dev:dashboard`. Keep this privileged dashboard on a trusted network; it uses a server-side service key.

[`TRACE.md`](./TRACE.md) explains the design and distinguishes the current implementation from longer-term ideas.
