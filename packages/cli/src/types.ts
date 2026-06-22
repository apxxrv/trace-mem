export type RuleCategory =
  | 'security'
  | 'architecture'
  | 'maintainability'
  | 'correctness'
  | 'institutional_knowledge'
  | 'agent_behavior'
  | 'deployment'
  | 'handoff';

export type RuleSeverity =
  | 'info'
  | 'warn'
  | 'block'
  | 'require_approval'
  | 'audit_only';

export type EnforcementMode =
  | 'advisory'
  | 'info'
  | 'warn'
  | 'block'
  | 'require_approval'
  | 'audit_only';

export type CheckType =
  | 'deterministic'
  | 'semantic'
  | 'hybrid'
  | 'manual';

export type ScopeType =
  | 'path_glob'
  | 'package'
  | 'service'
  | 'api_route'
  | 'migration'
  | 'test'
  | 'risk_area'
  | 'change_type';

export type SourceType =
  | 'manual'
  | 'pr_comment'
  | 'incident'
  | 'failed_agent_attempt'
  | 'bug'
  | 'architecture_decision'
  | 'review_comment'
  | 'learned';

export type ViolationStatus =
  | 'open'
  | 'fixed'
  | 'ignored'
  | 'overridden'
  | 'false_positive'
  | 'useful'
  | 'not_useful'
  | 'stale';

export interface Rule {
  id: string;
  title: string;
  statement: string;
  category: RuleCategory;
  severity: RuleSeverity;
  enforcement_mode: EnforcementMode;
  check_type: CheckType;
  check_spec: string | null;
  active: boolean;
  created_at: string;
  updated_at: string;
  current_version: number;
}

export interface RuleScope {
  id: string;
  rule_id: string;
  scope_type: ScopeType;
  pattern: string;
  description: string | null;
}

export interface RuleSource {
  id: string;
  rule_id: string;
  source_type: SourceType;
  source_ref: string | null;
  author: string | null;
  created_at: string;
  rationale: string;
  good_example: string | null;
  bad_example: string | null;
}

export interface RuleVersion {
  id: string;
  rule_id: string;
  version_number: number;
  statement: string;
  severity: RuleSeverity;
  scope_snapshot: string;
  rationale_snapshot: string;
  changed_by: string | null;
  changed_at: string;
  change_reason: string | null;
  superseded_by: string | null;
}

export interface Violation {
  id: string;
  check_run_id: string;
  rule_id: string;
  file_path: string;
  line_start: number | null;
  line_end: number | null;
  severity: RuleSeverity;
  explanation: string;
  suggested_fix: string | null;
  confidence: number;
  status: ViolationStatus;
  created_at: string;
}

export interface CheckRun {
  id: string;
  diff_hash: string;
  base_ref: string;
  head_ref: string;
  model_used: string | null;
  ruleset_version: number;
  total_rules_considered: number;
  total_rules_run: number;
  total_violations: number;
  total_false_positives: number;
  started_at: string;
  completed_at: string | null;
}

export interface TraceConfig {
  version: number;
  project_name: string;
  created_at: string;
}
