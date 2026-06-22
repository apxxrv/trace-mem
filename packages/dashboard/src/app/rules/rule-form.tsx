import type { TraceRule } from '@/lib/types';

const CATEGORIES = [
  'security',
  'architecture',
  'maintainability',
  'correctness',
  'institutional_knowledge',
  'agent_behavior',
  'deployment',
  'handoff',
];

const SEVERITIES = ['info', 'warn', 'block', 'require_approval', 'audit_only'];
const CHECK_TYPES = ['deterministic', 'semantic', 'hybrid', 'manual'];

export function RuleForm({
  action,
  rule,
  submitLabel,
}: {
  action: (formData: FormData) => void | Promise<void>;
  rule?: TraceRule;
  submitLabel: string;
}) {
  return (
    <form action={action} className="space-y-4 rounded-lg border border-zinc-200/80 bg-white p-5 shadow-sm">
      {rule && <input type="hidden" name="id" value={rule.id} />}

      <label className="block">
        <span className="text-[12px] font-medium text-zinc-600">Title</span>
        <input
          name="title"
          required
          defaultValue={rule?.title ?? ''}
          className="mt-1 h-9 w-full rounded-md border border-zinc-200 px-3 text-[13px] text-zinc-900 shadow-sm"
        />
      </label>

      <label className="block">
        <span className="text-[12px] font-medium text-zinc-600">Statement</span>
        <textarea
          name="statement"
          required
          rows={3}
          defaultValue={rule?.statement ?? ''}
          className="mt-1 w-full rounded-md border border-zinc-200 px-3 py-2 text-[13px] leading-relaxed text-zinc-900 shadow-sm"
        />
      </label>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block">
          <span className="text-[12px] font-medium text-zinc-600">Category</span>
          <select
            name="category"
            defaultValue={rule?.category ?? 'correctness'}
            className="mt-1 h-9 w-full rounded-md border border-zinc-200 bg-white px-3 text-[13px] text-zinc-900 shadow-sm"
          >
            {CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {category.replaceAll('_', ' ')}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="text-[12px] font-medium text-zinc-600">Severity</span>
          <select
            name="severity"
            defaultValue={rule?.severity ?? 'warn'}
            className="mt-1 h-9 w-full rounded-md border border-zinc-200 bg-white px-3 text-[13px] text-zinc-900 shadow-sm"
          >
            {SEVERITIES.map((severity) => (
              <option key={severity} value={severity}>
                {severity.replaceAll('_', ' ')}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="text-[12px] font-medium text-zinc-600">Check type</span>
          <select
            name="check_type"
            defaultValue={rule?.check_type ?? 'semantic'}
            className="mt-1 h-9 w-full rounded-md border border-zinc-200 bg-white px-3 text-[13px] text-zinc-900 shadow-sm"
          >
            {CHECK_TYPES.map((checkType) => (
              <option key={checkType} value={checkType}>
                {checkType}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="block">
        <span className="text-[12px] font-medium text-zinc-600">Scope globs</span>
        <input
          name="scope_globs"
          required
          defaultValue={rule?.scope_globs.join(', ') ?? ''}
          placeholder="src/services/**, apps/web/**"
          className="mt-1 h-9 w-full rounded-md border border-zinc-200 px-3 text-[13px] text-zinc-900 shadow-sm"
        />
      </label>

      <label className="block">
        <span className="text-[12px] font-medium text-zinc-600">Deterministic pattern</span>
        <textarea
          name="deterministic_pattern"
          rows={4}
          defaultValue={rule?.deterministic_pattern ?? ''}
          placeholder='{"type":"regex","pattern":"localStorage\\\\.setItem"}'
          className="mt-1 w-full rounded-md border border-zinc-200 px-3 py-2 font-mono text-[12px] leading-relaxed text-zinc-900 shadow-sm"
        />
      </label>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="text-[12px] font-medium text-zinc-600">Good example</span>
          <textarea
            name="good_example"
            rows={3}
            defaultValue={rule?.good_example ?? ''}
            className="mt-1 w-full rounded-md border border-zinc-200 px-3 py-2 text-[13px] leading-relaxed text-zinc-900 shadow-sm"
          />
        </label>
        <label className="block">
          <span className="text-[12px] font-medium text-zinc-600">Bad example</span>
          <textarea
            name="bad_example"
            rows={3}
            defaultValue={rule?.bad_example ?? ''}
            className="mt-1 w-full rounded-md border border-zinc-200 px-3 py-2 text-[13px] leading-relaxed text-zinc-900 shadow-sm"
          />
        </label>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block">
          <span className="text-[12px] font-medium text-zinc-600">Project</span>
          <input
            name="project"
            defaultValue={rule?.project ?? 'default'}
            className="mt-1 h-9 w-full rounded-md border border-zinc-200 px-3 text-[13px] text-zinc-900 shadow-sm"
          />
        </label>
        <label className="block">
          <span className="text-[12px] font-medium text-zinc-600">Team</span>
          <input
            name="team"
            defaultValue={rule?.team ?? 'default'}
            className="mt-1 h-9 w-full rounded-md border border-zinc-200 px-3 text-[13px] text-zinc-900 shadow-sm"
          />
        </label>
        <label className="block">
          <span className="text-[12px] font-medium text-zinc-600">Owner</span>
          <input
            name="owner"
            defaultValue={rule?.owner ?? 'dashboard'}
            className="mt-1 h-9 w-full rounded-md border border-zinc-200 px-3 text-[13px] text-zinc-900 shadow-sm"
          />
        </label>
      </div>

      <label className="flex items-center gap-2 rounded-md border border-zinc-100 bg-zinc-50 px-3 py-2">
        <input
          type="checkbox"
          name="active"
          defaultChecked={rule?.active ?? true}
          className="h-4 w-4 rounded border-zinc-300"
        />
        <span className="text-[13px] font-medium text-zinc-700">Active</span>
      </label>

      <div className="flex items-center justify-end gap-2 border-t border-zinc-100 pt-4">
        <a
          href="/rules"
          className="h-8 rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-[13px] font-medium text-zinc-600 shadow-sm hover:bg-zinc-50"
        >
          Cancel
        </a>
        <button
          type="submit"
          className="h-8 rounded-md border border-zinc-900 bg-zinc-900 px-3 text-[13px] font-medium text-white shadow-sm hover:bg-zinc-800"
        >
          {submitLabel}
        </button>
      </div>
    </form>
  );
}
