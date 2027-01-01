import type { CrmContact } from '@/lib/types'

// Company rules library, Customers, contacts and organizations → Contacts and departments.
export const CUSTOMER_STATUSES = ['ACTIVE_CUSTOMER', 'POTENTIAL_CUSTOMER']

export function isBuyer(contact: CrmContact) {
  const company = contact.retailer
  return !!company && typeof company === 'object' && !!company.id &&
    CUSTOMER_STATUSES.includes(company.customer_status ?? '')
}
