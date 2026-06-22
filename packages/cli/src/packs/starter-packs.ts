import type {
  CheckType,
  EnforcementMode,
  RuleCategory,
  RuleScope,
  RuleSeverity,
  RuleSource,
} from '../types.js';

export type StarterPackId = 'ai-startup' | 'startup-saas' | 'enterprise-baseline';

export interface StarterRule {
  id: string;
  title: string;
  statement: string;
  category: RuleCategory;
  severity: RuleSeverity;
  enforcement_mode: EnforcementMode;
  check_type: CheckType;
  check_spec: string | null;
  scopes: Array<Omit<RuleScope, 'id' | 'rule_id'>>;
  source: Omit<RuleSource, 'id' | 'rule_id' | 'created_at'>;
}

export interface StarterPack {
  id: StarterPackId;
  title: string;
  audience: string;
  description: string;
  defaultMode: string;
  rules: StarterRule[];
}

const COMMON_RULES: StarterRule[] = [
  {
    id: 'rule_starter_no_committed_secrets',
    title: 'Do not commit secrets',
    statement:
      'New code must not introduce API keys, private keys, tokens, or service credentials.',
    category: 'security',
    severity: 'block',
    enforcement_mode: 'block',
    check_type: 'deterministic',
    check_spec: JSON.stringify({
      type: 'regex',
      pattern:
        '(AWS_SECRET_ACCESS_KEY\\s*=|-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|SUPABASE_SERVICE_KEY\\s*=\\s*[^\\s]+|STRIPE_SECRET_KEY\\s*=\\s*[^\\s]+)',
    }),
    scopes: [{ scope_type: 'path_glob', pattern: '**/*', description: 'All source and config files.' }],
    source: {
      source_type: 'manual',
      source_ref: 'starter-pack:security',
      author: 'trace',
      rationale:
        'GitHub push protection and secret scanning exist because committed credentials are a common high-impact failure. Trace blocks obvious new secret patterns locally.',
      good_example: 'Use environment variables and secret managers; commit only placeholders like API_KEY=.',
      bad_example: 'SUPABASE_SERVICE_KEY=real-secret-value',
    },
  },
  {
    id: 'rule_starter_no_browser_token_storage',
    title: 'Do not store auth tokens in browser storage',
    statement:
      'Auth tokens must not be stored in localStorage or sessionStorage. Use httpOnly cookie or BFF session flows.',
    category: 'security',
    severity: 'block',
    enforcement_mode: 'block',
    check_type: 'deterministic',
    check_spec: JSON.stringify({ type: 'localstorage_auth_token' }),
    scopes: [
      { scope_type: 'path_glob', pattern: 'src/**/*.{ts,tsx,js,jsx}', description: 'Application code.' },
      { scope_type: 'path_glob', pattern: 'apps/**/*.{ts,tsx,js,jsx}', description: 'Workspace application code.' },
      { scope_type: 'path_glob', pattern: 'packages/**/*.{ts,tsx,js,jsx}', description: 'Workspace package code.' },
    ],
    source: {
      source_type: 'manual',
      source_ref: 'starter-pack:owasp-session-management',
      author: 'trace',
      rationale:
        'Browser storage is readable by injected JavaScript, so one XSS flaw can expose bearer credentials.',
      good_example: 'Server login flow sets HttpOnly; Secure; SameSite cookies.',
      bad_example: 'localStorage.setItem("accessToken", accessToken)',
    },
  },
  {
    id: 'rule_starter_api_routes_use_service_layer',
    title: 'API routes should use the service layer',
    statement:
      'API route handlers should not import database clients directly; route handlers should call service modules or approved adapters.',
    category: 'architecture',
    severity: 'warn',
    enforcement_mode: 'warn',
    check_type: 'deterministic',
    check_spec: JSON.stringify({
      type: 'forbidden_import',
      forbidden_imports: ['(^|/)(db|database|prisma|knex|sequelize)$', '(^|/)lib/(db|database|prisma)$'],
      reason:
        'API route imports a database/client module directly; this starter rule expects route handlers to use a service layer so auth, validation, and auditing stay centralized.',
      suggested_fix:
        'Move data access behind a service module and import that service from the route handler.',
    }),
    scopes: [
      { scope_type: 'path_glob', pattern: 'src/api/**/*.{ts,tsx,js,jsx}', description: 'API route handlers.' },
      { scope_type: 'path_glob', pattern: 'app/api/**/*.{ts,tsx,js,jsx}', description: 'Next.js app router API handlers.' },
      { scope_type: 'path_glob', pattern: 'pages/api/**/*.{ts,tsx,js,jsx}', description: 'Next.js pages API handlers.' },
      { scope_type: 'path_glob', pattern: 'apps/**/api/**/*.{ts,tsx,js,jsx}', description: 'Workspace API handlers.' },
    ],
    source: {
      source_type: 'manual',
      source_ref: 'starter-pack:architecture',
      author: 'trace',
      rationale:
        'Service boundaries reduce repeated auth, validation, logging, and transaction mistakes in AI-generated route code.',
      good_example: 'import { orderService } from "@/services/orders"',
      bad_example: 'import { db } from "@/lib/db"',
    },
  },
  {
    id: 'rule_starter_payment_idempotency',
    title: 'Payment retries need idempotency keys',
    statement:
      'Payment capture/charge retry code must include a stable idempotency key to prevent duplicate charges.',
    category: 'correctness',
    severity: 'block',
    enforcement_mode: 'block',
    check_type: 'deterministic',
    check_spec: JSON.stringify({
      type: 'required_pattern_for_call',
      call_pattern: '(paymentProvider|stripe|payments?)\\.(capture|charge|confirm)',
      required_pattern: '(idempotencyKey|Idempotency-Key|idempotency_key)',
      reason:
        'Payment capture/charge call was added without an idempotency key, so retries can double-charge.',
      suggested_fix:
        'Create or reuse a stable idempotencyKey and pass it to the payment provider request.',
    }),
    scopes: [
      { scope_type: 'path_glob', pattern: 'src/payments/**/*.{ts,tsx,js,jsx}', description: 'Payment code.' },
      { scope_type: 'path_glob', pattern: 'packages/**/payments/**/*.{ts,tsx,js,jsx}', description: 'Workspace payment code.' },
      { scope_type: 'path_glob', pattern: 'apps/**/payments/**/*.{ts,tsx,js,jsx}', description: 'Application payment code.' },
    ],
    source: {
      source_type: 'manual',
      source_ref: 'starter-pack:payments',
      author: 'trace',
      rationale:
        'Payment retries are a common AI-generated correctness risk; idempotency keys reduce duplicate charge risk.',
      good_example: 'stripe.paymentIntents.capture(id, { idempotencyKey })',
      bad_example: 'paymentProvider.capture(paymentId)',
    },
  },
  {
    id: 'rule_starter_cache_invalidation_after_writes',
    title: 'Invalidate cache after writes',
    statement:
      'Writes to cached user records should invalidate the affected user cache entry after the database write.',
    category: 'correctness',
    severity: 'warn',
    enforcement_mode: 'warn',
    check_type: 'deterministic',
    check_spec: JSON.stringify({ type: 'cache_invalidation', cache_key_prefix: 'user' }),
    scopes: [
      { scope_type: 'path_glob', pattern: 'src/services/**/*.{ts,tsx,js,jsx}', description: 'Service write code.' },
      { scope_type: 'path_glob', pattern: 'packages/**/services/**/*.{ts,tsx,js,jsx}', description: 'Workspace service code.' },
    ],
    source: {
      source_type: 'manual',
      source_ref: 'starter-pack:cache',
      author: 'trace',
      rationale:
        'AI agents often add writes without clearing derived cache state. This rule is intentionally narrow around user cache keys.',
      good_example: 'await cache.del(`user:${id}`) after db.user.update(...)',
      bad_example: 'return updated immediately after db.user.update(...)',
    },
  },
  {
    id: 'rule_starter_no_sensitive_logs',
    title: 'Do not log sensitive data',
    statement:
      'New logging statements must not log passwords, tokens, secrets, authorization headers, SSNs, or raw payment data.',
    category: 'security',
    severity: 'warn',
    enforcement_mode: 'warn',
    check_type: 'deterministic',
    check_spec: JSON.stringify({
      type: 'regex',
      pattern:
        '(console\\.(log|error|warn)|logger\\.(info|error|warn|debug))\\([^\\n]*(password|token|authorization|secret|ssn|cardNumber|cvv)',
    }),
    scopes: [{ scope_type: 'path_glob', pattern: '**/*.{ts,tsx,js,jsx}', description: 'Application code.' }],
    source: {
      source_type: 'manual',
      source_ref: 'starter-pack:pii-logging',
      author: 'trace',
      rationale:
        'Sensitive data in logs becomes long-lived data exposure and is hard to fully delete.',
      good_example: 'logger.info("payment failed", { paymentId })',
      bad_example: 'console.log("token", accessToken)',
    },
  },
  {
    id: 'rule_starter_no_eval_or_dynamic_function',
    title: 'Avoid eval and dynamic Function',
    statement:
      'New code should not use eval or dynamic Function construction unless explicitly approved.',
    category: 'security',
    severity: 'warn',
    enforcement_mode: 'warn',
    check_type: 'deterministic',
    check_spec: JSON.stringify({
      type: 'regex',
      pattern: '\\b(eval\\s*\\(|new\\s+Function\\s*\\()',
    }),
    scopes: [{ scope_type: 'path_glob', pattern: '**/*.{ts,tsx,js,jsx}', description: 'JavaScript and TypeScript code.' }],
    source: {
      source_type: 'manual',
      source_ref: 'starter-pack:unsafe-dynamic-code',
      author: 'trace',
      rationale:
        'Dynamic code execution is frequently unsafe and is often generated by agents as a shortcut.',
      good_example: 'Use a parser or explicit dispatch table.',
      bad_example: 'eval(userInput)',
    },
  },
];

const STARTUP_SAAS_EXTRA_RULES: StarterRule[] = [
  {
    id: 'rule_starter_webhook_signature_verification',
    title: 'Verify webhook signatures',
    statement:
      'Webhook handlers must verify provider signatures before processing events.',
    category: 'security',
    severity: 'block',
    enforcement_mode: 'block',
    check_type: 'deterministic',
    check_spec: JSON.stringify({
      type: 'required_pattern_for_call',
      call_pattern: '(constructEvent|webhook|handleWebhook|processWebhook)',
      required_pattern: '(signature|verify|constructEvent)',
      reason:
        'Webhook processing was added without visible signature verification.',
      suggested_fix:
        'Verify the provider signature using the raw body and configured webhook secret before processing the event.',
    }),
    scopes: [
      { scope_type: 'path_glob', pattern: 'src/**/webhook*.{ts,tsx,js,jsx}', description: 'Webhook handlers.' },
      { scope_type: 'path_glob', pattern: 'app/api/**/webhook*/**/*.{ts,tsx,js,jsx}', description: 'Next.js webhook routes.' },
      { scope_type: 'path_glob', pattern: 'pages/api/**/webhook*.{ts,tsx,js,jsx}', description: 'Next.js webhook routes.' },
    ],
    source: {
      source_type: 'manual',
      source_ref: 'starter-pack:webhooks',
      author: 'trace',
      rationale:
        'Unsigned webhooks let attackers forge provider events such as payment success or account changes.',
      good_example: 'stripe.webhooks.constructEvent(rawBody, signature, webhookSecret)',
      bad_example: 'const event = await req.json(); processWebhook(event)',
    },
  },
  {
    id: 'rule_starter_admin_exports_need_audit_log',
    title: 'Admin exports need audit logs',
    statement:
      'Admin export or bulk data access endpoints should write an audit log entry.',
    category: 'security',
    severity: 'warn',
    enforcement_mode: 'warn',
    check_type: 'deterministic',
    check_spec: JSON.stringify({
      type: 'required_pattern_for_call',
      call_pattern: '(export|download|bulk)',
      required_pattern: '(audit|logAction|createAuditEntry|auditLog)',
      reason:
        'Admin/bulk export code was added without a visible audit log call.',
      suggested_fix:
        'Write an audit log entry that records actor, action, target scope, and timestamp.',
    }),
    scopes: [
      { scope_type: 'path_glob', pattern: 'src/**/admin/**/*.{ts,tsx,js,jsx}', description: 'Admin code.' },
      { scope_type: 'path_glob', pattern: 'app/**/admin/**/*.{ts,tsx,js,jsx}', description: 'Admin routes.' },
      { scope_type: 'path_glob', pattern: 'pages/**/admin/**/*.{ts,tsx,js,jsx}', description: 'Admin routes.' },
    ],
    source: {
      source_type: 'manual',
      source_ref: 'starter-pack:audit-logging',
      author: 'trace',
      rationale:
        'Admin exports are high-risk data access events and should leave an operational/audit trail.',
      good_example: 'await auditLog.record({ actorId, action: "user_export" })',
      bad_example: 'return exportUsersCsv(users)',
    },
  },
  {
    id: 'rule_starter_migrations_need_rollback_note',
    title: 'Migrations need rollback notes',
    statement:
      'Schema migrations should include a rollback/down path or an explicit rollback note.',
    category: 'deployment',
    severity: 'warn',
    enforcement_mode: 'warn',
    check_type: 'deterministic',
    check_spec: JSON.stringify({
      type: 'file_contains',
      pattern: '(down\\s*\\(|rollback|ROLLBACK|revert|--\\s*rollback)',
    }),
    scopes: [
      { scope_type: 'path_glob', pattern: '**/migrations/**/*.{sql,ts,js}', description: 'Database migrations.' },
      { scope_type: 'path_glob', pattern: 'supabase/**/*.sql', description: 'Supabase SQL migrations.' },
    ],
    source: {
      source_type: 'manual',
      source_ref: 'starter-pack:migrations',
      author: 'trace',
      rationale:
        'Rollback thinking prevents one-way database changes from surprising deployers.',
      good_example: '-- rollback: drop index concurrently idx_users_email',
      bad_example: 'ALTER TABLE users DROP COLUMN email;',
    },
  },
];

const ENTERPRISE_EXTRA_RULES: StarterRule[] = [
  {
    id: 'rule_starter_ci_permissions_are_minimal',
    title: 'GitHub Actions permissions should be explicit',
    statement:
      'GitHub Actions workflows should define minimal permissions rather than relying on broad defaults.',
    category: 'security',
    severity: 'warn',
    enforcement_mode: 'warn',
    check_type: 'deterministic',
    check_spec: JSON.stringify({
      type: 'file_contains',
      pattern: '^permissions:',
    }),
    scopes: [{ scope_type: 'path_glob', pattern: '.github/workflows/*.{yml,yaml}', description: 'GitHub Actions workflows.' }],
    source: {
      source_type: 'manual',
      source_ref: 'starter-pack:supply-chain',
      author: 'trace',
      rationale:
        'Explicit workflow permissions reduce accidental token power in CI and align with supply-chain hardening practices.',
      good_example: 'permissions:\n  contents: read',
      bad_example: 'A workflow with no permissions block and write-capable default token.',
    },
  },
  {
    id: 'rule_starter_sensitive_paths_require_approval',
    title: 'Sensitive areas require human approval',
    statement:
      'Changes under auth, billing, infrastructure, migrations, and security-sensitive areas require explicit human approval.',
    category: 'agent_behavior',
    severity: 'require_approval',
    enforcement_mode: 'require_approval',
    check_type: 'manual',
    check_spec: null,
    scopes: [
      { scope_type: 'path_glob', pattern: '**/auth/**/*', description: 'Authentication code.' },
      { scope_type: 'path_glob', pattern: '**/billing/**/*', description: 'Billing code.' },
      { scope_type: 'path_glob', pattern: '**/payments/**/*', description: 'Payment code.' },
      { scope_type: 'path_glob', pattern: '**/migrations/**/*', description: 'Database migrations.' },
      { scope_type: 'path_glob', pattern: '.github/workflows/**/*', description: 'CI workflows.' },
    ],
    source: {
      source_type: 'manual',
      source_ref: 'starter-pack:enterprise-approval',
      author: 'trace',
      rationale:
        'Enterprise teams usually want agents to escalate security, money movement, infrastructure, and schema-risk changes.',
      good_example: 'A human owner reviews and approves the risky path change.',
      bad_example: 'An agent lands auth or billing changes without escalation.',
    },
  },
];

export const STARTER_PACKS: StarterPack[] = [
  {
    id: 'ai-startup',
    title: 'AI Startup',
    audience: 'Solo founders and small AI-heavy teams using coding agents.',
    description:
      'Low-noise rules for common agent mistakes: secrets, browser auth token storage, route/data boundaries, payments, cache invalidation, sensitive logs, and dynamic code.',
    defaultMode: 'Block obvious high-confidence security/payment mistakes; warn on architecture and maintainability drift.',
    rules: COMMON_RULES,
  },
  {
    id: 'startup-saas',
    title: 'Startup SaaS',
    audience: 'Small production SaaS teams with auth, billing, webhooks, migrations, and admin tools.',
    description:
      'Includes the AI Startup pack plus SaaS production rules for webhook signatures, admin export audit logs, and migration rollback notes.',
    defaultMode: 'Block security/payment issues; warn on operational readiness and auditability.',
    rules: [...COMMON_RULES, ...STARTUP_SAAS_EXTRA_RULES],
  },
  {
    id: 'enterprise-baseline',
    title: 'Enterprise Baseline',
    audience: 'Larger teams with security review, ownership boundaries, CI controls, and approval workflows.',
    description:
      'Includes Startup SaaS defaults plus CI permission and sensitive-path approval guardrails.',
    defaultMode: 'Require approval for sensitive paths; warn/block high-confidence security and reliability risks.',
    rules: [...COMMON_RULES, ...STARTUP_SAAS_EXTRA_RULES, ...ENTERPRISE_EXTRA_RULES],
  },
];

export function getStarterPack(id: string): StarterPack | null {
  return STARTER_PACKS.find((pack) => pack.id === id) ?? null;
}
