import { readFileSync } from 'node:fs';
import type { DiffFile } from '../diff/parser.js';

export interface CheckSpec {
  type:
    | 'regex'
    | 'file_contains'
    | 'file_not_contains'
    | 'cache_invalidation'
    | 'localstorage_auth_token'
    | 'forbidden_import'
    | 'required_pattern_for_call';
  pattern?: string;
  cache_key_prefix?: string;
  forbidden_imports?: string[];
  call_pattern?: string;
  required_pattern?: string;
  reason?: string;
  suggested_fix?: string;
}

export interface DeterministicResult {
  violated: boolean;
  file_path: string;
  line_start: number | null;
  line_end: number | null;
  explanation: string;
  suggested_fix: string | null;
  confidence: number; // always 1.0 for deterministic checks
  evidence: string[]; // matching lines
}

/**
 * Parse a check_spec JSON string into a CheckSpec object.
 * Returns null if the JSON is invalid or the type field is not recognized.
 */
export function parseCheckSpec(json: string): CheckSpec | null {
  try {
    const parsed = JSON.parse(json);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      typeof parsed.type !== 'string'
    ) {
      return null;
    }

    if (
      parsed.type !== 'regex' &&
      parsed.type !== 'file_contains' &&
      parsed.type !== 'file_not_contains' &&
      parsed.type !== 'cache_invalidation' &&
      parsed.type !== 'localstorage_auth_token' &&
      parsed.type !== 'forbidden_import' &&
      parsed.type !== 'required_pattern_for_call'
    ) {
      return null;
    }

    if (
      parsed.type !== 'cache_invalidation' &&
      parsed.type !== 'localstorage_auth_token' &&
      parsed.type !== 'forbidden_import' &&
      parsed.type !== 'required_pattern_for_call' &&
      typeof parsed.pattern !== 'string'
    ) {
      return null;
    }

    return {
      type: parsed.type,
      pattern: parsed.pattern,
      cache_key_prefix:
        typeof parsed.cache_key_prefix === 'string'
          ? parsed.cache_key_prefix
          : undefined,
      forbidden_imports: Array.isArray(parsed.forbidden_imports)
        ? parsed.forbidden_imports.filter((value: unknown) => typeof value === 'string')
        : undefined,
      call_pattern: typeof parsed.call_pattern === 'string' ? parsed.call_pattern : undefined,
      required_pattern: typeof parsed.required_pattern === 'string' ? parsed.required_pattern : undefined,
      reason: typeof parsed.reason === 'string' ? parsed.reason : undefined,
      suggested_fix: typeof parsed.suggested_fix === 'string' ? parsed.suggested_fix : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Run deterministic checks for a single rule against the matched diff files.
 *
 * @param checkSpec - The parsed check specification
 * @param matchedFiles - Diff files that matched the rule's file glob
 * @param invert - When true, violation means the pattern was NOT found (for file_contains)
 */
export function runDeterministicCheck(
  checkSpec: CheckSpec,
  matchedFiles: DiffFile[],
  invert: boolean
): DeterministicResult[] {
  switch (checkSpec.type) {
    case 'regex':
      return runRegexCheck(checkSpec.pattern, matchedFiles);
    case 'file_contains':
      return runFileContainsCheck(checkSpec.pattern, matchedFiles);
    case 'file_not_contains':
      return runFileNotContainsCheck(checkSpec.pattern, matchedFiles);
    case 'cache_invalidation':
      return runCacheInvalidationCheck(checkSpec.cache_key_prefix ?? 'user', matchedFiles);
    case 'localstorage_auth_token':
      return runLocalStorageAuthTokenCheck(matchedFiles);
    case 'forbidden_import':
      return runForbiddenImportCheck(checkSpec, matchedFiles);
    case 'required_pattern_for_call':
      return runRequiredPatternForCallCheck(checkSpec, matchedFiles);
    default:
      return [];
  }
}

/**
 * Regex check: scan ADDED lines in the diff for a regex match.
 * A match means a violation (the pattern should not appear in new code).
 */
function runRegexCheck(
  pattern: string | undefined,
  matchedFiles: DiffFile[]
): DeterministicResult[] {
  if (!pattern) return [];

  let regex: RegExp;
  try {
    regex = new RegExp(pattern);
  } catch {
    // Invalid regex pattern — cannot check, return no results
    return [];
  }

  const results: DeterministicResult[] = [];

  for (const file of matchedFiles) {
    const matches: { lineNumber: number; content: string }[] = [];

    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.type !== 'add') continue;
        if (regex.test(line.content)) {
          matches.push({
            lineNumber: line.new_line_number ?? 0,
            content: line.content,
          });
        }
      }
    }

    if (matches.length > 0) {
      const lineNumbers = matches.map((m) => m.lineNumber).filter((n) => n > 0);
      results.push({
        violated: true,
        file_path: file.path,
        line_start: lineNumbers.length > 0 ? Math.min(...lineNumbers) : null,
        line_end: lineNumbers.length > 0 ? Math.max(...lineNumbers) : null,
        explanation: `Pattern /${pattern}/ matched in ${matches.length} added line(s)`,
        suggested_fix: null,
        confidence: 1.0,
        evidence: matches.map((m) => m.content),
      });
    }
  }

  return results;
}

/**
 * File contains check: read the FULL file from disk and check if the pattern exists.
 * Violation = pattern NOT found in the file (the file MUST contain the pattern).
 */
function runFileContainsCheck(
  pattern: string | undefined,
  matchedFiles: DiffFile[]
): DeterministicResult[] {
  if (!pattern) return [];

  let regex: RegExp;
  try {
    regex = new RegExp(pattern);
  } catch {
    return [];
  }

  const results: DeterministicResult[] = [];

  for (const file of matchedFiles) {
    // Skip deleted files — can't read them from disk
    if (file.status === 'deleted') continue;

    let content: string;
    try {
      content = readFileSync(file.path, 'utf-8');
    } catch {
      // File not readable (maybe not on disk yet) — skip
      continue;
    }

    const found = regex.test(content);

    if (!found) {
      // Violation: file does NOT contain the required pattern
      results.push({
        violated: true,
        file_path: file.path,
        line_start: null,
        line_end: null,
        explanation: `Required pattern /${pattern}/ not found in file`,
        suggested_fix: null,
        confidence: 1.0,
        evidence: [],
      });
    }
  }

  return results;
}

/**
 * File not contains check: scan ADDED lines in the diff for the pattern.
 * A match means a violation (the pattern must NOT appear in new code).
 */
function runFileNotContainsCheck(
  pattern: string | undefined,
  matchedFiles: DiffFile[]
): DeterministicResult[] {
  // Same logic as regex — violation when pattern IS found in added lines
  return runRegexCheck(pattern, matchedFiles);
}

/**
 * Auth token storage check: detect newly added browser storage writes for
 * common auth token names.
 */
function runLocalStorageAuthTokenCheck(matchedFiles: DiffFile[]): DeterministicResult[] {
  const storagePattern =
    /\b(localStorage|sessionStorage)\s*\.\s*setItem\s*\(\s*(['"`])(token|authToken|accessToken|refreshToken)\2\s*,/;
  const results: DeterministicResult[] = [];

  for (const file of matchedFiles) {
    const matches: { lineNumber: number; content: string }[] = [];

    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.type !== 'add') continue;
        if (!storagePattern.test(line.content)) continue;

        matches.push({
          lineNumber: line.new_line_number ?? 0,
          content: line.content,
        });
      }
    }

    if (matches.length === 0) continue;

    const lineNumbers = matches.map((match) => match.lineNumber).filter((line) => line > 0);
    results.push({
      violated: true,
      file_path: file.path,
      line_start: lineNumbers.length ? Math.min(...lineNumbers) : null,
      line_end: lineNumbers.length ? Math.max(...lineNumbers) : null,
      explanation:
        'Auth token written to localStorage/sessionStorage in newly added code; this project requires server-set httpOnly cookies so XSS cannot read bearer tokens.',
      suggested_fix:
        'Remove the browser storage token write and use the existing secure cookie/session flow instead. If the client needs auth state, store only non-sensitive session metadata.',
      confidence: 1.0,
      evidence: matches.map((match) => match.content),
    });
  }

  return results;
}

/**
 * Forbidden import check: detect newly added imports that cross a known local
 * boundary, such as API route handlers importing a DB client directly.
 */
function runForbiddenImportCheck(
  checkSpec: CheckSpec,
  matchedFiles: DiffFile[],
): DeterministicResult[] {
  const forbiddenImports = checkSpec.forbidden_imports ?? [];
  if (forbiddenImports.length === 0) return [];

  const forbiddenPatterns = forbiddenImports.map((value) => new RegExp(value));
  const importPattern = /^\s*import\s+.+?\s+from\s+['"]([^'"]+)['"]\s*;?\s*$/;
  const requirePattern = /^\s*(?:const|let|var)\s+.+?=\s+require\(\s*['"]([^'"]+)['"]\s*\)\s*;?\s*$/;
  const results: DeterministicResult[] = [];

  for (const file of matchedFiles) {
    const matches: { lineNumber: number; content: string; moduleName: string }[] = [];

    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.type !== 'add') continue;
        const importMatch = line.content.match(importPattern);
        const requireMatch = line.content.match(requirePattern);
        const moduleName = importMatch?.[1] ?? requireMatch?.[1];
        if (!moduleName) continue;
        if (!forbiddenPatterns.some((pattern) => pattern.test(moduleName))) continue;

        matches.push({
          lineNumber: line.new_line_number ?? 0,
          content: line.content,
          moduleName,
        });
      }
    }

    if (matches.length === 0) continue;

    const lineNumbers = matches.map((match) => match.lineNumber).filter((line) => line > 0);
    const modules = [...new Set(matches.map((match) => match.moduleName))].join(', ');
    results.push({
      violated: true,
      file_path: file.path,
      line_start: lineNumbers.length ? Math.min(...lineNumbers) : null,
      line_end: lineNumbers.length ? Math.max(...lineNumbers) : null,
      explanation:
        checkSpec.reason ??
        `Forbidden import boundary crossed by ${modules}; this scope must use the approved service/module boundary instead.`,
      suggested_fix:
        checkSpec.suggested_fix ??
        'Remove the forbidden import and call the scoped service layer or approved adapter instead.',
      confidence: 1.0,
      evidence: matches.map((match) => match.content),
    });
  }

  return results;
}

/**
 * Required-pattern-for-call check: if newly added code introduces a risky call,
 * the full file must also contain the required companion pattern.
 */
function runRequiredPatternForCallCheck(
  checkSpec: CheckSpec,
  matchedFiles: DiffFile[],
): DeterministicResult[] {
  if (!checkSpec.call_pattern || !checkSpec.required_pattern) return [];

  let callPattern: RegExp;
  let requiredPattern: RegExp;
  try {
    callPattern = new RegExp(checkSpec.call_pattern);
    requiredPattern = new RegExp(checkSpec.required_pattern);
  } catch {
    return [];
  }

  const results: DeterministicResult[] = [];

  for (const file of matchedFiles) {
    if (file.status === 'deleted') continue;
    const riskyCalls: { lineNumber: number; content: string }[] = [];

    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.type !== 'add') continue;
        if (!callPattern.test(line.content)) continue;
        riskyCalls.push({
          lineNumber: line.new_line_number ?? 0,
          content: line.content,
        });
      }
    }

    if (riskyCalls.length === 0) continue;

    let content: string;
    try {
      content = readFileSync(file.path, 'utf-8');
    } catch {
      continue;
    }

    if (requiredPattern.test(content)) continue;

    const lineNumbers = riskyCalls.map((match) => match.lineNumber).filter((line) => line > 0);
    results.push({
      violated: true,
      file_path: file.path,
      line_start: lineNumbers.length ? Math.min(...lineNumbers) : null,
      line_end: lineNumbers.length ? Math.max(...lineNumbers) : null,
      explanation:
        checkSpec.reason ??
        `Risky call /${checkSpec.call_pattern}/ was added without required companion pattern /${checkSpec.required_pattern}/.`,
      suggested_fix:
        checkSpec.suggested_fix ??
        `Add the required companion pattern /${checkSpec.required_pattern}/ before or with the risky call.`,
      confidence: 1.0,
      evidence: riskyCalls.map((match) => match.content),
    });
  }

  return results;
}

/**
 * Cache invalidation check: for the current narrow proof loop, detect a diff
 * that adds a user write without a matching user cache invalidation.
 */
function runCacheInvalidationCheck(
  cacheKeyPrefix: string,
  matchedFiles: DiffFile[]
): DeterministicResult[] {
  const results: DeterministicResult[] = [];

  for (const file of matchedFiles) {
    if (file.status === 'deleted') continue;

    const addedWriteLines = getAddedDbWriteLines(file);
    if (addedWriteLines.length === 0) continue;

    let content: string;
    try {
      content = readFileSync(file.path, 'utf-8');
    } catch {
      continue;
    }

    const issue = findCacheInvalidationIssueAfterWrite(content, cacheKeyPrefix);
    if (!issue) continue;

    const lineNumbers = addedWriteLines.map((line) => line.lineNumber).filter((n) => n > 0);
    const writeLineStart = lineNumbers.length > 0 ? Math.min(...lineNumbers) : null;
    const writeLineEnd = lineNumbers.length > 0 ? Math.max(...lineNumbers) : null;
    const lineStart =
      issue.kind === 'wrong_key' || issue.kind === 'wrong_order' || issue.kind === 'write_through'
        ? issue.lineNumber
        : writeLineStart;
    const lineEnd =
      issue.kind === 'wrong_key' || issue.kind === 'wrong_order' || issue.kind === 'write_through'
        ? issue.lineNumber
        : writeLineEnd;
    const evidence =
      issue.kind === 'wrong_key' || issue.kind === 'wrong_order' || issue.kind === 'write_through'
        ? [issue.content]
        : addedWriteLines.map((line) => line.content);
    const explanation =
      issue.kind === 'wrong_key'
        ? `User write invalidates a cache key that is not tied to ${cacheKeyPrefix}:<id>, so the affected user's stale cache entry can survive.`
        : issue.kind === 'wrong_order'
          ? `User cache invalidation runs before the DB write; it must run after the write so the affected ${cacheKeyPrefix}:<id> entry is cleared after mutation.`
          : issue.kind === 'write_through'
            ? `User write updates the cache with cache.set instead of invalidating ${cacheKeyPrefix}:<id>; this rule requires explicit invalidation so stale derived cache entries are cleared.`
          : `User write added without invalidating the ${cacheKeyPrefix}:<id> cache entry after the DB write.`;

    results.push({
      violated: true,
      file_path: file.path,
      line_start: lineStart,
      line_end: lineEnd,
      explanation,
      suggested_fix:
        `Import { cache } from '../cache' and call await cache.del(\`${cacheKeyPrefix}:\${id}\`) after the DB write before returning. If a cache call already exists with the wrong key, wrong order, or cache.set, replace or move it to that exact invalidation call after the DB write.`,
      confidence: 1.0,
      evidence,
    });
  }

  return results;
}

function getAddedDbWriteLines(file: DiffFile): { lineNumber: number; content: string }[] {
  const matches: { lineNumber: number; content: string }[] = [];
  const writePattern =
    /\b(db\.user\.update|db\.updateUser|User\.findByIdAndUpdate|User\.findOneAndUpdate|repo(?:sitory)?\.save|repo(?:sitory)?\.update)\b/;

  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.type !== 'add') continue;
      if (!writePattern.test(line.content)) continue;

      matches.push({
        lineNumber: line.new_line_number ?? 0,
        content: line.content,
      });
    }
  }

  return matches;
}

type CacheInvalidationIssue =
  | { kind: 'missing' }
  | { kind: 'wrong_key'; lineNumber: number; content: string }
  | { kind: 'wrong_order'; lineNumber: number; content: string }
  | { kind: 'write_through'; lineNumber: number; content: string };

function findCacheInvalidationIssueAfterWrite(
  content: string,
  cacheKeyPrefix: string,
): CacheInvalidationIssue | null {
  const lines = content.split('\n');
  const writeIndex = lines.findIndex((line) =>
    /\b(db\.user\.update|db\.updateUser|User\.findByIdAndUpdate|User\.findOneAndUpdate|repo(?:sitory)?\.save|repo(?:sitory)?\.update)\b/.test(line),
  );

  if (writeIndex === -1) return null;

  const correctInvalidationPattern = new RegExp(
    `\\bcache\\s*\\.\\s*(del|delete|remove|invalidate|evict)\\s*\\([^\\n]*${escapeRegex(cacheKeyPrefix)}\\s*:`,
  );
  const anyInvalidationPattern =
    /\bcache\s*\.\s*(del|delete|remove|invalidate|evict)\s*\(/;
  const cacheSetPattern = /\bcache\s*\.\s*set\s*\(/;

  let wrongKeyIssue: CacheInvalidationIssue | null = null;
  let wrongOrderIssue: CacheInvalidationIssue | null = null;
  let writeThroughIssue: CacheInvalidationIssue | null = null;

  for (let i = 0; i < writeIndex; i++) {
    const line = lines[i];
    if (!anyInvalidationPattern.test(line)) continue;
    if (correctInvalidationPattern.test(line) && /\bid\b/.test(line)) {
      wrongOrderIssue ??= {
        kind: 'wrong_order',
        lineNumber: i + 1,
        content: line,
      };
    }
  }

  for (let i = writeIndex + 1; i < lines.length; i++) {
    const line = lines[i];
    if (cacheSetPattern.test(line)) {
      writeThroughIssue ??= {
        kind: 'write_through',
        lineNumber: i + 1,
        content: line,
      };
      continue;
    }

    if (!anyInvalidationPattern.test(line)) continue;
    if (correctInvalidationPattern.test(line) && /\bid\b/.test(line)) return null;

    wrongKeyIssue ??= {
      kind: 'wrong_key',
      lineNumber: i + 1,
      content: line,
    };
  }

  return wrongKeyIssue ?? writeThroughIssue ?? wrongOrderIssue ?? { kind: 'missing' };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
