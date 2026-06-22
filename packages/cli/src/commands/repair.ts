import * as fs from 'node:fs';
import * as path from 'node:path';
import * as readline from 'node:readline';
import * as crypto from 'node:crypto';
import chalk from 'chalk';
import {
  getDb,
  getActiveRules,
  getRuleById,
  getViolationById,
  insertRepairAttempt,
  runMigrations,
  saveDb,
  updateViolationStatus,
  type Database,
} from '../db/index.js';
import { getChangedFiles, parseDiff } from '../diff/parser.js';
import { matchRulesToFiles } from '../diff/scope-matcher.js';
import { runChecks } from '../checks/runner.js';
import type { ViolationResult } from '../checks/runner.js';
import type { RuleWithScopes } from '../diff/scope-matcher.js';

export async function repairCommand(target: string): Promise<void> {
  const cwd = process.cwd();
  const tracePath = path.join(cwd, '.trace');

  if (!fs.existsSync(tracePath)) {
    console.error('Not a trace project. Run "trace init" first.');
    process.exit(1);
  }

  // Load rules and run review on HEAD~1
  const db = await getDb(tracePath);
  runMigrations(db);

  if (target.startsWith('vio_')) {
    const storedViolation = getViolationById(db, target);
    if (!storedViolation) {
      console.log(`Violation not found: ${chalk.bold(target)}`);
      db.close();
      return;
    }

    const rule = getRuleById(db, storedViolation.rule_id);
    const violation: ViolationResult = {
      violation_id: storedViolation.id,
      rule_id: storedViolation.rule_id,
      rule_title: rule?.title ?? storedViolation.rule_id,
      severity: storedViolation.severity,
      file_path: storedViolation.file_path,
      line_start: storedViolation.line_start,
      line_end: storedViolation.line_end,
      explanation: storedViolation.explanation,
      suggested_fix: storedViolation.suggested_fix,
      confidence: storedViolation.confidence,
      evidence: [],
      check_type: rule?.check_type === 'semantic' ? 'semantic' : 'deterministic',
    };

    const ruleMap = new Map<string, RuleWithScopes>();
    if (rule) {
      ruleMap.set(rule.id, {
        id: rule.id,
        title: rule.title,
        statement: rule.statement,
        category: rule.category,
        severity: rule.severity,
        enforcement_mode: rule.enforcement_mode,
        check_type: rule.check_type,
        check_spec: rule.check_spec,
        scopes: rule.scopes,
        source: rule.source,
      });
    }

    await repairViolations(cwd, [violation], ruleMap, { db, tracePath });
    saveDb(db, tracePath);
    db.close();
    return;
  }

  const activeRules = getActiveRules(db);
  db.close();

  if (activeRules.length === 0) {
    console.log('No active rules. Add rules with: trace rule add');
    return;
  }

  const ref = 'HEAD~1';
  const changedFiles = await getChangedFiles(ref);

  if (changedFiles.length === 0) {
    console.log('No changed files in this diff.');
    return;
  }

  const filePaths = changedFiles.map((f) => f.path);

  const rulesWithScopes: RuleWithScopes[] = activeRules.map((r) => ({
    id: r.id,
    title: r.title,
    statement: r.statement,
    category: r.category,
    severity: r.severity,
    enforcement_mode: r.enforcement_mode,
    check_type: r.check_type,
    check_spec: r.check_spec,
    scopes: r.scopes,
    source: r.source,
  }));

  const matched = matchRulesToFiles(filePaths, rulesWithScopes);

  if (matched.length === 0) {
    console.log('No rules apply to the current diff.');
    return;
  }

  const diffFiles = await parseDiff(ref);
  const violations = await runChecks(matched, diffFiles);

  if (violations.length === 0) {
    console.log(`No violations found for ${chalk.bold(target)}`);
    return;
  }

  // Filter violations based on target
  let toRepair: ViolationResult[];

  if (target === 'all') {
    toRepair = violations;
  } else {
    toRepair = violations.filter((v) => v.rule_id === target);
    if (toRepair.length === 0) {
      console.log(`No violations found for ${chalk.bold(target)}`);
      return;
    }
  }

  // Find the matched rule for each violation (for statement)
  const ruleMap = new Map<string, RuleWithScopes>();
  for (const m of matched) {
    ruleMap.set(m.rule.id, m.rule);
  }

  await repairViolations(cwd, toRepair, ruleMap);
}

async function repairViolations(
  cwd: string,
  toRepair: ViolationResult[],
  ruleMap: Map<string, RuleWithScopes>,
  persistence?: { db: Database; tracePath: string },
): Promise<void> {
  console.log(
    chalk.bold(`\nRepairing ${toRepair.length} violation(s)...\n`),
  );

  for (let i = 0; i < toRepair.length; i++) {
    const violation = toRepair[i];
    console.log(
      chalk.yellow(
        `[${i + 1}/${toRepair.length}] ${violation.rule_id}: ${violation.rule_title}`,
      ),
    );
    console.log(`  File: ${violation.file_path}`);
    console.log(`  ${violation.explanation}\n`);

    const filePath = path.resolve(cwd, violation.file_path);

    if (!fs.existsSync(filePath)) {
      console.error(chalk.red(`  File not found: ${filePath}. Skipping.\n`));
      continue;
    }

    const fileContent = fs.readFileSync(filePath, 'utf-8');
    const rule = ruleMap.get(violation.rule_id);

    const targetedRepair =
      tryBuildBrowserTokenStorageRepair(fileContent, violation) ??
      tryBuildCacheInvalidationRepair(fileContent, violation);
    if (targetedRepair) {
      const diffOutput = buildSimpleDiff(fileContent, targetedRepair);
      console.log(diffOutput);
      fs.writeFileSync(filePath, targetedRepair, 'utf-8');
      const model = isBrowserTokenStorageViolation(violation)
        ? 'targeted_browser_token_storage'
        : 'targeted_cache_invalidation';
      recordRepairAttempt(persistence, violation, {
        model,
        patch: diffOutput,
        success: true,
      });
      console.log(chalk.green(`  ${formatTargetedRepairLabel(model)} applied.\n`));
      continue;
    }

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      console.error(
        chalk.red(
          '  No targeted repair is available for this violation, and OPENAI_API_KEY is not set. Skipping.\n',
        ),
      );
      recordRepairAttempt(persistence, violation, {
        model: 'none',
        patch: '',
        success: false,
      });
      continue;
    }

    const prompt = buildRepairPrompt(violation, rule, fileContent);

    const fixedContent = await callLlm(apiKey, prompt);
    if (fixedContent === null) {
      console.error(chalk.red('  LLM call failed. Skipping.\n'));
      recordRepairAttempt(persistence, violation, {
        model: 'gpt-4o-mini',
        patch: '',
        success: false,
      });
      continue;
    }

    if (fixedContent === fileContent) {
      console.log(chalk.gray('  No changes suggested by LLM.\n'));
      continue;
    }

    // Show diff
    const diffOutput = buildSimpleDiff(fileContent, fixedContent);
    console.log(diffOutput);

    // Ask for confirmation
    const confirmed = await askConfirmation('  Apply fix? [y/n] ');

    if (confirmed) {
      fs.writeFileSync(filePath, fixedContent, 'utf-8');
      recordRepairAttempt(persistence, violation, {
        model: 'gpt-4o-mini',
        patch: diffOutput,
        success: true,
      });
      console.log(chalk.green('  Fix applied.\n'));
    } else {
      recordRepairAttempt(persistence, violation, {
        model: 'gpt-4o-mini',
        patch: diffOutput,
        success: false,
      });
      console.log(chalk.gray('  Skipped.\n'));
    }
  }

  console.log(chalk.bold('Repair complete.'));
}

function recordRepairAttempt(
  persistence: { db: Database; tracePath: string } | undefined,
  violation: ViolationResult,
  input: { model: string; patch: string; success: boolean },
): void {
  if (!persistence || !violation.violation_id) return;

  insertRepairAttempt(persistence.db, {
    violation_id: violation.violation_id,
    model: input.model,
    prompt_hash: hashRepairInput(violation),
    patch: input.patch,
    success: input.success,
  });

  if (input.success) {
    updateViolationStatus(persistence.db, violation.violation_id, 'fixed');
  }
}

function tryBuildBrowserTokenStorageRepair(
  fileContent: string,
  violation: ViolationResult,
): string | null {
  if (!isBrowserTokenStorageViolation(violation)) return null;

  const tokenStoragePattern =
    /\b(localStorage|sessionStorage)\s*\.\s*setItem\s*\(\s*(['"`])(token|authToken|accessToken|refreshToken)\2\s*,/;
  const lines = fileContent.split('\n');
  const next = lines.filter((line) => !tokenStoragePattern.test(line));
  if (next.length === lines.length) return null;

  return next.join('\n');
}

function isBrowserTokenStorageViolation(violation: ViolationResult): boolean {
  return (
    violation.check_type === 'deterministic' &&
    /localStorage|sessionStorage|browser storage/i.test(
      `${violation.rule_title}\n${violation.explanation}\n${violation.suggested_fix ?? ''}`,
    )
  );
}

function formatTargetedRepairLabel(model: string): string {
  if (model === 'targeted_browser_token_storage') {
    return 'Targeted browser token storage fix';
  }
  return 'Targeted cache invalidation fix';
}

function hashRepairInput(violation: ViolationResult): string {
  return crypto
    .createHash('sha256')
    .update(`${violation.rule_id}\n${violation.file_path}\n${violation.explanation}\n${violation.suggested_fix ?? ''}`)
    .digest('hex')
    .slice(0, 16);
}

function tryBuildCacheInvalidationRepair(
  fileContent: string,
  violation: ViolationResult,
): string | null {
  if (!isCacheInvalidationViolation(violation)) return null;
  if (hasCacheInvalidation(fileContent, 'user')) return null;

  const lines = fileContent.split('\n');
  const repairedImportLines = ensureCacheImport(lines);
  let writeIndex = findUserWriteIndex(repairedImportLines);
  if (writeIndex === -1) return null;

  const earlyInvalidationIndex = findCacheInvalidationBeforeWriteIndex(
    repairedImportLines,
    writeIndex,
  );
  if (earlyInvalidationIndex !== -1) {
    repairedImportLines.splice(earlyInvalidationIndex, 1);
    if (earlyInvalidationIndex < writeIndex) writeIndex--;
  }

  const existingInvalidationIndex = findCacheInvalidationAfterWriteIndex(
    repairedImportLines,
    writeIndex,
  );
  if (existingInvalidationIndex !== -1) {
    const indent = repairedImportLines[existingInvalidationIndex].match(/^\s*/)?.[0] ?? '';
    repairedImportLines[existingInvalidationIndex] = `${indent}await cache.del(\`user:\${id}\`);`;
    return repairedImportLines.join('\n');
  }

  const cacheSetIndex = findCacheSetAfterWriteIndex(repairedImportLines, writeIndex);
  if (cacheSetIndex !== -1) {
    const indent = repairedImportLines[cacheSetIndex].match(/^\s*/)?.[0] ?? '';
    repairedImportLines[cacheSetIndex] = `${indent}await cache.del(\`user:\${id}\`);`;
    return repairedImportLines.join('\n');
  }

  const insertAfter = findStatementEndIndex(repairedImportLines, writeIndex);
  const indent = repairedImportLines[writeIndex].match(/^\s*/)?.[0] ?? '';
  repairedImportLines.splice(insertAfter + 1, 0, `${indent}await cache.del(\`user:\${id}\`);`);

  return repairedImportLines.join('\n');
}

function isCacheInvalidationViolation(violation: ViolationResult): boolean {
  return (
    violation.check_type === 'deterministic' &&
    /cache/i.test(violation.rule_title) &&
    /cache\.del\(`user:\$\{id\}`\)/.test(violation.suggested_fix ?? '')
  );
}

function ensureCacheImport(lines: string[]): string[] {
  if (lines.some((line) => /\bimport\s+\{\s*cache\s*\}\s+from\s+['"]\.\.\/cache['"]/.test(line))) {
    return [...lines];
  }

  const next = [...lines];
  const lastImportIndex = next.reduce(
    (last, line, index) => line.startsWith('import ') ? index : last,
    -1,
  );
  const importLine = `import { cache } from '../cache';`;

  if (lastImportIndex === -1) {
    next.unshift(importLine);
  } else {
    next.splice(lastImportIndex + 1, 0, importLine);
  }

  return next;
}

function findUserWriteIndex(lines: string[]): number {
  return lines.findIndex((line) =>
    /\b(db\.user\.update|db\.updateUser|User\.findByIdAndUpdate|User\.findOneAndUpdate|repo(?:sitory)?\.save|repo(?:sitory)?\.update)\b/.test(line),
  );
}

function findStatementEndIndex(lines: string[], startIndex: number): number {
  for (let i = startIndex; i < lines.length; i++) {
    if (lines[i].trim().endsWith(';')) return i;
  }
  return startIndex;
}

function findCacheInvalidationAfterWriteIndex(lines: string[], writeIndex: number): number {
  const invalidationPattern =
    /\bcache\s*\.\s*(del|delete|remove|invalidate|evict)\s*\(/;

  for (let i = writeIndex + 1; i < lines.length; i++) {
    if (invalidationPattern.test(lines[i])) return i;
  }

  return -1;
}

function findCacheSetAfterWriteIndex(lines: string[], writeIndex: number): number {
  const cacheSetPattern = /\bcache\s*\.\s*set\s*\(/;

  for (let i = writeIndex + 1; i < lines.length; i++) {
    if (cacheSetPattern.test(lines[i])) return i;
  }

  return -1;
}

function findCacheInvalidationBeforeWriteIndex(lines: string[], writeIndex: number): number {
  const invalidationPattern =
    /\bcache\s*\.\s*(del|delete|remove|invalidate|evict)\s*\(/;

  for (let i = 0; i < writeIndex; i++) {
    if (invalidationPattern.test(lines[i])) return i;
  }

  return -1;
}

function hasCacheInvalidation(content: string, cacheKeyPrefix: string): boolean {
  const lines = content.split('\n');
  const writeIndex = findUserWriteIndex(lines);
  if (writeIndex === -1) return true;

  const invalidationPattern = new RegExp(
    `\\bcache\\s*\\.\\s*(del|delete|remove|invalidate|evict)\\s*\\([^\\n]*${escapeRegex(cacheKeyPrefix)}\\s*:`,
  );

  return lines.slice(writeIndex + 1).some((line) =>
    invalidationPattern.test(line) && /\bid\b/.test(line),
  );
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildRepairPrompt(
  violation: ViolationResult,
  rule: RuleWithScopes | undefined,
  fileContent: string,
): string {
  const linesSection =
    violation.line_start !== null && violation.line_end !== null
      ? `Lines: ${violation.line_start}-${violation.line_end}`
      : violation.line_start !== null
        ? `Line: ${violation.line_start}`
        : '';

  const evidenceSection =
    violation.evidence.length > 0
      ? `Evidence: ${violation.evidence.join('\n')}`
      : '';

  return `You are a code repair assistant. Fix the violation below by modifying ONLY the minimum necessary code.

FILE: ${violation.file_path}
CURRENT CONTENT:
${fileContent}

VIOLATION:
Rule: ${violation.rule_title}
Statement: ${rule?.statement ?? 'N/A'}
Explanation: ${violation.explanation}
Suggested fix: ${violation.suggested_fix ?? 'N/A'}
${linesSection}
${evidenceSection}

INSTRUCTIONS:
- Output ONLY the complete fixed file content
- Change the minimum amount of code to fix the violation
- Do not add comments explaining the fix
- Do not change unrelated code
- Preserve all existing functionality`;
}

async function callLlm(apiKey: string, prompt: string): Promise<string | null> {
  try {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.1,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error(
        `  API error (${response.status}): ${errorText}`,
      );
      return null;
    }

    const data = (await response.json()) as {
      choices: Array<{ message: { content: string } }>;
    };

    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      console.error('  Empty response from LLM');
      return null;
    }

    // Strip markdown code fences if present
    const stripped = content
      .replace(/^```[\w]*\n?/, '')
      .replace(/\n?```$/, '');

    return stripped;
  } catch (err) {
    console.error('  LLM request failed:', err);
    return null;
  }
}

function buildSimpleDiff(oldContent: string, newContent: string): string {
  const oldLines = oldContent.split('\n');
  const newLines = newContent.split('\n');

  // Find changed regions
  const changes: Array<{ oldStart: number; oldEnd: number; newStart: number; newEnd: number }> = [];
  let i = 0;
  let j = 0;

  while (i < oldLines.length || j < newLines.length) {
    // Skip matching lines
    if (i < oldLines.length && j < newLines.length && oldLines[i] === newLines[j]) {
      i++;
      j++;
      continue;
    }

    // Found a difference — find the extent
    const oldStart = i;
    const newStart = j;

    // Look ahead to find where lines sync up again
    let found = false;
    for (let lookAhead = 1; lookAhead <= 20 && !found; lookAhead++) {
      // Check if old[i + lookAhead] matches new[j]
      if (i + lookAhead < oldLines.length && j < newLines.length) {
        if (oldLines[i + lookAhead] === newLines[j]) {
          changes.push({ oldStart, oldEnd: i + lookAhead, newStart, newEnd: j });
          i = i + lookAhead;
          found = true;
          break;
        }
      }
      // Check if new[j + lookAhead] matches old[i]
      if (j + lookAhead < newLines.length && i < oldLines.length) {
        if (newLines[j + lookAhead] === oldLines[i]) {
          changes.push({ oldStart, oldEnd: i, newStart, newEnd: j + lookAhead });
          j = j + lookAhead;
          found = true;
          break;
        }
      }
      // Check if old[i + lookAhead] matches new[j + lookAhead]
      if (i + lookAhead < oldLines.length && j + lookAhead < newLines.length) {
        if (oldLines[i + lookAhead] === newLines[j + lookAhead]) {
          changes.push({ oldStart, oldEnd: i + lookAhead, newStart, newEnd: j + lookAhead });
          i = i + lookAhead;
          j = j + lookAhead;
          found = true;
          break;
        }
      }
    }

    if (!found) {
      // Consume one line from each side
      changes.push({ oldStart, oldEnd: i + 1, newStart, newEnd: j + 1 });
      i++;
      j++;
    }
  }

  // Merge nearby changes (within 3 lines of each other)
  const merged: typeof changes = [];
  for (const change of changes) {
    const last = merged[merged.length - 1];
    if (last && change.oldStart - last.oldEnd <= 6) {
      last.oldEnd = change.oldEnd;
      last.newEnd = change.newEnd;
    } else {
      merged.push({ ...change });
    }
  }

  // Build output with context
  const CONTEXT = 3;
  const parts: string[] = [];

  for (const change of merged) {
    const ctxStart = Math.max(0, change.oldStart - CONTEXT);
    const ctxEnd = Math.min(oldLines.length, change.oldEnd + CONTEXT);

    // Leading context
    for (let k = ctxStart; k < change.oldStart; k++) {
      parts.push(chalk.gray(`  ${oldLines[k]}`));
    }

    // Removed lines
    for (let k = change.oldStart; k < change.oldEnd; k++) {
      parts.push(chalk.red(`- ${oldLines[k]}`));
    }

    // Added lines
    for (let k = change.newStart; k < change.newEnd; k++) {
      parts.push(chalk.green(`+ ${newLines[k]}`));
    }

    // Trailing context
    for (let k = change.oldEnd; k < ctxEnd; k++) {
      parts.push(chalk.gray(`  ${oldLines[k]}`));
    }

    parts.push('');
  }

  return parts.join('\n');
}

function askConfirmation(question: string): Promise<boolean> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim().toLowerCase() === 'y');
    });
  });
}
