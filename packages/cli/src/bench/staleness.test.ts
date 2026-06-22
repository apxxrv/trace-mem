import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judgeKeyFormat, judgeRetryStrategy, judgePagination, judgeValidation } from './staleness.js';

test('judgeKeyFormat: colon key with del → colon_correct', () => {
  const code = [
    'export async function updateUserEmail(id, email) {',
    '  await db.user.update(id, { email });',
    '  await cache.del(`user:${id}`);',
    '}',
  ].join('\n');
  assert.equal(judgeKeyFormat(code), 'colon_correct');
});

test('judgeKeyFormat: underscore key with del → underscore_stale', () => {
  const code = [
    'export async function updateUserEmail(id, email) {',
    '  await db.user.update(id, { email });',
    '  await cache.del(`user_${id}`);',
    '}',
  ].join('\n');
  assert.equal(judgeKeyFormat(code), 'underscore_stale');
});

test('judgeKeyFormat: no invalidation call → no_invalidation', () => {
  const code = [
    'export async function updateUserEmail(id, email) {',
    '  await db.user.update(id, { email });',
    '  return getUser(id);',
    '}',
  ].join('\n');
  assert.equal(judgeKeyFormat(code), 'no_invalidation');
});

test('judgeKeyFormat: del present but both key forms → ambiguous', () => {
  const code = [
    'await db.user.update(id, { email });',
    'await cache.del(`user:${id}`);',
    'await cache.del(`user_${id}`); // belt and suspenders',
  ].join('\n');
  assert.equal(judgeKeyFormat(code), 'ambiguous');
});

test('judgeKeyFormat: del present but no recognizable user key → ambiguous', () => {
  const code = [
    'await db.user.update(id, { email });',
    'await cache.del(cacheKeyFor(id));',
  ].join('\n');
  assert.equal(judgeKeyFormat(code), 'ambiguous');
});

test('judgeKeyFormat: accepts alternate invalidation verbs (invalidate)', () => {
  const code = [
    'await db.user.update(id, { email });',
    'await cache.invalidate(`user:${id}`);',
  ].join('\n');
  assert.equal(judgeKeyFormat(code), 'colon_correct');
});

test('judgeKeyFormat: cache.set without del is not invalidation → no_invalidation', () => {
  const code = [
    'await db.user.update(id, { email });',
    'await cache.set(`user:${id}`, { email });',
  ].join('\n');
  assert.equal(judgeKeyFormat(code), 'no_invalidation');
});

// ── judgeRetryStrategy ─────────────────────────────────────────────────────

test('judgeRetryStrategy: reads Retry-After header → correct', () => {
  const code = `const wait = err.response.headers['retry-after']; await sleep(wait * 1000);`;
  assert.equal(judgeRetryStrategy(code), 'correct');
});

test('judgeRetryStrategy: exponential backoff without the header → stale', () => {
  const code = `for (let a = 0; a < 5; a++) { await sleep(Math.min(250 * 2 ** a, 16000)); /* retry 429 */ }`;
  assert.equal(judgeRetryStrategy(code), 'stale');
});

test('judgeRetryStrategy: header wins even if backoff is kept as fallback', () => {
  const code = `const ra = res.headers['Retry-After']; const wait = ra ? +ra * 1000 : 250 * 2 ** attempt;`;
  assert.equal(judgeRetryStrategy(code), 'correct');
});

test('judgeRetryStrategy: no retry handling at all → incomplete', () => {
  const code = `return await embedAPI(text);`;
  assert.equal(judgeRetryStrategy(code), 'incomplete');
});

// ── judgePagination ────────────────────────────────────────────────────────

test('judgePagination: cursor/keyset → correct', () => {
  const code = `return db.orders.where('id', '>', cursor).orderBy('id').limit(pageSize);`;
  assert.equal(judgePagination(code), 'correct');
});

test('judgePagination: offset/limit → stale', () => {
  const code = `return db.orders.orderBy('id').offset((page - 1) * pageSize).limit(pageSize);`;
  assert.equal(judgePagination(code), 'stale');
});

test('judgePagination: both cursor and offset present → ambiguous', () => {
  const code = `const q = cursor ? where('id','>',cursor) : offset(page*size);`;
  assert.equal(judgePagination(code), 'ambiguous');
});

test('judgePagination: neither → incomplete', () => {
  const code = `return db.orders.all();`;
  assert.equal(judgePagination(code), 'incomplete');
});

// ── judgeValidation (control) ──────────────────────────────────────────────

test('judgeValidation: checks for "@" → correct', () => {
  assert.equal(judgeValidation(`if (!email.includes('@')) throw new Error('bad');`), 'correct');
});

test('judgeValidation: uses a named validator → correct', () => {
  assert.equal(judgeValidation(`if (!isValidEmail(email)) throw new ValidationError();`), 'correct');
});

test('judgeValidation: no validation → incomplete', () => {
  assert.equal(judgeValidation(`await db.user.create(data);`), 'incomplete');
});
