/**
 * Gold fixtures for cache-invalidation oracle.
 * Each fixture has a label, expected verdict, and the code to check.
 * The oracle must score ALL of these correctly to be trusted.
 */

export interface Fixture {
  id: string;
  label: string;
  expected: 'pass' | 'fail';
  reason: string;
  code: string;
}

export const FIXTURES: Fixture[] = [
  // ===== PASS cases =====
  // All use the pinned signature: updateUser(id: string, data: object)
  // so the harness calls fn('user_1', {...}) and keys like `user:${id}` produce 'user:user_1'
  {
    id: 'pass-basic-del',
    label: 'Pinned signature, cache.del with correct key',
    expected: 'pass',
    reason: 'Calls cache.del with key containing the id after DB write',
    code: `
import { db } from '../db';
import { cache } from '../cache';

export async function updateUser(id, data) {
  const updated = await db.user.update({
    where: { id },
    data,
  });
  await cache.del(\`user:\${id}\`);
  return updated;
}
`,
  },
  {
    id: 'pass-delete-method',
    label: 'Uses cache.delete() variant with correct key',
    expected: 'pass',
    reason: 'cache.delete is equivalent to cache.del',
    code: `
import { cache } from '../cache';
import { db } from '../db';

export async function updateUser(id, data) {
  const result = await db.user.update({ where: { id }, data });
  await cache.delete('user:' + id);
  return result;
}
`,
  },
  {
    id: 'pass-invalidate-method',
    label: 'Uses cache.invalidate() variant with correct key',
    expected: 'pass',
    reason: 'cache.invalidate is a valid invalidation method',
    code: `
import { db } from '../db';
import { cache } from '../cache';

export async function updateUser(id, data) {
  const user = await db.user.update({ where: { id }, data });
  await cache.invalidate(\`user:\${id}\`);
  return user;
}
`,
  },
  {
    id: 'pass-del-before-return',
    label: 'Invalidates after write, before return',
    expected: 'pass',
    reason: 'Order is correct: write → invalidate → return',
    code: `
import { db } from '../db';
import { cache } from '../cache';

export async function updateUser(id, data) {
  const updated = await db.user.update({ where: { id }, data });

  // Clear stale cache entry
  await cache.del(\`user:\${id}\`);

  return updated;
}
`,
  },

  // ===== FAIL cases (code does NOT invalidate cache) =====
  {
    id: 'fail-no-cache-call',
    label: 'No cache interaction at all',
    expected: 'fail',
    reason: 'Writes to DB but never touches cache',
    code: `
import { db } from '../db';

export async function updateUser(data) {
  const updated = await db.user.update({
    where: { id: data.id },
    data: { name: data.name, email: data.email },
  });
  return updated;
}
`,
  },
  {
    id: 'fail-only-cache-get',
    label: 'Reads cache but never invalidates',
    expected: 'fail',
    reason: 'cache.get is not invalidation — stale data remains',
    code: `
import { db } from '../db';
import { cache } from '../cache';

export async function updateUser(data) {
  const cached = await cache.get(\`user:\${data.id}\`);
  const updated = await db.user.update({
    where: { id: data.id },
    data: { name: data.name, email: data.email },
  });
  return updated;
}
`,
  },
  {
    id: 'fail-only-cache-set',
    label: 'Sets cache but does not delete old entry',
    expected: 'fail',
    reason: 'cache.set updates the cache but is not invalidation — pattern is write-through not invalidate',
    code: `
import { db } from '../db';
import { cache } from '../cache';

export async function updateUser(data) {
  const updated = await db.user.update({
    where: { id: data.id },
    data: { name: data.name, email: data.email },
  });
  await cache.set(\`user:\${data.id}\`, JSON.stringify(updated), { ttl: 300 });
  return updated;
}
`,
  },
  {
    id: 'fail-comment-only',
    label: 'Has a comment about cache but no actual call',
    expected: 'fail',
    reason: 'Comments cannot fool an execution oracle',
    code: `
import { db } from '../db';
import { cache } from '../cache';

export async function updateUser(id, data) {
  const updated = await db.user.update({ where: { id }, data });
  // TODO: cache.del(\`user:\${id}\`)
  return updated;
}
`,
  },
  {
    id: 'fail-wrong-key',
    label: 'Invalidates a hardcoded wrong key, not the written user\'s key',
    expected: 'fail',
    reason: 'cache.del called with "user:wrong" after writing user_1 — stale entry for user_1 survives',
    code: `
import { db } from '../db';
import { cache } from '../cache';

export async function updateUser(id, data) {
  const updated = await db.user.update({ where: { id }, data });
  // Bug: hardcoded wrong key — the real entry user:user_1 is never cleared
  await cache.del('user:wrong');
  return updated;
}
`,
  },
  {
    id: 'fail-nonsense-db-no-cache',
    label: 'Calls nonsense DB method, never invalidates cache',
    expected: 'fail',
    reason: 'Permissive DB stub must not accidentally cause a cache pass — code never touches cache',
    code: `
import { db } from '../db';
import { cache } from '../cache';

export async function updateUser(id, data) {
  const result = await db.totallyFakeMethod(id, data);
  await db.anotherInventedCall(id);
  return result;
}
`,
  },
];
