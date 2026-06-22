import { minimatch } from 'minimatch';
import type { RuleScope } from '../types.js';

export interface RuleWithScopes {
  id: string;
  title: string;
  statement: string;
  category: string;
  severity: string;
  enforcement_mode: string;
  check_type: string;
  check_spec: string | null;
  scopes: RuleScope[];
  [key: string]: unknown;
}

export interface MatchedRule {
  rule: RuleWithScopes;
  matched_files: string[];
  matched_scopes: string[];
}

const SEVERITY_ORDER: Record<string, number> = {
  block: 0,
  require_approval: 1,
  warn: 2,
  audit_only: 3,
  info: 4,
};

/**
 * Check if a single file matches a single glob pattern.
 * Strips leading './' from both filePath and pattern before matching.
 */
export function fileMatchesGlob(filePath: string, pattern: string): boolean {
  const normalizedPath = filePath.replace(/^\.\//, '');
  const normalizedPattern = pattern.replace(/^\.\//, '');
  return minimatch(normalizedPath, normalizedPattern, { dot: true });
}

/**
 * Given a list of changed file paths and a list of rules with scopes,
 * return only the rules that are relevant (at least one scope matches at least one file).
 * Results are sorted by severity (block first, then require_approval, warn, audit_only, info).
 */
export function matchRulesToFiles(changedFiles: string[], rules: RuleWithScopes[]): MatchedRule[] {
  const results: MatchedRule[] = [];

  for (const rule of rules) {
    const matchedFiles = new Set<string>();
    const matchedScopes = new Set<string>();

    for (const scope of rule.scopes) {
      for (const file of changedFiles) {
        if (fileMatchesGlob(file, scope.pattern)) {
          matchedFiles.add(file);
          matchedScopes.add(scope.pattern);
        }
      }
    }

    if (matchedFiles.size > 0) {
      results.push({
        rule,
        matched_files: [...matchedFiles],
        matched_scopes: [...matchedScopes],
      });
    }
  }

  results.sort((a, b) => {
    const orderA = SEVERITY_ORDER[a.rule.severity] ?? 999;
    const orderB = SEVERITY_ORDER[b.rule.severity] ?? 999;
    return orderA - orderB;
  });

  return results;
}
