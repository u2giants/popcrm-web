import { supabase } from '@/lib/supabase'
import type { CrmContact } from '@/features/crm/contact'
import { CUSTOMER_STATUSES } from '../buyerEligibility'
import { isDomainShape } from '../domainSuggestion'
import { requireId, type ViewRow, type ProjectedRow, ilikeAny, escapeLike, rel, relId, fetchRows, fetchPages, readRows, isMissingApiObject, arg } from './client'

export type ContactSegment = 'customer' | 'department' | 'triage' | 'all'
export type ContactSegmentCounts = Record<ContactSegment, number>

export const toContact = (r: ProjectedRow<ViewRow<'crm_contact_list'>>): CrmContact => ({
  id: requireId(r.id),
  name: r.name ?? '',
  first_name: r.first_name ?? null,
  last_name: r.last_name ?? null,
  email: r.email ?? null,
  phone: r.phone ?? null,
  job_title: r.job_title ?? null,
  scope: r.scope ?? null,
  retailer: rel(r.company_id, r.company_name, { display_name: null, customer_status: r.company_customer_status ?? null, domain: null }),
  department: rel(r.department_id, r.department_name),
})

/** Contacts whose email is on a domain or one of its subdomains. */
export async function fetchContactsByDomain(domain: string): Promise<CrmContact[]> {
  const d = domain.trim().toLowerCase()
  if (!isDomainShape(d)) throw new Error(`"${d}" is not a valid email domain`)
  const { data, error } = await supabase
    .schema('api')
    .from('crm_contact_list')
    .select('*')
    .or(ilikeAny<'crm_contact_list'>(['email'], `%@${escapeLike(d)}`, `%.${escapeLike(d)}`))
    .order('email', { ascending: true })
    .limit(200)
  if (error) throw error
  return (data ?? []).map(toContact)
}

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
async function fetchContactsMatching(
  column: keyof ViewRow<'crm_contact_list'>,
  value: string,
): Promise<CrmContact[]> {
  const rows = await fetchPages((from, to) => supabase.schema('api').from('crm_contact_list')
    .select('*').eq(column, value).range(from, to).order('id', { ascending: true, nullsFirst: false }))
  return rows.map(toContact)
}

export async function fetchContactsForCustomer(customerId: string): Promise<CrmContact[]> {
  return fetchContactsMatching('company_id', customerId)
}

export async function fetchContactsForDepartment(departmentId: string): Promise<CrmContact[]> {
  return fetchContactsMatching('department_id', departmentId)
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
  return fetchContactsMatching('email', email)
}

function rowContactSegment(r: ViewRow<'crm_contact_list'>): Exclude<ContactSegment, 'all'> {
  const isCustomer = CUSTOMER_STATUSES.includes(r.company_customer_status ?? '')
  if (!isCustomer) return 'triage'
  return r.department_id ? 'department' : 'customer'
}

export async function fetchContactSegment(segment: Exclude<ContactSegment, 'all'>, limit = -1): Promise<CrmContact[]> {
  try {
    const rows = await fetchPages((from, to) => supabase.schema('api').from('crm_contact_segment_list').select('*')
      .eq('crm_segment', segment).range(from, to).order('id', { ascending: true, nullsFirst: false }), limit)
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
  return data ? toContact(data) : null
}

function isContactSegment(segment: string | null): segment is ContactSegment {
  return segment === 'customer' || segment === 'department' || segment === 'triage' || segment === 'all'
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
    found: (contacts.data ?? []).map((row) => {
      const segment = row.crm_segment
      if (!isContactSegment(segment) || segment === 'all') throw new Error('The database returned an invalid contact segment.')
      return { contact: toContact(row), segment }
    }),
    archivedIds: (archived.data ?? []).map((row) => row.contact_id),
  }
}

export async function fetchContactSegmentCounts(): Promise<ContactSegmentCounts> {
  try {
    // Bounded single request, not the paged helper: this view returns one row
    // per segment (a handful) and has no `id` column, which the shared paging
    // helpers' id tiebreaker requires (issue #43).
    const rows = await readRows(supabase.schema('api').from('crm_contact_segment_counts').select('*').limit(100))
    const counts: ContactSegmentCounts = { customer: 0, department: 0, triage: 0, all: 0 }
    for (const row of rows) {
      const segment = row.crm_segment
      if (isContactSegment(segment)) counts[segment] = Number(row.contact_count ?? 0)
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
  const v = values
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
  const { error } = await supabase.schema('api').rpc('crm_import_buyer_department', {
    p_contact_id: contactId,
    p_company_id: companyId,
    p_department_id: departmentId,
    p_expected_department_id: arg(expectedDepartmentId),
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
  const id = requireId(data)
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
    for (const { contact_id, defunct_reason } of data ?? []) {
      if (defunct_reason === 'quit' || defunct_reason === 'transferred' || defunct_reason === 'retired') {
        out[contact_id] = defunct_reason
      }
    }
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
