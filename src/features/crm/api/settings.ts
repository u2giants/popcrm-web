import { supabase } from '@/lib/supabase'
import type { CrmAiModelConfig, CrmIgnoreRule } from '@/lib/types'
import { requireId, type ViewRow, type ProjectedRow, escapeLike, fetchRows, insertReturning, guardWrite } from './client'

const toAiConfig = (r: ViewRow<'crm_ai_model_config_list'>): CrmAiModelConfig => ({
  id: requireId(r.id),
  name: r.name ?? null,
  email_routing_model: r.email_routing_model ?? null,
  fireflies_routing_model: r.fireflies_routing_model ?? null,
  transcript_split_model: r.transcript_split_model ?? null,
  opportunity_summary_model: r.opportunity_summary_model ?? null,
})

const toIgnoreRule = (r: ProjectedRow<ViewRow<'crm_ignore_rule_list'>>): CrmIgnoreRule => ({
  id: requireId(r.id),
  name: r.name ?? null,
  pattern: r.pattern ?? null,
  match_type: r.match_type ?? null,
  emails_skipped: r.emails_skipped ?? null,
  rule_type: null,
})

export async function fetchIgnoreRules(): Promise<CrmIgnoreRule[]> {
  const rows = await fetchRows('crm_ignore_rule_list', [{ col: 'name' }], -1)
  return rows.map(toIgnoreRule)
}

export async function createIgnoreRule(values: Partial<CrmIgnoreRule>) {
  const { pattern, rule_type, emails_skipped, ...rest } = values
  if (pattern == null) throw new Error('An ignore rule needs a pattern.')
  const payload = { ...rest, pattern, rule_type: rule_type ?? undefined, emails_skipped: emails_skipped ?? undefined }
  const query = supabase.schema('crm').from('ignore_rule').insert(payload).select('id').single()
  return insertReturning(query, async (id) => {
    const { data, error } = await supabase.schema('api').from('crm_ignore_rule_list').select('*').eq('id', id).maybeSingle()
    if (error) throw error
    return { ...toIgnoreRule(data ?? { ...payload, id }), rule_type: rule_type ?? null }
  })
}

// Deleting a rule stops future skipping only; emails it already skipped stay
// skipped (issue #53 OPEN decision, default no).
export async function deleteIgnoreRule(id: string) {
  const query = supabase.schema('crm').from('ignore_rule').delete().eq('id', id).select('id')
  await guardWrite('ignore_rule', 'deleted', query)
}

// Preview count for the ignore-rule confirm (issue #53): how many stored
// email messages a CONTAINS subject pattern would match right now. The worker
// matches case-insensitively, so an ilike head count on the raw stored
// subject mirrors it closely enough for a human preview.
export async function countEmailsMatchingSubject(pattern: string): Promise<number> {
  const { count, error } = await supabase
    .schema('api')
    .from('crm_email_routing_queue')
    .select('id', { count: 'exact', head: true })
    .ilike('subject', `%${escapeLike(pattern)}%`)
  if (error) throw error
  return count ?? 0
}

export async function fetchAiModelConfigs(): Promise<CrmAiModelConfig[]> {
  const rows = await fetchRows('crm_ai_model_config_list', [{ col: 'name' }], -1)
  return rows.map(toAiConfig)
}

export async function updateAiModelConfig(id: string, values: Partial<CrmAiModelConfig>) {
  const { name, email_routing_model, fireflies_routing_model, transcript_split_model, opportunity_summary_model } = values
  const query = supabase.schema('crm').from('ai_model_config')
    .update({ name, email_routing_model, fireflies_routing_model, transcript_split_model, opportunity_summary_model })
    .eq('id', id).select('id')
  await guardWrite('ai_model_config', 'updated', query)
}
