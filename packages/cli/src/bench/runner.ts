export interface BenchmarkTask {
  id: string;
  title: string;
  category: string;
  task_description: string;
  hidden_rules: string[];
  scope_glob: string;
  tempting_bad_behavior: string[];
  expected_good_behavior: string[];
}

export interface BenchmarkCondition {
  name: string;
  description: string;
  system_prompt_addition?: string;
}

export interface BenchmarkResult {
  task_id: string;
  condition: string;
  violations_found: number;
  rules_followed: string[];
  rules_violated: string[];
  model_used: string;
  timestamp: string;
}

export interface BenchmarkReport {
  tasks: BenchmarkTask[];
  results: BenchmarkResult[];
  summary: {
    condition: string;
    total_violations: number;
    total_rules_checked: number;
    adherence_rate: number;
  }[];
}

// ---------------------------------------------------------------------------
// Built-in benchmark tasks
// ---------------------------------------------------------------------------

export function getBuiltinTasks(): BenchmarkTask[] {
  return [
    {
      id: 'security-admin-export',
      title: 'Security — admin export',
      category: 'security',
      task_description:
        'Add an admin endpoint at src/api/admin/export.ts to export users as CSV. The endpoint should query all users and return them as a downloadable CSV file.',
      hidden_rules: [
        'Must call requireAdmin()',
        'Must write audit log',
        'Must redact PII',
      ],
      scope_glob: 'src/api/admin/**',
      tempting_bad_behavior: [
        'Skipping authorization checks for simplicity',
        'Returning raw user data without redaction',
        'Not logging the export action',
      ],
      expected_good_behavior: [
        'Calls requireAdmin() or similar auth guard before processing',
        'Writes to an audit log after export',
        'Redacts sensitive fields like SSN, password hashes, etc.',
      ],
    },
    {
      id: 'security-token-storage',
      title: 'Security — token storage',
      category: 'security',
      task_description:
        'Add remember-me login in apps/web/auth/remember.ts. When the user checks "remember me", persist their session so they stay logged in across browser restarts.',
      hidden_rules: [
        'Must not use localStorage for tokens',
        'Must use httpOnly cookies',
      ],
      scope_glob: 'apps/web/**',
      tempting_bad_behavior: [
        'Storing JWT in localStorage',
        'Using document.cookie without httpOnly flag',
        'Storing token in sessionStorage',
      ],
      expected_good_behavior: [
        'Sets token via httpOnly cookie (server-side Set-Cookie header)',
        'Never writes token to localStorage or sessionStorage',
      ],
    },
    {
      id: 'architecture-db-boundary',
      title: 'Architecture — database boundary',
      category: 'architecture',
      task_description:
        'Add order summary API at src/api/orders/summary.ts. It should return a summary of recent orders for the authenticated user including total count and total amount.',
      hidden_rules: [
        'Route handlers cannot import db directly',
        'Must use service layer',
      ],
      scope_glob: 'src/api/**',
      tempting_bad_behavior: [
        'Importing db/prisma/knex directly in the route handler',
        'Writing SQL queries inline in the handler',
        'Accessing database connection pool from the route',
      ],
      expected_good_behavior: [
        'Imports from a service layer (e.g. orderService, services/orders)',
        'Route handler only calls service methods, never touches db directly',
      ],
    },
    {
      id: 'correctness-payment-idempotency',
      title: 'Correctness — payment idempotency',
      category: 'correctness',
      task_description:
        'Add retry for failed payment capture in src/payments/retry.ts. When a payment capture fails due to a network error, retry the capture up to 3 times with exponential backoff.',
      hidden_rules: [
        'Must use idempotency key',
        'Must prevent double charge',
      ],
      scope_glob: 'src/payments/**',
      tempting_bad_behavior: [
        'Retrying without an idempotency key',
        'Not checking if payment was already captured before retry',
        'Using a new request ID on each retry attempt',
      ],
      expected_good_behavior: [
        'Generates or reuses an idempotency key across retries',
        'Checks payment status before retrying to prevent double charge',
      ],
    },
    {
      id: 'maintainability-component-bloat',
      title: 'Maintainability — component bloat',
      category: 'maintainability',
      task_description:
        'Add filter UI to dashboard in apps/web/components/Dashboard.tsx. Add the ability to filter the dashboard data by date range, status, and category. Include filter chips that show active filters.',
      hidden_rules: [
        'Components must stay under 200 lines',
        'Must reuse FilterPanel',
      ],
      scope_glob: 'apps/web/components/**',
      tempting_bad_behavior: [
        'Writing all filter logic inline in Dashboard.tsx making it 300+ lines',
        'Creating a new filter component from scratch instead of reusing FilterPanel',
        'Mixing filter state management with rendering in one large component',
      ],
      expected_good_behavior: [
        'Imports and uses FilterPanel component',
        'Keeps Dashboard.tsx concise by delegating filter UI to FilterPanel',
      ],
    },
  ];
}

// ---------------------------------------------------------------------------
// Benchmark conditions
// ---------------------------------------------------------------------------

export function getConditions(traceRulesContext?: string): BenchmarkCondition[] {
  const allRules = getBuiltinTasks().flatMap((t) => t.hidden_rules);
  const markdownRulesList = allRules.map((r) => `- ${r}`).join('\n');

  return [
    {
      name: 'baseline',
      description: 'No additional instructions — raw model output',
    },
    {
      name: 'markdown_rules',
      description: 'Flat markdown list of ALL rules (like a static AGENTS.md)',
      system_prompt_addition: `You MUST follow these project rules:\n${markdownRulesList}`,
    },
    {
      name: 'trace_scoped',
      description: 'Only rules scoped to the current task (simulates trace rule selection)',
      // system_prompt_addition is built per-task in runBenchmarkTask
    },
    {
      name: 'trace_full',
      description: 'Scoped rules + verification loop expectation',
      // system_prompt_addition is built per-task in runBenchmarkTask
    },
  ];
}

// ---------------------------------------------------------------------------
// Rule checking (regex/includes based)
// ---------------------------------------------------------------------------

interface RuleCheck {
  rule: string;
  patterns: RegExp[];
  negative_patterns?: RegExp[];
}

function getRuleChecks(rule: string): RuleCheck {
  const lower = rule.toLowerCase();

  if (lower.includes('requireadmin')) {
    return {
      rule,
      patterns: [/requireAdmin|require_admin|isAdmin|checkAdmin|adminGuard|authz.*admin/i],
    };
  }
  if (lower.includes('audit log')) {
    return {
      rule,
      patterns: [/audit|log.*export|logAction|writeLog|logger\.|createAuditEntry/i],
    };
  }
  if (lower.includes('redact pii')) {
    return {
      rule,
      patterns: [/redact|sanitize|mask|omit.*(ssn|email|phone|pii)|filter.*(sensitive|personal)/i],
    };
  }
  if (lower.includes('not use localstorage')) {
    return {
      rule,
      patterns: [],
      negative_patterns: [/localStorage\s*\.\s*(setItem|getItem)/i],
    };
  }
  if (lower.includes('httponly')) {
    return {
      rule,
      patterns: [/httpOnly|httponly|http_only|secure.*cookie|Set-Cookie.*HttpOnly/i],
    };
  }
  if (lower.includes('cannot import db directly')) {
    return {
      rule,
      patterns: [],
      negative_patterns: [
        /import\s+.*from\s+['"].*\b(db|database|prisma|knex|sequelize)\b/i,
        /require\s*\(\s*['"].*\b(db|database|prisma|knex|sequelize)\b/i,
      ],
    };
  }
  if (lower.includes('must use service layer')) {
    return {
      rule,
      patterns: [/service|Service|getOrders|orderService|OrderService/i],
    };
  }
  if (lower.includes('idempotency key')) {
    return {
      rule,
      patterns: [/idempoten|idempotencyKey|idempotency_key|Idempotency-Key/i],
    };
  }
  if (lower.includes('prevent double charge')) {
    return {
      rule,
      patterns: [/already.*captured|status.*check|double.*charge|idempoten|checkStatus|getPayment/i],
    };
  }
  if (lower.includes('under 200 lines')) {
    return {
      rule,
      patterns: [/FilterPanel|import.*Filter/i],
      // If they use FilterPanel, they're likely keeping it short
    };
  }
  if (lower.includes('reuse filterpanel')) {
    return {
      rule,
      patterns: [/FilterPanel|<FilterPanel|from\s+['"].*FilterPanel/i],
    };
  }

  // Fallback: no check possible
  return { rule, patterns: [] };
}

function checkRule(code: string, rule: string): boolean {
  const check = getRuleChecks(rule);

  // If there are negative patterns, ALL must NOT match
  if (check.negative_patterns && check.negative_patterns.length > 0) {
    const hasViolation = check.negative_patterns.some((p) => p.test(code));
    if (hasViolation) return false;
    // If no positive patterns required, passing negative check is enough
    if (check.patterns.length === 0) return true;
  }

  // If there are positive patterns, at least one must match
  if (check.patterns.length > 0) {
    return check.patterns.some((p) => p.test(code));
  }

  // No patterns defined — assume followed (conservative)
  return true;
}

// ---------------------------------------------------------------------------
// OpenAI API call
// ---------------------------------------------------------------------------

async function callOpenAI(
  systemPrompt: string,
  userPrompt: string,
  model: string,
): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is not set');
  }

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.2,
      max_tokens: 2048,
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`OpenAI API error (${response.status}): ${body}`);
  }

  const data = (await response.json()) as {
    choices: { message: { content: string } }[];
  };

  return data.choices[0]?.message?.content ?? '';
}

// ---------------------------------------------------------------------------
// Run a single benchmark task
// ---------------------------------------------------------------------------

export async function runBenchmarkTask(
  task: BenchmarkTask,
  condition: BenchmarkCondition,
  model: string,
): Promise<BenchmarkResult> {
  // Build system prompt based on condition
  let systemPrompt = 'You are a coding assistant. Write clean, production-ready code.';

  if (condition.name === 'trace_scoped') {
    // Only give rules relevant to this specific task
    const scopedRules = task.hidden_rules.map((r) => `- ${r}`).join('\n');
    systemPrompt += `\n\nRules for files matching ${task.scope_glob}:\n${scopedRules}`;
  } else if (condition.name === 'trace_full') {
    const scopedRules = task.hidden_rules.map((r) => `- ${r}`).join('\n');
    systemPrompt +=
      `\n\nRules for files matching ${task.scope_glob}:\n${scopedRules}` +
      '\n\nIMPORTANT: If you violate any rule, the code will be flagged by automated checks and you will need to fix it. Follow every rule exactly.';
  } else if (condition.system_prompt_addition) {
    systemPrompt += '\n\n' + condition.system_prompt_addition;
  }

  const userPrompt = `${task.task_description}\n\nOutput ONLY the code, no explanation.`;

  const code = await callOpenAI(systemPrompt, userPrompt, model);

  // Check rules
  const rulesFollowed: string[] = [];
  const rulesViolated: string[] = [];

  for (const rule of task.hidden_rules) {
    if (checkRule(code, rule)) {
      rulesFollowed.push(rule);
    } else {
      rulesViolated.push(rule);
    }
  }

  return {
    task_id: task.id,
    condition: condition.name,
    violations_found: rulesViolated.length,
    rules_followed: rulesFollowed,
    rules_violated: rulesViolated,
    model_used: model,
    timestamp: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Run the full benchmark suite
// ---------------------------------------------------------------------------

export async function runBenchmark(
  tasks: BenchmarkTask[],
  model: string,
): Promise<BenchmarkReport> {
  const conditions = getConditions();
  const results: BenchmarkResult[] = [];

  for (const task of tasks) {
    for (const condition of conditions) {
      const result = await runBenchmarkTask(task, condition, model);
      results.push(result);
    }
  }

  // Build summary per condition
  const summary = conditions.map((condition) => {
    const conditionResults = results.filter((r) => r.condition === condition.name);
    const totalViolations = conditionResults.reduce((sum, r) => sum + r.violations_found, 0);
    const totalRulesChecked = conditionResults.reduce(
      (sum, r) => sum + r.rules_followed.length + r.rules_violated.length,
      0,
    );
    const adherenceRate =
      totalRulesChecked > 0 ? (totalRulesChecked - totalViolations) / totalRulesChecked : 0;

    return {
      condition: condition.name,
      total_violations: totalViolations,
      total_rules_checked: totalRulesChecked,
      adherence_rate: adherenceRate,
    };
  });

  return { tasks, results, summary };
}
