import type { CrmContact } from '@/features/crm/contact'
import { CUSTOMER_STATUSES } from './buyerEligibility'
import { isDomainShape } from './domainSuggestion'
import { LOGO_FILE_TYPE_MESSAGE, logoFileExtension } from './logoRules'
import { supabase } from '@/lib/supabase'
import type {
  AdminUserSummary,
  CrmAiModelConfig,
  CrmDepartment,
  CrmEmailMessage,
  CrmIgnoreRule,
  CrmIngestedDomain,
  CrmLicensorApprovalThread,
  CrmMeetingNote,
  CrmNote,
  CrmOpportunity,
  CrmTask,
  Retailer,
} from '@/lib/types'
import { failedSearchGroups, rowsOrReport } from './searchResults'

// ---------------------------------------------------------------------------
// CRM data access over the shared Supabase backend (see u2giants/shared-db).
//
//   • Reads go through the browser-safe `api.crm_*` views (security_invoker,
//     RLS-enforced, no raw email bodies / transcripts / ingest payloads).
//   • crm.* operational writes go directly to the `crm` schema tables (baseline
//     crm_write RLS lets sales/licensing/admin write them).
//   • Canonical company/contact (customer/contact) writes go through the guarded
//     api.crm_update_customer / api.crm_update_contact RPCs.
//
// View rows are flat (company_id + company_name, ...); adapters below rebuild the
// nested {id, name} shapes the existing UI/types expect, so pages stay unchanged.
// Curated customers come from api.crm_customer_list. Email-domain triage
// comes from api.crm_ingested_domain_list and is promoted into customers only
// after human review — see fetchRetailers/fetchIngestedDomains.
// ---------------------------------------------------------------------------



type Row = Record<string, unknown>
type Order = { col: string; asc?: boolean }
export type CustomerSegment = 'active' | 'dismissed' | 'all'
export type CustomerSegmentCounts = Record<CustomerSegment, number> & { triage: number }
export type ContactSegment = 'customer' | 'department' | 'triage' | 'all'
export type ContactSegmentCounts = Record<ContactSegment, number>
// A message's routing stage is the first level (company -> department ->
// program) it is still missing; 'all' lists every message.
export type EmailStage = 'needs_company' | 'needs_department' | 'needs_program' | 'routed' | 'skipped'
export type EmailStageCounts = Record<EmailStage | 'all', number>
export interface CrmSearchResults {
  customers: Retailer[]
  contacts: CrmContact[]
  opportunities: CrmOpportunity[]
  emails: CrmEmailMessage[]
  /** Groups whose query failed; the palette reports them instead of showing "no matches" (#58). */
  failedGroups: string[]
}

// Helpers with dynamic table/view/function names below use the untyped
// surface; every statically named call goes through the typed client.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const anyDb = supabase as any

// Admin-only user directory (all active profiles + role types) for the
// impersonation picker. Backed by api.crm_admin_user_list(), which hard-gates
// on the administrator role; a non-admin caller gets an insufficient_privilege
// error rather than data.
export async function fetchAdminUserList(): Promise<AdminUserSummary[]> {
  const { data, error } = await supabase.schema('api').rpc('crm_admin_user_list')
  if (error) throw error
  const rows: Row[] = Array.isArray(data) ? (data as unknown as Row[]) : []
  return rows.map((r): AdminUserSummary => ({
    id: r.id as string,
    email: (r.email ?? null) as string | null,
    display_name: (r.display_name ?? null) as string | null,
    avatar_url: (r.avatar_url ?? null) as string | null,
    status: (r.status ?? null) as string | null,
    roles: Array.isArray(r.roles) ? (r.roles as string[]) : [],
    apps: Array.isArray(r.apps) ? (r.apps as string[]) : [],
    crm_access: Boolean(r.crm_access),
  }))
}

// Build a nested relation object ({id, name, ...extra}) or null when no id.
function rel(id: unknown, name: unknown, extra: Row = {}): Row | null {
  return id ? { id: id as string, name: (name ?? null) as string | null, ...extra } : null
}

// A relation value from the UI may arrive as an id string, a nested object, or null.
function relId(value: unknown): string | null {
  if (!value) return null
  if (typeof value === 'string') return value
  if (typeof value === 'object' && 'id' in (value as Row)) return ((value as Row).id as string) ?? null
  return null
}

// Stable pagination (issue #43): Postgres returns rows in any order unless the
// query pins one, so .range() pages can silently skip or repeat records. Every
// paged read appends `id` ascending as the final order key — here, inside the
// shared helpers, so callers cannot forget. Views read through these helpers
// must therefore expose an `id` column (see src/lib/database.types.ts).
function withIdTiebreaker(order: Order[]): Order[] {
  return order.some((o) => o.col === 'id') ? order : [...order, { col: 'id' }]
}

// Page through an API view to preserve the old fetch-all behavior.
async function fetchAllRows(view: string, order: Order[] = []): Promise<Row[]> {
  const PAGE = 1000
  const out: Row[] = []
  let from = 0
  for (;;) {
    let q = anyDb.schema("api").from(view).select('*').range(from, from + PAGE - 1)
    for (const o of withIdTiebreaker(order)) q = q.order(o.col, { ascending: o.asc ?? true, nullsFirst: false })
    const { data, error } = await q
    if (error) throw error
    const rows = (data ?? []) as Row[]
    out.push(...rows)
    if (rows.length < PAGE) break
    from += PAGE
  }
  return out
}

// Same explicit paging as fetchAllRows, but for a narrowed column list.
// PostgREST enforces a server-side row ceiling (db-max-rows): a select with no
// range silently returns only the first page, so an unbounded read MUST page.
async function fetchAllColumns(view: string, columns: string, order: Order[] = []): Promise<Row[]> {
  const PAGE = 1000
  const out: Row[] = []
  let from = 0
  for (;;) {
    let q = anyDb.schema('api').from(view).select(columns).range(from, from + PAGE - 1)
    for (const o of withIdTiebreaker(order)) q = q.order(o.col, { ascending: o.asc ?? true, nullsFirst: false })
    const { data, error } = await q
    if (error) throw error
    const rows = (data ?? []) as Row[]
    out.push(...rows)
    if (rows.length < PAGE) break
    from += PAGE
  }
  return out
}

async function fetchRows(view: string, order: Order[] = [], limit?: number): Promise<Row[]> {
  if (limit === undefined || limit < 0) return fetchAllRows(view, order)
  let q = anyDb.schema("api").from(view).select('*').limit(limit)
  for (const o of order) q = q.order(o.col, { ascending: o.asc ?? true, nullsFirst: false })
  const { data, error } = await q
  if (error) throw error
  return (data ?? []) as Row[]
}

async function fetchRowsEq(view: string, column: string, value: string, order: Order[] = [], limit?: number): Promise<Row[]> {
  const PAGE = 1000
  const out: Row[] = []
  let from = 0
  for (;;) {
    const cappedEnd = limit !== undefined && limit >= 0 ? Math.min(from + PAGE - 1, limit - 1) : from + PAGE - 1
    let q = anyDb.schema("api").from(view).select('*').eq(column, value).range(from, cappedEnd)
    for (const o of withIdTiebreaker(order)) q = q.order(o.col, { ascending: o.asc ?? true, nullsFirst: false })
    const { data, error } = await q
    if (error) throw error
    const rows = (data ?? []) as Row[]
    out.push(...rows)
    if (rows.length < PAGE || (limit !== undefined && limit >= 0 && out.length >= limit)) break
    from += PAGE
  }
  return limit !== undefined && limit >= 0 ? out.slice(0, limit) : out
}

// "Feature not installed" detection, by explicit code only: 42P01 (undefined
// table), PGRST205 (table/view not in the schema cache), PGRST202 (function
// not found). Error *text* must never match (#58): an unrelated failure whose
// message happens to say "does not exist" used to read as "feature not
// installed", silently downgrading a real error into empty data.
function isMissingApiObject(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code
  return code === '42P01' || code === 'PGRST205' || code === 'PGRST202'
}

/** Makes LIKE wildcards in typed text match themselves. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`)
}

// PostgREST reads every * in a like pattern as a wildcard and has no escape
// for it, so a typed * is dropped.
function searchPattern(raw: string): string | null {
  const term = raw.replace(/\*/g, ' ').replace(/\s+/g, ' ').trim()
  return term ? `%${escapeLike(term)}%` : null
}

/** Quoted, so commas, dots and brackets in a pattern stay part of the text. */
function ilikeAny(columns: string[], ...patterns: string[]): string {
  return columns
    .flatMap((column) => patterns.map((p) => `${column}.ilike."${p.replace(/["\\]/g, (c) => `\\${c}`)}"`))
    .join(',')
}

function applyCustomerSegment(q: ReturnType<typeof anyDb.schema>, segment: CustomerSegment) {
  if (segment === 'active') return q.in('customer_status', CUSTOMER_STATUSES)
  if (segment === 'dismissed') return q.eq('customer_status', 'OTHER')
  return q
}

async function fetchCustomerSegmentRows(segment: CustomerSegment, limit = -1): Promise<Row[]> {
  const { data, error } = await anyDb
    .schema("api")
    .rpc('crm_customer_segment_list', { p_segment: segment, p_limit: limit })
  if (!error) return (data ?? []) as Row[]
  if (!isMissingApiObject(error)) throw error

  if (segment === 'all') return fetchRows('crm_customer_list', [{ col: 'name' }], limit)
  const PAGE = 1000
  const out: Row[] = []
  let from = 0
  for (;;) {
    const cappedEnd = limit >= 0 ? Math.min(from + PAGE - 1, limit - 1) : from + PAGE - 1
    const q = applyCustomerSegment(
      anyDb.schema("api").from('crm_customer_list').select('*').order('name').order('id').range(from, cappedEnd),
      segment,
    )
    const { data, error } = await q
    if (error) throw error
    const rows = (data ?? []) as Row[]
    out.push(...rows)
    if (rows.length < PAGE || (limit >= 0 && out.length >= limit)) break
    from += PAGE
  }
  return limit >= 0 ? out.slice(0, limit) : out
}

async function countCustomerSegment(segment: CustomerSegment): Promise<number> {
  const q = applyCustomerSegment(
    anyDb.schema("api").from('crm_customer_list').select('*', { count: 'exact', head: true }),
    segment,
  )
  const { count, error } = await q
  if (error) throw error
  return count ?? 0
}

// Rename UI keys to columns (handles relation id coercion); drop undefined.
function mapValues(values: Row, map: Record<string, string>, relations: string[]): Row {
  const out: Row = {}
  for (const [key, raw] of Object.entries(values)) {
    if (raw === undefined) continue
    const col = map[key] ?? key
    out[col] = relations.includes(key) ? relId(raw) : raw
  }
  return out
}

// RPC args are typed optional (string | undefined); coerce null/undefined out.
const arg = (x: unknown): string | undefined => (x === null || x === undefined ? undefined : (x as string))

async function insertReturning<T>(
  table: string,
  payload: Row,
  view: string,
  adapt: (r: Row) => T,
): Promise<T> {
  const { data, error } = await anyDb.schema("crm").from(table).insert(payload).select("id").single()
  if (error) throw error
  const id = data.id as string
  const back = await anyDb.schema("api").from(view).select("*").eq("id", id).maybeSingle()
  if (back.error) throw back.error
  return adapt((back.data ?? { id, ...payload }) as Row)
}

async function updateRow(table: string, id: string, payload: Row): Promise<void> {
  // Ask for the updated row back: an RLS policy that blocks the writer makes
  // the PATCH touch zero rows and still return success, which would let the
  // UI report a save that never happened (seen 2026-11-05 with a role-less
  // user editing email routing). An empty result is surfaced as an error.
  const { data, error } = await anyDb.schema("crm").from(table).update(payload).eq("id", id).select("id")
  if (error) throw error
  if (!data || data.length === 0) throw new Error(`No rows were updated in ${table} — your account may lack write permission for it.`)
}

async function deleteRow(table: string, id: string): Promise<void> {
  // Same guard as updateRow, for DELETE: an RLS policy that blocks the writer
  // makes the DELETE touch zero rows and still return success, which would let
  // the UI report a removal that never happened (issue #38). An empty result
  // is surfaced as an error. setContactDefunct(…, null) deliberately does not
  // use this: clearing a defunct row that no longer exists is a success.
  const { data, error } = await anyDb.schema("crm").from(table).delete().eq("id", id).select("id")
  if (error) throw error
  if (!data || data.length === 0) throw new Error(`No rows were deleted in ${table} — your account may lack write permission for it.`)
}

// ---------------------------------------------------------------------------
// Adapters: api view row -> existing UI type
// ---------------------------------------------------------------------------
const toOpportunity = (r: Row): CrmOpportunity => ({
  id: r.id as string,
  name: (r.name ?? null) as string | null,
  amount: (r.amount ?? null) as string | number | null,
  close_date: (r.close_date ?? null) as string | null,
  stage: (r.stage ?? null) as string | null,
  program_type: (r.program_type ?? null) as string | null,
  season_year: (r.season_year ?? null) as string | null,
  division: (r.division ?? null) as string | null,
  production_po_number: (r.production_po_number ?? null) as string | null,
  sales_order_number: (r.sales_order_number ?? null) as string | null,
  hard_delivery_date: (r.hard_delivery_date ?? null) as string | null,
  ai_summary: (r.ai_summary ?? null) as string | null,
  ai_state: (r.ai_state ?? null) as string | null,
  retailer: rel(r.company_id, r.company_name, { display_name: r.company_display_name ?? null, customer_status: r.company_customer_status ?? null, domain: r.company_domain ?? null }),
  contact: rel(r.contact_id, r.contact_name, { email: r.contact_email ?? null }),
  department: rel(r.department_id, r.department_name),
  factory: rel(r.factory_id, r.factory_name, { display_name: r.factory_display_name ?? null, status: r.factory_status ?? null }),
  project: r.project_id ? { id: r.project_id as string, title: (r.project_title ?? null) as string | null } : null,
}) as unknown as CrmOpportunity

const toRetailer = (r: Row): Retailer => ({
  id: r.id as string,
  name: (r.name ?? null) as unknown as string,
  display_name: (r.display_name ?? null) as string | null,
  status: (r.status ?? null) as string | null,
  domain: (r.domain ?? null) as string | null,
  logo_url: (r.logo_url ?? null) as string | null,
  customer_status: (r.customer_status ?? null) as string | null,
  chain_type: (r.chain_type ?? null) as string | null,
  routing_aliases: (r.routing_aliases ?? null) as string | null,
  is_potential: (r.is_potential ?? null) as boolean | null,
})

const toIngestedDomain = (r: Row): CrmIngestedDomain => ({
  id: r.id as string,
  domain: (r.domain ?? '') as string,
  display_name: (r.display_name ?? null) as string | null,
  status: (r.status ?? null) as string | null,
  email_count: (r.email_count ?? null) as number | null,
  first_seen_at: (r.first_seen_at ?? null) as string | null,
  last_seen_at: (r.last_seen_at ?? null) as string | null,
  last_sender: (r.last_sender ?? null) as string | null,
  sample_subject: (r.sample_subject ?? null) as string | null,
  updated_at: (r.updated_at ?? null) as string | null,
  customer_id: (r.customer_id ?? null) as string | null,
  customer_name: (r.customer_name ?? null) as string | null,
})

const toContact = (r: Row): CrmContact => ({
  id: r.id as string,
  name: (r.name ?? null) as unknown as string,
  first_name: (r.first_name ?? null) as string | null,
  last_name: (r.last_name ?? null) as string | null,
  email: (r.email ?? null) as string | null,
  phone: (r.phone ?? null) as string | null,
  job_title: (r.job_title ?? null) as string | null,
  scope: (r.scope ?? null) as string | null,
  retailer: rel(r.company_id, r.company_name, { display_name: r.company_display_name ?? null, customer_status: r.company_customer_status ?? null, domain: r.company_domain ?? null }),
  department: rel(r.department_id, r.department_name),
}) as unknown as CrmContact

const toDepartment = (r: Row): CrmDepartment => ({
  id: r.id as string,
  name: (r.name ?? null) as unknown as string,
  category: (r.category ?? null) as string | null,
  division: (r.division ?? null) as string | null,
  active: (r.active ?? null) as boolean | null,
  retailer: rel(r.company_id, r.company_name, { display_name: r.company_display_name ?? null, domain: r.company_domain ?? null }),
  primary_buyer: rel(r.primary_contact_id, r.primary_contact_name, { email: r.primary_contact_email ?? null }),
}) as unknown as CrmDepartment

const toEmail = (r: Row): CrmEmailMessage => ({
  id: r.id as string,
  subject: (r.subject ?? null) as string | null,
  sender: (r.sender ?? null) as string | null,
  recipients: (r.recipients ?? null) as string | null,
  received_at: (r.received_at ?? null) as string | null,
  routing_status: (r.routing_status ?? null) as string | null,
  routing_method: (r.routing_method ?? null) as string | null,
  body_preview: (r.body_preview ?? null) as string | null,
  retailer: rel(r.company_id, r.company_name, { display_name: r.company_display_name ?? null, domain: r.company_domain ?? null }),
  department: rel(r.department_id, r.department_name),
  opportunity: rel(r.opportunity_id, r.opportunity_name, { stage: r.opportunity_stage ?? null }),
}) as unknown as CrmEmailMessage

const toMeeting = (r: Row): CrmMeetingNote => ({
  id: r.id as string,
  name: (r.name ?? null) as string | null,
  date: (r.date ?? null) as string | null,
  participants: (r.participants ?? null) as string | null,
  summary: (r.summary ?? null) as string | null,
  action_items: (r.action_items ?? null) as string | null,
  source: (r.source ?? null) as string | null,
  fireflies_transcript_id: (r.fireflies_transcript_id ?? null) as string | null,
  retailer: rel(r.company_id, r.company_name, { display_name: r.company_display_name ?? null, customer_status: r.company_customer_status ?? null, domain: r.company_domain ?? null }),
  department: rel(r.department_id, r.department_name),
  contact: rel(r.contact_id, r.contact_name, { email: r.contact_email ?? null }),
}) as unknown as CrmMeetingNote

const toNote = (r: Row): CrmNote => ({
  id: r.id as string,
  title: (r.title ?? null) as string | null,
  body: (r.body ?? null) as string | null,
  action_items: (r.action_items ?? null) as string | null,
  source: (r.source ?? null) as string | null,
  fireflies_transcript_id: (r.fireflies_transcript_id ?? null) as string | null,
  retailer: rel(r.company_id, r.company_name, { display_name: r.company_display_name ?? null, domain: r.company_domain ?? null }),
  contact: rel(r.contact_id, r.contact_name, { email: r.contact_email ?? null }),
  opportunity: rel(r.opportunity_id, r.opportunity_name, { stage: r.opportunity_stage ?? null }),
  department: rel(r.department_id, r.department_name),
}) as unknown as CrmNote

const toTask = (r: Row): CrmTask => ({
  id: r.id as string,
  title: (r.title ?? null) as string | null,
  body: (r.body ?? null) as string | null,
  status: (r.status ?? null) as string | null,
  due_at: (r.due_at ?? null) as string | null,
  retailer: rel(r.company_id, r.company_name, { display_name: r.company_display_name ?? null, domain: r.company_domain ?? null }),
  contact: rel(r.contact_id, r.contact_name, { email: r.contact_email ?? null }),
  opportunity: rel(r.opportunity_id, r.opportunity_name, { stage: r.opportunity_stage ?? null }),
  department: rel(r.department_id, r.department_name),
  assignee: r.assignee_profile_id
    ? { id: r.assignee_profile_id as string, name: (r.assignee_name ?? null) as string | null, email: (r.assignee_email ?? null) as string | null }
    : null,
}) as unknown as CrmTask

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

// ---------------------------------------------------------------------------
// Opportunities
// ---------------------------------------------------------------------------
const OPP_MAP = { amount: 'estimated_value', retailer: 'company_id', contact: 'contact_id', department: 'department_id', factory: 'factory_id', project: 'project_id', owner: 'owner_profile_id' }
const OPP_RELS = ['retailer', 'contact', 'department', 'factory', 'project', 'owner']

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
  await updateRow('opportunity', id, mapValues(values as Row, OPP_MAP, OPP_RELS))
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
  const id = ((data ?? {}) as Row).id as string
  const back = await supabase.schema('api').from('crm_opportunity_list').select('*').eq('id', id).maybeSingle()
  if (back.error) throw back.error
  return toOpportunity((back.data ?? { id }) as Row)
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
    res = await fetch('https://crm-fireflies.designflow.app/s/opportunity-chat', {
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

// ---------------------------------------------------------------------------
// Customers / companies (curated customers vs full ingested registry)
// ---------------------------------------------------------------------------
export async function fetchRetailers(limit = -1): Promise<Retailer[]> {
  const rows = await fetchCustomerSegmentRows('active', limit)
  return rows.map(toRetailer)
}

/**
 * Picker-safe CRM customers: api.crm_customer_picker_list
 * (global active/potential AND CRM extension active). Use for every combobox /
 * assign UI. Do not use crm_customer_segment_list('all') for pickers — that
 * includes inactive hub rows and ignores CRM-local inactivation.
 */
export async function fetchCustomerPickerList(limit = -1): Promise<Retailer[]> {
  const columns = 'id,name,display_name,core_status,crm_status,updated_at'
  const order: Order[] = [{ col: 'display_name' }, { col: 'name' }]
  let data: Row[]
  if (limit >= 0) {
    let q = supabase.schema('api').from('crm_customer_picker_list').select(columns).limit(limit)
    for (const o of order) q = q.order(o.col, { ascending: true, nullsFirst: false })
    const res = await q
    if (res.error) throw res.error
    data = (res.data ?? []) as Row[]
  } else {
    // Unbounded: page it. Every combobox on the app reads this feed, and a
    // silent server-side truncation would make customers simply disappear from
    // every picker while relation labels fell back to raw ids.
    data = await fetchAllColumns('crm_customer_picker_list', columns, order)
  }
  return data.map((r) => ({
    id: r.id as string,
    name: (r.name ?? '') as string,
    display_name: (r.display_name ?? null) as string | null,
    status: (r.core_status ?? null) as string | null,
    domain: null,
    logo_url: null,
    customer_status: null,
    chain_type: null,
    routing_aliases: null,
    is_potential: String(r.core_status ?? '').toLowerCase() === 'potential',
  }))
}

export async function fetchIngestedDomains(limit = -1): Promise<CrmIngestedDomain[]> {
  const PAGE = 1000
  const out: Row[] = []
  let from = 0
  for (;;) {
    const cappedEnd = limit >= 0 ? Math.min(from + PAGE - 1, limit - 1) : from + PAGE - 1
    const { data, error } = await supabase
      .schema('api')
      .from('crm_ingested_domain_list')
      .select('*')
      .order('last_seen_at', { ascending: false, nullsFirst: false })
      .order('id')
      .range(from, cappedEnd)
    if (error) throw error
    const rows = (data ?? []) as Row[]
    out.push(...rows)
    if (rows.length < PAGE || (limit >= 0 && out.length >= limit)) break
    from += PAGE
  }
  const rows = limit >= 0 ? out.slice(0, limit) : out
  return rows.map(toIngestedDomain)
}

/** Ingested email domains linked to one customer (read-only). */
export async function fetchCustomerIngestedDomains(customerId: string): Promise<CrmIngestedDomain[]> {
  const { data, error } = await supabase
    .schema('api')
    .from('crm_ingested_domain_list')
    .select('*')
    .eq('customer_id', customerId)
    .order('domain', { ascending: true })
  if (error) throw error
  return ((data ?? []) as Row[]).map(toIngestedDomain)
}

/**
 * Triage classification. Writes through api.crm_update_ingested_domain, which
 * enforces app.has_app_access('crm') and constrains the status — the browser
 * holds no grants on crm.ingested_domain and must not be given any. Status is
 * the only classifiable field; anything else in `values` is ignored on purpose.
 */
export async function updateIngestedDomain(id: string, values: Partial<CrmIngestedDomain>) {
  if (values.status === undefined) return
  const { error } = await supabase.schema('api').rpc('crm_update_ingested_domain', {
    p_ingested_domain_id: id,
    p_status: arg(values.status),
  })
  if (error) throw error
}

async function fetchIngestedDomainCount(): Promise<number> {
  const { count, error } = await supabase
    .schema('api')
    .from('crm_ingested_domain_list')
    .select('*', { count: 'exact', head: true })
  if (error) throw error
  return count ?? 0
}

export async function fetchCustomerSegment(segment: CustomerSegment, limit = -1): Promise<Retailer[]> {
  const rows = await fetchCustomerSegmentRows(segment, limit)
  return rows.map(toRetailer)
}

/** One customer, or null once it is removed from CRM: this view leaves archived customers out. */
export async function fetchCustomerById(id: string): Promise<Retailer | null> {
  const { data, error } = await supabase.schema('api').from('crm_customer_list').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  return data ? toRetailer(data as Row) : null
}

export async function fetchCustomerSegmentCounts(): Promise<CustomerSegmentCounts> {
  const { data, error } = await supabase.schema("api").rpc('crm_customer_segment_counts')
  if (!error) {
    const row = ((Array.isArray(data) ? data[0] : data) ?? {}) as Row
    return {
      active: Number(row.active ?? 0),
      triage: Number(row.triage ?? 0),
      dismissed: Number(row.dismissed ?? 0),
      all: Number(row.all ?? 0),
    }
  }
  if (!isMissingApiObject(error)) throw error

  const [active, triage, dismissed, all] = await Promise.all([
    countCustomerSegment('active'),
    fetchIngestedDomainCount(),
    countCustomerSegment('dismissed'),
    countCustomerSegment('all'),
  ])
  return { active, triage, dismissed, all }
}

/**
 * Per-customer contact and program counts in one aggregate call
 * (shared-db api.crm_customer_counts, migration 20261223010102) — the
 * CustomersPage count columns stop downloading every contact and every
 * program (#57). One row per non-archived customer, zeros included: a missing
 * key means the customer left the list, never a failed count. An error is
 * thrown so callers can show '—' instead of a false 0.
 */
export interface CustomerCounts {
  contactCount: number
  programCount: number
}

export type CustomerCountsMap = Map<string, CustomerCounts>

export async function fetchCustomerCounts(): Promise<CustomerCountsMap> {
  const rows = await overviewRows('crm_customer_counts')
  const out: CustomerCountsMap = new Map()
  for (const row of rows) {
    const id = row.customer_id as string | null
    if (!id) continue
    out.set(id, { contactCount: count(row.contact_count), programCount: count(row.program_count) })
  }
  return out
}

/**
 * Customer merge. The engine lives in the shared database
 * (api.db_data_admin_preview_customer_merge / api.db_data_admin_merge_customer):
 * it moves contacts, email, programs and ERP source references onto the
 * survivor, keeps the loser's name as an alias so old references still resolve,
 * and writes an audit row. Two gates apply, both outside this app: the caller
 * needs the administrator role plus explicit `admin` app access, and the
 * `merge_execute` feature gate must be enabled. Both surface as ordinary result
 * codes, not thrown errors, so the UI can explain them.
 */
export type CustomerMergePreview = {
  ok: boolean
  code?: string
  message?: string
  previewToken?: string
  survivorName?: string
  loserName?: string
  affectedCounts: Array<{ label: string; count: number }>
  movingAliases: string[]
  conflicts: Array<{ field: string; detail: string }>
}

function readMergeCounts(value: unknown): Array<{ label: string; count: number }> {
  if (!value || typeof value !== 'object') return []
  return Object.entries(value as Record<string, unknown>)
    .map(([label, count]) => ({ label, count: Number(count ?? 0) }))
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count)
}

export async function previewCustomerMerge(survivorId: string, loserId: string): Promise<CustomerMergePreview> {
  const { data, error } = await supabase.schema('api').rpc('db_data_admin_preview_customer_merge', {
    p_survivor_id: survivorId,
    p_loser_id: loserId,
  })
  if (error) {
    if (String(error.message || '').includes('not authorized')) {
      return { ok: false, code: 'not_authorized', affectedCounts: [], movingAliases: [], conflicts: [] }
    }
    throw error
  }
  const result = (data ?? {}) as Row
  const preview = (result.preview ?? {}) as Row
  const survivor = (preview.survivor ?? {}) as Row
  const loser = (preview.loser ?? {}) as Row
  return {
    ok: Boolean(result.success),
    code: (result.code as string) ?? undefined,
    message: (result.message as string) ?? undefined,
    previewToken: (result.preview_token as string) ?? undefined,
    survivorName: (survivor.display_name || survivor.name) as string | undefined,
    loserName: (loser.display_name || loser.name) as string | undefined,
    affectedCounts: readMergeCounts(preview.affected_counts),
    movingAliases: Array.isArray(preview.moving_aliases)
      ? (preview.moving_aliases as Row[]).map((a) => String(a.alias ?? '')).filter(Boolean)
      : [],
    conflicts: Array.isArray(preview.conflicts)
      ? (preview.conflicts as Row[]).map((c) => ({
          field: String(c.field ?? c.column ?? 'field'),
          detail: String(c.detail ?? c.message ?? JSON.stringify(c)),
        }))
      : [],
  }
}

export async function mergeCustomers(args: {
  survivorId: string
  loserId: string
  previewToken: string
  operationId: string
  reason: string
}): Promise<{ ok: boolean; code?: string; message?: string }> {
  const { data, error } = await supabase.schema('api').rpc('db_data_admin_merge_customer', {
    p_survivor_id: args.survivorId,
    p_loser_id: args.loserId,
    p_preview_token: args.previewToken,
    p_operation_id: args.operationId,
    p_reason: args.reason,
  })
  if (error) {
    if (String(error.message || '').includes('not authorized')) return { ok: false, code: 'not_authorized' }
    throw error
  }
  const result = (data ?? {}) as Row
  return { ok: Boolean(result.success), code: (result.code as string) ?? undefined, message: (result.message as string) ?? undefined }
}

/**
 * Hides a customer from CRM lists (crm.customer_ext.status='archived' — CRM's
 * own row, so PIM/DAM views that read core.customer are untouched). The RPC
 * refuses while the customer still has non-archived programs and says so.
 */
export async function archiveCustomer(id: string) {
  const { error } = await supabase.schema('api').rpc('crm_archive_customer', { p_customer_id: id })
  if (error) throw error
}

/**
 * Switches a potential customer on (offered in every app's customer picker) or
 * off. Any CRM user may do it (owner, 2026-12-20); the RPC refuses everything
 * that is not a potential customer.
 */
export async function setProspectEnabled(id: string, enabled: boolean): Promise<Retailer> {
  // Not in the generated types until the next shared-db sync.
  const { data, error } = await anyDb
    .schema('api')
    .rpc('crm_set_prospect_enabled', { p_customer_id: id, p_enabled: enabled })
  if (error) throw error
  return toRetailer((data ?? {}) as Row)
}

export async function updateRetailer(id: string, values: Partial<Retailer>) {
  const v = values as Row
  const { error } = await supabase.schema('api').rpc('crm_update_customer', {
    p_customer_id: id,
    p_name: arg(v.name),
    p_domain: arg(v.domain),
    p_customer_status: arg(v.customer_status),
    p_chain_type: arg(v.chain_type),
    p_routing_aliases: arg(v.routing_aliases),
    p_display_name: arg(v.display_name),
  })
  if (error) throw error
}

/**
 * Creates a customer for a classified email domain (Email Routing → Domains →
 * Create new). api.crm_create_customer enforces CRM access, refuses a domain a
 * customer already owns, and attaches existing contacts on the domain.
 */
export async function createCustomer(values: {
  name: string
  domain: string
  customer_status: string
  display_name: string | null
  chain_type: string | null
}): Promise<string> {
  const { data, error } = await supabase.schema('api').rpc('crm_create_customer', {
    p_name: values.name,
    p_domain: values.domain,
    p_customer_status: values.customer_status,
    p_display_name: arg(values.display_name),
    p_chain_type: arg(values.chain_type),
  })
  if (error) throw error
  return ((data ?? {}) as Row).id as string
}

/** Contacts whose email is on a domain or one of its subdomains. */
export async function fetchContactsByDomain(domain: string): Promise<CrmContact[]> {
  const d = domain.trim().toLowerCase()
  if (!isDomainShape(d)) throw new Error(`"${d}" is not a valid email domain`)
  const { data, error } = await supabase
    .schema('api')
    .from('crm_contact_list')
    .select('*')
    .or(ilikeAny(['email'], `%@${escapeLike(d)}`, `%.${escapeLike(d)}`))
    .order('email', { ascending: true })
    .limit(200)
  if (error) throw error
  return ((data ?? []) as Row[]).map(toContact)
}

export async function setRetailerLogo(id: string, logoUrl: string | null): Promise<void> {
  const { error } = await supabase.schema('api').rpc('crm_set_customer_logo', {
    p_customer_id: id,
    p_logo_url: arg(logoUrl),
  })
  if (error) throw error
}

export async function uploadRetailerLogo(id: string, file: File): Promise<string> {
  const ext = logoFileExtension(file)
  if (!ext) throw new Error(LOGO_FILE_TYPE_MESSAGE)
  const path = `${id}/full-logo-${Date.now()}.${ext}`
  const { error } = await supabase.storage
    .from('crm-customer-logos')
    .upload(path, file, { cacheControl: '31536000', upsert: true, contentType: file.type })
  if (error) throw error
  const { data } = supabase.storage.from('crm-customer-logos').getPublicUrl(path)
  return data.publicUrl
}

// ---------------------------------------------------------------------------
// Contacts
// ---------------------------------------------------------------------------
export async function fetchIngestedContacts(limit = -1): Promise<CrmContact[]> {
  // No caller-chosen order: filtering/ordering this security_invoker view
  // through PostgREST can time out (company_customer_status/name are derived
  // across joined RLS tables); DataTable applies the visible sort client-side.
  // The paging helper still pins the id tiebreaker so pages never skip or
  // repeat rows.
  const rows = await fetchRows('crm_contact_list', [], limit)
  return rows.map(toContact)
}

// Scoped contact reads for the drawers (#57): one customer's or one
// department's contacts server-side, instead of downloading every contact and
// filtering in memory. company_id / department_id are direct view columns (not
// the derived fields whose server-side filtering can time out), and the paged
// eq helper keeps the id tiebreaker so no scoped page silently truncates.
export async function fetchContactsForCustomer(customerId: string): Promise<CrmContact[]> {
  const rows = await fetchRowsEq('crm_contact_list', 'company_id', customerId)
  return rows.map(toContact)
}

export async function fetchContactsForDepartment(departmentId: string): Promise<CrmContact[]> {
  const rows = await fetchRowsEq('crm_contact_list', 'department_id', departmentId)
  return rows.map(toContact)
}

/**
 * Contacts stored under exactly this address (#120): the email drawer's sender
 * lookup. Every contact write lowercases and trims the address, so plain
 * equality on the lowercased input matches regardless of case, and % or _ in an
 * address stay ordinary characters. No address, no request.
 */
export async function fetchContactsByEmail(address: string): Promise<CrmContact[]> {
  const email = address.trim().toLowerCase()
  if (!email) return []
  const rows = await fetchRowsEq('crm_contact_list', 'email', email)
  return rows.map(toContact)
}

function rowContactSegment(r: Row): Exclude<ContactSegment, 'all'> {
  const isCustomer = CUSTOMER_STATUSES.includes((r.company_customer_status ?? '') as string)
  if (!isCustomer) return 'triage'
  return r.department_id ? 'department' : 'customer'
}

export async function fetchContactSegment(segment: Exclude<ContactSegment, 'all'>, limit = -1): Promise<CrmContact[]> {
  try {
    const rows = await fetchRowsEq('crm_contact_segment_list', 'crm_segment', segment, [], limit)
    return rows.map(toContact)
  } catch (error) {
    if (!isMissingApiObject(error)) throw error
    const rows = await fetchRows('crm_contact_list', [], -1)
    const filtered = rows.filter((r) => rowContactSegment(r) === segment)
    return (limit >= 0 ? filtered.slice(0, limit) : filtered).map(toContact)
  }
}

export async function fetchAllContacts(limit = -1): Promise<CrmContact[]> {
  try {
    const rows = await fetchRows('crm_contact_segment_list', [], limit)
    return rows.map(toContact)
  } catch (error) {
    if (!isMissingApiObject(error)) throw error
    return fetchIngestedContacts(limit)
  }
}

export async function fetchContactById(id: string): Promise<CrmContact | null> {
  const { data, error } = await supabase.schema('api').from('crm_contact_list').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  return data ? toContact(data as Row) : null
}

/** How many archived contacts `fetchContactChanges` reads, newest first. */
export const ARCHIVED_READ = 100

/**
 * The present state of a few contacts, for putting into loaded lists (#105).
 * An id that is not in `found` is deleted, archived or hidden from this person.
 * The newest archived contacts come too, because archiving is not announced and
 * a merge announces only the contact that was kept.
 */
export async function fetchContactChanges(ids: string[]): Promise<{
  found: { contact: CrmContact; segment: Exclude<ContactSegment, 'all'> }[]
  archivedIds: string[]
}> {
  const [contacts, archived] = await Promise.all([
    supabase.schema('api').from('crm_contact_segment_list').select('*').in('id', ids),
    supabase
      .schema('crm')
      .from('contact_ext')
      .select('contact_id')
      .not('archived_at', 'is', null)
      .order('archived_at', { ascending: false })
      .limit(ARCHIVED_READ),
  ])
  if (contacts.error) throw contacts.error
  if (archived.error) throw archived.error
  return {
    found: ((contacts.data ?? []) as Row[]).map((row) => ({
      contact: toContact(row),
      segment: row.crm_segment as Exclude<ContactSegment, 'all'>,
    })),
    archivedIds: ((archived.data ?? []) as Row[]).map((row) => row.contact_id as string),
  }
}

export async function fetchContactSegmentCounts(): Promise<ContactSegmentCounts> {
  try {
    // Bounded single request, not the paged helper: this view returns one row
    // per segment (a handful) and has no `id` column, which the shared paging
    // helpers' id tiebreaker requires (issue #43).
    const rows = await fetchRows('crm_contact_segment_counts', [], 100)
    const counts: ContactSegmentCounts = { customer: 0, department: 0, triage: 0, all: 0 }
    for (const row of rows) {
      const segment = row.crm_segment as ContactSegment
      if (segment in counts) counts[segment] = Number(row.contact_count ?? 0)
    }
    return counts
  } catch (error) {
    if (!isMissingApiObject(error)) throw error
    const rows = await fetchRows('crm_contact_list', [], -1)
    const counts: ContactSegmentCounts = { customer: 0, department: 0, triage: 0, all: rows.length }
    for (const row of rows) counts[rowContactSegment(row)] += 1
    return counts
  }
}

export async function updateContact(id: string, values: Partial<CrmContact>) {
  const v = values as Row
  // A null email/phone/job_title is the explicit "clear the stored value"
  // instruction (#39): the RPC only clears through p_clear_* flags, a null
  // argument alone preserves the column. The flags are sent only when set, so
  // ordinary edits stay on the single call path.
  const clearEmail = 'email' in v && !arg(v.email)
  const clearPhone = 'phone' in v && !arg(v.phone)
  const clearJobTitle = 'job_title' in v && !arg(v.job_title)
  const args = {
    p_contact_id: id,
    p_first_name: arg(v.first_name),
    p_last_name: arg(v.last_name),
    p_full_name: arg(v.name),
    p_email: arg(v.email),
    p_phone: arg(v.phone),
    p_job_title: arg(v.job_title),
    p_company_id: arg(relId(v.retailer)),
    p_crm_department_id: arg(relId(v.department)),
    p_scope: arg(v.scope),
    p_clear_company: 'retailer' in v && !relId(v.retailer),
    p_clear_crm_department: 'department' in v && !relId(v.department),
    p_clear_scope: 'scope' in v && !v.scope,
    ...(clearEmail ? { p_clear_email: true } : {}),
    ...(clearPhone ? { p_clear_phone: true } : {}),
    ...(clearJobTitle ? { p_clear_job_title: true } : {}),
  }
  // The server function carries the flags everywhere the api schema is served
  // (migrations 20261223010101 + 20261225010001), so an error here is a real
  // failure and is surfaced as-is — no retry without the flags (#39).
  const { error } = await supabase.schema('api').rpc('crm_update_contact', args)
  if (error) throw error
}

/**
 * Atomically imports one buyer department assignment through
 * api.crm_import_buyer_department: locks the contact and the requested company
 * relationship, rechecks ACTIVE_CUSTOMER/POTENTIAL_CUSTOMER status, active
 * same-company department, contact/company archive state, and expected prior
 * department in one transaction (#91).
 */
export async function importBuyerDepartment(
  contactId: string,
  companyId: string,
  departmentId: string,
  expectedDepartmentId: string | null,
) {
  const { error } = await anyDb.schema('api').rpc('crm_import_buyer_department', {
    p_contact_id: contactId,
    p_company_id: companyId,
    p_department_id: departmentId,
    p_expected_department_id: expectedDepartmentId,
  })
  if (error) throw error
}

/**
 * Creates a contact through api.crm_create_contact: enforces CRM access,
 * rejects blank names, malformed emails and case-insensitive duplicate emails,
 * and creates the contact relationship when a customer is given.
 */
export async function createContact(values: {
  name: string
  email?: string | null
  phone?: string | null
  job_title?: string | null
  retailer_id?: string | null
  department_id?: string | null
}): Promise<CrmContact> {
  const { data, error } = await supabase.schema('api').rpc('crm_create_contact', {
    p_full_name: values.name,
    p_email: arg(values.email),
    p_phone: arg(values.phone),
    p_job_title: arg(values.job_title),
    p_company_id: arg(values.retailer_id),
    p_crm_department_id: arg(values.department_id),
  })
  if (error) throw error
  const id = data as string
  return (await fetchContactById(id)) ?? toContact({ id })
}

/**
 * Hides a contact from CRM lists (crm.contact_ext.archived_at, CRM-owned so no
 * other app's view changes meaning). Idempotent; restoring is a database action.
 */
export async function archiveContact(id: string) {
  const { error } = await supabase.schema('api').rpc('crm_archive_contact', { p_contact_id: id })
  if (error) throw error
}

/**
 * Merges two duplicate contacts (api.crm_merge_contacts): moves every link
 * (emails, meetings, notes, tasks, programs, company relations, PIM links)
 * onto the kept contact, fills its blank fields from the dropped one, and
 * archives the dropped contact in one transaction.
 */
export async function mergeContacts(keepId: string, dropId: string) {
  const { error } = await supabase.schema('api').rpc('crm_merge_contacts', {
    p_keep_id: keepId,
    p_drop_id: dropId,
  })
  if (error) throw error
}

// ---------------------------------------------------------------------------
// Defunct contacts (crm.contact_ext): a contact who quit, transferred or retired.
// No row, or a null reason, means the contact is current.
// ---------------------------------------------------------------------------
export type DefunctReason = 'quit' | 'transferred' | 'retired'
// The owner wants a single "defunct" state, no reason. The table still needs a
// reason value, so every new mark stores this one and the app never shows it.
export const DEFAULT_DEFUNCT_REASON: DefunctReason = 'quit'

/** contact id -> defunct reason, for every defunct contact. */
export async function fetchDefunctContacts(): Promise<Record<string, DefunctReason>> {
  const out: Record<string, DefunctReason> = {}
  const pageSize = 1000
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .schema('crm')
      .from('contact_ext')
      .select('contact_id, defunct_reason')
      .not('defunct_reason', 'is', null)
      .order('contact_id')
      .range(from, from + pageSize - 1)
    if (error) {
      if (isMissingApiObject(error)) return out
      throw error
    }
    for (const r of (data ?? []) as Row[]) out[r.contact_id as string] = r.defunct_reason as DefunctReason
    if (!data || data.length < pageSize) return out
  }
}

/** Mark a contact defunct with a reason, or pass null to mark it current again. */
export async function setContactDefunct(contactId: string, reason: DefunctReason | null): Promise<void> {
  if (reason === null) {
    const { error } = await supabase.schema('crm').from('contact_ext').delete().eq('contact_id', contactId)
    if (error) throw error
    return
  }
  const { data: auth } = await supabase.auth.getUser()
  if (!auth.user) throw new Error('Sign in again to change a contact status')
  const { error } = await supabase
    .schema('crm')
    .from('contact_ext')
    .upsert(
      { contact_id: contactId, defunct_reason: reason, defunct_at: new Date().toISOString(), defunct_by: auth.user.id },
      { onConflict: 'contact_id' },
    )
  if (error) throw error
}

// ---------------------------------------------------------------------------
// Departments
// ---------------------------------------------------------------------------
const DEPT_MAP = { retailer: 'company_id', primary_buyer: 'primary_contact_id', active: 'is_active', sort: 'sort_order' }
const DEPT_RELS = ['retailer', 'primary_buyer']

export async function fetchDepartments(limit = -1): Promise<CrmDepartment[]> {
  const rows = await fetchRows('crm_department_list', [{ col: 'name' }], limit)
  return rows.map(toDepartment)
}

export async function updateDepartment(id: string, values: Partial<CrmDepartment>) {
  await updateRow('department', id, mapValues(values as Row, DEPT_MAP, DEPT_RELS))
}

export async function createDepartment(values: Partial<CrmDepartment>) {
  return insertReturning('department', mapValues(values as Row, DEPT_MAP, DEPT_RELS), 'crm_department_list', toDepartment)
}

const DEPARTMENT_REFERENCE_LABELS = {
  contacts: 'contact',
  programs: 'program',
  emails: 'email',
  meetings: 'meeting',
  notes: 'note',
  tasks: 'task',
} as const

export type DepartmentReferenceCounts = Record<keyof typeof DEPARTMENT_REFERENCE_LABELS, number>

/** Thrown by deleteDepartment when the department is still referenced; carries the exact counts. */
export class DepartmentInUseError extends Error {
  readonly counts: DepartmentReferenceCounts
  constructor(counts: DepartmentReferenceCounts) {
    super('Department is still referenced by other records')
    this.name = 'DepartmentInUseError'
    this.counts = counts
  }
}

/** Human sentence listing the non-zero counts, e.g. "3 emails and 1 contact". */
export function departmentUseSummary(counts: DepartmentReferenceCounts): string {
  const parts = (Object.keys(DEPARTMENT_REFERENCE_LABELS) as (keyof DepartmentReferenceCounts)[])
    .filter((key) => counts[key] > 0)
    .map((key) => `${counts[key].toLocaleString()} ${DEPARTMENT_REFERENCE_LABELS[key]}${counts[key] === 1 ? '' : 's'}`)
  if (!parts.length) return 'This department is still in use.'
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]
  return `Still referenced by ${list}. Reassign those records to another department first.`
}

/** The counts the database sends with its refusal, or null when they cannot be read. */
function departmentCounts(details: string): DepartmentReferenceCounts | null {
  try {
    const raw = JSON.parse(details) as Row
    const keys = Object.keys(DEPARTMENT_REFERENCE_LABELS) as (keyof DepartmentReferenceCounts)[]
    return Object.fromEntries(keys.map((key) => [key, count(raw[key])])) as DepartmentReferenceCounts
  } catch {
    return null
  }
}

// The database checks for use and deletes in one step (issue #104), so a record
// filed under the department meanwhile can never lose it silently.
export async function deleteDepartment(id: string) {
  const { error } = await supabase.schema('api').rpc('crm_delete_department', { p_department_id: id })
  if (!error) return
  const counts = error.code === '23503' ? departmentCounts(error.details) : null
  throw counts ? new DepartmentInUseError(counts) : error
}

/** Renames a division on every department and program, archived ones included: all or none (issue #104). */
export async function renameDivision(from: string, to: string): Promise<{ departments: number; programs: number }> {
  const { data, error } = await supabase.schema('api').rpc('crm_rename_division', { p_from: from, p_to: to })
  if (error) throw error
  const changed = data as Row
  return { departments: count(changed.departments), programs: count(changed.programs) }
}

// ---------------------------------------------------------------------------
// Email routing
// ---------------------------------------------------------------------------
const EMAIL_MAP = { retailer: 'company_id', department: 'department_id', opportunity: 'opportunity_id' }
const EMAIL_RELS = ['retailer', 'department', 'opportunity']

export async function fetchEmailMessages(limit = -1): Promise<CrmEmailMessage[]> {
  const rowLimit = limit >= 0 ? limit : 500
  const { data, error } = await supabase.schema("api").rpc('crm_email_routing_recent', { p_limit: rowLimit })
  if (!error) return ((data ?? []) as Row[]).map(toEmail)
  if (!isMissingApiObject(error)) throw error

  const rows = await fetchRows('crm_email_routing_queue', [{ col: 'received_at', asc: false }], rowLimit)
  return rows.map(toEmail)
}

// Full-history stage counts (shared-db api.crm_email_routing_stage_counts).
export async function fetchEmailStageCounts(): Promise<EmailStageCounts> {
  const { data, error } = await supabase.schema('api').rpc('crm_email_routing_stage_counts')
  if (error) throw error
  const row = ((Array.isArray(data) ? data[0] : data) ?? {}) as Row
  return {
    needs_company: Number(row.needs_company ?? 0),
    needs_department: Number(row.needs_department ?? 0),
    needs_program: Number(row.needs_program ?? 0),
    routed: Number(row.routed ?? 0),
    skipped: Number(row.skipped ?? 0),
    all: Number(row.total ?? 0),
  }
}

// One page of a stage, newest first (shared-db api.crm_email_routing_stage_page;
// the server caps a page at 1000 rows).
export async function fetchEmailStagePage(stage: EmailStage | 'all', limit: number, offset: number): Promise<CrmEmailMessage[]> {
  const { data, error } = await supabase
    .schema('api')
    .rpc('crm_email_routing_stage_page', { p_stage: stage, p_limit: limit, p_offset: offset })
  if (error) throw error
  return ((data ?? []) as Row[]).map(toEmail)
}

export async function fetchEmailById(id: string): Promise<CrmEmailMessage | null> {
  const { data, error } = await supabase.schema('api').from('crm_email_routing_queue').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  return data ? toEmail(data as Row) : null
}

export async function updateEmailMessage(id: string, values: Partial<CrmEmailMessage>) {
  await updateRow('email_message', id, mapValues(values as Row, EMAIL_MAP, EMAIL_RELS))
}

// One record's own email history + real count (shared-db api.crm_emails_for_page
// and api.crm_emails_for_count, migration 20261223010105) — the drawers' scoped
// replacement for filtering the company-wide 500-row feed (#40). Exactly one of
// companyId / sender / opportunityId must be given: the RPCs reject an
// unfiltered call, and so does the client before a request is built. The sender
// filter is the bare stored address (what the worker writes to email_message.sender).
// Routed through the dynamic-name helper: database.types.ts predates these RPCs.
export interface EmailsForFilter {
  companyId?: string
  sender?: string
  opportunityId?: string
}

export interface EmailsForResult {
  rows: CrmEmailMessage[]
  total: number
}

function emailsForArgs(filter: EmailsForFilter): Row {
  const provided = [filter.companyId, filter.sender, filter.opportunityId].filter((v) => v != null && v !== '').length
  if (provided !== 1) throw new Error('emailsFor: exactly one of companyId, sender, opportunityId is required')
  return {
    p_company_id: filter.companyId || null,
    p_sender: filter.sender || null,
    p_opportunity_id: filter.opportunityId || null,
  }
}

export async function fetchEmailsFor(filter: EmailsForFilter, limit: number, offset = 0): Promise<EmailsForResult> {
  const args = emailsForArgs(filter)
  const [page, counted] = await Promise.all([
    anyDb.schema('api').rpc('crm_emails_for_page', { ...args, p_limit: limit, p_offset: offset }),
    anyDb.schema('api').rpc('crm_emails_for_count', args),
  ])
  if (page.error) throw page.error
  if (counted.error) throw counted.error
  // bigint counts can arrive as strings; count() normalizes once.
  return { rows: ((page.data ?? []) as Row[]).map(toEmail), total: count(counted.data) }
}

// Files one message under a department together with its sender's other messages
// for that customer that still need one: all or none (issue #104).
export async function routeSenderBacklog(messageId: string, departmentId: string): Promise<{ message: number; others: number }> {
  const { data, error } = await supabase
    .schema('api')
    .rpc('crm_route_sender_backlog', { p_message_id: messageId, p_department_id: departmentId })
  if (error) throw error
  const routed = data as Row
  return { message: count(routed.message), others: count(routed.others) }
}

// ---------------------------------------------------------------------------
// Meetings
// ---------------------------------------------------------------------------
const MEETING_MAP = { name: 'title', date: 'meeting_at', summary: 'body', retailer: 'company_id', department: 'department_id', contact: 'contact_id' }
const MEETING_RELS = ['retailer', 'department', 'contact']

export async function fetchMeetingNotes(limit = -1): Promise<CrmMeetingNote[]> {
  const rows = await fetchRows('crm_meeting_list', [{ col: 'date', asc: false }], limit)
  return rows.map(toMeeting)
}

export async function updateMeetingNote(id: string, values: Partial<CrmMeetingNote>) {
  await updateRow('meeting_note', id, mapValues(values as Row, MEETING_MAP, MEETING_RELS))
}

// Meeting notes have no inbound references, so removing one is a hard delete.
export async function deleteMeetingNote(id: string) {
  await deleteRow('meeting_note', id)
}

// ---------------------------------------------------------------------------
// Ignore rules
// ---------------------------------------------------------------------------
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

// ---------------------------------------------------------------------------
// AI model config
// ---------------------------------------------------------------------------
export async function fetchAiModelConfigs(): Promise<CrmAiModelConfig[]> {
  const rows = await fetchRows('crm_ai_model_config_list', [{ col: 'name' }], -1)
  return rows.map(toAiConfig)
}

export async function updateAiModelConfig(id: string, values: Partial<CrmAiModelConfig>) {
  await updateRow('ai_model_config', id, { ...(values as Row) })
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------
const NOTE_MAP = { retailer: 'company_id', contact: 'contact_id', opportunity: 'opportunity_id', department: 'department_id' }
const NOTE_RELS = ['retailer', 'contact', 'opportunity', 'department']

export async function fetchNotes(limit = -1): Promise<CrmNote[]> {
  const rows = await fetchRows('crm_note_list', [{ col: 'created_at', asc: false }], limit)
  return rows.map(toNote)
}

export async function createNote(values: Partial<CrmNote>) {
  return insertReturning('note', mapValues(values as Row, NOTE_MAP, NOTE_RELS), 'crm_note_list', toNote)
}

export async function updateNote(id: string, values: Partial<CrmNote>) {
  await updateRow('note', id, mapValues(values as Row, NOTE_MAP, NOTE_RELS))
}

// Notes have no inbound references, so removing one is a hard delete.
export async function deleteNote(id: string) {
  await deleteRow('note', id)
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------
const TASK_MAP = { retailer: 'company_id', contact: 'contact_id', opportunity: 'opportunity_id', department: 'department_id', assignee: 'assignee_profile_id' }
const TASK_RELS = ['retailer', 'contact', 'opportunity', 'department', 'assignee']

export async function fetchTasks(limit = -1): Promise<CrmTask[]> {
  const rows = await fetchRows('crm_task_list', [{ col: 'status' }, { col: 'due_at' }], limit)
  return rows.map(toTask)
}

export async function createTask(values: Partial<CrmTask>) {
  return insertReturning('task', mapValues(values as Row, TASK_MAP, TASK_RELS), 'crm_task_list', toTask)
}

export async function updateTask(id: string, values: Partial<CrmTask>) {
  await updateRow('task', id, mapValues(values as Row, TASK_MAP, TASK_RELS))
}

// Tasks have no inbound references, so removing one is a hard delete.
export async function deleteTask(id: string) {
  await deleteRow('task', id)
}

// ---------------------------------------------------------------------------
// Licensor approval threads
// ---------------------------------------------------------------------------
const APPROVAL_MAP = { opportunity: 'opportunity_id' }
const APPROVAL_RELS = ['opportunity']

export async function fetchApprovalThreads(limit = -1): Promise<CrmLicensorApprovalThread[]> {
  const rows = await fetchRows('crm_approval_queue', [{ col: 'stage' }, { col: 'submitted_date', asc: false }], limit)
  return rows.map(toApproval)
}

export async function updateApprovalThread(id: string, values: Partial<CrmLicensorApprovalThread>) {
  await updateRow('licensor_approval_thread', id, mapValues(values as Row, APPROVAL_MAP, APPROVAL_RELS))
}

// ---------------------------------------------------------------------------
// Global CRM search
// ---------------------------------------------------------------------------
export async function searchCrm(
  query: string,
  limitPerGroup = 8,
  signal: AbortSignal = new AbortController().signal,
): Promise<CrmSearchResults> {
  const pattern = searchPattern(query)
  if (!pattern) return { customers: [], contacts: [], opportunities: [], emails: [], failedGroups: [] }

  // Select only the columns CommandSearch displays (plus the relation keys
  // behind their labels): the or/order clauses below run server-side on view
  // columns regardless of what is selected, so select('*') only widened the
  // payload (issue #46).
  const [customers, contacts, opportunities, emails] = await Promise.all([
    // Status-aware picker contract — never surface global-inactive or
    // CRM-inactive rows in global CommandSearch.
    supabase
      .schema("api")
      .from('crm_customer_picker_list')
      .select('id,name,display_name,core_status,crm_status,updated_at')
      .or(ilikeAny(['name', 'display_name'], pattern))
      .order('name')
      .limit(limitPerGroup)
      .abortSignal(signal),
    supabase
      .schema("api")
      .from('crm_contact_list')
      .select('id,name,email,company_id,company_name')
      .or(ilikeAny(['name', 'email', 'job_title', 'company_name'], pattern))
      .limit(limitPerGroup)
      .abortSignal(signal),
    supabase
      .schema("api")
      .from('crm_opportunity_list')
      .select('id,name,company_id,company_name')
      .or(ilikeAny(['name', 'company_name', 'department_name', 'production_po_number', 'sales_order_number'], pattern))
      .order('stage', { nullsFirst: false })
      .order('name')
      .limit(limitPerGroup)
      .abortSignal(signal),
    supabase
      .schema("api")
      .from('crm_email_routing_queue')
      .select('id,subject,sender,company_id,company_name')
      .or(ilikeAny(['subject', 'sender', 'recipients', 'company_name', 'department_name', 'opportunity_name'], pattern))
      .order('received_at', { ascending: false, nullsFirst: false })
      .limit(limitPerGroup)
      .abortSignal(signal),
  ])

  // The database library returns a cancelled request as an error value. Stop
  // here so a replaced search is never reported or shown as a failed group.
  signal.throwIfAborted()

  // Search groups are independent. A slow email query must not blank a valid
  // Customer result (and every degraded group is reported loudly).
  const customerRows = rowsOrReport('customers', customers)
  const contactRows = rowsOrReport('contacts', contacts)
  const opportunityRows = rowsOrReport('opportunities', opportunities)
  const emailRows = rowsOrReport('emails', emails)
  const failedGroups = failedSearchGroups({ customers, contacts, opportunities, emails })

  return {
    failedGroups,
    customers: (customerRows as Row[]).map((r) => ({
      id: r.id as string,
      name: (r.name ?? '') as string,
      display_name: (r.display_name ?? null) as string | null,
      status: (r.core_status ?? null) as string | null,
      domain: null,
      logo_url: null,
      customer_status: null,
      chain_type: null,
      routing_aliases: null,
      is_potential: String(r.core_status ?? '').toLowerCase() === 'potential',
    })),
    contacts: (contactRows as Row[]).map(toContact),
    opportunities: (opportunityRows as Row[]).map(toOpportunity),
    emails: (emailRows as Row[]).map(toEmail),
  }
}

// ---------------------------------------------------------------------------
// Overview + Sidebar server aggregates (Phase 7A/7B)
//
// These replace the seven unbounded list fetches that useCrmStatsQuery used to
// run. Every number is now computed in the database by a purpose-built,
// browser-safe contract (see docs/overview-aggregate-inventory.md and
// shared-db migrations 20260812130000 / 20260812211000).
//
// The groups are deliberately separate calls: an email-domain outage must not
// blank the people/pipeline/work KPIs, and each bounded panel is independently
// callable. Every contract is hard-gated on app.has_app_access('crm') and
// raises insufficient_privilege rather than returning an empty result, so a
// permission failure surfaces loudly instead of reading as "zero".
//
// Email-derived contracts intentionally read the newest 500 messages, exactly
// matching the window the browser used before. Widening it is separate work.
// ---------------------------------------------------------------------------
export interface CrmOverviewCounts {
  customers: number
  contacts: number
  openOpportunities: number
  meetings: number
  openTasks: number
  pendingApprovals: number
}

export interface CrmOverviewEmailCounts {
  total: number
  needsRouting: number
  routed: number
  skipped: number
  companyOnly: number
  companyDept: number
  unrouted: number
  noCompany: number
  other: number
}

export interface CrmOverviewStageCount {
  stage: string
  count: number
}

export interface CrmOverviewVolumeWeek {
  weekStart: string
  ingested: number
  routed: number
}

export interface CrmOverviewRecentEmail {
  id: string
  subject: string | null
  sender: string | null
  routing_status: string | null
}

export interface CrmOverviewRecentMeeting {
  id: string
  name: string | null
  company: { id: string; name: string | null } | null
  date: string | null
}

export interface CrmOverviewPendingApproval {
  id: string
  name: string | null
  property_name: string | null
  opportunity: { id: string; name: string | null } | null
  stage: string | null
}

// bigint columns arrive as JSON numbers (or strings on very large values);
// normalize once so no caller has to guess.
function count(value: unknown): number {
  const n = typeof value === 'string' ? Number(value) : (value as number)
  return Number.isFinite(n) ? n : 0
}

async function overviewRows(fn: string, args?: Row): Promise<Row[]> {
  const { data, error } = await anyDb.schema('api').rpc(fn, args ?? {})
  if (error) throw error
  return (Array.isArray(data) ? data : data ? [data] : []) as Row[]
}

export async function fetchOverviewCounts(): Promise<CrmOverviewCounts> {
  const [row = {}] = await overviewRows('crm_overview_counts')
  return {
    customers: count(row.customers),
    contacts: count(row.contacts),
    openOpportunities: count(row.open_opportunities),
    meetings: count(row.meetings),
    openTasks: count(row.open_tasks),
    pendingApprovals: count(row.pending_approvals),
  }
}

export async function fetchOverviewEmailCounts(): Promise<CrmOverviewEmailCounts> {
  const [row = {}] = await overviewRows('crm_overview_email_counts')
  return {
    total: count(row.total),
    needsRouting: count(row.needs_routing),
    routed: count(row.routed),
    skipped: count(row.skipped),
    companyOnly: count(row.company_only),
    companyDept: count(row.company_dept),
    unrouted: count(row.unrouted),
    noCompany: count(row.no_company),
    other: count(row.other),
  }
}

export async function fetchOverviewPipelineStages(): Promise<CrmOverviewStageCount[]> {
  const rows = await overviewRows('crm_overview_pipeline_stages')
  return rows.map((r) => ({ stage: (r.stage ?? '') as string, count: count(r.count) }))
}

export async function fetchOverviewEmailVolume(weeks = 12): Promise<CrmOverviewVolumeWeek[]> {
  const rows = await overviewRows('crm_overview_email_volume', { p_weeks: weeks })
  return rows.map((r) => ({
    weekStart: (r.week_start ?? '') as string,
    ingested: count(r.ingested),
    routed: count(r.routed),
  }))
}

export async function fetchOverviewRecentUnrouted(limit = 6): Promise<CrmOverviewRecentEmail[]> {
  const rows = await overviewRows('crm_overview_recent_unrouted', { p_limit: limit })
  return rows.map((r) => ({
    id: r.id as string,
    subject: (r.subject ?? null) as string | null,
    sender: (r.sender ?? null) as string | null,
    routing_status: (r.routing_status ?? null) as string | null,
  }))
}

export async function fetchOverviewRecentMeetings(limit = 6): Promise<CrmOverviewRecentMeeting[]> {
  const rows = await overviewRows('crm_overview_recent_meetings', { p_limit: limit })
  return rows.map((r) => ({
    id: r.id as string,
    name: (r.name ?? null) as string | null,
    company: rel(r.company_id, r.company_name) as { id: string; name: string | null } | null,
    date: (r.date ?? null) as string | null,
  }))
}

export async function fetchOverviewPendingApprovals(limit = 6): Promise<CrmOverviewPendingApproval[]> {
  const rows = await overviewRows('crm_overview_pending_approvals', { p_limit: limit })
  return rows.map((r) => ({
    id: r.id as string,
    name: (r.name ?? null) as string | null,
    property_name: (r.property_name ?? null) as string | null,
    opportunity: rel(r.opportunity_id, r.opportunity_name) as { id: string; name: string | null } | null,
    stage: (r.stage ?? null) as string | null,
  }))
}

// ---------------------------------------------------------------------------
// Customer brand marks (logo + domain) for every customer, not just the
// active/potential segment. Rows on Contacts, Departments, Emails and so on can
// point at customers outside the curated segment (e.g. an ERP-only company like
// TRANSWORLD ENTERTAINMENT that a contact is filed under). Those rows still
// deserve the real logo, so the Customer column resolves brand data from this
// unfiltered map instead of the segment/picker lists, which omit domain
// entirely. Read-only and small (hundreds of rows).
// ---------------------------------------------------------------------------
export interface CustomerBrand {
  id: string
  name: string | null
  display_name: string | null
  domain: string | null
  logo_url: string | null
}

export async function fetchCustomerBrands(): Promise<CustomerBrand[]> {
  const rows = await fetchAllColumns('crm_customer_list', 'id,name,display_name,domain,logo_url')
  return rows.map((r) => ({
    id: r.id as string,
    name: (r.name ?? null) as string | null,
    display_name: (r.display_name ?? null) as string | null,
    domain: (r.domain ?? null) as string | null,
    logo_url: (r.logo_url ?? null) as string | null,
  }))
}
