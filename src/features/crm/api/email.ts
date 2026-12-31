import type { Database } from '@/lib/database.types'
import { jsonObject } from '@/lib/json'
import { supabase } from '@/lib/supabase'
import type { CrmEmailMessage } from '@/lib/types'
import { requireId, type ViewRow, type ProjectedRow, count, firstRow, rel, fetchRows, isMissingApiObject, optionalRelId, guardWrite } from './client'

// A message's routing stage is the first level (company -> department ->
// program) it is still missing; 'all' lists every message.
export type EmailStage = 'needs_company' | 'needs_department' | 'needs_program' | 'routed' | 'skipped'
export type EmailStageCounts = Record<EmailStage | 'all', number>

export const toEmail = (r: ProjectedRow<ViewRow<'crm_email_routing_queue'>>): CrmEmailMessage => ({
  id: requireId(r.id),
  subject: r.subject ?? null,
  sender: r.sender ?? null,
  recipients: r.recipients ?? null,
  received_at: r.received_at ?? null,
  routing_status: r.routing_status ?? null,
  routing_method: r.routing_method ?? null,
  body_preview: r.body_preview ?? null,
  retailer: rel(r.company_id, r.company_name, { display_name: null, domain: null }),
  department: rel(r.department_id, r.department_name),
  opportunity: rel(r.opportunity_id, r.opportunity_name, { stage: r.opportunity_stage ?? null }),
})

export async function fetchEmailMessages(limit = -1): Promise<CrmEmailMessage[]> {
  const rowLimit = limit >= 0 ? limit : 500
  const { data, error } = await supabase.schema("api").rpc('crm_email_routing_recent', { p_limit: rowLimit })
  if (!error) return (data ?? []).map(toEmail)
  if (!isMissingApiObject(error)) throw error

  const rows = await fetchRows('crm_email_routing_queue', [{ col: 'received_at', asc: false }], rowLimit)
  return rows.map(toEmail)
}

// Full-history stage counts (shared-db api.crm_email_routing_stage_counts).
export async function fetchEmailStageCounts(): Promise<EmailStageCounts> {
  const { data, error } = await supabase.schema('api').rpc('crm_email_routing_stage_counts')
  if (error) throw error
  const row = firstRow(data)
  return {
    needs_company: Number(row?.needs_company ?? 0),
    needs_department: Number(row?.needs_department ?? 0),
    needs_program: Number(row?.needs_program ?? 0),
    routed: Number(row?.routed ?? 0),
    skipped: Number(row?.skipped ?? 0),
    all: Number(row?.total ?? 0),
  }
}

// One page of a stage, newest first (shared-db api.crm_email_routing_stage_page;
// the server caps a page at 1000 rows).
export async function fetchEmailStagePage(stage: EmailStage | 'all', limit: number, offset: number): Promise<CrmEmailMessage[]> {
  const { data, error } = await supabase
    .schema('api')
    .rpc('crm_email_routing_stage_page', { p_stage: stage, p_limit: limit, p_offset: offset })
  if (error) throw error
  return (data ?? []).map(toEmail)
}

export async function fetchEmailById(id: string): Promise<CrmEmailMessage | null> {
  const { data, error } = await supabase.schema('api').from('crm_email_routing_queue').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  return data ? toEmail(data) : null
}

export async function updateEmailMessage(id: string, values: Partial<CrmEmailMessage>) {
  const query = supabase.schema('crm').from('email_message').update({
    id: values.id,
    subject: values.subject,
    sender: values.sender,
    recipients: values.recipients,
    received_at: values.received_at,
    routing_status: values.routing_status,
    routing_method: values.routing_method,
    body_preview: values.body_preview,
    company_id: optionalRelId(values.retailer),
    department_id: optionalRelId(values.department),
    opportunity_id: optionalRelId(values.opportunity),
  }).eq('id', id).select('id')
  await guardWrite('email_message', 'updated', query)
}

// One record's own email history + real count (shared-db api.crm_emails_for_page
// and api.crm_emails_for_count, migration 20261223010105) — the drawers' scoped
// replacement for filtering the company-wide 500-row feed (#40). Exactly one of
// companyId / sender / opportunityId must be given: the RPCs reject an
// unfiltered call, and so does the client before a request is built. The sender
// filter is the bare stored address (what the worker writes to email_message.sender).
export interface EmailsForFilter {
  companyId?: string
  sender?: string
  opportunityId?: string
}

export interface EmailsForResult {
  rows: CrmEmailMessage[]
  total: number
}

function emailsForArgs(filter: EmailsForFilter): Database['api']['Functions']['crm_emails_for_count']['Args'] {
  const provided = [filter.companyId, filter.sender, filter.opportunityId].filter((v) => v != null && v !== '').length
  if (provided !== 1) throw new Error('emailsFor: exactly one of companyId, sender, opportunityId is required')
  return {
    p_company_id: filter.companyId || undefined,
    p_sender: filter.sender || undefined,
    p_opportunity_id: filter.opportunityId || undefined,
  }
}

export async function fetchEmailsFor(filter: EmailsForFilter, limit: number, offset = 0): Promise<EmailsForResult> {
  const args = emailsForArgs(filter)
  const [page, counted] = await Promise.all([
    supabase.schema('api').rpc('crm_emails_for_page', { ...args, p_limit: limit, p_offset: offset }),
    supabase.schema('api').rpc('crm_emails_for_count', args),
  ])
  if (page.error) throw page.error
  if (counted.error) throw counted.error
  // bigint counts can arrive as strings; count() normalizes once.
  return { rows: (page.data ?? []).map(toEmail), total: count(counted.data) }
}

// Files one message under a department together with its sender's other messages
// for that customer that still need one: all or none (issue #104).
export async function routeSenderBacklog(messageId: string, departmentId: string): Promise<{ message: number; others: number }> {
  const { data, error } = await supabase
    .schema('api')
    .rpc('crm_route_sender_backlog', { p_message_id: messageId, p_department_id: departmentId })
  if (error) throw error
  const routed = jsonObject(data)
  return { message: count(routed.message), others: count(routed.others) }
}
