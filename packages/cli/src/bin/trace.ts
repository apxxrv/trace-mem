#!/usr/bin/env node

import 'dotenv/config';
import { Command } from 'commander';
import { initCommand } from '../commands/init.js';
import { ruleAddCommand, ruleListCommand, ruleViewCommand } from '../commands/rule.js';
import { genCommand } from '../commands/gen.js';
import { reviewCommand } from '../commands/review.js';
import { repairCommand } from '../commands/repair.js';
import { learnCommand } from '../commands/learn.js';
import { benchCommand } from '../commands/bench.js';
import { runCapture } from '../commands/capture.js';
import { runRecall } from '../commands/recall.js';
import { violationViewCommand } from '../commands/violation.js';
import { runsRecentCommand } from '../commands/runs.js';
import { rulesRelevantCommand } from '../commands/rules-relevant.js';
import { handoffCommand } from '../commands/handoff.js';
import { hooksInstallCommand, hooksStatusCommand, hooksUninstallCommand } from '../commands/hooks.js';
import { syncPullCommand, syncPushCommand, syncStatusCommand } from '../commands/sync.js';
import { prepareContextCommand } from '../commands/prepare-context.js';
import { packsApplyCommand, packsExplainCommand, packsListCommand, packsRecommendCommand } from '../commands/packs.js';
import { doctorCommand } from '../commands/doctor.js';
import { setupCommand } from '../commands/setup.js';

const program = new Command();

program
  .name('trace')
  .description('Local-first rules engine for AI coding agents')
  .version('0.1.0');

// init
program
  .command('init')
  .description('Initialize trace in the current project')
  .option('--hooks', 'Show hook setup as the recommended next automation step')
  .option('--quickstart', 'Apply the recommended starter pack and generate agent instructions')
  .option('--generate', 'Generate agent instruction files after init')
  .option('--pack <pack>', 'Apply a starter pack: auto, ai-startup, startup-saas, enterprise-baseline')
  .action(initCommand);

// rule (with subcommands)
const rule = program
  .command('rule')
  .description('Rule management');

rule
  .command('add')
  .description('Add a new rule (interactive)')
  .action(ruleAddCommand);

rule
  .command('list')
  .description('List all rules')
  .option('--category <category>', 'Filter by category')
  .option('--all', 'Show inactive rules too')
  .action(ruleListCommand);

rule
  .command('view <id>')
  .description('View a specific rule in detail')
  .action(ruleViewCommand);

// rules (retrieval)
const rules = program
  .command('rules')
  .description('Rule retrieval');

rules
  .command('relevant')
  .description('Show active rules relevant to a diff')
  .requiredOption('--diff <ref>', 'Git diff base ref, e.g. HEAD~1')
  .action(rulesRelevantCommand);

// packs
const packs = program
  .command('packs')
  .description('Starter rule packs');

packs
  .command('list')
  .description('List built-in starter packs')
  .action(packsListCommand);

packs
  .command('recommend')
  .description('Recommend a starter pack for the current repo')
  .action(packsRecommendCommand);

packs
  .command('explain <pack>')
  .description('Explain the rules included in a starter pack')
  .action(packsExplainCommand);

packs
  .command('apply <pack>')
  .description('Apply a starter pack to the local Trace rule store')
  .action(packsApplyCommand);

// gen
program
  .command('gen')
  .description('Generate agent instruction files')
  .action(genCommand);

// doctor
program
  .command('doctor')
  .description('Check local Trace setup and print the next fix')
  .option('--json', 'Print machine-readable setup status')
  .option('--strict', 'Exit non-zero when required setup is missing')
  .action(doctorCommand);

// setup
program
  .command('setup')
  .description('Apply safe local Trace setup steps until the repo is ready')
  .option('--json', 'Print machine-readable setup result')
  .option('--once', 'Apply only the next safe setup step')
  .action(setupCommand);

// review
program
  .command('review [ref]')
  .description('Review a diff against rules')
  .option('--staged', 'Review staged changes')
  .option('--json', 'Print machine-readable review result')
  .option('--fail-on-violation', 'Exit non-zero when violations are found')
  .action(reviewCommand);

// hooks
const hooks = program
  .command('hooks')
  .description('Install local automation hooks');

hooks
  .command('install')
  .description('Install Trace git hooks')
  .option('--command <command>', 'Trace command to run from the hook', 'trace')
  .option('--all', 'Install both pre-commit and pre-push hooks')
  .option('--pre-commit', 'Install the pre-commit hook')
  .option('--pre-push', 'Install the pre-push hook')
  .action(hooksInstallCommand);

hooks
  .command('uninstall')
  .description('Remove Trace git hooks')
  .action(hooksUninstallCommand);

hooks
  .command('status')
  .description('Show Trace git hook status')
  .action(hooksStatusCommand);

// sync
const sync = program
  .command('sync')
  .description('Inspect local and remote Trace memory sync state');

sync
  .command('status')
  .description('Show local DB, Supabase, and dashboard compatibility status')
  .action(syncStatusCommand);

sync
  .command('push')
  .description('Preview or push local Trace memory to the remote sync tables')
  .option('--dry-run', 'Preview what would sync without writing remote data')
  .option('--yes', 'Actually push to Supabase')
  .option('--limit <limit>', 'Preview row limit per table', '10')
  .action(syncPushCommand);

sync
  .command('pull')
  .description('Preview or pull remote Trace memories and rules into local SQLite')
  .option('--dry-run', 'Preview what would pull without writing local data')
  .option('--yes', 'Actually pull from Supabase')
  .option('--limit <limit>', 'Maximum rows per table to pull', '50')
  .action(syncPullCommand);

// repair
program
  .command('repair <target>')
  .description('Repair a violation (pass rule ID or "all")')
  .action(repairCommand);

// violation
const violation = program
  .command('violation')
  .description('Inspect stored violations');

violation
  .command('view <id>')
  .description('View a stored violation with repair and feedback history')
  .option('--json', 'Print machine-readable violation detail')
  .action(violationViewCommand);

// runs
const runs = program
  .command('runs')
  .description('Inspect stored check runs');

runs
  .command('recent')
  .description('List recent check runs and their violation IDs')
  .option('--limit <limit>', 'Number of runs to show', '10')
  .option('--json', 'Print machine-readable recent runs')
  .action(runsRecentCommand);

// learn
program
  .command('learn [target]')
  .description('Propose rules from patterns or record feedback for a violation')
  .option('--feedback <feedback>', 'Feedback for a violation: useful, not_useful, false_positive, ignored, stale, fixed')
  .option('--note <note>', 'Optional feedback note')
  .action(learnCommand);

// handoff
program
  .command('handoff')
  .description('Generate a local handoff from the latest Trace run')
  .action(handoffCommand);

// prepare-context
program
  .command('prepare-context')
  .description('Prepare scoped Trace memory and rules for an agent or developer')
  .option('--diff <ref>', 'Git diff ref/range used to derive files')
  .option('-f, --files <files...>', 'File paths to scope context')
  .option('-q, --query <query>', 'Keyword query for memory recall')
  .option('--limit <limit>', 'Maximum memories and rules to include', '8')
  .action(prepareContextCommand);

// bench
program
  .command('bench')
  .description('Run benchmarks')
  .option('--v2', 'Run v2 statistical benchmark (no API key needed)')
  .option('--n <runs>', 'Runs per cell (v2 only)', '30')
  .option('--seed <seed>', 'RNG seed (v2 only)', '42')
  .action(benchCommand);

// capture
program
  .command('capture [source]')
  .description('Capture memories from session logs, git, or manual input')
  .argument('[rest...]', 'Additional args (session path, manual content)')
  .action(async (source: string | undefined, rest: string[]) => {
    await runCapture([source ?? 'session', ...rest]);
  });

// recall
program
  .command('recall')
  .description('Recall relevant memories for current context')
  .option('-q, --query <query>', 'Keyword search query')
  .option('-f, --files <files...>', 'File paths to scope recall')
  .option('--diff <ref>', 'Git diff ref/range used to derive files')
  .option('--limit <limit>', 'Maximum memories to return', '20')
  .option('--remote', 'Use remote Supabase instead of local SQLite')
  .action(async (opts: { query?: string; files?: string[]; diff?: string; limit?: string; remote?: boolean }) => {
    const args: string[] = [];
    if (opts.query) args.push('--query', opts.query);
    if (opts.diff) args.push('--diff', opts.diff);
    if (opts.limit) args.push('--limit', opts.limit);
    if (opts.remote) args.push('--remote');
    if (opts.files) args.push('--files', ...opts.files);
    await runRecall(args);
  });

program.parse();
