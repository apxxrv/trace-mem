import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { getSupabase } from '@/lib/supabase';
import { RuleForm } from '../rule-form';
import { cleanString, optionalString, splitList } from '../form-utils';

async function createRule(formData: FormData) {
  'use server';

  const now = new Date().toISOString();
  const title = cleanString(formData.get('title'));
  const statement = cleanString(formData.get('statement'));
  if (!title || !statement) {
    throw new Error('Rule title and statement are required.');
  }

  const { error } = await getSupabase().from('trace_rules').insert({
    id: `rule_${randomUUID().slice(0, 8)}`,
    memory_id: null,
    title,
    statement,
    category: cleanString(formData.get('category'), 'correctness'),
    severity: cleanString(formData.get('severity'), 'warn'),
    scope_globs: splitList(formData.get('scope_globs')),
    check_type: cleanString(formData.get('check_type'), 'semantic'),
    deterministic_pattern: optionalString(formData.get('deterministic_pattern')),
    good_example: cleanString(formData.get('good_example')),
    bad_example: cleanString(formData.get('bad_example')),
    project: cleanString(formData.get('project'), 'default'),
    team: cleanString(formData.get('team'), 'default'),
    owner: cleanString(formData.get('owner'), 'dashboard'),
    rank_score: Date.now() / 1000,
    active: formData.get('active') === 'on',
    created_at: now,
    updated_at: now,
  });

  if (error) {
    throw new Error(`Failed to create rule: ${error.message}`);
  }

  redirect('/rules');
}

export default function NewRulePage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-zinc-900">New Rule</h2>
        <p className="mt-1 text-[13px] text-zinc-500">
          Add an executable guardrail or scoped project rule to Trace.
        </p>
      </div>
      <RuleForm action={createRule} submitLabel="Save rule" />
    </div>
  );
}
