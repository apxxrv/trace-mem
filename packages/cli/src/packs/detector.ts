import * as fs from 'node:fs';
import * as path from 'node:path';
import type { StarterPackId } from './starter-packs.js';

export interface RepoSignal {
  id: string;
  label: string;
  evidence: string[];
}

export interface PackRecommendation {
  packId: StarterPackId;
  confidence: 'low' | 'medium' | 'high';
  reason: string;
  signals: RepoSignal[];
  scores: Record<StarterPackId, number>;
}

const PACK_IDS: StarterPackId[] = ['ai-startup', 'startup-saas', 'enterprise-baseline'];

export function recommendStarterPack(cwd = process.cwd()): PackRecommendation {
  const signals = detectRepoSignals(cwd);
  const signalIds = new Set(signals.map((signal) => signal.id));
  const scores: Record<StarterPackId, number> = {
    'ai-startup': 10,
    'startup-saas': 0,
    'enterprise-baseline': 0,
  };

  if (signalIds.has('javascript_or_typescript')) scores['ai-startup'] += 5;
  if (signalIds.has('frontend_app')) scores['ai-startup'] += 2;
  if (signalIds.has('api_routes')) {
    scores['ai-startup'] += 2;
    scores['startup-saas'] += 4;
    scores['enterprise-baseline'] += 2;
  }
  if (signalIds.has('database_orm')) scores['startup-saas'] += 4;
  if (signalIds.has('payments')) scores['startup-saas'] += 6;
  if (signalIds.has('webhooks')) scores['startup-saas'] += 5;
  if (signalIds.has('migrations')) scores['startup-saas'] += 4;
  if (signalIds.has('admin_area')) scores['startup-saas'] += 4;
  if (signalIds.has('github_actions')) {
    scores['enterprise-baseline'] += 6;
    scores['startup-saas'] += 2;
  }
  if (signalIds.has('monorepo')) scores['enterprise-baseline'] += 4;
  if (signalIds.has('many_packages')) scores['enterprise-baseline'] += 4;
  if (signalIds.has('infra')) scores['enterprise-baseline'] += 4;
  if (signalIds.has('security_sensitive_paths')) scores['enterprise-baseline'] += 3;

  const packId = PACK_IDS.reduce((best, candidate) =>
    scores[candidate] > scores[best] ? candidate : best,
  );
  const winningScore = scores[packId];
  const sortedScores = PACK_IDS.map((id) => scores[id]).sort((a, b) => b - a);
  const margin = sortedScores[0] - sortedScores[1];
  const confidence: PackRecommendation['confidence'] =
    winningScore >= 18 && margin >= 4
      ? 'high'
      : winningScore >= 12
        ? 'medium'
        : 'low';

  return {
    packId,
    confidence,
    reason: buildReason(packId, signals),
    signals,
    scores,
  };
}

function detectRepoSignals(cwd: string): RepoSignal[] {
  const signals: RepoSignal[] = [];
  const packageJson = readJson(path.join(cwd, 'package.json'));
  const deps = collectDependencyNames(packageJson);
  const files = walkRepo(cwd);
  const fileSet = new Set(files);

  addSignal(signals, 'javascript_or_typescript', 'JavaScript/TypeScript project', [
    ...exists(fileSet, ['package.json', 'tsconfig.json']),
    ...files.filter((file) => /\.(ts|tsx|js|jsx)$/.test(file)).slice(0, 3),
  ]);

  addSignal(signals, 'frontend_app', 'Frontend app framework detected', [
    ...dependencyEvidence(deps, ['next', 'react', 'vue', 'svelte', '@remix-run/react']),
    ...exists(fileSet, ['next.config.js', 'next.config.mjs', 'vite.config.ts', 'vite.config.js']),
    ...files.filter((file) => /^(app|pages|src\/app|src\/pages)\//.test(file)).slice(0, 3),
  ]);

  addSignal(signals, 'api_routes', 'API route or server handler paths detected', [
    ...files.filter((file) =>
      /(^app\/api\/|^pages\/api\/|^src\/api\/|\/api\/).*\.(ts|tsx|js|jsx)$/.test(file),
    ).slice(0, 5),
  ]);

  addSignal(signals, 'database_orm', 'Database or ORM dependency detected', [
    ...dependencyEvidence(deps, ['prisma', '@prisma/client', 'knex', 'sequelize', 'drizzle-orm', 'typeorm', 'mongoose']),
    ...exists(fileSet, ['prisma/schema.prisma']),
  ]);

  addSignal(signals, 'payments', 'Payment dependency or payment paths detected', [
    ...dependencyEvidence(deps, ['stripe', '@stripe/stripe-js', 'braintree', 'paypal-rest-sdk']),
    ...files.filter((file) => /(payment|payments|billing|stripe)/i.test(file)).slice(0, 5),
  ]);

  addSignal(signals, 'webhooks', 'Webhook handlers detected', [
    ...files.filter((file) => /webhook/i.test(file)).slice(0, 5),
  ]);

  addSignal(signals, 'migrations', 'Database migration paths detected', [
    ...files.filter((file) => /(^|\/)(migrations|migration|supabase)\//i.test(file)).slice(0, 5),
  ]);

  addSignal(signals, 'admin_area', 'Admin or export areas detected', [
    ...files.filter((file) => /(^|\/)(admin|exports?|reports?)\//i.test(file)).slice(0, 5),
  ]);

  addSignal(signals, 'github_actions', 'GitHub Actions workflows detected', [
    ...files.filter((file) => /^\.github\/workflows\/.+\.ya?ml$/.test(file)).slice(0, 5),
  ]);

  addSignal(signals, 'monorepo', 'Monorepo/workspace structure detected', [
    ...exists(fileSet, ['pnpm-workspace.yaml', 'turbo.json', 'nx.json', 'lerna.json']),
    ...(Array.isArray(packageJson?.workspaces) ? ['package.json#workspaces'] : []),
  ]);

  addSignal(signals, 'many_packages', 'Multiple package/app folders detected', [
    ...files.filter((file) => /^(packages|apps)\/[^/]+\/package\.json$/.test(file)).slice(0, 8),
  ]);

  addSignal(signals, 'infra', 'Infrastructure-as-code paths detected', [
    ...files.filter((file) => /(^|\/)(terraform|infra|infrastructure|helm|k8s|kubernetes)\//i.test(file)).slice(0, 5),
    ...files.filter((file) => /\.(tf|tfvars)$/.test(file)).slice(0, 5),
  ]);

  addSignal(signals, 'security_sensitive_paths', 'Security-sensitive paths detected', [
    ...files.filter((file) => /(^|\/)(auth|security|billing|payments|migrations)\//i.test(file)).slice(0, 8),
  ]);

  return signals;
}

function addSignal(signals: RepoSignal[], id: string, label: string, evidence: string[]): void {
  const uniqueEvidence = [...new Set(evidence.filter(Boolean))];
  if (uniqueEvidence.length === 0) return;
  signals.push({ id, label, evidence: uniqueEvidence });
}

function buildReason(packId: StarterPackId, signals: RepoSignal[]): string {
  const labels = signals.slice(0, 5).map((signal) => signal.label.toLowerCase());
  if (labels.length === 0) {
    return 'No strong repo-specific signals were found, so Trace recommends the lowest-noise AI Startup defaults.';
  }

  const prefix =
    packId === 'enterprise-baseline'
      ? 'Trace found team-scale or governance signals'
      : packId === 'startup-saas'
        ? 'Trace found SaaS production signals'
        : 'Trace found a small app/codebase shape';
  return `${prefix}: ${labels.join(', ')}.`;
}

function readJson(filePath: string): Record<string, unknown> | null {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function collectDependencyNames(packageJson: Record<string, unknown> | null): Set<string> {
  const names = new Set<string>();
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    const deps = packageJson?.[field];
    if (!deps || typeof deps !== 'object' || Array.isArray(deps)) continue;
    for (const name of Object.keys(deps)) names.add(name);
  }
  return names;
}

function dependencyEvidence(deps: Set<string>, names: string[]): string[] {
  return names.filter((name) => deps.has(name)).map((name) => `dependency:${name}`);
}

function exists(fileSet: Set<string>, paths: string[]): string[] {
  return paths.filter((item) => fileSet.has(item));
}

function walkRepo(cwd: string): string[] {
  const results: string[] = [];
  const ignored = new Set(['.git', 'node_modules', '.trace', '.next', 'dist', 'build', 'coverage']);

  function walk(dir: string, depth: number): void {
    if (depth > 5 || results.length > 2000) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (ignored.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      const rel = path.relative(cwd, full).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        results.push(rel);
      }
    }
  }

  walk(cwd, 0);
  return results.sort();
}
