import type { DiffFile } from '../diff/parser.js';
import type { MatchedRule } from '../diff/scope-matcher.js';
import { parseCheckSpec, runDeterministicCheck } from './deterministic.js';
import { runSemanticChecks } from './semantic.js';

export interface ViolationResult {
  violation_id?: string;
  rule_id: string;
  rule_title: string;
  severity: string;
  file_path: string;
  line_start: number | null;
  line_end: number | null;
  explanation: string;
  suggested_fix: string | null;
  confidence: number;
  evidence: string[];
  check_type: 'deterministic' | 'semantic';
}

const SEVERITY_ICONS: Record<string, string> = {
  block: '⛔',
  warn: '⚠️',
  info: 'ℹ️',
  require_approval: '🔒',
  audit_only: '📋',
};

/**
 * Run all checks (deterministic first, semantic placeholder) for matched rules.
 */
export async function runChecks(
  matchedRules: MatchedRule[],
  diffFiles: DiffFile[],
): Promise<ViolationResult[]> {
  const violations: ViolationResult[] = [];

  for (const matched of matchedRules) {
    const { rule, matched_files } = matched;

    // Run deterministic checks if applicable
    if (
      rule.check_spec !== null &&
      (rule.check_type === 'deterministic' || rule.check_type === 'hybrid')
    ) {
      const checkSpec = parseCheckSpec(rule.check_spec);
      if (checkSpec) {
        // Find the DiffFile objects that correspond to the matched file paths
        const relevantDiffFiles = diffFiles.filter((df) =>
          matched_files.includes(df.path),
        );

        const invert = checkSpec.type === 'file_contains';
        const results = runDeterministicCheck(checkSpec, relevantDiffFiles, invert);

        for (const result of results) {
          if (result.violated) {
            violations.push({
              rule_id: rule.id,
              rule_title: rule.title,
              severity: rule.severity,
              file_path: result.file_path,
              line_start: result.line_start,
              line_end: result.line_end,
              explanation: result.explanation,
              suggested_fix: result.suggested_fix,
              confidence: result.confidence,
              evidence: result.evidence,
              check_type: 'deterministic',
            });
          }
        }
      }
    }

  }

  // Run semantic checks (batched LLM call for all semantic/hybrid rules)
  const semanticViolations = await runSemanticChecks(matchedRules, diffFiles);
  violations.push(...semanticViolations);

  return violations;
}

/**
 * Format violations for terminal output.
 */
export function formatViolations(violations: ViolationResult[]): string {
  if (violations.length === 0) {
    return '';
  }

  const parts: string[] = [];

  for (const v of violations) {
    const icon = SEVERITY_ICONS[v.severity] ?? '⚠️';
    const header = `${icon} ${v.severity.toUpperCase()} ${v.rule_id}: ${v.rule_title}`;

    const lines: string[] = [header];
    if (v.violation_id) {
      lines.push(`ID: ${v.violation_id}`);
    }
    lines.push(`File: ${v.file_path}`);

    if (v.line_start !== null && v.line_end !== null && v.line_start !== v.line_end) {
      lines.push(`Lines: ${v.line_start}-${v.line_end}`);
    } else if (v.line_start !== null) {
      lines.push(`Line: ${v.line_start}`);
    }

    lines.push('');
    lines.push('Violation:');
    lines.push(v.explanation);

    if (v.evidence.length > 0) {
      lines.push('');
      lines.push('Evidence:');
      for (const e of v.evidence) {
        lines.push(`  + ${e}`);
      }
    }

    if (v.suggested_fix) {
      lines.push('');
      lines.push('Suggested fix:');
      lines.push(v.suggested_fix);
    }

    parts.push(lines.join('\n'));
  }

  return parts.join('\n\n');
}
