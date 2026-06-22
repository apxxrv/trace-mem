import chalk from 'chalk';
import { getDoctorReport, printDoctorReport } from './doctor.js';
import { initCommand } from './init.js';
import { genCommand } from './gen.js';
import { hooksInstallCommand } from './hooks.js';
import { packsApplyCommand } from './packs.js';

interface SetupOptions {
  json?: boolean;
  once?: boolean;
}

export async function setupCommand(opts: SetupOptions = {}): Promise<void> {
  const applied: string[] = [];
  const skipped: string[] = [];

  for (let i = 0; i < 5; i++) {
    const report = await getDoctorReport();
    if (report.ready) break;

    const fix = report.next_fix;
    if (!fix) break;

    const handled = await withSuppressedConsole(() => applySafeFix(fix));
    if (!handled.applied) {
      skipped.push(handled.reason);
      break;
    }

    applied.push(fix);
    if (opts.once) break;
  }

  const finalReport = await getDoctorReport();

  if (opts.json) {
    console.log(JSON.stringify({
      applied,
      skipped,
      report: finalReport,
    }, null, 2));
    return;
  }

  console.log(chalk.bold('Trace Setup'));
  console.log('');
  if (applied.length === 0) {
    console.log(finalReport.ready ? 'No setup changes needed.' : 'No safe automatic setup step was applied.');
  } else {
    console.log(`${chalk.green('✓')} Applied ${applied.length} setup step${applied.length === 1 ? '' : 's'}:`);
    for (const item of applied) console.log(`  ${item}`);
  }

  if (skipped.length > 0) {
    console.log('');
    for (const item of skipped) console.log(`${chalk.yellow('!')} ${item}`);
  }

  console.log('');
  printDoctorReport(finalReport);
}

async function withSuppressedConsole<T>(fn: () => Promise<T>): Promise<T> {
  const originalLog = console.log;
  const originalError = console.error;
  console.log = () => undefined;
  console.error = () => undefined;
  try {
    return await fn();
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
}

async function applySafeFix(fix: string): Promise<{ applied: boolean; reason: string }> {
  switch (fix) {
    case 'trace init --quickstart':
      await initCommand({ quickstart: true });
      return { applied: true, reason: fix };
    case 'trace packs apply auto':
      await packsApplyCommand('auto');
      return { applied: true, reason: fix };
    case 'trace gen':
      await genCommand();
      return { applied: true, reason: fix };
    case 'trace hooks install --pre-commit':
      await hooksInstallCommand({ preCommit: true });
      return { applied: true, reason: fix };
    default:
      return {
        applied: false,
        reason: `Next fix requires manual action: ${fix}`,
      };
  }
}
