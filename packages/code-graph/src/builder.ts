import { readdirSync, statSync, existsSync, readFileSync } from 'fs';
import { resolve, relative, extname } from 'path';
import { initParser, parseFile } from './parser.js';
import type { Graph, GraphNode, GraphEdge, UnresolvedCall, BuildReport } from './schema.js';
import { nodeId, externalNodeId } from './schema.js';

// RESOLUTION CASCADE (current → future; priced for later sessions):
//
// Current (this spike):
//   1. Same-file binding lookup (local const/function → direct edge)
//   2. Cross-file import binding (import { X } from './foo' → exported symbol match)
//   3. External SDK heuristic (method name + file imports → calls_external to synthetic node)
//
// Future (each step independently improveable):
//   4. this.method() — same-class syntactic resolution (match against class body, no type info)
//   5. Local const x = new Foo(); x.method() — track constructor bindings within a function scope
//   6. ts-morph / TS compiler API — full type-aware resolution for the remaining unknown_binding
//      and complex method_dispatch cases. Heavy dependency; bounded to files that actually need it.
//
// Each step narrows the gap. Current: 42% internal on trace, 25% on Stiled.
// Steps 4+5 (syntactic, no deps) likely get to 60-70%. Step 6 gets to 90%+.

const SUPPORTED_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs']);
const IGNORE_DIRS = new Set(['node_modules', 'dist', '.git', 'coverage', '.next', 'build']);

export async function buildGraph(rootDir: string): Promise<{ graph: Graph; report: BuildReport }> {
  await initParser();

  const files = collectFiles(rootDir);
  const allFiles = new Set(files.map(f => relative(rootDir, f)));
  const allNodes = new Map<string, GraphNode>();
  const allEdges: GraphEdge[] = [];
  const allUnresolved: UnresolvedCall[] = [];
  let totalCallSites = 0;
  const parseErrors: string[] = [];

  // Parse all files
  for (const absPath of files) {
    const relPath = relative(rootDir, absPath);
    try {
      const source = readFileSync(absPath, 'utf-8');
      const result = parseFile(relPath, source);
      if (!result) continue;
      for (const node of result.nodes) allNodes.set(node.id, node);
      allEdges.push(...result.edges);
      allUnresolved.push(...result.unresolved);
      totalCallSites += result.callSitesTotal;
    } catch (err: any) {
      parseErrors.push(`${relPath}: ${err.message}`);
    }
  }

  // Build export index for cross-file symbol resolution
  const exportIndex = buildExportIndex(allNodes);

  // Add file→file import edges and build symbol-level import bindings
  const { fileEdges, bindings, externalImports } = resolveAllImports(files, rootDir, allFiles, exportIndex);
  allEdges.push(...fileEdges);

  // Create synthetic external package nodes
  // These are future anchor points for environmental constraints (dead ends about SDK behavior)
  for (const pkg of externalImports) {
    const extId = externalNodeId(pkg);
    if (!allNodes.has(extId)) {
      allNodes.set(extId, {
        id: extId,
        kind: 'external',
        file_path: pkg,
        name: pkg,
        start_line: 0,
        end_line: 0,
        exported: false,
      });
    }
  }

  // Second pass: resolve unresolved calls using import bindings + create external edges
  const stillUnresolved: UnresolvedCall[] = [];
  let crossFileResolved = 0;
  let externalCallSites = 0;

  for (const ur of allUnresolved) {
    // Method dispatch on known external clients → calls_external edge
    if (ur.reason === 'method_dispatch') {
      const pkg = identifyExternalPackage(ur, files, rootDir);
      if (pkg) {
        externalCallSites++;
        const extId = externalNodeId(pkg);
        if (!allNodes.has(extId)) {
          allNodes.set(extId, {
            id: extId, kind: 'external', file_path: pkg, name: pkg,
            start_line: 0, end_line: 0, exported: false,
          });
          externalImports.add(pkg);
        }
        const caller = findEnclosingNode(ur, allNodes);
        if (caller) {
          allEdges.push({ from: caller.id, to: extId, kind: 'calls_external' });
        }
        continue;
      }
      stillUnresolved.push(ur);
      continue;
    }

    if (ur.reason === 'dynamic_import' || ur.reason === 're_export') {
      stillUnresolved.push(ur);
      continue;
    }

    // unknown_binding — try import bindings first
    const binding = bindings.get(`${ur.file_path}:${ur.callee_name}`);
    if (binding) {
      const caller = findEnclosingNode(ur, allNodes);
      if (caller) {
        allEdges.push({ from: caller.id, to: binding, kind: 'calls' });
        crossFileResolved++;
      } else {
        stillUnresolved.push(ur);
      }
    } else if (isBuiltinGlobal(ur.callee_name)) {
      externalCallSites++;
    } else {
      stillUnresolved.push(ur);
    }
  }

  // Compute split metrics
  const internalCallSites = totalCallSites - externalCallSites;
  const internalResolved = internalCallSites - stillUnresolved.length;

  const breakdown: Record<string, number> = {};
  for (const ur of stillUnresolved) {
    breakdown[ur.reason] = (breakdown[ur.reason] ?? 0) + 1;
  }

  const report: BuildReport = {
    files_parsed: files.length,
    nodes_total: allNodes.size,
    edges_total: allEdges.length,
    internal_call_sites: internalCallSites,
    internal_resolved: internalResolved,
    internal_resolution_rate: internalCallSites > 0 ? internalResolved / internalCallSites : 1,
    external_call_sites: externalCallSites,
    call_sites_total: totalCallSites,
    call_sites_resolved: internalResolved + externalCallSites,
    unresolved_breakdown: breakdown,
    unresolved_samples: stillUnresolved.slice(0, 20),
    parse_errors: parseErrors,
  };

  return { graph: { nodes: allNodes, edges: allEdges }, report };
}

function collectFiles(dir: string): string[] {
  const results: string[] = [];
  function walk(d: string) {
    let entries;
    try { entries = readdirSync(d); } catch { return; }
    for (const entry of entries) {
      if (IGNORE_DIRS.has(entry)) continue;
      const full = resolve(d, entry);
      let stat;
      try { stat = statSync(full); } catch { continue; }
      if (stat.isDirectory()) walk(full);
      else if (SUPPORTED_EXTS.has(extname(entry))) results.push(full);
    }
  }
  walk(dir);
  return results;
}

function buildExportIndex(nodes: Map<string, GraphNode>): Map<string, GraphNode> {
  const index = new Map<string, GraphNode>();
  for (const node of nodes.values()) {
    if (node.kind === 'symbol' && node.exported) {
      const key = `${node.file_path}:${node.name}`;
      index.set(key, node);
    }
  }
  return index;
}

interface ImportResolution {
  fileEdges: GraphEdge[];
  bindings: Map<string, string>;
  externalImports: Set<string>;
}

function resolveAllImports(
  files: string[],
  rootDir: string,
  allFiles: Set<string>,
  exportIndex: Map<string, GraphNode>,
): ImportResolution {
  const fileEdges: GraphEdge[] = [];
  const bindings = new Map<string, string>();
  const externalImports = new Set<string>();
  const seenFileEdges = new Set<string>();

  for (const absPath of files) {
    const relPath = relative(rootDir, absPath);
    let source: string;
    try { source = readFileSync(absPath, 'utf-8'); } catch { continue; }

    // Named imports: import { X, Y } from './path' or from 'package'
    const importRe = /import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+['"]([^'"]+)['"]/g;
    let match;
    while ((match = importRe.exec(source)) !== null) {
      const names = match[1].split(',').map(s => {
        const parts = s.trim().split(/\s+as\s+/);
        return { imported: parts[0].trim(), local: (parts[1] ?? parts[0]).trim() };
      }).filter(n => n.imported && !n.imported.startsWith('type '));
      const importPath = match[2];

      if (importPath.startsWith('.')) {
        const resolvedFile = resolveImportPath(relPath, importPath, allFiles);
        if (resolvedFile) {
          // File→file import edge
          const edgeKey = `${relPath}→${resolvedFile}`;
          if (!seenFileEdges.has(edgeKey)) {
            seenFileEdges.add(edgeKey);
            fileEdges.push({ from: nodeId(relPath), to: nodeId(resolvedFile), kind: 'imports' });
          }
          // Symbol-level bindings
          for (const { imported, local } of names) {
            const exportKey = `${resolvedFile}:${imported}`;
            const target = exportIndex.get(exportKey);
            if (target) {
              bindings.set(`${relPath}:${local}`, target.id);
            }
          }
        }
      } else {
        const pkg = extractPackageName(importPath);
        externalImports.add(pkg);
      }
    }

    // Default imports: import X from './path' or from 'package'
    const defaultRe = /import\s+(\w+)\s+from\s+['"]([^'"]+)['"]/g;
    while ((match = defaultRe.exec(source)) !== null) {
      const local = match[1];
      const importPath = match[2];

      if (importPath.startsWith('.')) {
        const resolvedFile = resolveImportPath(relPath, importPath, allFiles);
        if (resolvedFile) {
          const edgeKey = `${relPath}→${resolvedFile}`;
          if (!seenFileEdges.has(edgeKey)) {
            seenFileEdges.add(edgeKey);
            fileEdges.push({ from: nodeId(relPath), to: nodeId(resolvedFile), kind: 'imports' });
          }
          const exportKey = `${resolvedFile}:default`;
          const target = exportIndex.get(exportKey);
          if (target) {
            bindings.set(`${relPath}:${local}`, target.id);
          }
        }
      } else {
        const pkg = extractPackageName(importPath);
        externalImports.add(pkg);
      }
    }

    // Side-effect imports: import './path' or import 'package'
    const sideEffectRe = /import\s+['"]([^'"]+)['"]/g;
    while ((match = sideEffectRe.exec(source)) !== null) {
      const importPath = match[1];
      if (importPath.startsWith('.')) {
        const resolvedFile = resolveImportPath(relPath, importPath, allFiles);
        if (resolvedFile) {
          const edgeKey = `${relPath}→${resolvedFile}`;
          if (!seenFileEdges.has(edgeKey)) {
            seenFileEdges.add(edgeKey);
            fileEdges.push({ from: nodeId(relPath), to: nodeId(resolvedFile), kind: 'imports' });
          }
        }
      } else {
        externalImports.add(extractPackageName(importPath));
      }
    }
  }

  return { fileEdges, bindings, externalImports };
}

function resolveImportPath(fromFile: string, importPath: string, allFiles: Set<string>): string | null {
  const fromDir = fromFile.includes('/') ? fromFile.substring(0, fromFile.lastIndexOf('/')) : '.';
  let target = fromDir === '.' ? importPath.replace('./', '') : `${fromDir}/${importPath.replace('./', '')}`;

  // Normalize ../ paths
  const parts = target.split('/');
  const normalized: string[] = [];
  for (const p of parts) {
    if (p === '..') normalized.pop();
    else if (p !== '.') normalized.push(p);
  }
  target = normalized.join('/');

  // Strip .js extension (TS convention: import from './foo.js' resolves to foo.ts)
  target = target.replace(/\.js$/, '');

  const candidates = [
    target + '.ts',
    target + '.tsx',
    target + '.js',
    target + '.jsx',
    target + '/index.ts',
    target + '/index.tsx',
    target + '/index.js',
  ];

  for (const c of candidates) {
    if (allFiles.has(c)) return c;
  }
  return null;
}

function extractPackageName(specifier: string): string {
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/');
    return parts.slice(0, 2).join('/');
  }
  return specifier.split('/')[0];
}

// Per-file cache: which external packages does each file import?
const fileExternalImportsCache = new Map<string, Set<string>>();

function getFileExternalImports(filePath: string, rootDir: string): Set<string> {
  if (fileExternalImportsCache.has(filePath)) return fileExternalImportsCache.get(filePath)!;
  const absPath = resolve(rootDir, filePath);
  let source: string;
  try { source = readFileSync(absPath, 'utf-8'); } catch { return new Set(); }

  const pkgs = new Set<string>();
  const importRe = /from\s+['"]([^'"]+)['"]/g;
  let m;
  while ((m = importRe.exec(source)) !== null) {
    const spec = m[1];
    if (!spec.startsWith('.')) pkgs.add(extractPackageName(spec));
  }
  fileExternalImportsCache.set(filePath, pkgs);
  return pkgs;
}

// Known SDK method names that are definitely external (not repo-defined)
const KNOWN_SDK_METHODS = new Set([
  // Supabase
  'from', 'select', 'insert', 'update', 'delete', 'upsert', 'eq', 'neq',
  'is', 'in', 'gt', 'lt', 'gte', 'lte', 'like', 'ilike', 'or', 'and',
  'order', 'limit', 'range', 'single', 'maybeSingle', 'rpc', 'textSearch',
  'head', 'count', 'csv', 'not',
  // Anthropic/OpenAI
  'create', 'completions', 'messages',
  // Node.js built-in object methods
  'toString', 'toFixed', 'toISOString', 'toLocaleDateString', 'toLocaleString',
  'toJSON', 'valueOf',
  // Promise/stream
  'then', 'catch', 'finally', 'pipe', 'on', 'emit', 'once',
  // Array/Set/Map (already in BUILTIN_GLOBALS but also appear as method_dispatch)
  'push', 'pop', 'shift', 'unshift', 'splice', 'slice', 'map', 'filter',
  'reduce', 'find', 'findIndex', 'some', 'every', 'includes', 'indexOf',
  'forEach', 'flat', 'flatMap', 'sort', 'reverse', 'fill', 'concat',
  'has', 'get', 'set', 'delete', 'add', 'clear', 'keys', 'values', 'entries',
  // String
  'startsWith', 'endsWith', 'replace', 'replaceAll', 'split', 'trim',
  'toLowerCase', 'toUpperCase', 'padStart', 'padEnd', 'match', 'test',
  'substring', 'charAt', 'charCodeAt', 'codePointAt', 'normalize', 'repeat',
  // Console/process
  'log', 'error', 'warn', 'info', 'debug',
  'exit', 'cwd',
  // JSON/Math/Object
  'stringify', 'parse', 'assign', 'freeze', 'defineProperty',
  'floor', 'ceil', 'round', 'max', 'min', 'abs', 'random',
  // FS
  'readFileSync', 'writeFileSync', 'existsSync', 'readdirSync', 'statSync',
  'readFile', 'writeFile', 'mkdir', 'rmdir', 'unlink',
  // Path
  'join', 'resolve', 'dirname', 'basename', 'extname', 'relative',
  // web-tree-sitter
  'setLanguage', 'load',
]);

// Heuristic: identify if an unresolved method_dispatch call is on an external SDK client
function identifyExternalPackage(ur: UnresolvedCall, files: string[], rootDir: string): string | null {
  // If the method name is a known SDK/stdlib method, attribute to the dominant external package
  if (KNOWN_SDK_METHODS.has(ur.callee_name)) {
    const filePkgs = getFileExternalImports(ur.file_path, rootDir);
    if (filePkgs.size > 0) {
      // Return the most likely package based on method name
      if (['from', 'select', 'insert', 'update', 'delete', 'upsert', 'eq', 'neq',
           'is', 'in', 'gt', 'lt', 'gte', 'lte', 'like', 'ilike', 'or', 'and',
           'order', 'limit', 'range', 'single', 'maybeSingle', 'rpc', 'textSearch',
           'head', 'count', 'not'].includes(ur.callee_name) && filePkgs.has('@supabase/supabase-js')) {
        return '@supabase/supabase-js';
      }
      if (['create', 'messages', 'completions'].includes(ur.callee_name) && filePkgs.has('@anthropic-ai/sdk')) {
        return '@anthropic-ai/sdk';
      }
      if (['create', 'completions', 'chat'].includes(ur.callee_name) && filePkgs.has('openai')) {
        return 'openai';
      }
      // Generic stdlib method — classify as external but don't assign to a specific package
      return 'stdlib';
    }
    // Known method but no external imports identified — still external (stdlib)
    return 'stdlib';
  }

  return null;
}

const BUILTIN_GLOBALS = new Set([
  'log', 'error', 'warn', 'info', 'debug', 'trace',
  'stringify', 'parse', 'keys', 'values', 'entries', 'assign', 'freeze',
  'resolve', 'reject', 'all', 'race', 'allSettled',
  'exit', 'env', 'cwd',
  'join', 'resolve', 'dirname', 'basename', 'extname', 'relative',
  'now', 'floor', 'ceil', 'round', 'max', 'min', 'abs', 'random',
  'isArray', 'from', 'of',
  'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval',
  'push', 'pop', 'shift', 'unshift', 'splice', 'slice', 'map', 'filter',
  'reduce', 'find', 'findIndex', 'some', 'every', 'includes', 'indexOf',
  'forEach', 'flat', 'flatMap', 'sort', 'reverse', 'fill', 'concat',
  'startsWith', 'endsWith', 'replace', 'replaceAll', 'split', 'trim',
  'toLowerCase', 'toUpperCase', 'padStart', 'padEnd', 'match', 'test',
  'has', 'get', 'set', 'delete', 'add', 'clear', 'size',
  'write', 'read', 'close', 'on', 'emit', 'once', 'pipe',
  'then', 'catch', 'finally',
]);

function isBuiltinGlobal(name: string): boolean {
  return BUILTIN_GLOBALS.has(name);
}

function findEnclosingNode(ur: UnresolvedCall, nodes: Map<string, GraphNode>): GraphNode | null {
  let best: GraphNode | null = null;
  let bestSize = Infinity;
  for (const node of nodes.values()) {
    if (node.kind !== 'symbol') continue;
    if (node.file_path !== ur.file_path) continue;
    if (ur.line >= node.start_line && ur.line <= node.end_line) {
      const size = node.end_line - node.start_line;
      if (size < bestSize) {
        best = node;
        bestSize = size;
      }
    }
  }
  return best;
}
