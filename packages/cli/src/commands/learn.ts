import * as fs from 'node:fs';
import * as path from 'node:path';
import * as readline from 'node:readline';
import chalk from 'chalk';
import {
  getDb,
  getActiveRules,
  getViolationById,
  insertFeedbackSignal,
  insertRule,
  generateRuleId,
  runMigrations,
  saveDb,
  updateViolationStatus,
} from '../db/index.js';
import { getChangedFiles, parseDiff } from '../diff/parser.js';
import { matchRulesToFiles } from '../diff/scope-matcher.js';
import type { RuleWithScopes } from '../diff/scope-matcher.js';
import type { DiffFile } from '../diff/parser.js';
import type { EnforcementMode, RuleCategory, RuleSeverity, RuleScope, RuleSource, ViolationStatus } from '../types.js';

interface RuleProposal {
  title: string;
  statement: string;
  category: RuleCategory;
  severity: RuleSeverity;
  scope_glob: string;
  rationale: string;
}

/**
 * Reconstruct a readable unified diff string from DiffFile objects.
 */
function formatDiffForPrompt(diffFiles: DiffFile[]): string {
  const parts: string[] = [];

  for (const file of diffFiles) {
    parts.push(`--- a/${file.old_path ?? file.path}`);
    parts.push(`+++ b/${file.path}`);

    for (const hunk of file.hunks) {
      parts.push(
        `@@ -${hunk.old_start},${hunk.old_count} +${hunk.new_start},${hunk.new_count} @@`,
      );

      for (const line of hunk.lines) {
        switch (line.type) {
          case 'add':
            parts.push(`+${line.content}`);
            break;
          case 'remove':
            parts.push(`-${line.content}`);
            break;
          case 'context':
            parts.push(` ${line.content}`);
            break;
        }
      }
    }

    parts.push('');
  }

  return parts.join('\n');
}

/**
 * Ask a question via readline and return the answer as a promise.
 */
function ask(rl: readline.Interface, question: string): Promise<string> {
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      resolve(answer.trim().toLowerCase());
    });
  });
}

/**
 * Build the LLM prompt for rule discovery.
 */
function buildLearnPrompt(existingRules: { title: string; statement: string }[], diff: string): string {
  const rulesSection = existingRules.length > 0
    ? existingRules.map((r) => `- ${r.title}: ${r.statement}`).join('\n')
    : '(none)';

  return `You are a rule discovery assistant for a software project. Based on the diff below and the existing rules, propose NEW rules that should be added.

EXISTING RULES:
${rulesSection}

CURRENT DIFF:
${diff}

CONTEXT:
- These rules govern AI coding agents
- Rules should be project-specific, not generic best practices
- Each rule must have a clear scope (file glob pattern)
- Only propose rules you're confident about (patterns that appear multiple times or are clearly risky)

Respond with a JSON object:
{"proposals": [
  {
    "title": "Short rule title",
    "statement": "The rule in 1-2 sentences",
    "category": "security|architecture|maintainability|correctness|institutional_knowledge|agent_behavior",
    "severity": "info|warn|block",
    "scope_glob": "src/api/**",
    "rationale": "Why this should be a rule"
  }
]}

If no new rules are warranted, respond with: {"proposals": []}
Only propose rules that are NOT already covered by existing rules.`;
}

type LearnFeedback = 'useful' | 'not_useful' | 'false_positive' | 'ignored' | 'stale' | 'fixed';

export async function learnCommand(
  target?: string,
  opts?: { feedback?: string; note?: string },
): Promise<void> {
  const cwd = process.cwd();
  const tracePath = path.join(cwd, '.trace');

  // 1. Check .trace/ exists
  if (!fs.existsSync(tracePath)) {
    console.error('Not a trace project. Run "trace init" first.');
    process.exit(1);
  }

  if (target?.startsWith('vio_')) {
    await recordViolationFeedback(tracePath, target, opts);
    return;
  }

  // Check for API key
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.error(chalk.red('Error: OPENAI_API_KEY environment variable is not set.'));
    process.exit(1);
  }

  // 2. Load active rules from DB
  const db = await getDb(tracePath);
  const activeRules = getActiveRules(db);

  // 3. Run current review: get changed files + parse diff + match rules
  const ref = 'HEAD~1';
  let changedFiles: { path: string; status: string; old_path?: string }[];
  let diffFiles: DiffFile[];

  try {
    changedFiles = await getChangedFiles(ref);
    diffFiles = await parseDiff(ref);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(chalk.red(`Failed to get diff: ${message}`));
    db.close();
    return;
  }

  if (changedFiles.length === 0) {
    console.log('No changed files in the current diff. Nothing to learn from.');
    db.close();
    return;
  }

  const filePaths = changedFiles.map((f) => f.path);

  // Match existing rules to files (for context, not strictly needed for learn)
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

  matchRulesToFiles(filePaths, rulesWithScopes);

  // 4. Build prompt and call LLM
  const diffText = formatDiffForPrompt(diffFiles);
  const existingRulesSummary = activeRules.map((r) => ({ title: r.title, statement: r.statement }));
  const prompt = buildLearnPrompt(existingRulesSummary, diffText);

  console.log(chalk.gray('Analyzing diff for potential rules...'));

  let proposals: RuleProposal[];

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
        response_format: { type: 'json_object' },
        temperature: 0.1,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error(chalk.red(`API error (${response.status}): ${errorText}`));
      db.close();
      return;
    }

    const data = (await response.json()) as {
      choices: Array<{ message: { content: string } }>;
    };

    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      console.error(chalk.red('LLM returned empty response.'));
      db.close();
      return;
    }

    // 5. Parse the response
    let parsed: { proposals?: RuleProposal[] };
    try {
      parsed = JSON.parse(content) as { proposals?: RuleProposal[] };
    } catch {
      console.error(chalk.red('Failed to parse LLM response as JSON.'));
      db.close();
      return;
    }

    proposals = parsed.proposals ?? [];
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(chalk.red(`LLM request failed: ${message}`));
    db.close();
    return;
  }

  if (proposals.length === 0) {
    console.log('No new rules suggested.');
    db.close();
    return;
  }

  console.log(`\n${chalk.bold(`${proposals.length} rule(s) proposed:`)}\n`);

  // 6. Show each proposal and ask for confirmation
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  let accepted = 0;

  try {
    for (const proposal of proposals) {
      console.log(chalk.bold('Proposed rule:'));
      console.log(`  Title:     ${proposal.title}`);
      console.log(`  Category:  ${proposal.category}`);
      console.log(`  Severity:  ${proposal.severity}`);
      console.log(`  Scope:     ${proposal.scope_glob}`);
      console.log(`  Statement: ${proposal.statement}`);
      console.log(`  Why:       ${proposal.rationale}`);
      console.log('');

      const answer = await ask(rl, 'Accept? [y/e/n] (y=accept, e=edit, n=skip) ');

      if (answer === 'y') {
        // 7. Insert the rule into the DB
        const ruleId = generateRuleId(proposal.title);

        const rule = {
          id: ruleId,
          title: proposal.title,
          statement: proposal.statement,
          category: proposal.category as RuleCategory,
          severity: proposal.severity as RuleSeverity,
          enforcement_mode: proposal.severity as EnforcementMode,
          check_type: 'semantic' as const,
          check_spec: null,
          active: true,
        };

        const scopes: Omit<RuleScope, 'id'>[] = proposal.scope_glob
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s.length > 0)
          .map((pattern) => ({
            rule_id: ruleId,
            scope_type: 'path_glob' as const,
            pattern,
            description: null,
          }));

        const source: Omit<RuleSource, 'id' | 'created_at'> = {
          rule_id: ruleId,
          source_type: 'learned',
          source_ref: null,
          author: null,
          rationale: proposal.rationale,
          good_example: null,
          bad_example: null,
        };

        insertRule(db, rule, scopes, source);
        accepted++;

        console.log(`${chalk.green('✓')} Rule created: ${chalk.cyan(ruleId)}\n`);
      } else if (answer === 'e') {
        // 8. Edit not yet supported
        console.log(chalk.yellow('Edit not yet supported, skipping.\n'));
      } else {
        // 9. Skipped
        console.log(chalk.gray('Skipped.\n'));
      }
    }
  } finally {
    rl.close();
  }

  // Save and close
  if (accepted > 0) {
    saveDb(db, tracePath);
    console.log(`${chalk.green(`${accepted} rule(s) added.`)} Run 'trace gen' to update agent instruction files.`);
  } else {
    console.log('No rules added.');
  }

  db.close();
}

async function recordViolationFeedback(
  tracePath: string,
  violationId: string,
  opts?: { feedback?: string; note?: string },
): Promise<void> {
  const feedback = parseFeedback(opts?.feedback);
  if (!feedback) {
    console.error(
      chalk.red(
        'Missing or invalid feedback. Use: trace learn <violation-id> --feedback useful|not_useful|false_positive|ignored|stale|fixed',
      ),
    );
    process.exit(1);
  }

  const db = await getDb(tracePath);
  runMigrations(db);

  const violation = getViolationById(db, violationId);
  if (!violation) {
    console.error(chalk.red(`Violation not found: ${violationId}`));
    db.close();
    process.exit(1);
  }

  insertFeedbackSignal(db, {
    target_type: 'violation',
    target_id: violationId,
    signal: feedback,
    note: opts?.note ?? null,
  });

  updateViolationStatus(db, violationId, feedbackToStatus(feedback));
  saveDb(db, tracePath);
  db.close();

  console.log(`${chalk.green('✓')} Recorded ${feedback} feedback for ${chalk.cyan(violationId)}.`);
}

function parseFeedback(value: string | undefined): LearnFeedback | null {
  switch (value) {
    case 'useful':
    case 'not_useful':
    case 'false_positive':
    case 'ignored':
    case 'stale':
    case 'fixed':
      return value;
    default:
      return null;
  }
}

function feedbackToStatus(feedback: LearnFeedback): ViolationStatus {
  return feedback;
}
