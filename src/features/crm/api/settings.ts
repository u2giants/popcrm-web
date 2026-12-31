import { supabase } from '@/lib/supabase'
import type { CrmAiModelConfig, CrmIgnoreRule } from '@/lib/types'
import { escapeLike, type Row, fetchRows, insertReturning, updateRow, deleteRow } from './client'

const toAiConfig = (r: Row): CrmAiModelConfig => ({
  id: r.id as string,
  name: (r.name ?? null) as string | null,
  email_routing_model: (r.email_routing_model ?? null) as string | null,
  fireflies_routing_model: (r.fireflies_routing_model ?? null) as string | null,
  transcript_split_model: (r.transcript_split_model ?? null) as string | null,
  opportunity_summary_model: (r.opportunity_summary_model ?? null) as string | null,
})

const toIgnoreRule = (r: Row): CrmIgnoreRule => ({
  id: r.id as string,
  name: (r.name ?? null) as string | null,
  pattern: (r.pattern ?? null) as string | null,
  match_type: (r.match_type ?? null) as string | null,
  emails_skipped: (r.emails_skipped ?? null) as number | null,
  rule_type: (r.rule_type ?? null) as string | null,
})

export async function fetchIgnoreRules(): Promise<CrmIgnoreRule[]> {
  const rows = await fetchRows('crm_ignore_rule_list', [{ col: 'name' }], -1)
  return rows.map(toIgnoreRule)
}

export async function createIgnoreRule(values: Partial<CrmIgnoreRule>) {
  return insertReturning('ignore_rule', { ...(values as Row) }, 'crm_ignore_rule_list', toIgnoreRule)
}

// Deleting a rule stops future skipping only; emails it already skipped stay
// skipped (issue #53 OPEN decision, default no).
export async function deleteIgnoreRule(id: string) {
  await deleteRow('ignore_rule', id)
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
  await updateRow('ai_model_config', id, { ...(values as Row) })
}
