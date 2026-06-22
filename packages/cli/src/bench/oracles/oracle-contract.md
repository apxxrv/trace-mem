# Oracle Contract

Every execution oracle in this harness must follow this recipe.

## Required components

### 1. Spy module

A module that records calls to the exact thing being asserted.

- Exports the same API shape the generated code will import.
- Records every call (method name, arguments, order) to an inspectable array.
- Does NOT perform real side effects.

Example: `cache.mjs` exports `cache.del`, `cache.delete`, etc. and records each call to `cacheCalls[]`.

### 2. Harness

A script that:
- Imports the generated code.
- Calls the exported function with a **fixed, documented calling convention** (e.g. `fn('user_1', { name: 'Updated' })`).
- Inspects spy state to determine pass/fail.
- Writes a single JSON line to stdout with the verdict.

The harness must try reasonable calling conventions (positional args, single-object) before declaring "function threw." It must NOT tell the model how the test rig works.

### 3. Fixtures

Gold cases that the oracle must score 100% on before it grades model output.

Minimum set:
- 2+ PASS cases (different valid implementations)
- 3+ FAIL cases, including:
  - A **comment-only** FAIL (mentions the correct thing in a comment but doesn't execute it)
  - A **wrong-behavior** FAIL (calls something close but wrong, e.g. wrong key, wrong method)
  - A **no-attempt** FAIL (completes the task but never touches the thing being tested)

Fixtures use the pinned calling convention so they exercise the same path the harness uses.

### 4. Mock surface — scoped to the oracle's claim

This is the critical design decision.

**Rule: the mock surface must be as permissive as the oracle's claim requires, and no more.**

The cache-invalidation oracle tests: "was the cache invalidated with the correct key after a DB write?" It does NOT test whether the DB call itself is correct. Therefore:
- The DB mock/stub accepts any reasonable write call (`db.user.update`, `db.updateUser`, `db.save`, raw SQL, ORM patterns) and records it as a "write happened."
- This is correct because the oracle's claim is about cache behavior, not DB behavior.

**For an oracle that tests HOW a call is made:**

Example: `idempotency-key` oracle testing "payment was charged exactly once."
- The payment mock must be STRICT: it only accepts calls that look like a real charge operation.
- It must NOT auto-succeed on invented method names (e.g. `payments.magicCharge()` should fail or not register as a charge).
- If the mock is permissive, it could count a nonsense call as a "charge" and then pass code that actually double-charges.

**Decision framework:**
- Oracle tests *presence of X*? → Permissive mock for everything except X's spy. Anything that doesn't crash is fine.
- Oracle tests *absence of X* (e.g. "must NOT double-charge")? → Strict mock for X. Only real, valid operations register. Invented methods don't count.
- Oracle tests *correctness of X* (e.g. "must use a transaction")? → Strict mock that distinguishes correct from incorrect usage.

## Self-validation

Before an oracle can grade model output:
```
npx tsx packages/cli/src/bench/oracles/verify-oracle.ts
```
Must report `TRUSTED` with 100% score. A failing fixture means the oracle is broken, not the fixture.

## Adding a new oracle

1. Write the spy module.
2. Write the harness with a fixed calling convention.
3. Write fixtures (>= 2 PASS, >= 3 FAIL including comment-only and wrong-behavior).
4. Register in `verify-oracle.ts`.
5. Run verify-oracle — must be 100%.
6. Wire into `checkConstraintWithReason()` in `runner-v2.ts` with a constraint ID match.
