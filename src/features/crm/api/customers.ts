import type { Json } from '@/lib/database.types'
import { jsonObject, jsonString } from '@/lib/json'
import { supabase } from '@/lib/supabase'
import { CUSTOMER_STATUSES } from '../buyerEligibility'
import { LOGO_FILE_TYPE_MESSAGE, logoFileExtension } from '../logoRules'
import type { CrmIngestedDomain, Retailer } from '@/lib/types'
import { requireId, type ViewRow, type RpcRow, count, firstRow, readRows, fetchPages, fetchViewColumns, fetchRows, isMissingApiObject, arg } from './client'

export type CustomerSegment = 'active' | 'dismissed' | 'all'
export type CustomerSegmentCounts = Record<CustomerSegment, number> & { triage: number }

function customerListQuery(options?: { count: 'exact'; head: true }) {
  return supabase.schema('api').from('crm_customer_list').select('*', options)
}

function applyCustomerSegment(q: ReturnType<typeof customerListQuery>, segment: CustomerSegment) {
  if (segment === 'active') return q.in('customer_status', CUSTOMER_STATUSES)
  if (segment === 'dismissed') return q.eq('customer_status', 'OTHER')
  return q
}

async function fetchCustomerSegmentRows(segment: CustomerSegment, limit = -1): Promise<Retailer[]> {
  const { data, error } = await supabase.schema('api')
    .rpc('crm_customer_segment_list', { p_segment: segment, p_limit: limit })
  if (!error) return (data ?? []).map((row) => toRetailer(row, row.status))
  if (!isMissingApiObject(error)) throw error

  const rows = segment === 'all'
    ? await fetchRows('crm_customer_list', [{ col: 'name' }], limit)
    : await fetchPages((from, to) => applyCustomerSegment(
      customerListQuery().order('name').order('id').range(from, to), segment,
    ), limit)
  return rows.map((row) => toRetailer(row))
}

async function countCustomerSegment(segment: CustomerSegment): Promise<number> {
  const { count, error } = await applyCustomerSegment(customerListQuery({ count: 'exact', head: true }), segment)
  if (error) throw error
  return count ?? 0
}

type CustomerViewRow = ViewRow<'crm_customer_list'> | RpcRow<'crm_customer_segment_list'>

const toRetailer = (r: CustomerViewRow, status: string | null = null): Retailer => ({
  id: requireId(r.id),
  name: r.name ?? '',
  display_name: r.display_name ?? null,
  status,
  domain: r.domain ?? null,
  logo_url: r.logo_url ?? null,
  customer_status: r.customer_status ?? null,
  chain_type: r.chain_type ?? null,
  routing_aliases: r.routing_aliases ?? null,
  is_potential: r.is_potential ?? null,
})

const toIngestedDomain = (r: ViewRow<'crm_ingested_domain_list'>): CrmIngestedDomain => ({
  id: requireId(r.id),
  domain: r.domain ?? '',
  display_name: r.display_name ?? null,
  status: r.status ?? null,
  email_count: r.email_count ?? null,
  first_seen_at: r.first_seen_at ?? null,
  last_seen_at: r.last_seen_at ?? null,
  last_sender: r.last_sender ?? null,
  sample_subject: r.sample_subject ?? null,
  updated_at: r.updated_at ?? null,
  customer_id: r.customer_id ?? null,
  customer_name: r.customer_name ?? null,
})

export async function fetchRetailers(limit = -1): Promise<Retailer[]> {
  return fetchCustomerSegmentRows('active', limit)
}

/**
 * Picker-safe CRM customers: api.crm_customer_picker_list
 * (global active/potential AND CRM extension active). Use for every combobox /
 * assign UI. Do not use crm_customer_segment_list('all') for pickers — that
 * includes inactive hub rows and ignores CRM-local inactivation.
 */
export async function fetchCustomerPickerList(limit = -1): Promise<Retailer[]> {
  const data = await fetchViewColumns(
    'crm_customer_picker_list', 'id,name,display_name,core_status,crm_status,updated_at',
    [{ col: 'display_name' }, { col: 'name' }], limit,
  )
  return data.map((r) => ({
    id: requireId(r.id),
    name: r.name ?? '',
    display_name: r.display_name ?? null,
    status: r.core_status ?? null,
    domain: null,
    logo_url: null,
    customer_status: null,
    chain_type: null,
    routing_aliases: null,
    is_potential: String(r.core_status ?? '').toLowerCase() === 'potential',
  }))
}

export async function fetchIngestedDomains(limit = -1): Promise<CrmIngestedDomain[]> {
  const rows = await fetchPages((from, to) => supabase.schema('api')
    .from('crm_ingested_domain_list')
    .select('*')
    .order('last_seen_at', { ascending: false, nullsFirst: false })
    .order('id')
    .range(from, to), limit)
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
  return (data ?? []).map(toIngestedDomain)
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
  return fetchCustomerSegmentRows(segment, limit)
}

/** One customer, or null once it is removed from CRM: this view leaves archived customers out. */
export async function fetchCustomerById(id: string): Promise<Retailer | null> {
  const { data, error } = await supabase.schema('api').from('crm_customer_list').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  return data ? toRetailer(data) : null
}

export async function fetchCustomerSegmentCounts(): Promise<CustomerSegmentCounts> {
  const { data, error } = await supabase.schema("api").rpc('crm_customer_segment_counts')
  if (!error) {
    const row = firstRow(data)
    return {
      active: Number(row?.active ?? 0),
      triage: Number(row?.triage ?? 0),
      dismissed: Number(row?.dismissed ?? 0),
      all: Number(row?.all ?? 0),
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
  const rows = await readRows(supabase.schema('api').rpc('crm_customer_counts', {}))
  const out: CustomerCountsMap = new Map()
  for (const row of rows) {
    const id = row.customer_id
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

function readMergeCounts(value: Json | undefined): Array<{ label: string; count: number }> {
  if (!value || typeof value !== 'object') return []
  return Object.entries(jsonObject(value))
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
  const result = jsonObject(data)
  const preview = jsonObject(result.preview)
  const survivor = jsonObject(preview.survivor)
  const loser = jsonObject(preview.loser)
  return {
    ok: Boolean(result.success),
    code: jsonString(result.code) ?? undefined,
    message: jsonString(result.message) ?? undefined,
    previewToken: jsonString(result.preview_token) ?? undefined,
    survivorName: jsonString(survivor.display_name || survivor.name) ?? undefined,
    loserName: jsonString(loser.display_name || loser.name) ?? undefined,
    affectedCounts: readMergeCounts(preview.affected_counts),
    movingAliases: Array.isArray(preview.moving_aliases)
      ? preview.moving_aliases.map((a) => jsonString(jsonObject(a).alias) ?? '').filter(Boolean)
      : [],
    conflicts: Array.isArray(preview.conflicts)
      ? preview.conflicts.map(jsonObject).map((c) => ({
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
  const result = jsonObject(data)
  return { ok: Boolean(result.success), code: jsonString(result.code) ?? undefined, message: jsonString(result.message) ?? undefined }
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
  const { data, error } = await supabase
    .schema('api')
    .rpc('crm_set_prospect_enabled', { p_customer_id: id, p_enabled: enabled })
  if (error) throw error
  if (!data) throw new Error('The database did not return the updated customer.')
  return toRetailer({ ...data, logo_url: null }, data.status)
}

export async function updateRetailer(id: string, values: Partial<Retailer>) {
  const v = values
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
  return requireId(data?.id)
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
// Customer brand marks (logo + domain) for every customer, not just the
// active/potential segment. Rows on Contacts, Departments, Emails and so on can
// point at customers outside the curated segment. Those rows still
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
  const rows = await fetchViewColumns('crm_customer_list', 'id,name,display_name,domain,logo_url')
  return rows.map((r) => ({
    id: requireId(r.id),
    name: r.name ?? null,
    display_name: r.display_name ?? null,
    domain: r.domain ?? null,
    logo_url: r.logo_url ?? null,
  }))
}
