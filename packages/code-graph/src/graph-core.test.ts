// BFS correctness test on a 10-node fixture
import { buildAdjacency, bfsForward, bfsReverse, blastRadius, callers, computeDegrees, directNeighbors } from './graph-core.js';
import type { GraphEdge, EdgeKind } from './schema.js';

// Fixture: 10 nodes, mix of calls/imports/defines
//
//   file:a.ts --defines--> sym:a:foo --calls--> sym:a:bar
//   file:a.ts --imports--> file:b.ts --defines--> sym:b:baz
//   sym:a:foo --calls--> sym:b:baz --calls--> sym:b:qux
//   sym:b:qux --calls_external--> external:sdk
//   file:c.ts --imports--> file:a.ts
//   sym:c:main --calls--> sym:a:foo

const edges: GraphEdge[] = [
  { from: 'file:a.ts', to: 'sym:a:foo', kind: 'defines' },
  { from: 'file:a.ts', to: 'sym:a:bar', kind: 'defines' },
  { from: 'sym:a:foo', to: 'sym:a:bar', kind: 'calls' },
  { from: 'file:a.ts', to: 'file:b.ts', kind: 'imports' },
  { from: 'file:b.ts', to: 'sym:b:baz', kind: 'defines' },
  { from: 'file:b.ts', to: 'sym:b:qux', kind: 'defines' },
  { from: 'sym:a:foo', to: 'sym:b:baz', kind: 'calls' },
  { from: 'sym:b:baz', to: 'sym:b:qux', kind: 'calls' },
  { from: 'sym:b:qux', to: 'external:sdk', kind: 'calls_external' },
  { from: 'file:c.ts', to: 'file:a.ts', kind: 'imports' },
  { from: 'file:c.ts', to: 'sym:c:main', kind: 'defines' },
  { from: 'sym:c:main', to: 'sym:a:foo', kind: 'calls' },
];

const ALL_NODES = [
  'file:a.ts', 'sym:a:foo', 'sym:a:bar', 'file:b.ts',
  'sym:b:baz', 'sym:b:qux', 'external:sdk', 'file:c.ts', 'sym:c:main',
];

let passed = 0;
let failed = 0;

function assert(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

const adj = buildAdjacency(edges);

console.log('graph-core BFS tests:\n');

// Forward from sym:a:foo depth 1 → should find sym:a:bar, sym:b:baz
const fwd1 = bfsForward(adj, 'sym:a:foo', 1);
assert(fwd1.length === 2, 'fwd(foo, 1) finds 2 nodes');
assert(fwd1.some(r => r.id === 'sym:a:bar' && r.hops === 1), 'fwd(foo,1) includes bar at hop 1');
assert(fwd1.some(r => r.id === 'sym:b:baz' && r.hops === 1), 'fwd(foo,1) includes baz at hop 1');

// Forward from sym:a:foo depth 2 → adds sym:b:qux
const fwd2 = bfsForward(adj, 'sym:a:foo', 2);
assert(fwd2.some(r => r.id === 'sym:b:qux' && r.hops === 2), 'fwd(foo,2) includes qux at hop 2');

// Forward depth 3 → reaches external:sdk
const fwd3 = bfsForward(adj, 'sym:a:foo', 3);
assert(fwd3.some(r => r.id === 'external:sdk' && r.hops === 3), 'fwd(foo,3) reaches external:sdk at hop 3');

// Reverse from sym:b:baz depth 1 → sym:a:foo, file:b.ts
const rev1 = bfsReverse(adj, 'sym:b:baz', 1);
assert(rev1.some(r => r.id === 'sym:a:foo'), 'rev(baz,1) includes foo');
assert(rev1.some(r => r.id === 'file:b.ts'), 'rev(baz,1) includes file:b.ts (defines edge)');

// Reverse from sym:a:foo depth 2 → sym:c:main at hop 1, file:a.ts at hop 1, file:c.ts at hop 2
const rev2 = bfsReverse(adj, 'sym:a:foo', 2);
assert(rev2.some(r => r.id === 'sym:c:main' && r.hops === 1), 'rev(foo,2) includes c:main at hop 1');
assert(rev2.some(r => r.id === 'file:a.ts' && r.hops === 1), 'rev(foo,2) includes file:a.ts at hop 1');
assert(rev2.some(r => r.id === 'file:c.ts' && r.hops === 2), 'rev(foo,2) includes file:c.ts at hop 2');

// Blast radius from sym:a:foo depth 2 → union of fwd+rev
const blast = blastRadius(adj, 'sym:a:foo', 2);
assert(blast.length >= 5, `blast(foo,2) finds ≥5 nodes (got ${blast.length})`);
assert(blast.some(r => r.id === 'sym:b:qux'), 'blast(foo,2) includes qux (forward)');
assert(blast.some(r => r.id === 'sym:c:main'), 'blast(foo,2) includes c:main (reverse)');

// Callers of sym:b:baz depth 1 → should be same as reverse
const cal = callers(adj, 'sym:b:baz', 1);
assert(cal.length === rev1.length, 'callers(baz,1) matches reverse BFS');

// Degrees
const degrees = computeDegrees(edges, ALL_NODES);
const fooD = degrees.get('sym:a:foo')!;
assert(fooD.out === 2, 'foo out-degree = 2 (calls bar + baz)');
assert(fooD.in === 2, 'foo in-degree = 2 (defined by file:a.ts + called by c:main)');

// Direct neighbors
const neighbors = directNeighbors(adj, 'sym:a:foo');
assert(neighbors.has('sym:a:bar'), 'neighbors(foo) includes bar');
assert(neighbors.has('sym:b:baz'), 'neighbors(foo) includes baz');
assert(neighbors.has('file:a.ts'), 'neighbors(foo) includes file:a.ts');
assert(neighbors.has('sym:c:main'), 'neighbors(foo) includes c:main');
assert(!neighbors.has('external:sdk'), 'neighbors(foo) does NOT include external:sdk');

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
