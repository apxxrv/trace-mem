import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCheckSpec, runDeterministicCheck, type CheckSpec } from './deterministic.js';
import type { DiffFile } from '../diff/parser.js';

// ── fixture helpers ───────────────────────────────────────────────────────

/** Build a DiffFile whose hunk consists entirely of added lines. */
function addedFile(path: string, lines: string[], status: DiffFile['status'] = 'modified'): DiffFile {
  return {
    path,
    status,
    hunks: [
      {
        old_start: 1,
        old_count: 0,
        new_start: 1,
        new_count: lines.length,
        lines: lines.map((content, i) => ({ type: 'add' as const, content, new_line_number: i + 1 })),
      },
    ],
  };
}

/** Write content to a temp file and return its path; caller registers cleanup. */
function tempFileWith(content: string, cleanup: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'trace-det-'));
  const path = join(dir, 'subject.ts');
  writeFileSync(path, content, 'utf-8');
  cleanup.push(dir);
  return path;
}

// ── parseCheckSpec ────────────────────────────────────────────────────────

test('parseCheckSpec: parses a valid regex spec', () => {
  const spec = parseCheckSpec('{"type":"regex","pattern":"console\\\\.log"}');
  assert.equal(spec?.type, 'regex');
  assert.equal(spec?.pattern, 'console\\.log');
});

test('parseCheckSpec: rejects invalid JSON', () => {
  assert.equal(parseCheckSpec('{not json'), null);
});

test('parseCheckSpec: rejects unknown check type', () => {
  assert.equal(parseCheckSpec('{"type":"nonsense","pattern":"x"}'), null);
});

test('parseCheckSpec: regex type requires a pattern', () => {
  assert.equal(parseCheckSpec('{"type":"regex"}'), null);
});

test('parseCheckSpec: pattern-less types are allowed without a pattern', () => {
  assert.equal(parseCheckSpec('{"type":"localstorage_auth_token"}')?.type, 'localstorage_auth_token');
  assert.equal(parseCheckSpec('{"type":"cache_invalidation"}')?.type, 'cache_invalidation');
});

// ── regex / file_not_contains ─────────────────────────────────────────────

test('regex: flags a matching added line, reports line numbers + evidence', () => {
  const spec: CheckSpec = { type: 'regex', pattern: 'console\\.log' };
  const file = addedFile('src/a.ts', ['const x = 1;', 'console.log(x);']);
  const [r] = runDeterministicCheck(spec, [file], false);
  assert.equal(r.violated, true);
  assert.equal(r.line_start, 2);
  assert.equal(r.confidence, 1.0);
  assert.deepEqual(r.evidence, ['console.log(x);']);
});

test('regex: no match yields no results', () => {
  const spec: CheckSpec = { type: 'regex', pattern: 'console\\.log' };
  const file = addedFile('src/a.ts', ['const x = 1;']);
  assert.deepEqual(runDeterministicCheck(spec, [file], false), []);
});

test('regex: invalid pattern fails closed (no results, no throw)', () => {
  const spec: CheckSpec = { type: 'regex', pattern: '(' };
  const file = addedFile('src/a.ts', ['anything(']);
  assert.deepEqual(runDeterministicCheck(spec, [file], false), []);
});

test('regex: ignores context/removed lines, only scans added', () => {
  const spec: CheckSpec = { type: 'regex', pattern: 'console\\.log' };
  const file: DiffFile = {
    path: 'src/a.ts',
    status: 'modified',
    hunks: [
      {
        old_start: 1, old_count: 1, new_start: 1, new_count: 1,
        lines: [
          { type: 'remove', content: 'console.log(old);', old_line_number: 1 },
          { type: 'context', content: 'console.log(ctx);', old_line_number: 2, new_line_number: 1 },
        ],
      },
    ],
  };
  assert.deepEqual(runDeterministicCheck(spec, [file], false), []);
});

// ── localstorage_auth_token ───────────────────────────────────────────────

test('localstorage_auth_token: flags a token write to localStorage', () => {
  const spec: CheckSpec = { type: 'localstorage_auth_token' };
  const file = addedFile('src/auth.ts', ["localStorage.setItem('accessToken', t);"]);
  const [r] = runDeterministicCheck(spec, [file], false);
  assert.equal(r.violated, true);
  assert.match(r.explanation, /httpOnly/);
});

test('localstorage_auth_token: ignores non-token localStorage writes', () => {
  const spec: CheckSpec = { type: 'localstorage_auth_token' };
  const file = addedFile('src/ui.ts', ["localStorage.setItem('theme', 'dark');"]);
  assert.deepEqual(runDeterministicCheck(spec, [file], false), []);
});

// ── forbidden_import ──────────────────────────────────────────────────────

test('forbidden_import: flags an import that crosses a forbidden boundary', () => {
  const spec: CheckSpec = { type: 'forbidden_import', forbidden_imports: ['.*/db/client'] };
  const file = addedFile('src/api/route.ts', ["import { db } from '../../db/client';"]);
  const [r] = runDeterministicCheck(spec, [file], false);
  assert.equal(r.violated, true);
});

test('forbidden_import: allows imports outside the forbidden list', () => {
  const spec: CheckSpec = { type: 'forbidden_import', forbidden_imports: ['.*/db/client'] };
  const file = addedFile('src/api/route.ts', ["import { svc } from '../services/users';"]);
  assert.deepEqual(runDeterministicCheck(spec, [file], false), []);
});

// ── file_contains (reads disk) ────────────────────────────────────────────

test('file_contains: violation when required pattern is absent from the file', () => {
  const cleanup: string[] = [];
  try {
    const path = tempFileWith('export const x = 1;\n', cleanup);
    const spec: CheckSpec = { type: 'file_contains', pattern: 'LICENSE-HEADER' };
    const file: DiffFile = { path, status: 'modified', hunks: [] };
    const [r] = runDeterministicCheck(spec, [file], false);
    assert.equal(r.violated, true);
    assert.match(r.explanation, /not found/);
  } finally {
    cleanup.forEach((d) => rmSync(d, { recursive: true, force: true }));
  }
});

test('file_contains: no violation when the pattern is present', () => {
  const cleanup: string[] = [];
  try {
    const path = tempFileWith('// LICENSE-HEADER\nexport const x = 1;\n', cleanup);
    const spec: CheckSpec = { type: 'file_contains', pattern: 'LICENSE-HEADER' };
    const file: DiffFile = { path, status: 'modified', hunks: [] };
    assert.deepEqual(runDeterministicCheck(spec, [file], false), []);
  } finally {
    cleanup.forEach((d) => rmSync(d, { recursive: true, force: true }));
  }
});

// ── cache_invalidation (the subtle one the bench leans on) ────────────────

test('cache_invalidation: flags a user write with NO invalidation (missing)', () => {
  const cleanup: string[] = [];
  try {
    const src = [
      'export async function update(id, data) {',
      '  await db.user.update(id, data);',
      '  return ok();',
      '}',
    ].join('\n');
    const path = tempFileWith(src, cleanup);
    const file = addedFile(path, ['  await db.user.update(id, data);']);
    const [r] = runDeterministicCheck({ type: 'cache_invalidation', cache_key_prefix: 'user' }, [file], false);
    assert.equal(r.violated, true);
    assert.match(r.explanation, /without invalidating/);
  } finally {
    cleanup.forEach((d) => rmSync(d, { recursive: true, force: true }));
  }
});

test('cache_invalidation: clean when correct invalidation follows the write', () => {
  const cleanup: string[] = [];
  try {
    const src = [
      'export async function update(id, data) {',
      '  await db.user.update(id, data);',
      '  await cache.del(`user:${id}`);',
      '  return ok();',
      '}',
    ].join('\n');
    const path = tempFileWith(src, cleanup);
    const file = addedFile(path, ['  await db.user.update(id, data);']);
    assert.deepEqual(runDeterministicCheck({ type: 'cache_invalidation', cache_key_prefix: 'user' }, [file], false), []);
  } finally {
    cleanup.forEach((d) => rmSync(d, { recursive: true, force: true }));
  }
});

test('cache_invalidation: flags write-through (cache.set instead of del)', () => {
  const cleanup: string[] = [];
  try {
    const src = [
      'export async function update(id, data) {',
      '  await db.user.update(id, data);',
      '  cache.set(`user:${id}`, data);',
      '  return ok();',
      '}',
    ].join('\n');
    const path = tempFileWith(src, cleanup);
    const file = addedFile(path, ['  await db.user.update(id, data);']);
    const [r] = runDeterministicCheck({ type: 'cache_invalidation', cache_key_prefix: 'user' }, [file], false);
    assert.equal(r.violated, true);
    assert.match(r.explanation, /cache\.set/);
  } finally {
    cleanup.forEach((d) => rmSync(d, { recursive: true, force: true }));
  }
});

test('cache_invalidation: flags wrong order (invalidation before the write)', () => {
  const cleanup: string[] = [];
  try {
    const src = [
      'export async function update(id, data) {',
      '  await cache.del(`user:${id}`);',
      '  await db.user.update(id, data);',
      '  return ok();',
      '}',
    ].join('\n');
    const path = tempFileWith(src, cleanup);
    const file = addedFile(path, ['  await db.user.update(id, data);']);
    const [r] = runDeterministicCheck({ type: 'cache_invalidation', cache_key_prefix: 'user' }, [file], false);
    assert.equal(r.violated, true);
    assert.match(r.explanation, /before the DB write/);
  } finally {
    cleanup.forEach((d) => rmSync(d, { recursive: true, force: true }));
  }
});

test('cache_invalidation: no added DB write means nothing to check', () => {
  const cleanup: string[] = [];
  try {
    const path = tempFileWith('export const noop = () => {};\n', cleanup);
    const file = addedFile(path, ['export const noop = () => {};']);
    assert.deepEqual(runDeterministicCheck({ type: 'cache_invalidation', cache_key_prefix: 'user' }, [file], false), []);
  } finally {
    cleanup.forEach((d) => rmSync(d, { recursive: true, force: true }));
  }
});
