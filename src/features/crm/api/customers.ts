import { supabase } from '@/lib/supabase'
import { CUSTOMER_STATUSES } from '../buyerEligibility'
import { LOGO_FILE_TYPE_MESSAGE, logoFileExtension } from '../logoRules'
import type { CrmIngestedDomain, Retailer } from '@/lib/types'
import { count, overviewRows, type Order, type Row, anyDb, fetchAllColumns, fetchRows, isMissingApiObject, arg } from './client'

export type CustomerSegment = 'active' | 'dismissed' | 'all'
export type CustomerSegmentCounts = Record<CustomerSegment, number> & { triage: number }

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
  const rows = await fetchAllColumns('crm_customer_list', 'id,name,display_name,domain,logo_url')
  return rows.map((r) => ({
    id: r.id as string,
    name: (r.name ?? null) as string | null,
    display_name: (r.display_name ?? null) as string | null,
    domain: (r.domain ?? null) as string | null,
    logo_url: (r.logo_url ?? null) as string | null,
  }))
}
