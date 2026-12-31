// Who may file an email by its text, and how a proposal is stored (#8778 in
// popcre/shared-db). Pure rules: the worker reads the data and passes it in.

function addressOf(sender) { return String(sender || '').trim().toLowerCase() }

/** Staff means exactly the internal domain, never a domain that contains it. */
export function isStaffSender(sender, internalDomain) {
  const [name, domain, ...rest] = addressOf(sender).split('@')
  return Boolean(name) && !rest.length && domain === internalDomain
}

/**
 * Returns trusts(customerId). Staff are trusted for everything; the customer's
 * own people and its known contacts for that customer only. Without a customer,
 * only staff are trusted.
 * @param {{ sender?: string | null, internalDomain: string, customerIds?: Iterable<string> }} input
 *   customerIds: the customers that own the sender's domain or have the sender as a contact.
 */
export function senderTrust({ sender, internalDomain, customerIds = [] }) {
  const staff = isStaffSender(sender, internalDomain)
  const known = new Set(addressOf(sender).split('@').length === 2 ? customerIds : [])
  return (customerId) => staff || (Boolean(customerId) && known.has(customerId))
}

/** A program is stored alone: its customer is read from the program. */
export function suggestionColumns({ method, retailer, opportunity }) {
  return {
    suggested_company_id: opportunity ? null : retailer,
    suggested_opportunity_id: opportunity || null,
    suggestion_method: method,
    suggestion_state: 'PENDING',
  }
}

/**
 * The columns a stored message needs for this proposal, or null for none. A
 * proposal already open or already rejected is never written again.
 */
export function suggestionChange(row, suggestion, filedCustomer = row.company_id) {
  if (!suggestion || row.routing_method === 'MANUAL') return null
  if (!suggestion.opportunity && (filedCustomer || !suggestion.retailer)) return null
  const next = suggestionColumns(suggestion)
  const sameTarget = (row.suggested_company_id ?? null) === next.suggested_company_id &&
    (row.suggested_opportunity_id ?? null) === next.suggested_opportunity_id
  return row.suggestion_state && sameTarget ? null : next
}
