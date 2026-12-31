import { supabase } from '@/lib/supabase'
import type { CrmLicensorApprovalThread } from '@/lib/types'
import { requireId, type ViewRow, rel, fetchRows, optionalRelId, guardWrite } from './client'

const toApproval = (r: ViewRow<'crm_approval_queue'>): CrmLicensorApprovalThread => ({
  id: requireId(r.id),
  name: r.name ?? null,
  property_name: r.property_name ?? null,
  stage: r.stage ?? null,
  submitted_date: r.submitted_date ?? null,
  response_date: r.response_date ?? null,
  due_date: r.due_date ?? null,
  licensor_comments: r.licensor_comments ?? null,
  opportunity: rel(r.opportunity_id, r.opportunity_name, { stage: r.opportunity_stage ?? null }),
})

export async function fetchApprovalThreads(limit = -1): Promise<CrmLicensorApprovalThread[]> {
  const rows = await fetchRows('crm_approval_queue', [{ col: 'stage' }, { col: 'submitted_date', asc: false }], limit)
  return rows.map(toApproval)
}

export async function updateApprovalThread(id: string, values: Partial<CrmLicensorApprovalThread>) {
  const query = supabase.schema('crm').from('licensor_approval_thread').update({
    id: values.id,
    name: values.name,
    property_name: values.property_name,
    stage: values.stage,
    submitted_date: values.submitted_date,
    response_date: values.response_date,
    due_date: values.due_date,
    licensor_comments: values.licensor_comments,
    opportunity_id: optionalRelId(values.opportunity),
  }).eq('id', id).select('id')
  await guardWrite('licensor_approval_thread', 'updated', query)
}
