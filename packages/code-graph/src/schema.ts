export type NodeKind = 'file' | 'symbol' | 'external';
export type SymbolKind = 'function' | 'method' | 'class' | 'const_fn';
export type EdgeKind = 'calls' | 'calls_external' | 'imports' | 'defines' | 'member_of';

export interface GraphNode {
  id: string;
  kind: NodeKind;
  file_path: string;
  name: string;
  symbol_kind?: SymbolKind;
  start_line: number;
  end_line: number;
  exported: boolean;
}

export interface GraphEdge {
  from: string;
  to: string;
  kind: EdgeKind;
}

export interface Graph {
  nodes: Map<string, GraphNode>;
  edges: GraphEdge[];
}

export interface UnresolvedCall {
  file_path: string;
  line: number;
  callee_name: string;
  reason: 'method_dispatch' | 'dynamic_import' | 're_export' | 'unknown_binding';
}

export interface BuildReport {
  files_parsed: number;
  nodes_total: number;
  edges_total: number;
  // Split metrics: internal = target is repo-defined; external = target is in node_modules
  internal_call_sites: number;
  internal_resolved: number;
  internal_resolution_rate: number;
  external_call_sites: number;
  // Legacy totals (for backward compat in stats display)
  call_sites_total: number;
  call_sites_resolved: number;
  unresolved_breakdown: Record<string, number>;
  unresolved_samples: UnresolvedCall[];
  parse_errors: string[];
}

export function nodeId(filePath: string, name?: string): string {
  if (!name) return `file:${filePath}`;
  return `sym:${filePath}:${name}`;
}

// Synthetic nodes for external packages — future anchor points for environmental constraints
export function externalNodeId(pkg: string): string {
  return `external:${pkg}`;
}
