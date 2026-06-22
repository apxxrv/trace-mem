export type MemoryType =
  | 'decision'
  | 'incident'
  | 'failed_attempt'
  | 'accepted_pattern'
  | 'rejected_approach'
  | 'deployment_note'
  | 'review_correction'
  | 'team_preference'
  | 'customer_constraint'
  | 'agent_observation'
  | 'dead_end'
  | 'state'
  | 'next_step'
  | 'blocker'
  | 'implementation'
  | 'pattern'
  | 'know_how';

export interface Memory {
  id: string;
  created_at: string;
  type: MemoryType;
  content: string;
  reason: string;
  tags: string[];
  project: string;
  layer1_refs: string[];
  files_touched: string[];
  supersedes: string | null;
  created_by: string;
  stored_by: string;
  agent_type: string;
  is_superseded: boolean;
}

export interface TraceCheckRun {
  id: string;
  base_ref: string;
  head_ref: string;
  status: string;
  total_violations: number;
  summary: string | null;
  started_at: string;
  completed_at: string | null;
  project: string | null;
  team: string | null;
  repo_path: string | null;
}

export interface TraceViolation {
  id: string;
  check_run_id: string;
  rule_id: string;
  rule_title: string;
  file_path: string;
  line_start: number | null;
  line_end: number | null;
  severity: string;
  reason: string;
  suggested_fix: string;
  status: string;
  created_at: string;
}

export interface TraceRepairAttempt {
  id: string;
  violation_id: string;
  strategy: string | null;
  model: string | null;
  success: boolean;
  summary: string | null;
  created_at: string;
}

export interface TraceFeedback {
  id: string;
  target_type: string;
  target_id: string;
  signal: string;
  context: string | null;
  given_by: string | null;
  created_at: string;
}

export interface TraceRule {
  id: string;
  memory_id: string | null;
  title: string;
  statement: string;
  category: string;
  severity: string;
  scope_globs: string[];
  check_type: string;
  deterministic_pattern: string | null;
  good_example: string;
  bad_example: string;
  project: string;
  team: string;
  owner: string;
  rank_score: number;
  active: boolean;
  created_at: string;
  updated_at: string;
}
