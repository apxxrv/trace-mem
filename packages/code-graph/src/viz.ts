import { readFileSync, writeFileSync, existsSync } from 'fs';
import { resolve } from 'path';
import type { GraphNode, GraphEdge } from './schema.js';
import { buildAdjacency, blastRadius, computeDegrees } from './graph-core.js';

interface VizOptions {
  dir: string;
  focus?: string;
  hops: number;
  out: string;
}

interface VizNode {
  id: string;
  name: string;
  kind: string;
  symbol_kind?: string;
  file_path: string;
  start_line: number;
  degree: number;
  hop?: number;
}

interface VizEdge {
  source: string;
  target: string;
  kind: string;
}

export function generateViz(opts: VizOptions): string {
  const graphPath = resolve(opts.dir, '.trace-graph.json');
  if (!existsSync(graphPath)) {
    throw new Error(`No graph found at ${graphPath}. Run 'trace-graph build' first.`);
  }

  const raw = JSON.parse(readFileSync(graphPath, 'utf-8'));
  const nodes: GraphNode[] = raw.nodes;
  const edges: GraphEdge[] = raw.edges;

  const adj = buildAdjacency(edges);
  const degrees = computeDegrees(edges, nodes.map(n => n.id));

  // Performance guard: >1500 nodes → files-only mode
  const filesOnly = nodes.length > 1500;
  let vizNodes: VizNode[];
  let vizEdges: VizEdge[];

  if (filesOnly) {
    const fileNodes = nodes.filter(n => n.kind === 'file');
    const fileIds = new Set(fileNodes.map(n => n.id));
    vizNodes = fileNodes.map(n => ({
      id: n.id, name: n.name, kind: n.kind, file_path: n.file_path,
      start_line: n.start_line, degree: degrees.get(n.id)?.total ?? 0,
    }));
    vizEdges = edges
      .filter(e => e.kind === 'imports' && fileIds.has(e.from) && fileIds.has(e.to))
      .map(e => ({ source: e.from, target: e.to, kind: e.kind }));
  } else {
    vizNodes = nodes.map(n => ({
      id: n.id, name: n.name, kind: n.kind, symbol_kind: n.symbol_kind,
      file_path: n.file_path, start_line: n.start_line,
      degree: degrees.get(n.id)?.total ?? 0,
    }));
    vizEdges = edges.map(e => ({ source: e.from, target: e.to, kind: e.kind }));
  }

  // Precompute focus blast radius if --focus given
  let focusId: string | null = null;
  let focusHops: Map<string, number> = new Map();

  if (opts.focus) {
    const target = findNode(nodes, opts.focus);
    if (target) {
      focusId = target.id;
      const blast = blastRadius(adj, focusId, opts.hops);
      focusHops.set(focusId, 0);
      for (const r of blast) focusHops.set(r.id, r.hops);

      // Annotate nodes with hop distance
      for (const vn of vizNodes) {
        vn.hop = focusHops.get(vn.id) ?? -1;
      }
    }
  }

  const html = renderHTML(vizNodes, vizEdges, focusId, opts.hops, filesOnly);
  const outPath = resolve(opts.out);
  writeFileSync(outPath, html);
  return outPath;
}

function findNode(nodes: GraphNode[], name: string): GraphNode | null {
  for (const n of nodes) {
    if (n.kind === 'symbol' && n.name === name) return n;
  }
  for (const n of nodes) {
    if (n.kind === 'file' && (n.file_path === name || n.file_path.endsWith(`/${name}`) || n.file_path.endsWith(name))) return n;
  }
  for (const n of nodes) {
    if (n.kind === 'symbol' && n.id.includes(name)) return n;
  }
  return null;
}

function renderHTML(
  nodes: VizNode[],
  edges: VizEdge[],
  focusId: string | null,
  maxHops: number,
  filesOnly: boolean,
): string {
  const graphData = JSON.stringify({ nodes, links: edges });

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>trace-graph${focusId ? ` — focus: ${nodes.find(n => n.id === focusId)?.name}` : ''}</title>
<style>
* { margin: 0; padding: 0; box-sizing: border-box; }
body { background: #0d1117; color: #c9d1d9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', monospace; overflow: hidden; }
#graph { width: 100vw; height: 100vh; }
#panel {
  position: fixed; top: 16px; right: 16px; width: 300px;
  background: #161b22; border: 1px solid #30363d; border-radius: 8px;
  padding: 16px; display: none; font-size: 13px; z-index: 10;
  max-height: 80vh; overflow-y: auto;
}
#panel h3 { color: #f0f6fc; margin-bottom: 8px; font-size: 14px; }
#panel .field { margin: 4px 0; }
#panel .label { color: #8b949e; }
#panel .value { color: #c9d1d9; }
#panel .list { margin-top: 8px; padding-left: 16px; }
#panel .list li { margin: 2px 0; color: #8b949e; }
#legend {
  position: fixed; bottom: 16px; left: 16px;
  background: #161b22; border: 1px solid #30363d; border-radius: 8px;
  padding: 12px 16px; font-size: 11px; z-index: 10;
}
#legend .item { display: flex; align-items: center; gap: 8px; margin: 3px 0; }
#legend .dot { width: 10px; height: 10px; border-radius: 50%; }
#mode-badge {
  position: fixed; top: 16px; left: 16px;
  background: #161b22; border: 1px solid #30363d; border-radius: 6px;
  padding: 8px 12px; font-size: 11px; z-index: 10;
}
</style>
</head>
<body>
<div id="graph"></div>
<div id="panel">
  <h3 id="panel-name"></h3>
  <div class="field"><span class="label">File: </span><span class="value" id="panel-file"></span></div>
  <div class="field"><span class="label">Kind: </span><span class="value" id="panel-kind"></span></div>
  <div class="field"><span class="label">Line: </span><span class="value" id="panel-line"></span></div>
  <div class="field"><span class="label">Degree: </span><span class="value" id="panel-degree"></span></div>
  <div class="field"><span class="label">Hop: </span><span class="value" id="panel-hop"></span></div>
  <div id="panel-connections"></div>
</div>
<div id="legend">
  <div class="item"><div class="dot" style="background:#79c0ff"></div>file</div>
  <div class="item"><div class="dot" style="background:#d2a8ff"></div>function / const_fn</div>
  <div class="item"><div class="dot" style="background:#7ee787"></div>class</div>
  <div class="item"><div class="dot" style="background:#ffa657"></div>method</div>
  <div class="item"><div class="dot" style="background:#f85149"></div>external</div>
</div>
<div id="mode-badge">${filesOnly ? '📁 Files-only mode (>1500 nodes) — double-click to expand' : `${nodes.length} nodes · ${edges.length} edges${focusId ? ' · focus mode' : ''}`}</div>

<script src="https://unpkg.com/force-graph@1.44/dist/force-graph.min.js"></script>
<script>
const data = ${graphData};
const focusId = ${focusId ? JSON.stringify(focusId) : 'null'};
const maxHops = ${maxHops};

const COLOR = {
  file: '#79c0ff',
  function: '#d2a8ff',
  const_fn: '#d2a8ff',
  class: '#7ee787',
  method: '#ffa657',
  external: '#f85149',
  symbol: '#d2a8ff',
};

const EDGE_COLOR = {
  calls: 'rgba(139,148,158,0.6)',
  calls_external: 'rgba(248,81,73,0.3)',
  imports: 'rgba(139,148,158,0.2)',
  defines: 'rgba(139,148,158,0.15)',
  member_of: 'rgba(139,148,158,0.15)',
};

function nodeColor(node) {
  if (node.kind === 'external') return COLOR.external;
  if (node.kind === 'file') return COLOR.file;
  return COLOR[node.symbol_kind] || COLOR.symbol;
}

function nodeSize(node) {
  const base = Math.max(2, Math.min(12, 2 + Math.sqrt(node.degree) * 1.5));
  if (focusId && node.id === focusId) return base * 1.6;
  return base;
}

function nodeOpacity(node) {
  if (!focusId) return 1;
  if (node.hop === undefined || node.hop === -1) return 0.08;
  if (node.hop === 0) return 1;
  if (node.hop === 1) return 1;
  if (node.hop === 2) return 0.5;
  return Math.max(0.15, 1 - node.hop * 0.25);
}

function edgeOpacity(link) {
  if (!focusId) return 1;
  const sNode = data.nodes.find(n => n.id === link.source?.id || n.id === link.source);
  const tNode = data.nodes.find(n => n.id === link.target?.id || n.id === link.target);
  const sHop = sNode?.hop ?? -1;
  const tHop = tNode?.hop ?? -1;
  if (sHop === -1 && tHop === -1) return 0.03;
  if (sHop >= 0 && tHop >= 0) return Math.max(0.2, 1 - Math.max(sHop, tHop) * 0.3);
  return 0.05;
}

let hoveredNode = null;
let selectedNode = null;
let currentFocus = focusId;
let hopMap = new Map();

// Initialize hop map from precomputed data
if (focusId) {
  for (const n of data.nodes) {
    if (n.hop !== undefined && n.hop >= 0) hopMap.set(n.id, n.hop);
  }
}

// Client-side BFS for interactive re-focus
function clientBFS(startId, hops) {
  const fwd = new Map();
  const rev = new Map();
  for (const e of data.links) {
    const s = typeof e.source === 'object' ? e.source.id : e.source;
    const t = typeof e.target === 'object' ? e.target.id : e.target;
    if (!fwd.has(s)) fwd.set(s, []);
    fwd.get(s).push(t);
    if (!rev.has(t)) rev.set(t, []);
    rev.get(t).push(s);
  }
  const result = new Map();
  result.set(startId, 0);
  function bfs(adj, start, max) {
    const visited = new Set([start]);
    let frontier = [start];
    for (let h = 1; h <= max; h++) {
      const next = [];
      for (const id of frontier) {
        for (const nb of (adj.get(id) || [])) {
          if (visited.has(nb)) continue;
          visited.add(nb);
          if (!result.has(nb) || result.get(nb) > h) result.set(nb, h);
          next.push(nb);
        }
      }
      frontier = next;
    }
  }
  bfs(fwd, startId, hops);
  bfs(rev, startId, hops);
  return result;
}

function applyFocus(nodeId) {
  currentFocus = nodeId;
  hopMap = clientBFS(nodeId, maxHops);
  for (const n of data.nodes) {
    n.hop = hopMap.get(n.id) ?? -1;
  }
  graph.nodeColor(graph.nodeColor());
  graph.linkColor(graph.linkColor());
  graph.nodeVal(graph.nodeVal());
}

const graph = ForceGraph()(document.getElementById('graph'))
  .graphData(data)
  .backgroundColor('#0d1117')
  .nodeId('id')
  .nodeVal(n => nodeSize(n))
  .nodeColor(n => {
    const c = nodeColor(n);
    const opacity = nodeOpacity(n);
    if (opacity >= 0.9) return c;
    // Desaturate by mixing with background
    return mixColor(c, '#0d1117', 1 - opacity);
  })
  .nodeLabel(n => n.name)
  .linkSource('source')
  .linkTarget('target')
  .linkColor(link => {
    const baseColor = EDGE_COLOR[link.kind] || EDGE_COLOR.calls;
    const opacity = edgeOpacity(link);
    if (opacity > 0.5) return baseColor;
    return baseColor.replace(/[\\d.]+\\)$/, (opacity * 0.5) + ')');
  })
  .linkWidth(link => link.kind === 'calls' || link.kind === 'calls_external' ? 1 : 0.5)
  .linkDirectionalArrowLength(3)
  .linkDirectionalArrowRelPos(1)
  .onNodeHover(node => {
    hoveredNode = node;
    document.body.style.cursor = node ? 'pointer' : 'default';
  })
  .onNodeClick(node => {
    if (!node) return;
    selectedNode = node;
    showPanel(node);
  })
  .onNodeDragEnd(node => { node.fx = node.x; node.fy = node.y; })
  .onBackgroundClick(() => { document.getElementById('panel').style.display = 'none'; })
  .warmupTicks(80)
  .cooldownTicks(200);

// Double-click → re-focus
document.getElementById('graph').addEventListener('dblclick', () => {
  if (hoveredNode) {
    applyFocus(hoveredNode.id);
    document.getElementById('mode-badge').textContent =
      data.nodes.length + ' nodes · focus: ' + hoveredNode.name;
  }
});

function showPanel(node) {
  const panel = document.getElementById('panel');
  panel.style.display = 'block';
  document.getElementById('panel-name').textContent = node.name;
  document.getElementById('panel-file').textContent = node.file_path;
  document.getElementById('panel-kind').textContent = node.symbol_kind || node.kind;
  document.getElementById('panel-line').textContent = node.start_line || '-';
  document.getElementById('panel-degree').textContent = node.degree;
  document.getElementById('panel-hop').textContent = node.hop >= 0 ? node.hop : '-';

  // Show connections
  const conns = document.getElementById('panel-connections');
  const incoming = data.links.filter(l => (l.target?.id || l.target) === node.id).slice(0, 10);
  const outgoing = data.links.filter(l => (l.source?.id || l.source) === node.id).slice(0, 10);
  let html = '';
  if (incoming.length) {
    html += '<div style="margin-top:8px"><span class="label">Callers:</span><ul class="list">';
    for (const l of incoming) {
      const src = data.nodes.find(n => n.id === (l.source?.id || l.source));
      html += '<li>' + (src?.name || '?') + ' (' + l.kind + ')</li>';
    }
    html += '</ul></div>';
  }
  if (outgoing.length) {
    html += '<div style="margin-top:8px"><span class="label">Calls:</span><ul class="list">';
    for (const l of outgoing) {
      const tgt = data.nodes.find(n => n.id === (l.target?.id || l.target));
      html += '<li>' + (tgt?.name || '?') + ' (' + l.kind + ')</li>';
    }
    html += '</ul></div>';
  }
  conns.innerHTML = html;
}

function mixColor(hex, bgHex, amount) {
  const parse = h => [parseInt(h.slice(1,3),16), parseInt(h.slice(3,5),16), parseInt(h.slice(5,7),16)];
  const [r1,g1,b1] = parse(hex);
  const [r2,g2,b2] = parse(bgHex);
  const mix = (a,b) => Math.round(a + (b-a) * amount);
  const r = mix(r1,r2), g = mix(g1,g2), b = mix(b1,b2);
  return '#' + [r,g,b].map(c => c.toString(16).padStart(2,'0')).join('');
}

// If focus is set, zoom to it
if (focusId) {
  setTimeout(() => {
    const focusNode = data.nodes.find(n => n.id === focusId);
    if (focusNode) {
      graph.centerAt(focusNode.x, focusNode.y, 1000);
      graph.zoom(2.5, 1000);
    }
  }, 2000);
}
</script>
</body>
</html>`;
}
