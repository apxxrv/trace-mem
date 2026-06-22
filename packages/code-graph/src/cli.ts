#!/usr/bin/env node
import { resolve } from 'path';
import { writeFileSync, readFileSync, existsSync } from 'fs';
import { buildGraph } from './builder.js';
import { findCallers, blastRadius, getStats } from './query.js';
import { generateViz } from './viz.js';
import type { Graph } from './schema.js';

const CACHE_FILE = '.trace-graph.json';

async function main() {
  const [command, ...args] = process.argv.slice(2);

  if (!command || command === 'help' || command === '--help') {
    console.log(`
trace-graph — code structure analysis for trace

Commands:
  build [dir]              Parse codebase and build call graph
  callers <symbol> [-d N]  Find callers of a symbol (default depth 1)
  blast <symbol> [-d N]    Blast radius from a symbol (default depth 2)
  stats                    Show graph statistics
  viz [--focus <sym>]      Generate interactive force-graph HTML

Options:
  -d, --depth N            Max traversal depth (default: 1 for callers, 2 for blast/viz)
  --dir <path>             Root directory (default: cwd)
  --focus <symbol>         Focus viz on a symbol (highlights blast radius)
  --hops N                 Hops for focus mode (default: 2)
  --out <file>             Output HTML path (default: graph.html)

Examples:
  trace-graph build
  trace-graph callers initDB
  trace-graph callers retrieve --depth 3
  trace-graph blast store.ts
  trace-graph stats
  trace-graph viz --focus store.ts --hops 2
  trace-graph viz --out my-graph.html
`);
    return;
  }

  const dir = getFlag(args, '--dir') ?? process.cwd();

  if (command === 'build') {
    const targetDir = args[0] && !args[0].startsWith('-') ? resolve(args[0]) : resolve(dir);
    console.log(`Building graph for ${targetDir}...\n`);

    const { graph, report } = await buildGraph(targetDir);
    saveGraph(graph, targetDir);

    console.log('Build complete:\n');
    console.log(`  Files parsed:       ${report.files_parsed}`);
    console.log(`  Nodes:              ${report.nodes_total}`);
    console.log(`  Edges:              ${report.edges_total}`);
    console.log('');
    console.log('  Call site resolution (split metrics):');
    console.log(`    Internal (repo-defined targets):  ${report.internal_resolved}/${report.internal_call_sites} = ${(report.internal_resolution_rate * 100).toFixed(1)}%`);
    console.log(`    External (SDK/stdlib calls):      ${report.external_call_sites} (not failures — tracked as calls_external edges)`);
    console.log(`    Total call sites:                 ${report.call_sites_total}`);
    console.log('');

    if (Object.keys(report.unresolved_breakdown).length) {
      console.log('  Unresolved breakdown:');
      for (const [reason, count] of Object.entries(report.unresolved_breakdown)) {
        console.log(`    ${reason}: ${count}`);
      }
      console.log('');
    }

    if (report.parse_errors.length) {
      console.log(`  Parse errors (${report.parse_errors.length}):`);
      for (const e of report.parse_errors.slice(0, 5)) {
        console.log(`    ${e}`);
      }
      if (report.parse_errors.length > 5) {
        console.log(`    ... and ${report.parse_errors.length - 5} more`);
      }
    }

    console.log(`\nGraph saved to ${resolve(targetDir, CACHE_FILE)}`);
    return;
  }

  if (command === 'viz') {
    const focus = getFlag(args, '--focus');
    const hops = parseInt(getFlag(args, '--hops') ?? getFlag(args, '-d') ?? getFlag(args, '--depth') ?? '2', 10);
    const out = getFlag(args, '--out') ?? 'graph.html';

    const outPath = generateViz({ dir, focus: focus ?? undefined, hops, out });
    console.log(`Graph visualization written to ${outPath}`);
    if (focus) console.log(`  Focus: ${focus} (${hops} hops)`);
    return;
  }

  // Load cached graph for query commands
  const graph = loadGraph(dir);
  if (!graph) {
    console.error('No graph found. Run `trace-graph build` first.');
    process.exit(1);
  }

  if (command === 'callers') {
    const symbol = args.find(a => !a.startsWith('-'));
    if (!symbol) {
      console.error('Usage: trace-graph callers <symbol> [-d N]');
      process.exit(1);
    }
    const depth = parseInt(getFlag(args, '-d') ?? getFlag(args, '--depth') ?? '1', 10);
    const results = findCallers(graph, symbol, depth);

    if (!results.length) {
      console.log(`No callers found for "${symbol}"`);
      return;
    }

    console.log(`Callers of "${symbol}" (depth ${depth}):\n`);
    for (const r of results) {
      const hopLabel = r.hops === 1 ? 'direct' : `${r.hops} hops`;
      const loc = `${r.node.file_path}:${r.node.start_line}`;
      console.log(`  [${hopLabel}] ${r.node.name} (${loc})`);
    }
    console.log(`\n  Total: ${results.length} callers`);
    return;
  }

  if (command === 'blast') {
    const symbol = args.find(a => !a.startsWith('-'));
    if (!symbol) {
      console.error('Usage: trace-graph blast <symbol> [-d N]');
      process.exit(1);
    }
    const depth = parseInt(getFlag(args, '-d') ?? getFlag(args, '--depth') ?? '2', 10);
    const results = blastRadius(graph, symbol, depth);

    if (!results.length) {
      console.log(`No blast radius found for "${symbol}"`);
      return;
    }

    console.log(`Blast radius from "${symbol}" (depth ${depth}):\n`);
    for (const r of results) {
      const hopLabel = `${r.hops} hop${r.hops > 1 ? 's' : ''}`;
      const kind = r.node.symbol_kind ?? r.node.kind;
      const loc = `${r.node.file_path}:${r.node.start_line}`;
      console.log(`  [${hopLabel}] ${kind.padEnd(10)} ${r.node.name} (${loc})`);
    }
    console.log(`\n  Total: ${results.length} nodes in blast radius`);
    return;
  }

  if (command === 'stats') {
    const s = getStats(graph);
    console.log('Graph statistics:\n');
    console.log(`  Files:    ${s.files}`);
    console.log(`  Symbols:  ${s.symbols}`);
    console.log('');
    console.log('  Edges by kind:');
    for (const [kind, count] of Object.entries(s.edges_by_kind)) {
      console.log(`    ${kind}: ${count}`);
    }
    console.log('');
    console.log('  Top 10 connected nodes:');
    for (const t of s.top_connected) {
      console.log(`    ${t.connections.toString().padStart(4)} ${t.name} (${t.file})`);
    }
    return;
  }

  console.error(`Unknown command: ${command}. Run trace-graph help.`);
  process.exit(1);
}

function getFlag(args: string[], flag: string): string | null {
  const idx = args.indexOf(flag);
  if (idx === -1) return null;
  return args[idx + 1] ?? null;
}

function saveGraph(graph: Graph, dir: string): void {
  const serializable = {
    nodes: [...graph.nodes.values()],
    edges: graph.edges,
  };
  writeFileSync(resolve(dir, CACHE_FILE), JSON.stringify(serializable));
}

function loadGraph(dir: string): Graph | null {
  const path = resolve(dir, CACHE_FILE);
  if (!existsSync(path)) return null;

  try {
    const data = JSON.parse(readFileSync(path, 'utf-8'));
    const nodes = new Map<string, any>();
    for (const n of data.nodes) nodes.set(n.id, n);
    return { nodes, edges: data.edges };
  } catch {
    return null;
  }
}

main().catch(err => { console.error(err); process.exit(1); });
