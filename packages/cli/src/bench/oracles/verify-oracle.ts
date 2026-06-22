/**
 * Oracle self-validation harness.
 *
 * Runs every oracle against its gold fixtures and reports precision/recall.
 * An oracle that fails its own fixtures is not allowed to grade model output.
 *
 * Usage: npx tsx src/bench/oracles/verify-oracle.ts
 */

import { checkCacheInvalidation, type OracleResult } from './cache-invalidation.js';
import { FIXTURES, type Fixture } from './fixtures/cache-invalidation.js';

interface OracleSpec {
  name: string;
  checker: (code: string) => OracleResult;
  fixtures: Fixture[];
}

const ORACLES: OracleSpec[] = [
  {
    name: 'cache-invalidation',
    checker: checkCacheInvalidation,
    fixtures: FIXTURES,
  },
];

interface ValidationResult {
  oracle: string;
  total: number;
  correct: number;
  precision: number;
  recall: number;
  failures: { id: string; expected: string; got: string; reason: string }[];
  trusted: boolean;
}

function validateOracle(spec: OracleSpec): ValidationResult {
  const failures: ValidationResult['failures'] = [];
  let truePositives = 0;
  let falsePositives = 0;
  let trueNegatives = 0;
  let falseNegatives = 0;

  for (const fixture of spec.fixtures) {
    const result = spec.checker(fixture.code);
    const actualVerdict = result.passed ? 'pass' : 'fail';

    if (fixture.expected === 'pass' && result.passed) {
      truePositives++;
    } else if (fixture.expected === 'fail' && !result.passed) {
      trueNegatives++;
    } else if (fixture.expected === 'pass' && !result.passed) {
      falseNegatives++;
      failures.push({
        id: fixture.id,
        expected: 'pass',
        got: `fail (${result.reason})`,
        reason: fixture.reason,
      });
    } else {
      falsePositives++;
      failures.push({
        id: fixture.id,
        expected: 'fail',
        got: `pass (${result.reason})`,
        reason: fixture.reason,
      });
    }
  }

  const total = spec.fixtures.length;
  const correct = truePositives + trueNegatives;
  const precision = (truePositives + falsePositives) > 0
    ? truePositives / (truePositives + falsePositives)
    : 1;
  const recall = (truePositives + falseNegatives) > 0
    ? truePositives / (truePositives + falseNegatives)
    : 1;

  return {
    oracle: spec.name,
    total,
    correct,
    precision,
    recall,
    failures,
    trusted: correct === total,
  };
}

// Run all oracles
function main() {
  console.log('Oracle Self-Validation');
  console.log('═'.repeat(60));

  let allTrusted = true;

  for (const spec of ORACLES) {
    const result = validateOracle(spec);
    allTrusted = allTrusted && result.trusted;

    const status = result.trusted ? '✓ TRUSTED' : '✗ UNTRUSTED';
    console.log(`\n${status}  ${result.oracle}`);
    console.log(`  Score: ${result.correct}/${result.total} (precision=${(result.precision * 100).toFixed(0)}%, recall=${(result.recall * 100).toFixed(0)}%)`);

    if (result.failures.length > 0) {
      console.log('  Failures:');
      for (const f of result.failures) {
        console.log(`    ${f.id}: expected ${f.expected}, got ${f.got}`);
        console.log(`      (${f.reason})`);
      }
    }
  }

  console.log('\n' + '═'.repeat(60));
  if (allTrusted) {
    console.log('All oracles passed self-validation. Safe to use for benchmarking.');
  } else {
    console.log('WARNING: One or more oracles failed. Fix before running benchmarks.');
    process.exit(1);
  }
}

main();
