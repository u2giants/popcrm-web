import type { Retailer } from '@/lib/types'
import { splitAliases } from '../../../shared/crm-rules/domains.mjs'

// Hub entity statuses a customer/vendor picker may offer by default. Most
// ERP-imported rows are 'inactive' and stay hidden; anything without a status
// yet (API contracts that don't expose it) stays visible.
const PICKER_ENTITY_STATUSES = new Set(['active', 'potential'])

export function isSelectableCustomer(status: string | null | undefined): boolean {
  return !status || PICKER_ENTITY_STATUSES.has(status.toLowerCase())
}

/**
 * Effective CRM classification for a company.
 *
 * The CRM's own `customer_status` is the ONLY axis that says whether a company
 * is a customer — it is curated by people. The hub axis is not a substitute:
 * `status = 'active'` merely means the ERP account record is active, and the
 * 2026-07-15 ERP import created 779 companies (vendors, licensors, freight
 * carriers) with `company_type = 'customer'`, `status = 'active'`. Inferring
 * "Active Customer" from that wrongly promoted the likes of COLD LION
 * TECHNOLOGIES and Charles M Schulz Creative Associates. Do not re-add it.
 *
 * The one narrow fallback that stays: a company the hub explicitly flags as a
 * prospect (`is_potential = true` / `status = 'potential'`) reads as Potential
 * Customer, because that flag is a deliberate mark, not an import default.
 * Everything else with no CRM classification is UNASSIGNED ("New Company") and
 * belongs in the Unclassified tab until somebody classifies it.
 */
export function effectiveCustomerStatus(
  r: Pick<Retailer, 'customer_status' | 'status' | 'is_potential'>,
): string {
  if (r.customer_status) return r.customer_status
  if ((r.status ?? '').toLowerCase() === 'potential' || r.is_potential === true) return 'POTENTIAL_CUSTOMER'
  return 'UNASSIGNED'
}

// Domain and alias rules live in shared/crm-rules so every screen and the email
// worker give the same answer (#55, #99).

/**
 * Every domain and alias stored on these customers, lowercased, for exact
 * lookups only. To decide whether a sender belongs to a customer use
 * `customerOwnsDomain` (shared/crm-rules), which also accepts subdomains.
 */
export function customerDomainSet(customers: Retailer[]): Set<string> {
  const set = new Set<string>()
  for (const c of customers) {
    for (const a of splitAliases(c.routing_aliases)) set.add(a.toLowerCase())
    const d = (c.domain ?? '').trim().toLowerCase()
    if (d) set.add(d)
  }
  return set
}
