import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileMatchesGlob, matchRulesToFiles, type RuleWithScopes } from './scope-matcher.js';
import type { RuleScope } from '../types.js';

// ── fileMatchesGlob ───────────────────────────────────────────────────────

test('fileMatchesGlob: matches a recursive directory glob', () => {
  assert.equal(fileMatchesGlob('src/api/users.ts', 'src/**'), true);
  assert.equal(fileMatchesGlob('src/api/users.ts', 'src/api/**'), true);
});

test('fileMatchesGlob: matches an extension glob anywhere in the tree', () => {
  assert.equal(fileMatchesGlob('packages/cli/src/foo.ts', '**/*.ts'), true);
  assert.equal(fileMatchesGlob('foo.ts', '**/*.ts'), true);
});

test('fileMatchesGlob: does not match outside the scoped directory', () => {
  assert.equal(fileMatchesGlob('lib/api/users.ts', 'src/**'), false);
  assert.equal(fileMatchesGlob('src/foo.js', '**/*.ts'), false);
});

test('fileMatchesGlob: strips leading ./ from both path and pattern', () => {
  assert.equal(fileMatchesGlob('./src/foo.ts', 'src/**'), true);
  assert.equal(fileMatchesGlob('src/foo.ts', './src/**'), true);
  assert.equal(fileMatchesGlob('./src/foo.ts', './src/**'), true);
});

test('fileMatchesGlob: dot:true means dotfiles match a bare wildcard', () => {
  // Without { dot: true } minimatch would return false here — this locks in the option.
  assert.equal(fileMatchesGlob('.env', '*'), true);
  assert.equal(fileMatchesGlob('config/.env.local', 'config/*'), true);
});

// ── matchRulesToFiles ─────────────────────────────────────────────────────

function scope(pattern: string): RuleScope {
  return { id: `scope_${pattern}`, rule_id: 'r', scope_type: 'glob' as RuleScope['scope_type'], pattern, description: null };
}

function rule(id: string, severity: string, patterns: string[]): RuleWithScopes {
  return {
    id,
    title: id,
    statement: '',
    category: 'correctness',
    severity,
    enforcement_mode: 'warn',
    check_type: 'deterministic',
    check_spec: null,
    scopes: patterns.map(scope),
  };
}

test('matchRulesToFiles: returns only rules with at least one matched file', () => {
  const rules = [rule('a', 'warn', ['src/**']), rule('b', 'warn', ['docs/**'])];
  const matched = matchRulesToFiles(['src/foo.ts'], rules);
  assert.equal(matched.length, 1);
  assert.equal(matched[0].rule.id, 'a');
});

test('matchRulesToFiles: sorts by severity with block first, unknown last', () => {
  const rules = [
    rule('info', 'info', ['src/**']),
    rule('block', 'block', ['src/**']),
    rule('warn', 'warn', ['src/**']),
    rule('weird', 'not_a_severity', ['src/**']),
  ];
  const matched = matchRulesToFiles(['src/foo.ts'], rules);
  assert.deepEqual(matched.map((m) => m.rule.id), ['block', 'warn', 'info', 'weird']);
});

test('matchRulesToFiles: dedupes matched files and scopes across overlapping globs', () => {
  const r = rule('a', 'warn', ['src/**', '**/*.ts']); // both globs hit the same file
  const matched = matchRulesToFiles(['src/foo.ts'], [r]);
  assert.equal(matched.length, 1);
  assert.deepEqual(matched[0].matched_files, ['src/foo.ts']); // not duplicated
  assert.equal(matched[0].matched_scopes.length, 2); // both scopes recorded
});

test('matchRulesToFiles: collects every matched file for a rule', () => {
  const r = rule('a', 'warn', ['src/**']);
  const matched = matchRulesToFiles(['src/a.ts', 'src/b.ts', 'docs/c.md'], [r]);
  assert.deepEqual(matched[0].matched_files.sort(), ['src/a.ts', 'src/b.ts']);
});

test('matchRulesToFiles: empty changed-file list yields no matches', () => {
  assert.deepEqual(matchRulesToFiles([], [rule('a', 'block', ['src/**'])]), []);
});
