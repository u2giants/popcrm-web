import type { CrmLicensorApprovalThread } from '@/lib/types'
import { type Row, rel, fetchRows, mapValues, updateRow } from './client'

const toApproval = (r: Row): CrmLicensorApprovalThread => ({
  id: r.id as string,
  name: (r.name ?? null) as string | null,
  property_name: (r.property_name ?? null) as string | null,
  stage: (r.stage ?? null) as string | null,
  submitted_date: (r.submitted_date ?? null) as string | null,
  response_date: (r.response_date ?? null) as string | null,
  due_date: (r.due_date ?? null) as string | null,
  licensor_comments: (r.licensor_comments ?? null) as string | null,
  opportunity: rel(r.opportunity_id, r.opportunity_name, { stage: r.opportunity_stage ?? null }),
}) as unknown as CrmLicensorApprovalThread

const APPROVAL_MAP = { opportunity: 'opportunity_id' }
const APPROVAL_RELS = ['opportunity']

export async function fetchApprovalThreads(limit = -1): Promise<CrmLicensorApprovalThread[]> {
  const rows = await fetchRows('crm_approval_queue', [{ col: 'stage' }, { col: 'submitted_date', asc: false }], limit)
  return rows.map(toApproval)
}

export async function updateApprovalThread(id: string, values: Partial<CrmLicensorApprovalThread>) {
  await updateRow('licensor_approval_thread', id, mapValues(values as Row, APPROVAL_MAP, APPROVAL_RELS))
}
