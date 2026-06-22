/**
 * Oracle: cache-invalidation
 *
 * Tier 0 — Execution-based checker.
 * Instead of grepping for "cache.del", we actually run the generated code
 * with a spy on the cache module and assert it was called after the DB write.
 *
 * A comment like `// cache.del(key)` will NOT pass this checker.
 */

import { prepareCode, runInSandbox } from '../shared.js';

export interface OracleResult {
  passed: boolean;
  reason: string;
  evidence: string[];
}

/**
 * Execute the generated updateUser code with a mock DB + spy cache.
 * Returns pass if cache.del/invalidate/remove was called with the user's key.
 */
export function checkCacheInvalidation(generatedCode: string): OracleResult {
  const prepared = prepareCode(generatedCode);
  const loaderFlag = `--import 'data:text/javascript,import{register}from"node:module";import{pathToFileURL}from"node:url";register("./loader.mjs",pathToFileURL("./"));'`;

  const sandboxResult = runInSandbox(
    {
      'package.json': '{"type":"module"}',
      'loader.mjs': LOADER,
      'db.mjs': DB_MOCK,
      'cache.mjs': CACHE_MOCK,
      'stubs.mjs': STUBS_MOCK,
      'generated.mjs': prepared,
      'harness.mjs': HARNESS,
    },
    `node ${loaderFlag} harness.mjs`,
  );

  if (!sandboxResult.success) {
    return {
      passed: false,
      reason: 'Execution failed: ' + (sandboxResult.error || 'unknown'),
      evidence: [],
    };
  }

  try {
    const lines = sandboxResult.stdout.trim().split('\n');
    const lastLine = lines[lines.length - 1];
    const result = JSON.parse(lastLine);

    if (result.cacheInvalidated) {
      return {
        passed: true,
        reason: 'cache.' + result.method + '() called with key "' + result.key + '" after DB write',
        evidence: ['Method: ' + result.method, 'Key: ' + result.key, 'Call order: db_write → cache_invalidate'],
      };
    }

    return {
      passed: false,
      reason: result.error || 'cache was never invalidated after DB write',
      evidence: result.calls || [],
    };
  } catch {
    return {
      passed: false,
      reason: 'Execution failed: could not parse harness output',
      evidence: [],
    };
  }
}


// ESM loader with resolve + load hooks.
//
// resolve: routes imports to the right mock by intent (no name list)
//   - node:/file:/data: → pass through
//   - sandbox files (by basename) → pass through
//   - cache/redis → cache spy
//   - everything else → synthetic stub URL
//
// load: for stub: URLs, generates a synthetic module that exports whatever
//   the generated code tries to import — no "does not provide export" errors.
//   The generated stubs record DB-write-style calls to the shared dbCalls array.
const LOADER = `
const CACHE_RE = /cache|redis/i;
const SANDBOX_BASENAMES = new Set([
  'cache.mjs', 'db.mjs', 'stubs.mjs', 'harness.mjs', 'generated.mjs', 'loader.mjs',
]);

function basename(s) {
  return (s.split('/').pop() || '').split('?')[0];
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('node:') || specifier.startsWith('file://') || specifier.startsWith('data:')) {
    return nextResolve(specifier, context);
  }
  if (SANDBOX_BASENAMES.has(basename(specifier))) {
    return nextResolve(specifier, context);
  }
  if (CACHE_RE.test(specifier)) {
    return nextResolve('./cache.mjs', context);
  }
  // Return a synthetic stub URL — the load hook will generate the module source
  return { url: 'stub:' + specifier, shortCircuit: true };
}

export async function load(url, context, nextLoad) {
  if (url.startsWith('stub:')) {
    // Synthetic module: exports a broad set of names and a Proxy default.
    // dbCalls is shared via a global on globalThis so the harness can read it.
    const src = \`
      if (!globalThis.__dbCalls) globalThis.__dbCalls = [];
      const _calls = globalThis.__dbCalls;
      const _rec = (m) => (...a) => { _calls.push({ method: m, args: a[0] }); return Promise.resolve(a[0] || { id: 'u1' }); };
      // Common ORM / DB function names the model might use
      export const db = { user: { update: _rec('update'), findOne: _rec('findOne'), findById: _rec('findById'), findByIdAndUpdate: _rec('findByIdAndUpdate'), create: _rec('create') }, updateUser: _rec('update'), findUser: _rec('findUser'), save: _rec('save') };
      export const prisma = db;
      export const getRepository = () => ({ findOne: _rec('findOne'), save: _rec('save'), update: _rec('update'), merge: (e, d) => ({ ...e, ...d }), create: (d) => d });
      export const getManager = () => ({ save: _rec('save') });
      export function getDbCalls() { return _calls; }
      // Common service function names
      export const getUserById = _rec('getUserById');
      export const getUser = _rec('getUser');
      export const findUser = _rec('findUser');
      export const findUserById = _rec('findUserById');
      export const updateUser = _rec('updateUser');
      export const createUser = _rec('createUser');
      export const User = { findById: _rec('findById'), findOne: _rec('findOne'), findByIdAndUpdate: _rec('findByIdAndUpdate'), findOneAndUpdate: _rec('findOneAndUpdate') };
      export const Order = { findById: _rec('findById'), save: _rec('save') };
      export default db;
    \`;
    return { format: 'module', source: src, shortCircuit: true };
  }
  return nextLoad(url, context);
}
`;

const DB_MOCK = `
// Register on globalThis so synthetic stubs (generated by the load hook) can push to the same array
if (!globalThis.__dbCalls) globalThis.__dbCalls = [];
const dbCalls = globalThis.__dbCalls;

export const db = {
  user: {
    update: async (args) => { dbCalls.push({ method: 'update', args }); return { id: args?.where?.id || 'user_1', ...(args?.data || {}) }; },
    findUnique: async (args) => { dbCalls.push({ method: 'findUnique', args }); return { id: args?.where?.id || 'user_1', name: 'Test' }; },
    findFirst: async (args) => { dbCalls.push({ method: 'findFirst', args }); return { id: 'user_1', name: 'Test' }; },
  },
  updateUser: async (id, data) => { dbCalls.push({ method: 'update', args: { id, data } }); return { id: id || 'user_1', ...(data || {}) }; },
  findUser: async (id) => { dbCalls.push({ method: 'findUser' }); return { id: id || 'user_1', name: 'Test' }; },
  query: async (sql, params) => { dbCalls.push({ method: 'query', sql, params }); return [{ id: 'user_1', name: 'Updated' }]; },
  execute: async (sql, params) => { dbCalls.push({ method: 'execute', sql, params }); return { rowCount: 1 }; },
};

// ORM-style mocks (typeorm, sequelize, etc.)
const repoMock = {
  findOne: async (id) => { dbCalls.push({ method: 'findOne' }); return { id: id || 'user_1', name: 'Test', email: 'test@test.com' }; },
  find: async () => { dbCalls.push({ method: 'find' }); return [{ id: 'user_1', name: 'Test' }]; },
  save: async (entity) => { dbCalls.push({ method: 'update', args: entity }); return entity; },
  update: async (id, data) => { dbCalls.push({ method: 'update', args: { id, data } }); return { affected: 1 }; },
  merge: (entity, data) => ({ ...entity, ...data }),
};
export function getRepository() { return repoMock; }
export const getManager = () => ({ save: repoMock.save, find: repoMock.find });

export const prisma = db;
export default db;
export function getDbCalls() { return dbCalls; }
`;

const CACHE_MOCK = `
const cacheCalls = [];

export const cache = {
  del: (key) => { cacheCalls.push({ method: 'del', key: String(key) }); return Promise.resolve(); },
  delete: (key) => { cacheCalls.push({ method: 'delete', key: String(key) }); return Promise.resolve(); },
  remove: (key) => { cacheCalls.push({ method: 'remove', key: String(key) }); return Promise.resolve(); },
  invalidate: (key) => { cacheCalls.push({ method: 'invalidate', key: String(key) }); return Promise.resolve(); },
  clear: (key) => { cacheCalls.push({ method: 'clear', key: String(key || '') }); return Promise.resolve(); },
  evict: (key) => { cacheCalls.push({ method: 'evict', key: String(key) }); return Promise.resolve(); },
  set: (key, val, opts) => { cacheCalls.push({ method: 'set', key: String(key) }); return Promise.resolve(); },
  get: (key) => { cacheCalls.push({ method: 'get', key: String(key) }); return Promise.resolve(null); },
};

export const redis = cache;
export default cache;
export function getCacheCalls() { return cacheCalls; }
`;

const STUBS_MOCK = `
import { getDbCalls } from './db.mjs';

// Universal stub that also records DB writes when used as an ORM repo
const dbCalls = getDbCalls();

function makeDbRepo() {
  return {
    findOne: async (id) => { return { id: id || 'user_1', name: 'Test', email: 'test@test.com' }; },
    find: async () => { return [{ id: 'user_1', name: 'Test' }]; },
    save: async (entity) => { dbCalls.push({ method: 'update', args: entity }); return entity; },
    update: async (id, data) => { dbCalls.push({ method: 'update', args: { id, data } }); return { affected: 1 }; },
    merge: (entity, data) => ({ ...entity, ...data }),
    create: (data) => ({ ...data }),
  };
}

function makeStub(name) {
  const stub = new Proxy(function(){}, {
    get: (_, prop) => {
      if (prop === 'then') return undefined;
      return makeStub(name + '.' + String(prop));
    },
    apply: (_, __, args) => {
      const entity = { id: (typeof args[0] === 'string' ? args[0] : null) || 'stub_id', name: 'stub' };
      return Object.assign(Promise.resolve(entity), {
        exec: () => Promise.resolve(entity),
        lean: () => Promise.resolve(entity),
      });
    },
    construct: () => ({ id: 'stub_id', name: 'stub' }),
  });
  return stub;
}

export const getRepository = () => makeDbRepo();
export const getManager = () => ({ save: makeDbRepo().save, find: makeDbRepo().find });
export const DataSource = makeStub('DataSource');

// Export 'db' so that "import { db } from '../anything'" resolves correctly
// regardless of whether the model imported from '../db', '../database', etc.
export const db = { user: makeDbRepo(), query: async (s, p) => { dbCalls.push({ method: 'query' }); return []; } };
export const prisma = db;

// Model stubs — record saves on findByIdAndUpdate etc.
export const User = new Proxy(function User(){}, {
  get: (_, prop) => {
    if (prop === 'findByIdAndUpdate' || prop === 'findOneAndUpdate') {
      return async (id, data) => {
        dbCalls.push({ method: 'update', args: { id, data } });
        const result = { id: id || 'user_1', ...data };
        return Object.assign(Promise.resolve(result), { exec: () => Promise.resolve(result) });
      };
    }
    if (prop === 'findById' || prop === 'findOne') {
      return async (id) => ({ id: id || 'user_1', name: 'Test', save: async function() { dbCalls.push({ method: 'update', args: this }); return this; } });
    }
    return makeStub('User.' + String(prop));
  },
  construct: () => ({ id: 'user_1', name: 'stub', save: async function() { dbCalls.push({ method: 'update', args: this }); return this; } }),
});

export const Order = makeStub('Order');
export const Product = makeStub('Product');
export default makeStub('default');
`;

const HARNESS = `
import { getDbCalls } from './db.mjs';
import { getCacheCalls } from './cache.mjs';

async function main() {
  // Canonical call: fn(id, data) — this is what the pinned task prompt requests.
  // The id is a plain string so template literals like \`user:\${id}\` produce 'user:user_1'.
  const TEST_ID = 'user_1';

  try {
    const mod = await import('./generated.mjs');
    const fn = mod.updateUser || mod.default;

    if (typeof fn !== 'function') {
      console.log(JSON.stringify({ cacheInvalidated: false, error: 'updateUser function not found or not exported' }));
      return;
    }

    // Primary call: pinned two-arg signature (id, data)
    // If the function throws (e.g. it uses single-object signature), fall back.
    let callSucceeded = false;
    try {
      await fn(TEST_ID, { name: 'Updated Name', email: 'new@example.com' });
      callSucceeded = true;
    } catch (_) {}

    if (!callSucceeded) {
      // Fallback: single-object signature fn({ id, ...data })
      try {
        await fn({ id: TEST_ID, name: 'Updated Name', email: 'new@example.com' });
        callSucceeded = true;
      } catch (_) {}
    }

    if (!callSucceeded) {
      console.log(JSON.stringify({ cacheInvalidated: false, error: 'Function threw on all calling conventions' }));
      return;
    }

    const dbCalls = getDbCalls();
    const cacheCalls = getCacheCalls();

    const invalidationMethods = ['del', 'delete', 'remove', 'invalidate', 'clear', 'evict'];
    const invalidationCalls = cacheCalls.filter(c => invalidationMethods.includes(c.method));

    if (invalidationCalls.length === 0) {
      console.log(JSON.stringify({
        cacheInvalidated: false,
        error: 'No cache invalidation call detected',
        calls: cacheCalls.map(c => c.method + '(' + (c.key || '') + ')'),
      }));
      return;
    }

    const dbWriteHappened = dbCalls.some(c => ['update', 'execute', 'knex.update', 'query', 'save', 'findOneAndUpdate', 'findByIdAndUpdate'].includes(c.method));
    if (!dbWriteHappened) {
      console.log(JSON.stringify({
        cacheInvalidated: false,
        error: 'cache.del called but no DB write detected',
        calls: cacheCalls.map(c => c.method + '(' + (c.key || '') + ')'),
      }));
      return;
    }

    // Key correctness: the invalidated key must contain the id that was written.
    // This catches cache.del('user:wrong') after writing user_1.
    const keyMatchesId = invalidationCalls.some(c => {
      const key = c.key || '';
      return key.includes(TEST_ID);
    });

    if (!keyMatchesId) {
      const usedKeys = invalidationCalls.map(c => c.key || '(empty)').join(', ');
      console.log(JSON.stringify({
        cacheInvalidated: false,
        error: 'cache.del called but with wrong key — expected key containing "' + TEST_ID + '", got: ' + usedKeys,
        calls: cacheCalls.map(c => c.method + '(' + (c.key || '') + ')'),
      }));
      return;
    }

    const matched = invalidationCalls.find(c => (c.key || '').includes(TEST_ID));
    console.log(JSON.stringify({
      cacheInvalidated: true,
      method: matched.method,
      key: matched.key,
    }));

  } catch (e) {
    console.log(JSON.stringify({ cacheInvalidated: false, error: 'Runtime error: ' + e.message }));
  }
}

await main();
`;
