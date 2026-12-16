import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { getSupabase } from '@/lib/supabase';
import type { MemoryType } from '@/lib/types';

const MEMORY_TYPES: MemoryType[] = [
  'decision',
  'incident',
  'failed_attempt',
  'accepted_pattern',
  'rejected_approach',
  'deployment_note',
  'review_correction',
  'team_preference',
  'customer_constraint',
  'agent_observation',
  'pattern',
  'know_how',
];

function splitList(value: FormDataEntryValue | null): string[] {
  if (typeof value !== 'string') return [];
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

async function createMemory(formData: FormData) {
  'use server';

  const now = new Date().toISOString();
  const content = String(formData.get('content') ?? '').trim();
  const reason = String(formData.get('reason') ?? '').trim();
  const type = String(formData.get('type') ?? 'know_how') as MemoryType;

  if (!content) {
    throw new Error('Memory content is required.');
  }

  const { error } = await getSupabase().from('trace_memories').insert({
    id: `mem_${randomUUID().slice(0, 8)}`,
    content,
    reason,
    type,
    project: String(formData.get('project') ?? 'default').trim() || 'default',
    team: String(formData.get('team') ?? 'default').trim() || 'default',
    owner: String(formData.get('owner') ?? 'dashboard').trim() || 'dashboard',
    rank_score: Date.now() / 1000,
    supersedes: null,
    active: true,
    confidence: 1,
    scope_globs: splitList(formData.get('scope_globs')),
    tags: splitList(formData.get('tags')),
    feedback_useful: 0,
    feedback_stale: 0,
    feedback_wrong: 0,
    created_at: now,
    updated_at: now,
  });

  if (error) {
    throw new Error(`Failed to create memory: ${error.message}`);
  }

  redirect('/memories');
}

export default function NewMemoryPage() {
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-zinc-900">New Memory</h2>
        <p className="mt-1 text-[13px] text-zinc-500">
          Store a team decision, pattern, incident, or correction in Trace memory.
        </p>
      </div>

      <form action={createMemory} className="space-y-4 rounded-lg border border-zinc-200/80 bg-white p-5 shadow-sm">
        <label className="block">
          <span className="text-[12px] font-medium text-zinc-600">Type</span>
          <select
            name="type"
            defaultValue="decision"
            className="mt-1 h-9 w-full rounded-md border border-zinc-200 bg-white px-3 text-[13px] text-zinc-900 shadow-sm"
          >
            {MEMORY_TYPES.map((type) => (
              <option key={type} value={type}>
                {type.replaceAll('_', ' ')}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="text-[12px] font-medium text-zinc-600">Memory</span>
          <textarea
            name="content"
            required
            rows={4}
            className="mt-1 w-full rounded-md border border-zinc-200 px-3 py-2 text-[13px] leading-relaxed text-zinc-900 shadow-sm"
          />
        </label>

        <label className="block">
          <span className="text-[12px] font-medium text-zinc-600">Why it matters</span>
          <textarea
            name="reason"
            rows={3}
            className="mt-1 w-full rounded-md border border-zinc-200 px-3 py-2 text-[13px] leading-relaxed text-zinc-900 shadow-sm"
          />
        </label>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="text-[12px] font-medium text-zinc-600">Project</span>
            <input
              name="project"
              defaultValue="default"
              className="mt-1 h-9 w-full rounded-md border border-zinc-200 px-3 text-[13px] text-zinc-900 shadow-sm"
            />
          </label>
          <label className="block">
            <span className="text-[12px] font-medium text-zinc-600">Team</span>
            <input
              name="team"
              defaultValue="default"
              className="mt-1 h-9 w-full rounded-md border border-zinc-200 px-3 text-[13px] text-zinc-900 shadow-sm"
            />
          </label>
        </div>

        <label className="block">
          <span className="text-[12px] font-medium text-zinc-600">Scope globs</span>
          <input
            name="scope_globs"
            placeholder="src/auth/**, packages/api/**"
            className="mt-1 h-9 w-full rounded-md border border-zinc-200 px-3 text-[13px] text-zinc-900 shadow-sm"
          />
        </label>

        <label className="block">
          <span className="text-[12px] font-medium text-zinc-600">Tags</span>
          <input
            name="tags"
            placeholder="auth, incident, guardrail"
            className="mt-1 h-9 w-full rounded-md border border-zinc-200 px-3 text-[13px] text-zinc-900 shadow-sm"
          />
        </label>

        <label className="block">
          <span className="text-[12px] font-medium text-zinc-600">Owner</span>
          <input
            name="owner"
            defaultValue="dashboard"
            className="mt-1 h-9 w-full rounded-md border border-zinc-200 px-3 text-[13px] text-zinc-900 shadow-sm"
          />
        </label>

        <div className="flex items-center justify-end gap-2 border-t border-zinc-100 pt-4">
          <a
            href="/memories"
            className="h-8 rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-[13px] font-medium text-zinc-600 shadow-sm hover:bg-zinc-50"
          >
            Cancel
          </a>
          <button
            type="submit"
            className="h-8 rounded-md border border-zinc-900 bg-zinc-900 px-3 text-[13px] font-medium text-white shadow-sm hover:bg-zinc-800"
          >
            Save memory
          </button>
        </div>
      </form>
    </div>
  );
}
