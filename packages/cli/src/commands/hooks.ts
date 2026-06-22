import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import chalk from 'chalk';

const HOOK_START = '# >>> trace managed pre-commit hook >>>';
const HOOK_END = '# <<< trace managed pre-commit hook <<<';

interface HooksInstallOptions {
  command?: string;
  preCommit?: boolean;
  prePush?: boolean;
  all?: boolean;
}

export async function hooksInstallCommand(opts: HooksInstallOptions): Promise<void> {
  ensureTraceProject();

  const installPrePush = opts.prePush === true || opts.all === true;
  const installPreCommit = opts.preCommit === true || opts.all === true || !installPrePush;
  const installed: string[] = [];

  if (installPreCommit) {
    installHook('pre-commit', renderPreCommitBlock(opts.command ?? 'trace'));
    installed.push('pre-commit');
  }

  if (installPrePush) {
    installHook('pre-push', renderPrePushBlock(opts.command ?? 'trace'));
    installed.push('pre-push');
  }

  console.log(`${chalk.green('✓')} Installed Trace hook${installed.length === 1 ? '' : 's'}: ${installed.join(', ')}`);
  if (installPreCommit) {
    console.log('pre-commit runs: trace review --staged --fail-on-violation');
  }
  if (installPrePush) {
    console.log('pre-push runs: trace review <remote_sha>..<local_sha> --fail-on-violation');
  }
  console.log('Bypass once with: TRACE_HOOKS_DISABLED=1 git commit ... / git push ...');
}

function installHook(name: string, block: string): void {
  const hookPath = getGitHookPath(name);
  fs.mkdirSync(path.dirname(hookPath), { recursive: true });

  const existing = fs.existsSync(hookPath) ? fs.readFileSync(hookPath, 'utf-8') : '';
  const withoutTraceBlock = removeTraceBlock(existing).trimEnd();
  const next = [
    withoutTraceBlock || '#!/bin/sh',
    '',
    block,
  ].join('\n');

  fs.writeFileSync(hookPath, `${next.trimEnd()}\n`, 'utf-8');
  fs.chmodSync(hookPath, 0o755);
}

export async function hooksUninstallCommand(): Promise<void> {
  const removed: string[] = [];
  for (const name of ['pre-commit', 'pre-push']) {
    const hookPath = getGitHookPath(name);
    if (!fs.existsSync(hookPath)) continue;

    const existing = fs.readFileSync(hookPath, 'utf-8');
    if (!hasTraceBlock(existing)) continue;

    const next = removeTraceBlock(existing).trimEnd();
    if (next.length === 0 || next === '#!/bin/sh') {
      fs.rmSync(hookPath);
    } else {
      fs.writeFileSync(hookPath, `${next}\n`, 'utf-8');
      fs.chmodSync(hookPath, 0o755);
    }
    removed.push(name);
  }

  if (removed.length === 0) {
    console.log('Trace git hooks are not installed.');
    return;
  }

  console.log(`${chalk.green('✓')} Removed Trace hook${removed.length === 1 ? '' : 's'}: ${removed.join(', ')}`);
}

export async function hooksStatusCommand(): Promise<void> {
  console.log(`${chalk.bold('Trace Hooks')}\n`);
  for (const name of ['pre-commit', 'pre-push']) {
    const hookPath = getGitHookPath(name);
    const installed = fs.existsSync(hookPath) && hasTraceBlock(fs.readFileSync(hookPath, 'utf-8'));
    console.log(`${name}: ${installed ? chalk.green('installed') : chalk.gray('not installed')}`);
    console.log(`path: ${path.relative(process.cwd(), hookPath) || hookPath}`);
  }
}

function ensureTraceProject(): void {
  const tracePath = path.join(process.cwd(), '.trace');
  if (!fs.existsSync(tracePath)) {
    console.error('Not a trace project. Run "trace init" first.');
    process.exit(1);
  }
}

function getGitHookPath(name: string): string {
  try {
    const output = execFileSync('git', ['rev-parse', '--git-path', `hooks/${name}`], {
      cwd: process.cwd(),
      encoding: 'utf-8',
    }).trim();
    return path.isAbsolute(output) ? output : path.resolve(process.cwd(), output);
  } catch {
    console.error('Not a git repository.');
    process.exit(1);
  }
}

function renderPreCommitBlock(command: string): string {
  const escapedCommand = shellSingleQuote(command);
  return `${HOOK_START}
if [ "\${TRACE_HOOKS_DISABLED:-}" = "1" ]; then
  exit 0
fi

if git diff --cached --quiet --exit-code; then
  exit 0
fi

echo "Trace hook: reviewing staged changes..."
TRACE_COMMAND=${escapedCommand}
eval "$TRACE_COMMAND review --staged --fail-on-violation"
TRACE_STATUS=$?

if [ "$TRACE_STATUS" -ne 0 ]; then
  echo "Trace hook: blocked commit. Fix the violation, run trace repair <vio_id>, or bypass once with TRACE_HOOKS_DISABLED=1."
  exit "$TRACE_STATUS"
fi
${HOOK_END}`;
}

function renderPrePushBlock(command: string): string {
  const escapedCommand = shellSingleQuote(command);
  return `${HOOK_START}
if [ "\${TRACE_HOOKS_DISABLED:-}" = "1" ]; then
  exit 0
fi

TRACE_COMMAND=${escapedCommand}
ZERO_SHA=0000000000000000000000000000000000000000
EMPTY_TREE=4b825dc642cb6eb9a060e54bf8d69288fbee4904

while read local_ref local_sha remote_ref remote_sha
do
  if [ -z "$local_sha" ] || [ "$local_sha" = "$ZERO_SHA" ]; then
    continue
  fi

  if [ "$remote_sha" = "$ZERO_SHA" ]; then
    base="$EMPTY_TREE"
  else
    base="$remote_sha"
  fi

  echo "Trace hook: reviewing outgoing changes for $local_ref..."
  eval "$TRACE_COMMAND review $base..$local_sha --fail-on-violation"
  TRACE_STATUS=$?

  if [ "$TRACE_STATUS" -ne 0 ]; then
    echo "Trace hook: blocked push. Fix the violation, run trace repair <vio_id>, or bypass once with TRACE_HOOKS_DISABLED=1."
    exit "$TRACE_STATUS"
  fi
done
${HOOK_END}`;
}

function hasTraceBlock(content: string): boolean {
  return content.includes(HOOK_START) && content.includes(HOOK_END);
}

function removeTraceBlock(content: string): string {
  const start = content.indexOf(HOOK_START);
  const end = content.indexOf(HOOK_END);
  if (start === -1 || end === -1 || end < start) return content;

  const before = content.slice(0, start).trimEnd();
  const after = content.slice(end + HOOK_END.length).trimStart();
  return [before, after].filter(Boolean).join('\n\n');
}

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
