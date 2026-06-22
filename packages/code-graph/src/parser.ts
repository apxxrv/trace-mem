import Parser from 'web-tree-sitter';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import type { GraphNode, GraphEdge, UnresolvedCall } from './schema.js';
import { nodeId } from './schema.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

let parser: Parser | null = null;
let tsLang: Parser.Language | null = null;
let tsxLang: Parser.Language | null = null;
let jsLang: Parser.Language | null = null;

export async function initParser(): Promise<void> {
  if (parser) return;

  const wasmDir = resolve(__dirname, '..', 'wasm');
  const webTsPath = dirname(require.resolve('web-tree-sitter'));

  await Parser.init({
    locateFile: (scriptName: string) => {
      if (scriptName === 'tree-sitter.wasm') return resolve(webTsPath, 'tree-sitter.wasm');
      return scriptName;
    },
  });
  parser = new Parser();

  tsLang = await Parser.Language.load(resolve(wasmDir, 'tree-sitter-typescript.wasm'));
  tsxLang = await Parser.Language.load(resolve(wasmDir, 'tree-sitter-tsx.wasm'));
  jsLang = await Parser.Language.load(resolve(wasmDir, 'tree-sitter-javascript.wasm'));
}

function getLang(filePath: string): Parser.Language | null {
  if (filePath.endsWith('.tsx')) return tsxLang;
  if (filePath.endsWith('.ts')) return tsLang;
  if (filePath.endsWith('.js') || filePath.endsWith('.jsx') || filePath.endsWith('.mjs')) return jsLang;
  return null;
}

export interface ParseResult {
  nodes: GraphNode[];
  edges: GraphEdge[];
  unresolved: UnresolvedCall[];
  callSitesTotal: number;
}

export function parseFile(filePath: string, source?: string): ParseResult | null {
  if (!parser) throw new Error('Parser not initialized — call initParser() first');

  const lang = getLang(filePath);
  if (!lang) return null;

  parser.setLanguage(lang);
  const code = source ?? readFileSync(filePath, 'utf-8');
  const tree = parser.parse(code);

  const fileNode: GraphNode = {
    id: nodeId(filePath),
    kind: 'file',
    file_path: filePath,
    name: filePath,
    start_line: 1,
    end_line: code.split('\n').length,
    exported: false,
  };

  const nodes: GraphNode[] = [fileNode];
  const edges: GraphEdge[] = [];
  const unresolved: UnresolvedCall[] = [];
  let callSitesTotal = 0;

  const exportedNames = new Set<string>();
  const localBindings = new Map<string, string>();

  // First pass: collect exports and definitions
  walkTree(tree.rootNode, (node) => {
    if (node.type === 'export_statement') {
      const decl = node.namedChildren.find(c =>
        c.type === 'function_declaration' ||
        c.type === 'class_declaration' ||
        c.type === 'lexical_declaration'
      );
      if (decl) {
        const names = extractDeclaredNames(decl);
        for (const n of names) exportedNames.add(n);
      }
    }

    if (
      node.type === 'function_declaration' ||
      node.type === 'class_declaration'
    ) {
      const nameNode = node.childForFieldName('name');
      if (nameNode) {
        const name = nameNode.text;
        const isExported = exportedNames.has(name) || node.parent?.type === 'export_statement';
        const symbolKind = node.type === 'class_declaration' ? 'class' as const : 'function' as const;
        const sym: GraphNode = {
          id: nodeId(filePath, name),
          kind: 'symbol',
          file_path: filePath,
          name,
          symbol_kind: symbolKind,
          start_line: node.startPosition.row + 1,
          end_line: node.endPosition.row + 1,
          exported: isExported,
        };
        nodes.push(sym);
        edges.push({ from: fileNode.id, to: sym.id, kind: 'defines' });
        localBindings.set(name, sym.id);

        if (symbolKind === 'class') {
          extractMethods(node, filePath, sym.id, nodes, edges, isExported, exportedNames);
        }
      }
    }

    if (node.type === 'lexical_declaration' || node.type === 'variable_declaration') {
      for (const declarator of node.namedChildren) {
        if (declarator.type !== 'variable_declarator') continue;
        const nameNode = declarator.childForFieldName('name');
        const value = declarator.childForFieldName('value');
        if (!nameNode || !value) continue;

        const isArrowOrFn = value.type === 'arrow_function' || value.type === 'function_expression';
        if (!isArrowOrFn) continue;

        const name = nameNode.text;
        const isExported = exportedNames.has(name) || node.parent?.type === 'export_statement';
        const sym: GraphNode = {
          id: nodeId(filePath, name),
          kind: 'symbol',
          file_path: filePath,
          name,
          symbol_kind: 'const_fn',
          start_line: node.startPosition.row + 1,
          end_line: node.endPosition.row + 1,
          exported: isExported,
        };
        nodes.push(sym);
        edges.push({ from: fileNode.id, to: sym.id, kind: 'defines' });
        localBindings.set(name, sym.id);
      }
    }
  });

  // Second pass: collect call sites
  walkTree(tree.rootNode, (node) => {
    if (node.type === 'call_expression') {
      callSitesTotal++;
      const fn = node.childForFieldName('function');
      if (!fn) return;

      const calleeName = extractCalleeName(fn);
      if (!calleeName) return;

      // Try to resolve
      const resolved = localBindings.get(calleeName);
      if (resolved) {
        const callerSym = findEnclosingSymbol(node, nodes, filePath);
        if (callerSym) {
          edges.push({ from: callerSym.id, to: resolved, kind: 'calls' });
        }
      } else if (fn.type === 'member_expression') {
        unresolved.push({
          file_path: filePath,
          line: node.startPosition.row + 1,
          callee_name: calleeName,
          reason: 'method_dispatch',
        });
      } else {
        unresolved.push({
          file_path: filePath,
          line: node.startPosition.row + 1,
          callee_name: calleeName,
          reason: 'unknown_binding',
        });
      }
    }
  });

  return { nodes, edges, unresolved, callSitesTotal };
}

function extractMethods(
  classNode: Parser.SyntaxNode,
  filePath: string,
  classId: string,
  nodes: GraphNode[],
  edges: GraphEdge[],
  classExported: boolean,
  _exportedNames: Set<string>,
): void {
  const body = classNode.childForFieldName('body');
  if (!body) return;

  for (const member of body.namedChildren) {
    if (member.type !== 'method_definition' && member.type !== 'public_field_definition') continue;
    const nameNode = member.childForFieldName('name');
    if (!nameNode) continue;
    const name = nameNode.text;
    const sym: GraphNode = {
      id: nodeId(filePath, `${classNode.childForFieldName('name')?.text}.${name}`),
      kind: 'symbol',
      file_path: filePath,
      name,
      symbol_kind: 'method',
      start_line: member.startPosition.row + 1,
      end_line: member.endPosition.row + 1,
      exported: classExported,
    };
    nodes.push(sym);
    edges.push({ from: classId, to: sym.id, kind: 'member_of' });
  }
}

function extractDeclaredNames(node: Parser.SyntaxNode): string[] {
  const names: string[] = [];
  if (node.type === 'function_declaration' || node.type === 'class_declaration') {
    const n = node.childForFieldName('name');
    if (n) names.push(n.text);
  } else if (node.type === 'lexical_declaration' || node.type === 'variable_declaration') {
    for (const child of node.namedChildren) {
      if (child.type === 'variable_declarator') {
        const n = child.childForFieldName('name');
        if (n) names.push(n.text);
      }
    }
  }
  return names;
}

function extractCalleeName(fn: Parser.SyntaxNode): string | null {
  if (fn.type === 'identifier') return fn.text;
  if (fn.type === 'member_expression') {
    const prop = fn.childForFieldName('property');
    return prop ? prop.text : null;
  }
  return null;
}

function findEnclosingSymbol(node: Parser.SyntaxNode, symbols: GraphNode[], filePath: string): GraphNode | null {
  const line = node.startPosition.row + 1;
  let best: GraphNode | null = null;
  let bestSize = Infinity;

  for (const sym of symbols) {
    if (sym.kind !== 'symbol') continue;
    if (sym.file_path !== filePath) continue;
    if (line >= sym.start_line && line <= sym.end_line) {
      const size = sym.end_line - sym.start_line;
      if (size < bestSize) {
        best = sym;
        bestSize = size;
      }
    }
  }
  return best;
}

function walkTree(node: Parser.SyntaxNode, visitor: (n: Parser.SyntaxNode) => void): void {
  visitor(node);
  for (const child of node.namedChildren) {
    walkTree(child, visitor);
  }
}
