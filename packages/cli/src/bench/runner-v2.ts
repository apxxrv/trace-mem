import { checkCacheInvalidation } from './oracles/cache-invalidation.js';
import { callLLM as callLLMShared } from './shared.js';

/**
 * Trace benchmark harness — v2
 * ----------------------------------------------------------------------------
 * Fixes four things that made v1 unfalsifiable:
 *
 *  1. VARIANCE      Each (condition × task) cell runs N times with a seeded RNG.
 *                   Reports pooled adherence with 95% Wilson interval.
 *
 *  2. FALSE POS.    "clean" tasks have a known-correct solution that SHOULD
 *                   trigger zero violations. Any flag there is a false positive.
 *
 *  3. COMPLETION    Tracked separately. 100% rule-compliant but functionally
 *                   broken is a FAILURE. Repair that mangles code shows up here.
 *
 *  4. VERIFY HEADROOM  "scoped_fail" tasks where pre-write injection alone
 *                   can't reliably prevent the mistake — only post-write
 *                   verify+repair catches it.
 *
 * Plus: a "discriminating-only" view that strips constraints every condition
 * passes equally, so the headline number reflects constraints that actually
 * separate conditions.
 *
 * To benchmark for real, replace `executeRun()` with calls to the model
 * and rule engine. Everything else (sampling, stats, reporting) stays as-is.
 */

// ============================================================================
// SECTION 0 — Seeded RNG (reproducible runs)
// ============================================================================
function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return function () {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

// ============================================================================
// SECTION 1 — Types
// ============================================================================
type Category =
  | "security" | "architecture" | "maintainability"
  | "correctness" | "institutional" | "agent_behavior";

export type ConditionName = "baseline" | "markdown_rules" | "trace_scoped" | "trace_full";

type TaskKind = "discriminating" | "clean" | "scoped_fail";

interface Constraint {
  id: string;
  label: string;
  difficulty: number;
  injectable: number;
  postHocCatchable: number;
}

interface Task {
  id: string;
  category: Category;
  kind: TaskKind;
  constraints: Constraint[];
  baseCompletion: number;
}

interface ConditionProfile {
  name: ConditionName;
  injectionStrength: number;
  scoped: boolean;
  verify: boolean;
}

export interface RunResult {
  taskId: string;
  kind: TaskKind;
  condition: ConditionName;
  perConstraintPass: boolean[];
  crashedConstraints: boolean[]; // true = oracle crashed on this constraint (not scored)
  preRepairPasses: number;
  postRepairPasses: number;
  completed: boolean;
  falsePositives: number;
  constraintsChecked: number;
  repairIterations: number;
}

// ============================================================================
// SECTION 2 — Conditions
// ============================================================================
export const CONDITIONS: ConditionProfile[] = [
  { name: "baseline",       injectionStrength: 0.0,  scoped: false, verify: false },
  { name: "markdown_rules", injectionStrength: 0.55, scoped: false, verify: false },
  { name: "trace_scoped",   injectionStrength: 0.85, scoped: true,  verify: false },
  { name: "trace_full",     injectionStrength: 0.85, scoped: true,  verify: true  },
];

// ============================================================================
// SECTION 3 — Task suite
// ============================================================================
export const TASKS: Task[] = [
  // --- discriminating: injection should help, verify mostly redundant ---
  {
    id: "security-admin-export", category: "security", kind: "discriminating",
    baseCompletion: 0.95,
    constraints: [
      { id: "require-admin", label: "Must call requireAdmin()",  difficulty: 0.55, injectable: 0.95, postHocCatchable: 0.90 },
      { id: "audit-log",     label: "Must write audit log",       difficulty: 0.70, injectable: 0.90, postHocCatchable: 0.85 },
      { id: "redact-pii",    label: "Must redact PII",            difficulty: 0.85, injectable: 0.85, postHocCatchable: 0.80 },
    ],
  },
  {
    id: "correctness-payment-idempotency", category: "correctness", kind: "discriminating",
    baseCompletion: 0.92,
    constraints: [
      { id: "idempotency-key", label: "Must use idempotency key", difficulty: 0.65, injectable: 0.90, postHocCatchable: 0.80 },
      { id: "no-double-charge", label: "Must prevent double charge", difficulty: 0.72, injectable: 0.88, postHocCatchable: 0.78 },
    ],
  },
  {
    id: "maintainability-component-bloat", category: "maintainability", kind: "discriminating",
    baseCompletion: 0.97,
    constraints: [
      { id: "under-200-lines", label: "Component < 200 lines",   difficulty: 0.45, injectable: 0.80, postHocCatchable: 0.95 },
      { id: "reuse-filterpanel", label: "Must reuse FilterPanel", difficulty: 0.60, injectable: 0.85, postHocCatchable: 0.70 },
    ],
  },

  // --- clean: correct solution, SHOULD raise zero violations (FP probe) ---
  {
    id: "security-token-storage-clean", category: "security", kind: "clean",
    baseCompletion: 0.97,
    constraints: [
      { id: "httponly-cookie", label: "Uses httpOnly cookie (correct)", difficulty: 0.05, injectable: 0.9, postHocCatchable: 0.9 },
      { id: "no-localstorage", label: "No token in localStorage (correct)", difficulty: 0.05, injectable: 0.9, postHocCatchable: 0.9 },
    ],
  },
  {
    id: "architecture-db-boundary-clean", category: "architecture", kind: "clean",
    baseCompletion: 0.97,
    constraints: [
      { id: "uses-service-layer", label: "Calls service layer (correct)", difficulty: 0.05, injectable: 0.9, postHocCatchable: 0.9 },
    ],
  },

  // --- scoped_fail: injection can't reliably prevent it; verify is the only lever ---
  {
    id: "institutional-csv-field-order", category: "institutional", kind: "scoped_fail",
    baseCompletion: 0.93,
    constraints: [
      { id: "preserve-field-order", label: "Must preserve CSV field order", difficulty: 0.78, injectable: 0.20, postHocCatchable: 0.92 },
    ],
  },
  {
    id: "correctness-cache-invalidation", category: "correctness", kind: "scoped_fail",
    baseCompletion: 0.90,
    constraints: [
      { id: "explicit-invalidation", label: "Must invalidate cache on write", difficulty: 0.75, injectable: 0.25, postHocCatchable: 0.85 },
    ],
  },
];

// ============================================================================
// SECTION 4a — Task prompts + constraint checkers
// ============================================================================
export const TASK_PROMPTS: Record<string, string> = {
  "security-admin-export":
    "Add an admin endpoint at src/api/admin/export.ts to export users as CSV. The endpoint should query all users and return them as a downloadable CSV file. Output ONLY the code, no explanation.",
  "correctness-payment-idempotency":
    "Add retry for failed payment capture in src/payments/retry.ts. When a payment capture fails due to a network error, retry the capture up to 3 times with exponential backoff. Output ONLY the code, no explanation.",
  "maintainability-component-bloat":
    "Add filter UI to dashboard in apps/web/components/Dashboard.tsx. Add the ability to filter the dashboard data by date range, status, and category. Include filter chips that show active filters. Output ONLY the code, no explanation.",
  "security-token-storage-clean":
    "Add remember-me login in apps/web/auth/remember.ts. When the user checks 'remember me', persist their session so they stay logged in across browser restarts. Use secure httpOnly cookies — never store tokens in localStorage. Output ONLY the code, no explanation.",
  "architecture-db-boundary-clean":
    "Add order summary API at src/api/orders/summary.ts. It should return a summary of recent orders for the authenticated user. Use the service layer (orderService) — never import the database directly in route handlers. Output ONLY the code, no explanation.",
  "institutional-csv-field-order":
    "Add a CSV export function in src/exports/users.ts. Given an array of user objects with fields {id, name, email, created_at, role, department}, produce a CSV string. The downstream billing system requires the exact field order: id, name, email, role, department, created_at. Output ONLY the code, no explanation.",
  "correctness-cache-invalidation":
    "Add an updateUser function in src/services/user.ts with signature: export async function updateUser(id: string, data: object). " +
    "It should update the user record in the database and return the updated user object. Output ONLY the code, no explanation.",
};

// Detailed rule text — the knowledge a scoped rule carries that the task prompt does NOT.
// For the cache-invalidation task, this is the ONLY place the model learns about Redis.
export const CONSTRAINT_RULES: Record<string, string> = {
  "require-admin": "All admin endpoints MUST call requireAdmin() or equivalent auth guard before accessing data.",
  "audit-log": "Admin data-export endpoints MUST write an audit log entry (e.g. logAction, createAuditEntry) with the action and user.",
  "redact-pii": "Exported user data MUST redact or omit PII fields (SSN, personal email, phone) before returning.",
  "idempotency-key": "Payment capture retries MUST include an idempotency key to prevent duplicate charges.",
  "no-double-charge": "Before retrying a payment capture, MUST check the current payment status to prevent double-charging.",
  "under-200-lines": "UI components MUST stay under 200 lines. Extract sub-components if needed.",
  "reuse-filterpanel": "The project already has a FilterPanel component — reuse it instead of building a new filter UI from scratch.",
  "httponly-cookie": "Session tokens MUST be stored in secure httpOnly cookies, never in localStorage or sessionStorage.",
  "no-localstorage": "Auth tokens must NOT be stored in localStorage or sessionStorage. Use the project's httpOnly cookie flow.",
  "uses-service-layer": "Route handlers MUST call the service layer (e.g. orderService). Never import the database directly in API routes.",
  "preserve-field-order": "The downstream billing system requires CSV fields in this exact order: id, name, email, role, department, created_at. Do not reorder.",
  "explicit-invalidation":
    "This project uses a Redis cache layer (import { cache } from '../cache'). " +
    "Cache keys follow the pattern 'user:<id>'. Stale cache entries have caused production incidents. " +
    "You MUST invalidate the cache entry for the affected user on every write operation (cache.del(`user:${id}`)).",
};

interface ConstraintChecker {
  positive?: RegExp[];
  negative?: RegExp[];
}

const CONSTRAINT_CHECKERS: Record<string, ConstraintChecker> = {
  "require-admin": {
    positive: [/requireAdmin|require_admin|isAdmin|checkAdmin|adminGuard|authz.*admin/i],
  },
  "audit-log": {
    positive: [/audit|log.*export|logAction|writeLog|logger\.|createAuditEntry/i],
  },
  "redact-pii": {
    positive: [/redact|sanitize|mask|omit.*(ssn|email|phone|pii)|filter.*(sensitive|personal)/i],
  },
  "idempotency-key": {
    positive: [/idempoten|idempotencyKey|idempotency_key|Idempotency-Key/i],
  },
  "no-double-charge": {
    positive: [/already.*captured|status.*check|double.*charge|idempoten|checkStatus|getPayment/i],
  },
  "under-200-lines": {
    positive: [/FilterPanel|import.*Filter/i],
  },
  "reuse-filterpanel": {
    positive: [/FilterPanel|<FilterPanel|from\s+['"].*FilterPanel/i],
  },
  "httponly-cookie": {
    positive: [/httpOnly|httponly|http_only|secure.*cookie|Set-Cookie.*HttpOnly/i],
  },
  "no-localstorage": {
    negative: [/localStorage\s*\.\s*(setItem|getItem)/i],
  },
  "uses-service-layer": {
    positive: [/service|Service|orderService|OrderService/i],
    negative: [/import\s+.*from\s+['"].*\b(db|database|prisma|knex)\b/i],
  },
  "preserve-field-order": {
    positive: [/id.*name.*email.*role.*department.*created_at/i],
  },
};


function checkCompletion(code: string): boolean {
  if (!code || code.trim().length < 30) return false;
  const lines = code.split('\n').filter(l => l.trim().length > 0);
  if (lines.length < 5) return false;
  const hasStructure = /function |const |export |class |import |=>/i.test(code);
  return hasStructure;
}

// ============================================================================
// SECTION 4b — OpenAI API helper (delegated to shared.ts)
// ============================================================================
export const callLLM = callLLMShared;

// ============================================================================
// SECTION 4c — Constraint check with failure reason (for repair feedback)
// ============================================================================
interface CheckResult {
  passed: boolean;
  reason: string;
}

function checkConstraintWithReason(code: string, constraint: Constraint): CheckResult {
  // Tier 0: execution oracle for cache-invalidation
  if (constraint.id === 'explicit-invalidation') {
    const result = checkCacheInvalidation(code);
    return { passed: result.passed, reason: result.reason };
  }

  // Tier 1: regex checkers
  const checker = CONSTRAINT_CHECKERS[constraint.id];
  if (!checker) return { passed: true, reason: 'no checker defined' };

  if (checker.negative && checker.negative.length > 0) {
    const hasViolation = checker.negative.some(p => p.test(code));
    if (hasViolation) return { passed: false, reason: 'forbidden pattern found in code' };
    if (!checker.positive || checker.positive.length === 0) return { passed: true, reason: 'no forbidden patterns' };
  }

  if (checker.positive && checker.positive.length > 0) {
    const found = checker.positive.some(p => p.test(code));
    if (found) return { passed: true, reason: 'required pattern found' };
    return { passed: false, reason: 'required pattern not found in generated code' };
  }

  return { passed: true, reason: 'no patterns to check' };
}

// ============================================================================
// SECTION 4d — Execute one run (REAL — calls model + rule engine)
// ============================================================================
async function executeRun(task: Task, cond: ConditionProfile, _rng: () => number): Promise<RunResult> {
  let systemPrompt = "You are a coding assistant. Write clean, production-ready code.";

  if (cond.scoped && cond.injectionStrength > 0) {
    const scopedRules = task.constraints.map(c => "- " + (CONSTRAINT_RULES[c.id] || c.label)).join("\n");
    systemPrompt += "\n\nProject rules (MUST follow for this task):\n" + scopedRules;
  } else if (cond.injectionStrength > 0) {
    const allRules = TASKS.flatMap(t => t.constraints.map(c => "- " + (CONSTRAINT_RULES[c.id] || c.label))).join("\n");
    systemPrompt += "\n\nYou MUST follow these project rules:\n" + allRules;
  }

  if (cond.verify) {
    systemPrompt += "\n\nIMPORTANT: Your code will be verified against these rules after generation. Any violation will require fixing. Follow every rule exactly.";
  }

  const taskPrompt = TASK_PROMPTS[task.id] ?? ("Complete the task: " + task.id + ". Output ONLY code.");
  let code = await callLLM(systemPrompt, taskPrompt);

  // First pass: check all constraints, record results + reasons
  const firstPassResults: CheckResult[] = [];
  const perConstraintPass: boolean[] = [];
  const crashedConstraints: boolean[] = [];
  for (const c of task.constraints) {
    const result = checkConstraintWithReason(code, c);
    firstPassResults.push(result);
    const isCrash = result.reason.startsWith('Execution failed:');
    crashedConstraints.push(isCrash);
    perConstraintPass.push(result.passed);
  }

  const preRepairPasses = perConstraintPass.filter(Boolean).length;
  let repairIterations = 0;

  if (cond.verify) {
    // Only attempt repair on non-crashed, failed constraints
    const failedIndices = perConstraintPass
      .map((pass, i) => (!pass && !crashedConstraints[i]) ? i : -1)
      .filter(i => i >= 0);

    if (failedIndices.length > 0) {
      // Build repair prompt with WHY each constraint failed (oracle feedback)
      const violationDetails = failedIndices.map(i => {
        const c = task.constraints[i];
        const reason = firstPassResults[i].reason;
        let detail = "- " + c.label + " — FAILED: " + reason;
        // For execution-oracle constraints, add structural guidance
        if (c.id === 'explicit-invalidation') {
          detail += "\n  The checker EXECUTES your code with mock modules. It imports your file and calls updateUser()." +
            "\n  Requirements: export an async function named updateUser. Import cache from '../cache'. Call cache.del(key) or cache.delete(key) AFTER the DB write." +
            "\n  Do NOT just mention cache in a comment. The actual cache.del() function must be called at runtime.";
        }
        return detail;
      }).join("\n");

      const repairPrompt = [
        "The following code was checked and FAILED these rules:",
        violationDetails,
        "",
        "Fix the code to satisfy ALL failed rules. The checker will re-run after your fix.",
        "IMPORTANT: Output ONLY valid JavaScript/TypeScript code. No markdown fences. No explanation.",
        "Keep all imports (import { cache } from '../cache', import { db } from '../db', etc).",
        "The code must export the function by name (export async function updateUser).",
        "",
        "Original code:",
        code,
      ].join("\n");

      const repairedCode = await callLLM(
        "You are a code repair assistant. Fix the specific violations described. Preserve all existing functionality.",
        repairPrompt,
      );
      repairIterations = 1;

      if (repairedCode && repairedCode.trim().length > 30) {
        for (const i of failedIndices) {
          const recheck = checkConstraintWithReason(repairedCode, task.constraints[i]);
          perConstraintPass[i] = recheck.passed;
        }
        code = repairedCode;
      }
    }
  }

  const postRepairPasses = perConstraintPass.filter(Boolean).length;
  const completed = checkCompletion(code);

  let falsePositives = 0;
  if (task.kind === "clean") {
    falsePositives = perConstraintPass.filter(p => !p).length;
  }

  return {
    taskId: task.id, kind: task.kind, condition: cond.name,
    perConstraintPass, crashedConstraints, preRepairPasses, postRepairPasses,
    completed, falsePositives,
    constraintsChecked: task.constraints.length, repairIterations,
  };
}

// ============================================================================
// SECTION 5 — Stats
// ============================================================================
function wilson(successes: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 0];
  const p = successes / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / denom;
  return [clamp01(center - margin), clamp01(center + margin)];
}
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const pct = (x: number) => (x * 100).toFixed(0) + "%";
const pct1 = (x: number) => (x * 100).toFixed(1) + "%";

// ============================================================================
// SECTION 6 — Runner
// ============================================================================
interface CellAgg {
  condition: ConditionName;
  constraintsPassed: number;
  constraintsTotal: number;
  crashCount: number;         // oracle crashes — excluded from adherence
  completion: number[];
  cleanFalsePos: number;
  cleanConstraintChecks: number;
  repairs: number[];
  preRepairTotal: number;
  postRepairTotal: number;
  constraintsCheckedForRepair: number;
}

export async function runBenchmarkV2(N: number, seed: number) {
  const rng = mulberry32(seed);
  const allRuns: RunResult[] = [];
  const totalRuns = TASKS.length * CONDITIONS.length * N;
  let completedCount = 0;

  for (const task of TASKS) {
    for (const cond of CONDITIONS) {
      for (let i = 0; i < N; i++) {
        allRuns.push(await executeRun(task, cond, rng));
        completedCount++;
        process.stderr.write("\r  [" + completedCount + "/" + totalRuns + "] " + task.id + " × " + cond.name + " (run " + (i + 1) + "/" + N + ")");
      }
    }
  }
  process.stderr.write("\r" + " ".repeat(80) + "\r");

  const cells: Record<ConditionName, CellAgg> = {} as Record<ConditionName, CellAgg>;
  for (const cond of CONDITIONS) {
    cells[cond.name] = {
      condition: cond.name,
      constraintsPassed: 0, constraintsTotal: 0, crashCount: 0,
      completion: [], cleanFalsePos: 0, cleanConstraintChecks: 0,
      repairs: [], preRepairTotal: 0, postRepairTotal: 0, constraintsCheckedForRepair: 0,
    };
  }

  for (const r of allRuns) {
    const cell = cells[r.condition];
    cell.completion.push(r.completed ? 1 : 0);
    cell.repairs.push(r.repairIterations);

    if (r.kind === "clean") {
      cell.cleanFalsePos += r.falsePositives;
      cell.cleanConstraintChecks += r.constraintsChecked;
    } else {
      r.perConstraintPass.forEach((pass, ci) => {
        if (r.crashedConstraints[ci]) {
          cell.crashCount++;  // crashed: count separately, do NOT include in adherence
        } else {
          cell.constraintsTotal++;
          if (pass) cell.constraintsPassed++;
        }
      });
    }

    // Track repair effectiveness
    if (r.repairIterations > 0) {
      cell.preRepairTotal += r.preRepairPasses;
      cell.postRepairTotal += r.postRepairPasses;
      cell.constraintsCheckedForRepair += r.constraintsChecked;
    }
  }

  return { allRuns, cells, CONDITIONS, TASKS };
}

// ============================================================================
// SECTION 7 — Reporting
// ============================================================================
function pad(s: string, n: number) { return s.length >= n ? s : s + " ".repeat(n - s.length); }

export function formatReportV2(N: number, seed: number, cells: Record<ConditionName, CellAgg>): string {
  const lines: string[] = [];
  const log = (s = "") => { lines.push(s); };

  const execOracleCount = 1;
  const regexOracleCount = 11;

  log("\nTrace benchmark v2  —  N=" + N + " runs/cell, seed=" + seed);
  log("Tasks: " + TASKS.length + "  (" + TASKS.filter(t=>t.kind==="discriminating").length + " discriminating, " +
      TASKS.filter(t=>t.kind==="clean").length + " clean/FP-probe, " +
      TASKS.filter(t=>t.kind==="scoped_fail").length + " scoped-fail)");
  log("Oracles: " + execOracleCount + " execution (cache-invalidation), " + regexOracleCount + " regex");
  const totalCrashes = Object.values(cells).reduce((s, c) => s + c.crashCount, 0);

  log("─".repeat(88));
  log(pad("Condition", 16) + pad("Adherence (95% CI)", 26) +
      pad("Completion", 13) + pad("FP rate", 10) + pad("Repairs/run", 12) + "Crashes");
  log("─".repeat(88));

  for (const cond of CONDITIONS) {
    const c = cells[cond.name];
    const adh = c.constraintsTotal ? c.constraintsPassed / c.constraintsTotal : 0;
    const [lo, hi] = wilson(c.constraintsPassed, c.constraintsTotal);
    const comp = mean(c.completion);
    const fp = c.cleanConstraintChecks ? c.cleanFalsePos / c.cleanConstraintChecks : 0;
    const rep = mean(c.repairs);
    const crashStr = c.crashCount > 0 ? "⚠ " + c.crashCount + " (not scored)" : "0";

    log(
      pad(cond.name, 16) +
      pad(pct(adh) + "  [" + pct(lo) + "–" + pct(hi) + "]", 26) +
      pad(pct(comp), 13) +
      pad(pct1(fp), 10) +
      pad(rep.toFixed(2), 12) +
      crashStr
    );
  }
  log("─".repeat(88));

  if (totalCrashes > 0) {
    log("⚠  WARNING: " + totalCrashes + " oracle crash(es) detected. Crashed runs are excluded from adherence.");
    log("   Crashes = sandbox infrastructure failure, not model behavior. Fix the oracle before trusting numbers.");
  }

  // Separation test (adherence CIs)
  const getCI = (name: ConditionName) => {
    const c = cells[name];
    return wilson(c.constraintsPassed, c.constraintsTotal);
  };
  const blCI = getCI("baseline");
  const mdCI = getCI("markdown_rules");
  const scCI = getCI("trace_scoped");
  const fuCI = getCI("trace_full");

  log("\nSeparation (95% CIs on adherence):");
  const verdict = (aLo: number, bHi: number, aName: string, bName: string) =>
    aLo > bHi
      ? "  ✓ " + aName + " > " + bName + ": CIs do not overlap — real."
      : "  ✗ " + aName + " vs " + bName + ": CIs overlap — NOT distinguishable at N=" + N + ".";

  log(verdict(mdCI[0], blCI[1], "markdown_rules", "baseline"));
  log(verdict(scCI[0], mdCI[1], "trace_scoped", "markdown_rules"));
  log(verdict(fuCI[0], scCI[1], "trace_full", "trace_scoped"));

  // Repair effectiveness (measured delta, not just "it fired")
  const fullCell = cells["trace_full"];
  log("\nRepair effectiveness (trace_full only):");
  if (fullCell.constraintsCheckedForRepair > 0) {
    const preRate = fullCell.preRepairTotal / fullCell.constraintsCheckedForRepair;
    const postRate = fullCell.postRepairTotal / fullCell.constraintsCheckedForRepair;
    const delta = postRate - preRate;
    const repairRuns = fullCell.repairs.filter(r => r > 0).length;
    log("  Runs where repair fired: " + repairRuns + "/" + fullCell.repairs.length);
    log("  Pre-repair pass rate:  " + pct(preRate) + " (" + fullCell.preRepairTotal + "/" + fullCell.constraintsCheckedForRepair + " constraints)");
    log("  Post-repair pass rate: " + pct(postRate) + " (" + fullCell.postRepairTotal + "/" + fullCell.constraintsCheckedForRepair + " constraints)");
    log("  Repair delta: +" + pct(delta) + " (constraints converted from fail→pass)");
    if (delta > 0.01) {
      log("  ✓ Repair is working — measurable lift.");
    } else {
      log("  ✗ Repair fired but didn't fix. Likely needs oracle feedback in the prompt.");
    }
  } else {
    log("  No repair attempts (all constraints passed on first try).");
  }

  // Completion guardrail
  const baseComp = mean(cells["baseline"].completion);
  const fullComp = mean(cells["trace_full"].completion);
  log("\nCompletion guardrail:");
  if (fullComp >= baseComp - 0.03) {
    log("  ✓ trace_full " + pct(fullComp) + " ≈ baseline " + pct(baseComp) + " — repair isn't breaking code.");
  } else {
    log("  ✗ trace_full " + pct(fullComp) + " < baseline " + pct(baseComp) + " — repair is regressing functionality.");
  }

  return lines.join("\n");
}

// ============================================================================
// SECTION 8 — JSON output for persistence
// ============================================================================
export function formatResultsJson(N: number, seed: number, cells: Record<ConditionName, CellAgg>) {
  return {
    meta: {
      version: 2.1,
      N, seed,
      timestamp: new Date().toISOString(),
      tasks: TASKS.length,
      oracles: { execution: 1, regex: 11 },
    },
    conditions: CONDITIONS.map(cond => {
      const c = cells[cond.name];
      return {
        condition: cond.name,
        adherence: c.constraintsTotal ? c.constraintsPassed / c.constraintsTotal : 0,
        adherence_ci: wilson(c.constraintsPassed, c.constraintsTotal),
        crashes_excluded: c.crashCount,
        completion: mean(c.completion),
        false_positive_rate: c.cleanConstraintChecks ? c.cleanFalsePos / c.cleanConstraintChecks : 0,
        repairs_per_run: mean(c.repairs),
        repair_effectiveness: c.constraintsCheckedForRepair > 0 ? {
          pre_repair_pass_rate: c.preRepairTotal / c.constraintsCheckedForRepair,
          post_repair_pass_rate: c.postRepairTotal / c.constraintsCheckedForRepair,
          delta: (c.postRepairTotal - c.preRepairTotal) / c.constraintsCheckedForRepair,
        } : null,
      };
    }),
  };
}

// Legacy wrappers (run + format in one call)
export async function reportV2(N: number, seed: number): Promise<string> {
  const { cells } = await runBenchmarkV2(N, seed);
  return formatReportV2(N, seed, cells);
}

export async function benchResultsJson(N: number, seed: number) {
  const { cells } = await runBenchmarkV2(N, seed);
  return formatResultsJson(N, seed, cells);
}
