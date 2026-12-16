import { getSupabase } from '@/lib/supabase';
import type {
  TraceCheckRun,
  TraceFeedback,
  TraceRepairAttempt,
  TraceViolation,
} from '@/lib/types';

export const dynamic = 'force-dynamic';

type QueryResult<T> = {
  data: T[];
  error: string | null;
};

async function selectRecent<T>(
  table: string,
  orderColumn: string,
  limit = 8,
): Promise<QueryResult<T>> {
  const { data, error } = await getSupabase()
    .from(table)
    .select('*')
    .order(orderColumn, { ascending: false })
    .limit(limit);

  return {
    data: (data ?? []) as T[],
    error: error?.message ?? null,
  };
}

async function countRows(table: string): Promise<number | null> {
  const { count, error } = await getSupabase()
    .from(table)
    .select('*', { count: 'exact', head: true });

  if (error) return null;
  return count ?? 0;
}

function formatDate(value: string | null): string {
  if (!value) return 'pending';
  return new Date(value).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function lineLabel(violation: TraceViolation): string {
  if (!violation.line_start) return violation.file_path;
  if (violation.line_end && violation.line_end !== violation.line_start) {
    return `${violation.file_path}:${violation.line_start}-${violation.line_end}`;
  }
  return `${violation.file_path}:${violation.line_start}`;
}

function StatCard({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="rounded-lg border border-zinc-200/80 bg-white p-4 shadow-sm">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">{label}</p>
      <p className="mt-2 text-2xl font-semibold tracking-tight text-zinc-900">
        {value === null ? '-' : value}
      </p>
    </div>
  );
}

function EmptyState({ label, error }: { label: string; error: string | null }) {
  return (
    <p className="rounded-lg border border-dashed border-zinc-200 bg-white p-4 text-[13px] text-zinc-400">
      {error ? `${label}: ${error}` : `No ${label.toLowerCase()} synced yet.`}
    </p>
  );
}

export default async function OverviewPage() {
  const [
    memoryCount,
    ruleCount,
    checkRunCount,
    violationCount,
    repairCount,
    feedbackCount,
    runs,
    violations,
    repairs,
    feedback,
  ] = await Promise.all([
    countRows('trace_memories'),
    countRows('trace_rules'),
    countRows('trace_check_runs'),
    countRows('trace_violations'),
    countRows('trace_repair_attempts'),
    countRows('trace_feedback'),
    selectRecent<TraceCheckRun>('trace_check_runs', 'completed_at'),
    selectRecent<TraceViolation>('trace_violations', 'created_at'),
    selectRecent<TraceRepairAttempt>('trace_repair_attempts', 'created_at'),
    selectRecent<TraceFeedback>('trace_feedback', 'created_at'),
  ]);

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-zinc-900">Trace Overview</h2>
        <p className="mt-1 text-[13px] text-zinc-500">
          Synced memory, rules, review runs, violations, repairs, and feedback from the local Trace loop.
        </p>
      </div>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <StatCard label="memories" value={memoryCount} />
        <StatCard label="rules" value={ruleCount} />
        <StatCard label="runs" value={checkRunCount} />
        <StatCard label="violations" value={violationCount} />
        <StatCard label="repairs" value={repairCount} />
        <StatCard label="feedback" value={feedbackCount} />
      </section>

      <section className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
        <div className="space-y-3">
          <div className="flex items-end justify-between">
            <h3 className="text-sm font-semibold text-zinc-900">Recent check runs</h3>
            <span className="text-[12px] text-zinc-400">trace_check_runs</span>
          </div>
          {runs.data.length === 0 ? (
            <EmptyState label="check runs" error={runs.error} />
          ) : (
            <div className="overflow-hidden rounded-lg border border-zinc-200/80 bg-white shadow-sm">
              <table className="w-full text-left text-[13px]">
                <thead className="border-b border-zinc-100 bg-zinc-50 text-[11px] uppercase tracking-wide text-zinc-400">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Run</th>
                    <th className="px-3 py-2 font-semibold">Diff</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                    <th className="px-3 py-2 text-right font-semibold">Violations</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {runs.data.map((run) => (
                    <tr key={run.id}>
                      <td className="px-3 py-2">
                        <p className="font-mono text-[12px] text-zinc-700">{run.id}</p>
                        <p className="text-[11px] text-zinc-400">{formatDate(run.completed_at)}</p>
                      </td>
                      <td className="px-3 py-2 text-zinc-600">
                        {run.base_ref} {'->'} {run.head_ref}
                      </td>
                      <td className="px-3 py-2">
                        <span className="rounded-md bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium text-zinc-600">
                          {run.status}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right font-medium text-zinc-800">
                        {run.total_violations}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="space-y-3">
          <div className="flex items-end justify-between">
            <h3 className="text-sm font-semibold text-zinc-900">Feedback signals</h3>
            <span className="text-[12px] text-zinc-400">trace_feedback</span>
          </div>
          {feedback.data.length === 0 ? (
            <EmptyState label="feedback" error={feedback.error} />
          ) : (
            <div className="space-y-2">
              {feedback.data.map((signal) => (
                <div key={signal.id} className="rounded-lg border border-zinc-200/80 bg-white p-3 shadow-sm">
                  <div className="flex items-center justify-between gap-3">
                    <span className="rounded-md bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium text-zinc-700">
                      {signal.signal}
                    </span>
                    <span className="text-[11px] text-zinc-400">{formatDate(signal.created_at)}</span>
                  </div>
                  <p className="mt-2 font-mono text-[11px] text-zinc-500">
                    {signal.target_type}:{signal.target_id}
                  </p>
                  {signal.context && (
                    <p className="mt-1 text-[12px] leading-relaxed text-zinc-500">{signal.context}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-3">
          <div className="flex items-end justify-between">
            <h3 className="text-sm font-semibold text-zinc-900">Recent violations</h3>
            <span className="text-[12px] text-zinc-400">trace_violations</span>
          </div>
          {violations.data.length === 0 ? (
            <EmptyState label="violations" error={violations.error} />
          ) : (
            <div className="space-y-2">
              {violations.data.map((violation) => (
                <div key={violation.id} className="rounded-lg border border-zinc-200/80 bg-white p-4 shadow-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-[13px] font-medium text-zinc-900">{violation.rule_title}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-zinc-500">{lineLabel(violation)}</p>
                    </div>
                    <span className="rounded-md bg-red-50 px-1.5 py-0.5 text-[11px] font-medium text-red-700">
                      {violation.status}
                    </span>
                  </div>
                  <p className="mt-3 text-[12px] leading-relaxed text-zinc-600">{violation.reason}</p>
                  <p className="mt-2 text-[12px] leading-relaxed text-zinc-500">{violation.suggested_fix}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-3">
          <div className="flex items-end justify-between">
            <h3 className="text-sm font-semibold text-zinc-900">Repair attempts</h3>
            <span className="text-[12px] text-zinc-400">trace_repair_attempts</span>
          </div>
          {repairs.data.length === 0 ? (
            <EmptyState label="repair attempts" error={repairs.error} />
          ) : (
            <div className="space-y-2">
              {repairs.data.map((repair) => (
                <div key={repair.id} className="rounded-lg border border-zinc-200/80 bg-white p-4 shadow-sm">
                  <div className="flex items-center justify-between gap-3">
                    <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${
                      repair.success
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-amber-50 text-amber-700'
                    }`}
                    >
                      {repair.success ? 'success' : 'failed'}
                    </span>
                    <span className="text-[11px] text-zinc-400">{formatDate(repair.created_at)}</span>
                  </div>
                  <p className="mt-2 font-mono text-[11px] text-zinc-500">{repair.violation_id}</p>
                  <p className="mt-2 text-[12px] leading-relaxed text-zinc-600">
                    {repair.summary ?? repair.strategy ?? 'No summary recorded.'}
                  </p>
                  {repair.model && <p className="mt-2 text-[11px] text-zinc-400">{repair.model}</p>}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
