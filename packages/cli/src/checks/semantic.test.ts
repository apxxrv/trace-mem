import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractJsonObject } from './semantic.js';

test('extractJsonObject: extracts a bare JSON object', () => {
  assert.equal(extractJsonObject('{"violations":[]}'), '{"violations":[]}');
});

test('extractJsonObject: strips ```json fences and trims to the brace span', () => {
  const text = '```json\n{"violations":[]}\n```';
  // Returns the {...} span only — leading/trailing newlines from the fence are dropped.
  assert.equal(extractJsonObject(text), '{"violations":[]}');
});

test('extractJsonObject: pulls the object out of surrounding prose', () => {
  const text = 'Here is my analysis:\n{"violations":[{"rule_id":"r1"}]}\nHope that helps.';
  assert.equal(extractJsonObject(text), '{"violations":[{"rule_id":"r1"}]}');
});

test('extractJsonObject: handles nested objects (outermost span)', () => {
  const text = '{"violations":[{"rule_id":"r1","loc":{"line":3}}]}';
  assert.equal(extractJsonObject(text), text);
  // and it round-trips through JSON.parse
  assert.equal(JSON.parse(extractJsonObject(text)!).violations[0].loc.line, 3);
});

test('extractJsonObject: returns null when no object present', () => {
  assert.equal(extractJsonObject('no json here'), null);
  assert.equal(extractJsonObject(''), null);
});
