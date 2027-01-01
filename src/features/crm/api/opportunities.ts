import { supabase } from '@/lib/supabase'
import type { CrmOpportunity } from '@/lib/types'
import { buildCrmWorkerUrl } from '@/lib/workerUrl'
import { requireId, type ViewRow, type ProjectedRow, rel, fetchRows, arg, optionalRelId, guardWrite } from './client'

export const toOpportunity = (r: ProjectedRow<ViewRow<'crm_opportunity_list'>>): CrmOpportunity => ({
  id: requireId(r.id),
  name: r.name ?? null,
  amount: r.amount ?? null,
  close_date: r.close_date ?? null,
  stage: r.stage ?? null,
  program_type: r.program_type ?? null,
  season_year: r.season_year ?? null,
  division: r.division ?? null,
  production_po_number: r.production_po_number ?? null,
  sales_order_number: r.sales_order_number ?? null,
  hard_delivery_date: r.hard_delivery_date ?? null,
  ai_summary: r.ai_summary ?? null,
  ai_state: r.ai_state ?? null,
  customer: rel(r.company_id, r.company_name, { display_name: null, customer_status: r.company_customer_status ?? null, domain: null }),
  contact: rel(r.contact_id, r.contact_name, { email: r.contact_email ?? null }),
  department: rel(r.department_id, r.department_name),
  factory: rel(r.factory_id, r.factory_name, { display_name: null, status: null }),
  project: r.project_id ? { id: r.project_id, title: r.project_title ?? null } : null,
})

export async function fetchOpportunities(limit = -1): Promise<CrmOpportunity[]> {
  const rows = await fetchRows('crm_opportunity_list', [{ col: 'stage' }, { col: 'name' }], limit)
  return rows.map(toOpportunity)
}

export async function setOpportunityStage(id: string, stage: string) {
  const { error } = await supabase.schema('api').rpc('crm_set_opportunity_stage', {
    p_opportunity_id: id,
    p_stage: stage,
  })
  if (error) throw error
}

export async function updateOpportunity(id: string, values: Partial<CrmOpportunity>) {
  if (values.name === null) throw new Error('A program needs a name.')
  const amount = typeof values.amount === 'string' ? Number(values.amount) : values.amount
  if (typeof amount === 'number' && (!Number.isFinite(amount) || values.amount === '')) {
    throw new Error('The program amount must be a number.')
  }
  const query = supabase.schema('crm').from('opportunity').update({
    id: values.id,
    name: values.name,
    close_date: values.close_date,
    stage: values.stage,
    program_type: values.program_type,
    season_year: values.season_year,
    division: values.division,
    production_po_number: values.production_po_number,
    sales_order_number: values.sales_order_number,
    hard_delivery_date: values.hard_delivery_date,
    ai_summary: values.ai_summary,
    ai_state: values.ai_state,
    estimated_value: amount,
    company_id: optionalRelId(values.customer),
    contact_id: optionalRelId(values.contact),
    department_id: optionalRelId(values.department),
    factory_id: optionalRelId(values.factory),
    project_id: optionalRelId(values.project),
  }).eq('id', id).select('id')
  await guardWrite('opportunity', 'updated', query)
}

/**
 * Creates a program (crm.opportunity) through api.crm_create_opportunity, which
 * enforces CRM write roles, requires an existing non-archived customer, and
 * reads back through the list view so the caller gets the joined shape.
 */
export async function createOpportunity(values: {
  name: string
  company_id: string
  contact_id?: string | null
  department_id?: string | null
  stage?: string | null
  amount?: string | number | null
  close_date?: string | null
}): Promise<CrmOpportunity> {
  const amount = values.amount === '' || values.amount === null || values.amount === undefined ? null : Number(values.amount)
  const { data, error } = await supabase.schema('api').rpc('crm_create_opportunity', {
    p_name: values.name,
    p_company_id: values.company_id,
    p_contact_id: arg(values.contact_id),
    p_department_id: arg(values.department_id),
    p_stage: arg(values.stage),
    p_estimated_value: amount === null || Number.isNaN(amount) ? undefined : amount,
    p_close_date: arg(values.close_date),
  })
  if (error) throw error
  const id = requireId(data?.id)
  const back = await supabase.schema('api').from('crm_opportunity_list').select('*').eq('id', id).maybeSingle()
  if (back.error) throw back.error
  return toOpportunity(back.data ?? { id })
}

/**
 * Hides a program from CRM lists (crm.opportunity.status='archived'). The RPC
 * is idempotent; restoring is a database action.
 */
export async function archiveOpportunity(id: string) {
  const { error } = await supabase.schema('api').rpc('crm_archive_opportunity', { p_opportunity_id: id })
  if (error) throw error
}

export async function askOpportunityAi(id: string, question: string): Promise<string> {
  const { data: sessionData } = await supabase.auth.getSession()
  const token = sessionData.session?.access_token
  // A hung backend must not spin the Ask-AI box forever: abort after 60 s and
  // say it timed out (#58).
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 60_000)
  let res: Response
  try {
    res = await fetch(buildCrmWorkerUrl('/s/opportunity-chat'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ opportunityId: id, question }),
      signal: controller.signal,
    })
  } catch (error) {
    if (controller.signal.aborted) throw new Error('The AI answer took too long; try again.', { cause: error })
    throw error
  } finally {
    clearTimeout(timeout)
  }
  if (!res.ok) throw new Error(`AI request failed: ${res.status}`)
  const json = (await res.json()) as { answer?: string }
  return json.answer || ''
}
