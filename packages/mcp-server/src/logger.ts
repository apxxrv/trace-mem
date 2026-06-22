// logger.ts — appends structured usage events to usage.log
// Each line is a JSON object for easy parsing by the summary script.
import { appendFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const LOG_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'usage.log');

export type LogEvent =
  | { event: 'trace_load_context'; project: string; chunks: number; inject_chars: number; embed_ms: number }
  | { event: 'trace_query';        project: string; chunks: number; inject_chars: number; embed_ms: number }
  | { event: 'trace_process';      project: string; memories_stored: number; files_touched: number }
  | { event: 'trace_store';        project: string; type: string }
  | { event: 'trace_recall_files'; project: string; chunks: number; inject_chars: number }
  | { event: 'trace_rules_relevant'; project: string; inject_chars: number }
  | { event: 'trace_review';       project: string; inject_chars: number }
  | { event: 'trace_prepare_context'; project: string; chunks: number; inject_chars: number }
  | { event: 'trace_record_feedback'; project: string; inject_chars: number }
  | { event: 'trace_capture_memory'; project: string; inject_chars: number };

export function logUsage(data: LogEvent): void {
  const line = JSON.stringify({ ts: new Date().toISOString(), ...data });
  try {
    appendFileSync(LOG_PATH, line + '\n');
  } catch {
    // non-fatal — don't crash the server if log write fails
  }
}

export function getLogPath(): string {
  return LOG_PATH;
}
