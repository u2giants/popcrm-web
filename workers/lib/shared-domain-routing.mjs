import { domainMatches, domainOf } from '../../shared/crm-rules/domains.mjs'

function normalizeParticipantLabel(label) {
  return String(label ?? '').normalize('NFKC').toLowerCase()
    .replace(/[.'’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

/**
 * Resolve a Customer only when independent evidence points to one of the
 * eligible Customers for this shared domain. A caller must keep the message
 * unassigned when the result is null. Participant markers are complete,
 * company-specific display labels, such as a named buying office. A short
 * company name inside someone's personal name is insufficient evidence.
 *
 * @param {{
 *   sharedDomain: string,
 *   candidateCustomerIds: string[],
 *   participantAddresses: string[],
 *   displayNames?: Record<string, string>,
 *   participantMarkers?: {customerId: string, markers: string[]}[],
 *   verifiedBuyerCompanies?: ReadonlyMap<string, ReadonlySet<string>>,
 *   exactProgramCustomerIds?: string[],
 * }} evidence
 * @returns {string | null}
 */
export function resolveSharedDomainCustomer({
  sharedDomain,
  candidateCustomerIds,
  participantAddresses,
  displayNames = {},
  participantMarkers = [],
  verifiedBuyerCompanies = new Map(),
  exactProgramCustomerIds = [],
}) {
  const customers = new Set(exactProgramCustomerIds)
  for (const address of participantAddresses) {
    const email = address.trim().toLowerCase()
    for (const customerId of verifiedBuyerCompanies.get(email) ?? []) customers.add(customerId)

    // Only a participant on the shared domain can supply a company marker.
    // Quoted addresses and display names supplied by other domains do not count.
    if (!domainMatches(domainOf(email), sharedDomain)) continue
    const label = normalizeParticipantLabel(displayNames[email])
    for (const { customerId, markers } of participantMarkers) {
      if (markers.some((marker) => {
        const normalized = normalizeParticipantLabel(marker)
        return normalized.includes(' ') && label === normalized
      })) customers.add(customerId)
    }
  }

  if (customers.size !== 1) return null
  const [customerId] = customers
  return candidateCustomerIds.includes(customerId) ? customerId : null
}
