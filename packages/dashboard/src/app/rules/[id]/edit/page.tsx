import { notFound, redirect } from 'next/navigation';
import { getSupabase } from '@/lib/supabase';
import type { TraceRule } from '@/lib/types';
import { RuleForm } from '../../rule-form';
import { cleanString, optionalString, splitList } from '../../form-utils';

async function updateRule(formData: FormData) {
  'use server';

  const id = cleanString(formData.get('id'));
  const title = cleanString(formData.get('title'));
  const statement = cleanString(formData.get('statement'));
  if (!id || !title || !statement) {
    throw new Error('Rule id, title, and statement are required.');
  }

  const { error } = await getSupabase()
    .from('trace_rules')
    .update({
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
      active: formData.get('active') === 'on',
      updated_at: new Date().toISOString(),
    })
    .eq('id', id);

  if (error) {
    throw new Error(`Failed to update rule: ${error.message}`);
  }

  redirect('/rules');
}

async function getRule(id: string): Promise<TraceRule | null> {
  const { data, error } = await getSupabase()
    .from('trace_rules')
    .select('*')
    .eq('id', id)
    .single();

  if (error) return null;
  return data as TraceRule;
}

export default async function EditRulePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const rule = await getRule(id);
  if (!rule) notFound();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-zinc-900">Edit Rule</h2>
        <p className="mt-1 font-mono text-[12px] text-zinc-400">{rule.id}</p>
      </div>
      <RuleForm action={updateRule} rule={rule} submitLabel="Update rule" />
    </div>
  );
}
