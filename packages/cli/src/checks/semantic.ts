import type { DiffFile } from '../diff/parser.js';
import type { MatchedRule } from '../diff/scope-matcher.js';
import type { ViolationResult } from './runner.js';
import { complete } from '../model.js';

/**
 * Extract a JSON object from an LLM text response.
 * Bedrock/Anthropic do not support OpenAI-style response_format, so the model
 * may wrap the object in ```json fences or surrounding prose. Strip fences,
 * then take the outermost {...} span.
 */
export function extractJsonObject(text: string): string | null {
  const fenced = text.replace(/```json|```/g, '');
  const start = fenced.indexOf('{');
  const end = fenced.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) return null;
  return fenced.slice(start, end + 1);
}

export interface SemanticCheckResult {
  rule_id: string;
  violated: boolean;
  confidence: number;
  file: string;
  line_start: number | null;
  line_end: number | null;
  explanation: string;
  suggested_fix: string;
  evidence: string[];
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
 * Build the batched prompt for all semantic rules and their matched diff sections.
 */
function buildPrompt(
  semanticRules: MatchedRule[],
  diffFiles: DiffFile[],
): string {
  // Build the rules section
  const rulesSection = semanticRules
    .map((matched, idx) => {
      const { rule, matched_files, matched_scopes } = matched;
      const source = rule.source as
        | { rationale?: string; good_example?: string; bad_example?: string }
        | undefined;

      const lines: string[] = [
        `---`,
        `Rule ${idx + 1}: ${rule.id}`,
        `Title: ${rule.title}`,
        `Statement: ${rule.statement}`,
        `Severity: ${rule.severity}`,
        `Scope: ${matched_scopes.join(', ')}`,
      ];

      if (source?.rationale) {
        lines.push(`Why this rule exists: ${source.rationale}`);
      }
      if (source?.good_example) {
        lines.push(`Good example: ${source.good_example}`);
      }
      if (source?.bad_example) {
        lines.push(`Bad example: ${source.bad_example}`);
      }

      lines.push(`Relevant files: ${matched_files.join(', ')}`);
      lines.push(`---`);

      return lines.join('\n');
    })
    .join('\n');

  // Collect unique matched file paths across all rules
  const relevantPaths = new Set<string>();
  for (const matched of semanticRules) {
    for (const f of matched.matched_files) {
      relevantPaths.add(f);
    }
  }

  // Filter diff files to only those relevant
  const relevantDiffs = diffFiles.filter((df) => relevantPaths.has(df.path));
  const diffSection = formatDiffForPrompt(relevantDiffs);

  return `You are a code reviewer checking a diff against project-specific rules.

For each rule below, determine if the diff VIOLATES it. Only flag actual violations with evidence from the diff. Do not flag things that are merely imperfect but follow the rule.

RULES:
${rulesSection}

DIFF:
${diffSection}

Respond with a JSON object containing a "violations" key with an array value. For each rule that IS violated, include an object:
{"violations": [
  {
    "rule_id": "rule_admin_auth_001",
    "violated": true,
    "confidence": 0.87,
    "file": "src/api/admin/export.ts",
    "line_start": 18,
    "line_end": 42,
    "explanation": "This endpoint does not call requireAdmin()",
    "suggested_fix": "Add requireAdmin() at the top of the handler",
    "evidence": ["export async function handler(req, res) {"]
  }
]}

If NO rules are violated, respond with: {"violations": []}

IMPORTANT:
- Only flag ACTUAL violations. High bar — err on the side of not flagging.
- Include specific line numbers from the diff.
- Include the exact code that violates as evidence.
- The confidence score should reflect how certain you are (0.0 to 1.0).
- Only consider ADDED or MODIFIED code, not removed code.`;
}

/**
 * Run batched semantic check for multiple rules against their matched diff files.
 */
export async function runSemanticChecks(
  matchedRules: MatchedRule[],
  diffFiles: DiffFile[],
): Promise<ViolationResult[]> {
  // Filter to only rules that need semantic checking
  const semanticRules = matchedRules.filter(
    (m) => m.rule.check_type === 'semantic' || m.rule.check_type === 'hybrid',
  );

  if (semanticRules.length === 0) {
    return [];
  }

  try {
    const prompt = buildPrompt(semanticRules, diffFiles);

    // Route through the model seam ('review' job → Bedrock/Anthropic per LLM_PROVIDER).
    // No hardcoded provider or model string here — model.ts owns those.
    const response = await complete('review', {
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 1500,
    });

    const content = response.text;
    if (!content) {
      console.error('[trace] Semantic check returned empty response');
      return [];
    }

    const jsonText = extractJsonObject(content);
    if (!jsonText) {
      console.error('[trace] Semantic check response contained no JSON object');
      return [];
    }

    let parsed: { violations?: SemanticCheckResult[] };
    try {
      parsed = JSON.parse(jsonText) as { violations?: SemanticCheckResult[] };
    } catch {
      console.error('[trace] Failed to parse semantic check response as JSON');
      return [];
    }

    const violations = parsed.violations ?? [];
    if (!Array.isArray(violations) || violations.length === 0) {
      return [];
    }

    // Build a lookup map for rules by id
    const ruleMap = new Map<string, MatchedRule>();
    for (const matched of semanticRules) {
      ruleMap.set(matched.rule.id, matched);
    }

    // Map raw results to ViolationResult
    const results: ViolationResult[] = [];
    for (const v of violations) {
      if (!v.violated) continue;

      const matched = ruleMap.get(v.rule_id);
      results.push({
        rule_id: v.rule_id,
        rule_title: matched?.rule.title ?? 'Unknown rule',
        severity: matched?.rule.severity ?? 'warn',
        file_path: v.file,
        line_start: v.line_start ?? null,
        line_end: v.line_end ?? null,
        explanation: v.explanation,
        suggested_fix: v.suggested_fix ?? null,
        confidence: v.confidence,
        evidence: Array.isArray(v.evidence) ? v.evidence : [],
        check_type: 'semantic',
      });
    }

    return results;
  } catch (err) {
    console.error('[trace] Semantic check failed:', err);
    return [];
  }
}
