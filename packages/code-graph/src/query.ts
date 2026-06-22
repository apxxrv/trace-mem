import type { Graph, GraphNode, GraphEdge } from './schema.js';

export interface CallerResult {
  node: GraphNode;
  hops: number;
  path: string[];
}

export function findCallers(graph: Graph, symbolName: string, maxDepth: number = 1): CallerResult[] {
  const target = findNodeByName(graph, symbolName);
  if (!target) return [];

  return reverseBFS(graph, target.id, maxDepth);
}

export function blastRadius(graph: Graph, symbolName: string, maxDepth: number = 2): CallerResult[] {
  const target = findNodeByName(graph, symbolName);
  if (!target) return [];

  // Blast radius = forward BFS (what does this call?) + reverse BFS (what calls this?)
  const forward = forwardBFS(graph, target.id, maxDepth);
  const reverse = reverseBFS(graph, target.id, maxDepth);

  // Merge and deduplicate
  const seen = new Set<string>();
  const results: CallerResult[] = [];
  for (const r of [...reverse, ...forward]) {
    if (!seen.has(r.node.id)) {
      seen.add(r.node.id);
      results.push(r);
    }
  }
  return results.sort((a, b) => a.hops - b.hops);
}

export function getStats(graph: Graph): {
  files: number;
  symbols: number;
  edges_by_kind: Record<string, number>;
  top_connected: Array<{ name: string; file: string; connections: number }>;
} {
  const files = [...graph.nodes.values()].filter(n => n.kind === 'file').length;
  const symbols = [...graph.nodes.values()].filter(n => n.kind === 'symbol').length;

  const edgesByKind: Record<string, number> = {};
  for (const e of graph.edges) {
    edgesByKind[e.kind] = (edgesByKind[e.kind] ?? 0) + 1;
  }

  // Count connections per node
  const connectionCount = new Map<string, number>();
  for (const e of graph.edges) {
    connectionCount.set(e.from, (connectionCount.get(e.from) ?? 0) + 1);
    connectionCount.set(e.to, (connectionCount.get(e.to) ?? 0) + 1);
  }

  const topConnected = [...connectionCount.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([id, count]) => {
      const node = graph.nodes.get(id);
      return { name: node?.name ?? id, file: node?.file_path ?? '', connections: count };
    });

  return { files, symbols, edges_by_kind: edgesByKind, top_connected: topConnected };
}

function findNodeByName(graph: Graph, name: string): GraphNode | null {
  // Exact match on symbol nodes
  for (const node of graph.nodes.values()) {
    if (node.kind === 'symbol' && node.name === name) return node;
  }
  // Try file match — exact path or suffix match (allows "store.ts" to find "packages/mcp-server/src/store.ts")
  for (const node of graph.nodes.values()) {
    if (node.kind === 'file' && (
      node.file_path === name ||
      node.file_path.endsWith(`/${name}`) ||
      node.file_path.endsWith(name)
    )) return node;
  }
  // Partial match on symbols (e.g. "Class.method")
  for (const node of graph.nodes.values()) {
    if (node.kind === 'symbol' && node.id.includes(name)) return node;
  }
  return null;
}

const TRAVERSAL_EDGES = new Set<string>(['calls', 'calls_external', 'imports', 'defines', 'member_of']);

function reverseBFS(graph: Graph, targetId: string, maxDepth: number): CallerResult[] {
  const results: CallerResult[] = [];
  const visited = new Set<string>([targetId]);
  let frontier: Array<{ id: string; hops: number; path: string[] }> = [{ id: targetId, hops: 0, path: [] }];

  while (frontier.length > 0) {
    const next: typeof frontier = [];
    for (const { id, hops, path } of frontier) {
      if (hops >= maxDepth) continue;

      for (const edge of graph.edges) {
        if (edge.to !== id) continue;
        if (!TRAVERSAL_EDGES.has(edge.kind)) continue;
        if (visited.has(edge.from)) continue;

        visited.add(edge.from);
        const node = graph.nodes.get(edge.from);
        if (!node) continue;

        const newPath = [...path, node.name];
        results.push({ node, hops: hops + 1, path: newPath });
        next.push({ id: edge.from, hops: hops + 1, path: newPath });
      }
    }
    frontier = next;
  }

  return results;
}

function forwardBFS(graph: Graph, sourceId: string, maxDepth: number): CallerResult[] {
  const results: CallerResult[] = [];
  const visited = new Set<string>([sourceId]);
  let frontier: Array<{ id: string; hops: number; path: string[] }> = [{ id: sourceId, hops: 0, path: [] }];

  while (frontier.length > 0) {
    const next: typeof frontier = [];
    for (const { id, hops, path } of frontier) {
      if (hops >= maxDepth) continue;

      for (const edge of graph.edges) {
        if (edge.from !== id) continue;
        if (!TRAVERSAL_EDGES.has(edge.kind)) continue;
        if (visited.has(edge.to)) continue;

        visited.add(edge.to);
        const node = graph.nodes.get(edge.to);
        if (!node) continue;

        const newPath = [...path, node.name];
        results.push({ node, hops: hops + 1, path: newPath });
        next.push({ id: edge.to, hops: hops + 1, path: newPath });
      }
    }
    frontier = next;
  }

  return results;
}
