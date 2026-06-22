// graph-core.ts — production graph logic for arm 4 and viz.
// All traversal operates on plain {nodes, edges} — no renderer dependency.

import type { GraphNode, GraphEdge, EdgeKind } from './schema.js';

export interface AdjacencyMap {
  forward: Map<string, Array<{ target: string; kind: EdgeKind }>>;
  reverse: Map<string, Array<{ target: string; kind: EdgeKind }>>;
}

export interface BFSResult {
  id: string;
  hops: number;
  path: string[];
  via_edge: EdgeKind;
}

export interface NodeDegree {
  id: string;
  in: number;
  out: number;
  total: number;
}

const TRAVERSAL_KINDS = new Set<EdgeKind>(['calls', 'calls_external', 'imports', 'defines', 'member_of']);

export function buildAdjacency(edges: GraphEdge[]): AdjacencyMap {
  const forward = new Map<string, Array<{ target: string; kind: EdgeKind }>>();
  const reverse = new Map<string, Array<{ target: string; kind: EdgeKind }>>();

  for (const e of edges) {
    if (!forward.has(e.from)) forward.set(e.from, []);
    forward.get(e.from)!.push({ target: e.to, kind: e.kind });

    if (!reverse.has(e.to)) reverse.set(e.to, []);
    reverse.get(e.to)!.push({ target: e.from, kind: e.kind });
  }

  return { forward, reverse };
}

export function bfsForward(adj: AdjacencyMap, startId: string, maxHops: number): BFSResult[] {
  return bfs(adj.forward, startId, maxHops);
}

export function bfsReverse(adj: AdjacencyMap, startId: string, maxHops: number): BFSResult[] {
  return bfs(adj.reverse, startId, maxHops);
}

export function blastRadius(adj: AdjacencyMap, startId: string, maxHops: number): BFSResult[] {
  const fwd = bfsForward(adj, startId, maxHops);
  const rev = bfsReverse(adj, startId, maxHops);
  const seen = new Set<string>();
  const results: BFSResult[] = [];
  for (const r of [...rev, ...fwd]) {
    if (!seen.has(r.id)) {
      seen.add(r.id);
      results.push(r);
    }
  }
  return results.sort((a, b) => a.hops - b.hops);
}

export function callers(adj: AdjacencyMap, startId: string, maxHops: number): BFSResult[] {
  return bfsReverse(adj, startId, maxHops);
}

export function callees(adj: AdjacencyMap, startId: string, maxHops: number): BFSResult[] {
  return bfsForward(adj, startId, maxHops);
}

export function computeDegrees(edges: GraphEdge[], nodeIds: string[]): Map<string, NodeDegree> {
  const degrees = new Map<string, NodeDegree>();
  for (const id of nodeIds) {
    degrees.set(id, { id, in: 0, out: 0, total: 0 });
  }
  for (const e of edges) {
    const fromD = degrees.get(e.from);
    const toD = degrees.get(e.to);
    if (fromD) { fromD.out++; fromD.total++; }
    if (toD) { toD.in++; toD.total++; }
  }
  return degrees;
}

export function directNeighbors(adj: AdjacencyMap, nodeId: string): Set<string> {
  const neighbors = new Set<string>();
  for (const e of adj.forward.get(nodeId) ?? []) neighbors.add(e.target);
  for (const e of adj.reverse.get(nodeId) ?? []) neighbors.add(e.target);
  return neighbors;
}

function bfs(
  adjacency: Map<string, Array<{ target: string; kind: EdgeKind }>>,
  startId: string,
  maxHops: number,
): BFSResult[] {
  const results: BFSResult[] = [];
  const visited = new Set<string>([startId]);
  let frontier: Array<{ id: string; hops: number; path: string[] }> = [
    { id: startId, hops: 0, path: [] },
  ];

  while (frontier.length > 0) {
    const next: typeof frontier = [];
    for (const { id, hops, path } of frontier) {
      if (hops >= maxHops) continue;
      for (const edge of adjacency.get(id) ?? []) {
        if (!TRAVERSAL_KINDS.has(edge.kind)) continue;
        if (visited.has(edge.target)) continue;
        visited.add(edge.target);
        const newPath = [...path, edge.target];
        results.push({ id: edge.target, hops: hops + 1, path: newPath, via_edge: edge.kind });
        next.push({ id: edge.target, hops: hops + 1, path: newPath });
      }
    }
    frontier = next;
  }

  return results;
}
