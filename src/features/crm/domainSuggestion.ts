// Suggests a Customer domain from that customer's own contact email addresses.
// This only ever proposes a value: core.customer.domain is curated data and is
// written solely when a human accepts the suggestion (see CustomerDrawer).
// Ingested email domains still never write to core.customer — that promotion
// path was retired by shared-db migration 20260629034600.
//
// A curated domain is load-bearing well beyond this screen: core.match_customer
// treats an exact domain match as a confident ERP/PLM link, and a customer with
// a domain stops obeying not-customer address rules. So the bar here is
// deliberately high — subdomains collapse to the registrable root, consumer and
// ISP mailboxes are ignored, and one lone contact is not enough evidence.

import {
  INTERNAL_DOMAIN,
  PERSONAL_EMAIL_DOMAINS,
  domainOf,
  isDomainShape,
  registrableDomain,
} from '../../../shared/crm-rules/domains.mjs'

export { isDomainShape }

// A suggestion needs at least this many contacts agreeing on the same domain.
const MIN_CONTACTS_FOR_SUGGESTION = 2

export function domainOfEmail(email: string | null | undefined): string | null {
  if (String(email ?? '').trim().startsWith('@')) return null
  const domain = domainOf(email)
  return isDomainShape(domain) ? domain : null
}

/**
 * Registrable root of a domain, so relay and campaign subdomains
 * (mpsend.walmart.com, deals.zulily.com) count toward the real company.
 */
export { registrableDomain as rootDomain }

/**
 * Most common usable domain across the given contact emails, or null when the
 * evidence is too thin to put in front of someone as a one-click write. Ties
 * break on the first one seen, which keeps the suggestion stable.
 */
export function suggestDomainFromEmails(emails: Array<string | null | undefined>): string | null {
  const counts = new Map<string, number>()
  for (const email of emails) {
    const domain = domainOfEmail(email)
    if (!domain) continue
    const root = registrableDomain(domain)
    if (root === INTERNAL_DOMAIN || PERSONAL_EMAIL_DOMAINS.has(root) || PERSONAL_EMAIL_DOMAINS.has(domain)) continue
    counts.set(root, (counts.get(root) ?? 0) + 1)
  }
  let best: string | null = null
  let bestCount = 0
  for (const [domain, count] of counts) {
    if (count > bestCount) {
      best = domain
      bestCount = count
    }
  }
  return bestCount >= MIN_CONTACTS_FOR_SUGGESTION ? best : null
}

/** Trim/normalize what a user typed into the Domain box ('' means "clear it"). */
export function normalizeDomainInput(value: string): string {
  const trimmed = value.trim().toLowerCase()
  if (!trimmed) return ''
  return trimmed
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/^[^@]*@/, '')
    .replace(/\/.*$/, '')
}
