import { getSupabase } from '@/lib/supabase';
import type { TraceRule } from '@/lib/types';

export const dynamic = 'force-dynamic';

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function severityClass(severity: string): string {
  if (severity === 'block') return 'bg-red-50 text-red-700 border-red-200';
  if (severity === 'warn') return 'bg-amber-50 text-amber-700 border-amber-200';
  if (severity === 'require_approval') return 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200';
  if (severity === 'audit_only') return 'bg-zinc-50 text-zinc-600 border-zinc-200';
  return 'bg-blue-50 text-blue-700 border-blue-200';
}

async function getRules(): Promise<TraceRule[]> {
  const { data, error } = await getSupabase()
    .from('trace_rules')
    .select('*')
    .order('updated_at', { ascending: false });

  if (error) throw new Error(`Failed to fetch rules: ${error.message}`);
  return (data ?? []) as TraceRule[];
}

export default async function RulesPage() {
  const rules = await getRules();
  const activeCount = rules.filter((rule) => rule.active).length;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-zinc-900">Rules</h2>
          <p className="mt-1 text-[13px] text-zinc-500">
            {activeCount} active · {rules.length} total · synced from trace_rules
          </p>
        </div>
        <a
          href="/rules/new"
          className="h-8 rounded-md border border-zinc-900 bg-zinc-900 px-3 py-1.5 text-[13px] font-medium text-white shadow-sm hover:bg-zinc-800"
        >
          New rule
        </a>
      </div>

      {rules.length === 0 ? (
        <div className="rounded-lg border border-dashed border-zinc-200 bg-white p-8 text-center">
          <p className="text-sm font-medium text-zinc-700">No rules synced yet.</p>
          <p className="mt-1 text-[13px] text-zinc-400">Create one here or run trace sync push from a local repo.</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-zinc-200/80 bg-white shadow-sm">
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-zinc-100 bg-zinc-50 text-[11px] uppercase tracking-wide text-zinc-400">
              <tr>
                <th className="px-3 py-2 font-semibold">Rule</th>
                <th className="px-3 py-2 font-semibold">Category</th>
                <th className="px-3 py-2 font-semibold">Severity</th>
                <th className="px-3 py-2 font-semibold">Scope</th>
                <th className="px-3 py-2 font-semibold">Updated</th>
                <th className="px-3 py-2 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {rules.map((rule) => (
                <tr key={rule.id} className={!rule.active ? 'bg-zinc-50/60 opacity-70' : undefined}>
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-2">
                      <span className={`h-2 w-2 rounded-full ${rule.active ? 'bg-emerald-500' : 'bg-zinc-300'}`} />
                      <div className="min-w-0">
                        <p className="font-medium text-zinc-900">{rule.title}</p>
                        <p className="mt-0.5 font-mono text-[11px] text-zinc-400">{rule.id}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3 text-zinc-600">{rule.category.replaceAll('_', ' ')}</td>
                  <td className="px-3 py-3">
                    <span className={`rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${severityClass(rule.severity)}`}>
                      {rule.severity.replaceAll('_', ' ')}
                    </span>
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex max-w-xs flex-wrap gap-1">
                      {rule.scope_globs.slice(0, 2).map((scope) => (
                        <span key={scope} className="rounded-md bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500">
                          {scope}
                        </span>
                      ))}
                      {rule.scope_globs.length > 2 && (
                        <span className="text-[11px] text-zinc-400">+{rule.scope_globs.length - 2}</span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-zinc-500">{formatDate(rule.updated_at)}</td>
                  <td className="px-3 py-3 text-right">
                    <a href={`/rules/${rule.id}/edit`} className="text-[13px] font-medium text-zinc-700 underline underline-offset-2 hover:text-zinc-950">
                      Edit
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
