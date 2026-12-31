import { supabase } from '@/lib/supabase'
import type { CrmContact } from '@/features/crm/contact'
import { failedSearchGroups, rowsOrReport } from '../searchResults'
import type { CrmEmailMessage, CrmOpportunity, Retailer } from '@/lib/types'
import { ilikeAny, escapeLike, requireId } from './client'
import { toContact } from './contacts'
import { toOpportunity } from './opportunities'
import { toEmail } from './email'

export interface CrmSearchResults {
  customers: Retailer[]
  contacts: CrmContact[]
  opportunities: CrmOpportunity[]
  emails: CrmEmailMessage[]
  /** Groups whose query failed; the palette reports them instead of showing "no matches" (#58). */
  failedGroups: string[]
}

// PostgREST reads every * in a like pattern as a wildcard and has no escape
// for it, so a typed * is dropped.
function searchPattern(raw: string): string | null {
  const term = raw.replace(/\*/g, ' ').replace(/\s+/g, ' ').trim()
  return term ? `%${escapeLike(term)}%` : null
}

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
      .or(ilikeAny<'crm_customer_picker_list'>(['name', 'display_name'], pattern))
      .order('name')
      .limit(limitPerGroup)
      .abortSignal(signal),
    supabase
      .schema("api")
      .from('crm_contact_list')
      .select('id,name,email,company_id,company_name')
      .or(ilikeAny<'crm_contact_list'>(['name', 'email', 'job_title', 'company_name'], pattern))
      .limit(limitPerGroup)
      .abortSignal(signal),
    supabase
      .schema("api")
      .from('crm_opportunity_list')
      .select('id,name,company_id,company_name')
      .or(ilikeAny<'crm_opportunity_list'>(['name', 'company_name', 'department_name', 'production_po_number', 'sales_order_number'], pattern))
      .order('stage', { nullsFirst: false })
      .order('name')
      .limit(limitPerGroup)
      .abortSignal(signal),
    supabase
      .schema("api")
      .from('crm_email_routing_queue')
      .select('id,subject,sender,company_id,company_name')
      .or(ilikeAny<'crm_email_routing_queue'>(['subject', 'sender', 'recipients', 'company_name', 'department_name', 'opportunity_name'], pattern))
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
    customers: customerRows.map((r) => ({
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
    })),
    contacts: contactRows.map(toContact),
    opportunities: opportunityRows.map(toOpportunity),
    emails: emailRows.map(toEmail),
  }
}
