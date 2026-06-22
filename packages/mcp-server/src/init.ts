#!/usr/bin/env node
import { execSync } from 'child_process';
import { createInterface } from 'readline';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

function loadSharedEnv(): Record<string, string> {
  const candidates = [
    resolve(ROOT, 'trace.env'),
    resolve(process.cwd(), 'trace.env'),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      const lines = readFileSync(candidate, 'utf-8').split('\n');
      const env: Record<string, string> = {};
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx === -1) continue;
        env[trimmed.slice(0, eqIdx).trim()] = trimmed.slice(eqIdx + 1).trim();
      }
      console.log(`  ✓ Loaded team config from ${candidate}\n`);
      return env;
    }
  }

  return {};
}

function getVar(fileEnv: Record<string, string>, name: string): string {
  return fileEnv[name] ?? process.env[name] ?? '';
}

const rl = createInterface({ input: process.stdin, output: process.stdout });
function ask(question: string): Promise<string> {
  return new Promise(res => rl.question(question, a => res(a.trim())));
}

function hasClaude(): boolean {
  try {
    execSync('which claude', { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

async function checkConnectivity(url: string, key: string, project: string): Promise<{ ok: boolean; count: number }> {
  try {
    const { createClient } = await import('@supabase/supabase-js');
    const supabase = createClient(url, key);
    const { count, error } = await supabase
      .from('memories')
      .select('*', { count: 'exact', head: true })
      .eq('project', project);

    if (error) return { ok: false, count: 0 };
    return { ok: true, count: count ?? 0 };
  } catch {
    return { ok: false, count: 0 };
  }
}

async function main() {
  console.log('');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  trace init — team memory for coding agents');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('');

  // 1. Load shared team credentials from trace.env
  const sharedEnv = loadSharedEnv();
  const supabaseUrl = getVar(sharedEnv, 'SUPABASE_URL');
  const supabaseKey = getVar(sharedEnv, 'SUPABASE_SERVICE_KEY');
  const traceProject = getVar(sharedEnv, 'TRACE_PROJECT') || 'default';
  const openaiKey = getVar(sharedEnv, 'OPENAI_API_KEY');

  if (!supabaseUrl || !supabaseKey) {
    console.error('  ❌ Could not find trace.env with team credentials.');
    console.error('');
    console.error('  Ask your team lead for the trace.env file and place it either:');
    console.error(`    • Next to trace: ${resolve(ROOT, 'trace.env')}`);
    console.error(`    • In your project root: ${resolve(process.cwd(), 'trace.env')}`);
    console.error('');
    process.exit(1);
  }

  // 2. Get user identity
  const username = await ask('  Who are you? (first name, lowercase): ');
  if (!username) {
    console.error('  Need a name to attribute memories. Exiting.');
    process.exit(1);
  }
  console.log('');

  // 3. Connectivity check
  console.log('  Connecting to team memory...');
  const conn = await checkConnectivity(supabaseUrl, supabaseKey, traceProject);
  if (!conn.ok) {
    console.error('  ❌ Could not connect to Supabase. Check your network and trace.env credentials.');
    process.exit(1);
  }
  console.log('  ✓ Connected\n');

  // 4. Build dist if needed
  const distPath = resolve(ROOT, 'dist', 'index.js');
  if (!existsSync(distPath)) {
    console.log('  Building trace...');
    execSync('npm run build', { cwd: ROOT, stdio: 'pipe' });
    if (!existsSync(distPath)) {
      console.error('  ❌ Build failed — dist/index.js not found.');
      process.exit(1);
    }
    console.log('  ✓ Built\n');
  }

  // 5. Register MCP — prefer `claude mcp add --scope project`, fall back to .mcp.json
  const env: Record<string, string> = {
    SUPABASE_URL: supabaseUrl,
    SUPABASE_SERVICE_KEY: supabaseKey,
    TRACE_PROJECT: traceProject,
    TRACE_PROJECT_PATH: process.cwd(),
    TRACE_USER: username,
    EMBEDDING_PROVIDER: getVar(sharedEnv, 'EMBEDDING_PROVIDER') || 'bedrock',
    AWS_REGION: getVar(sharedEnv, 'AWS_REGION') || 'us-east-2',
  };
  if (openaiKey) env.OPENAI_API_KEY = openaiKey;
  const voyageKey = getVar(sharedEnv, 'VOYAGE_API_KEY');
  if (voyageKey) env.VOYAGE_API_KEY = voyageKey;
  const anthropicKey = getVar(sharedEnv, 'ANTHROPIC_API_KEY');
  if (anthropicKey) env.ANTHROPIC_API_KEY = anthropicKey;

  if (hasClaude()) {
    // Remove existing trace MCP if present (idempotent re-init)
    try {
      execSync('claude mcp remove trace --scope project', { stdio: 'pipe' });
    } catch {}

    const envFlags = Object.entries(env).map(([k, v]) => `-e ${k}=${v}`).join(' ');
    const cmd = `claude mcp add trace --scope project ${envFlags} -- node ${distPath}`;
    try {
      execSync(cmd, { stdio: 'pipe' });
      console.log('  ✓ Registered trace MCP (claude mcp add --scope project)\n');
    } catch (e: any) {
      console.error('  ⚠️  claude mcp add failed, falling back to .mcp.json');
      writeMcpJson(distPath, env);
    }
  } else {
    writeMcpJson(distPath, env);
  }

  // 6. Detect session history and offer import
  const claudeProjectsDir = resolve(process.env.HOME ?? '~', '.claude', 'projects');
  if (existsSync(claudeProjectsDir)) {
    try {
      const output = execSync(
        `find "${claudeProjectsDir}" -name "*.jsonl" 2>/dev/null | wc -l`,
        { encoding: 'utf-8' }
      ).trim();
      const sessionCount = parseInt(output, 10);
      if (sessionCount > 0) {
        console.log(`  Found ${sessionCount} past session files.`);
        const doImport = await ask('  Import past sessions into trace? (y/n): ');
        if (doImport.toLowerCase() === 'y') {
          console.log('');
          console.log('  Starting import...');
          try {
            // Dynamic import to run trace_import inline
            const { bulkIngest } = await import('./process-session.js');
            const { initDB } = await import('./store.js');

            // Set env vars for the import
            for (const [k, v] of Object.entries(env)) process.env[k] = v;
            initDB();

            const result = await bulkIngest(process.cwd(), traceProject);
            console.log(`  ✓ Imported ${result.memories} memories from ${result.sessions} sessions\n`);
          } catch (e: any) {
            console.log(`  ⚠️  Import failed (${e.message}). You can run it later:`);
            console.log('     In a Claude Code session, say: "call trace_import"\n');
          }
        } else {
          console.log('');
        }
      }
    } catch {}
  }

  // 7. Magic moment — show what trace already knows
  if (conn.count > 0) {
    try {
      const { createClient } = await import('@supabase/supabase-js');
      const supabase = createClient(supabaseUrl, supabaseKey);
      const { data: recent } = await supabase
        .from('memories')
        .select('type, content, stored_by')
        .eq('project', traceProject)
        .is('t_invalid', null)
        .order('created_at', { ascending: false })
        .limit(3);

      console.log(`  trace already knows ${conn.count} things about this project, including:\n`);
      if (recent) {
        for (const m of recent) {
          const icon = m.type === 'dead_end' ? '🚫' : m.type === 'decision' ? '✅' : '📍';
          console.log(`    ${icon} ${m.content.slice(0, 90)}`);
          console.log(`       — ${m.stored_by}\n`);
        }
      }
    } catch {}
  } else {
    console.log('  No memories yet — they\'ll accumulate as your team works.\n');
  }

  rl.close();

  // 8. Done
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  ✅ trace is ready');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('');
  console.log(`  • Memories attributed to "${username}"`);
  console.log('  • Connected to shared team DB');
  console.log('  • MCP registered for this project');
  console.log('');
  console.log('  Next: open a new Claude Code session in this project.');
  console.log('  Your agent now remembers what the team learned the hard way.');
  console.log('');
}

function writeMcpJson(distPath: string, env: Record<string, string>) {
  const mcpJsonPath = resolve(process.cwd(), '.mcp.json');
  const mcpConfig: any = { mcpServers: {} };

  if (existsSync(mcpJsonPath)) {
    try {
      const existing = JSON.parse(readFileSync(mcpJsonPath, 'utf-8'));
      if (existing.mcpServers) mcpConfig.mcpServers = existing.mcpServers;
    } catch {}
  }

  mcpConfig.mcpServers.trace = { command: 'node', args: [distPath], env };
  writeFileSync(mcpJsonPath, JSON.stringify(mcpConfig, null, 2) + '\n');
  console.log(`  ✓ Wrote .mcp.json\n`);
}

main().catch(err => { console.error(err); process.exit(1); });
